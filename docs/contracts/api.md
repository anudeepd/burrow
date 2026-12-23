# Contract: SPA ↔ backend HTTP/SSE API (v1)

Same-origin. Everything under `/api`. **GET only** in v1 (read-only product). UTF-8. JSON unless stated.
The backend is **passthrough-first**: YARN and Spark JSON are forwarded byte-for-byte (cached). Only the endpoints marked
**synthesized** build their own payloads. Changing anything here = tell the integration owner.

## 1. Common behaviour

Response headers on every `/api` response
| header | values |
|---|---|
| `x-burrow-api` | `1` |
| `x-burrow-cache` | `hit` · `miss` · `stale` (served stale because upstream failed/refreshing) · `coalesced` (shared an in-flight fetch) · `bypass` |
| `x-burrow-upstream` | `host:port` that served the miss (absent on `hit`) |
| `x-burrow-age` | ms since the cached body was fetched |
| `etag` | weak ETag on cacheable JSON; `If-None-Match` ⇒ `304` with empty body |

Request headers: `Cache-Control: no-cache` ⇒ bypass cache (parity harness + hard-reload use this).
`Accept-Encoding: br, zstd, gzip` honoured. Query strings are forwarded verbatim to the upstream (parameter *names* are
sorted for the cache key only; values untouched).

Error envelope (any non-2xx produced by burrow itself):
```json
{ "error": { "code": "upstream_unreachable|upstream_status|not_found|bad_request|forbidden|unavailable|internal",
             "message": "human readable",
             "upstream": { "url": "http://rm:8088/ws/v1/cluster/apps", "status": 503 }  /* optional */,
             "hint": "e.g. start Spark History Server or pass --spark-history" /* optional */ } }
```
Upstream non-2xx bodies (e.g. RM's `RemoteException` JSON) are passed through with the upstream status **unchanged** — except
that the `x-burrow-*` headers are still added. `502` is used for unreachable upstreams.

## 2. Meta (synthesized)

`GET /api/meta`
```jsonc
{
  "name": "burrow", "version": "0.1.0", "now": 1767225600000,        // server epoch ms (clock-skew correction)
  "readOnly": true,
  "rm":   { "urls": ["http://rm1:8088","http://rm2:8088"], "active": "http://rm1:8088", "haState": "ACTIVE"|"STANDBY"|null,
            "hadoopVersion": "3.4.3", "reachable": true },
  "services": {                                             // each: configured?, preferred url, urls, aggregate reachable
    "sparkHistory": { "configured": true, "url": "http://shs:18080", "urls": ["http://shs:18080", "http://shs-backup:18080"],
                      "reachable": true, "candidates": [{"url":"http://shs:18080","reachable":true},{"url":"http://shs-backup:18080","reachable":false,"reason":"connection refused"}] },
    "jobHistory":   { "configured": true, "url": "http://jhs:19888", "urls": ["http://jhs:19888"], "reachable": true,
                      "candidates": [{"url":"http://jhs:19888","reachable":true}] },
    "timeline":     { "configured": false }
  },
  "features": { "sparkLive": true, "sparkHistory": true, "aggregatedLogs": true, "nodeLogs": true, "events": true, "kerberos": false },
  "yarn": { "logServerUrl": "…|null", "httpPolicy": "HTTP_ONLY|HTTPS_ONLY|HTTP_AND_HTTPS", "scheduler": "capacity|fair|fifo|null" }
}
```
`GET /api/healthz` → `200 ok` (text, no upstream calls).

### System (synthesized)

`GET /api/system` (always `x-burrow-cache: bypass`) reports Burrow's own process health. Every value is local,
so the SPA polls it on its existing live cadence; there is no SSE topic for this payload.

```jsonc
{
  "process": {
    "version": "0.2.3", "pid": 12345, "uptimeSeconds": 1234, "startedAtMs": 1763000000000,
    "memory": { "rssBytes": 134217728, "peakRssBytes": 157286400, "virtualBytes": 2000000000 }
  },
  "clients": { "active": 2, "streams": 1, "windowSeconds": 300 },
  "requests": {
    "total": 1234, "inFlight": 1,
    "byStatus": { "1xx": 0, "2xx": 1200, "3xx": 10, "4xx": 20, "5xx": 4 },
    "errorsLast15m": 2, "p50Ms": 3, "p95Ms": 21,
    "history": [{ "atMs": 1763000000000, "requests": 40, "errors": 0 }]
  },
  "memoryHistory": [{ "atMs": 1763000000000, "rssBytes": 134217728 }],
  "recentErrors": [{ "atMs": 1763000000000, "method": "GET", "path": "/api/apps", "status": 502, "durationMs": 12 }],
  "cache": { "entries": 12, "bytes": 123456, "hits": 100, "misses": 5, "coalesced": 3, "stale": 1, "bypass": 0, "upstreamFetches": 9 },
  "appsIndex": { "apps": 3412 }
}
```

`clients.active` counts distinct valid `burrow_client` cookies seen in the last 300 seconds; the server issues one
(`Path=/; Max-Age=31536000; SameSite=Strict; HttpOnly`) when the cookie is missing or invalid. `clients.streams` is
the number of open `/api/events` connections, not their topic subscriptions. Memory fields are `null` when the
platform cannot report them.

`requests` counts every HTTP response, static files and host-guard rejections included, and `inFlight` includes the
current `/api/system` request. `p50Ms`/`p95Ms` cover the last 512 non-streaming `/api/` responses and are fractional
milliseconds, so a sub-millisecond answer stays visible. Static assets and SSE responses count as requests but are
excluded from latency. `history` is 15 one-minute buckets, oldest first, with empty minutes filled in.
`history.errors` and `errorsLast15m` count 5xx only (Burrow failed to serve); `recentErrors` keeps the last 20
responses with status ≥ 400, newest first, so 4xx diagnostics remain visible. `recentErrors[].durationMs` is also
fractional milliseconds, and paths carry no query string. `memoryHistory` samples at most once every 5 seconds for the
last 15 minutes. `cache` mirrors the process-wide cache counters and current usage. `appsIndex.apps` is the number
of rows in the complete applications snapshot, or `null` before the Applications page has built one or after it has
been released; that snapshot can dominate process RSS on a cluster with a long application history.

## 3. ResourceManager passthrough

`GET /api/yarn/{path}` ⇒ `{rm}/ws/v1/cluster/{path}` (query forwarded). The following JSON lists the read-only
upstream resources for the executable parity harness. RM paths are relative to `/ws/v1/cluster/`; NM paths are relative
to `/ws/v1/node/`; daemon paths are relative to the daemon root. Every concrete parameter must be available before a
resource is tested. `{type}` defaults to `LIFETIME`.

<!-- parity-resources -->
```json
{
  "rm": [
    "info", "metrics", "userinfo", "scheduler", "scheduler-overview",
    "scheduler/activities", "scheduler/bulk-activities", "scheduler/app-activities/{appId}",
    "scheduler-conf", "scheduler-conf/version", "apps", "apps/{appId}",
    "apps/{appId}/appattempts", "apps/{appId}/appattempts/{attemptId}",
    "apps/{appId}/appattempts/{attemptId}/containers",
    "apps/{appId}/appattempts/{attemptId}/containers/{containerId}",
    "apps/{appId}/{state|priority|queue|timeouts}", "apps/{appId}/timeouts/{type}",
    "appstatistics", "nodes", "nodes/{nodeId}", "nodes/{nodeId}/get-labels",
    "get-node-labels", "get-rm-node-labels", "get-node-to-labels", "label-mappings",
    "resource-profiles", "resource-types", "containers/{containerId}"
  ],
  "nm": ["info", "apps", "apps/{appId}", "containers", "containers/{containerId}"],
  "daemon": ["conf?format=json", "jmx?qry=Hadoop:*", "stacks", "metrics"],
  "nmDaemon": ["conf?format=json", "jmx?qry=Hadoop:*"]
}
```
<!-- /parity-resources -->

Anything outside the allowlist ⇒ `404 not_found`. Identifiers are validated (`[A-Za-z0-9_:.\-]+`). RM and NM REST collection
URLs accept a trailing slash. `resource-profiles`, `resource-types`, and top-level `containers/{containerId}` are compatibility
probes: **Hadoop 3.4.3 returns 404**. Obtain configured resource types from `scheduler` / `scheduler-overview`, and containers
from the application-attempt path. The singular `/apps/{appId}/timeout` is a mutation endpoint upstream; read a particular
expiry with `/apps/{appId}/timeouts/{type}`. Per-app `statistics` / `appactivities` / `activities` compatibility paths may
return 404; `appstatistics` and `scheduler/app-activities/{appId}` are the supported resources on Hadoop 3.4.3.

### Windowed applications list (synthesized)

`GET /api/yarn/apps?window=1&offset=0&limit=100&sort=-starttime&…` serves a page from the backend's complete-list
index. Without `window=1` the same path remains a verbatim RM passthrough (parity harness, fixture replay, command
palette). The RM has `limit` but no `offset`, so offset paging cannot be delegated upstream.

| Parameter | Meaning |
|---|---|
| `offset`, `limit` | page slice; `limit` defaults to 100 and is clamped to 1000 |
| `sort` | comma-joined column ids (`-` = descending); unknown ids are ignored; default `-starttime`, id tie-break |
| `states`, `final`, `user`, `queue`, `type`, `tag`, `name`, `startedAfter`, `startedBefore`, `finishedAfter`, `finishedBefore` | the same UI filters as the `/apps` URL |

The response is the RM wrapper plus metadata:

```json
{
  "apps": { "app": [ … ] },
  "window": {
    "offset": 0, "limit": 100,
    "total": 10000, "filteredTotal": 42,
    "ready": true, "partial": false, "stale": false,
    "version": 7, "ageMs": 1200,
    "retryAfterMs": null, "refreshError": null,
    "facets": { "total": 10000, "byState": {}, "byFinal": {}, "active": 12,
                "users": [], "queues": [], "types": [], "tags": [] }
  }
}
```

On a cold index the first call returns a bounded probe immediately. When the RM answered with the complete
unfiltered set (every filter except the locally applied `name` is empty), that probe seeds the complete snapshot and
the response is `ready:true`, `partial:false` with exact `total` and facets; no background full fetch is needed. A
complete probe served from a stale cache entry does not seed the snapshot and still triggers the background full
fetch. A complete probe carrying an RM-side filter cannot prove unfiltered totals or facets and stays `ready:false`,
`partial:true`, `total:null`. A truncated probe returns no rows and the client shows that indexing is in progress.
The RM applies `limit` while walking an unordered map and has no sort, so a truncated slice cannot prove a global
order and is never served as a page. `retryAfterMs` tells the client when a deep-offset preview may be retried. A
refresh failure keeps serving the previous complete snapshot as `stale:true` with `refreshError`; a successful refresh
swaps the snapshot atomically (pages never mix versions). `stale` is set only for a failed refresh,
never for the normal few-seconds-old snapshot between refreshes; `ageMs` carries that age.

The complete snapshot refreshes at most every 10 seconds while window requests are arriving. The visible default-sorted
page is served from a bounded preview at the SPA's live cadence only when that preview is complete; otherwise it falls
back to the snapshot. The index is dropped after 5 minutes without a window request, including from a background reaper
when the browser never returns to `/apps`.

Snapshots keep the fields the applications table renders plus unknown/new ones. A few known `AppInfo`
fields that only the per-application resource renders are pruned from a list row to bound index memory:
`diagnostics`, `resourceInfo`, `resourceRequests`, `timeouts`, `amContainerLogs`, `resourceSecondsMap`,
`preemptedResourceSecondsMap`, `preemptedMemorySeconds`, `preemptedVcoreSeconds`, `masterNodeId`,
`amHostHttpAddress`, `amRPCAddress`, `logAggregationStatus`, `rmClusterId`, `appNodeLabelExpression`, and
`amNodeLabelExpression`. Read `/api/yarn/apps/{id}` for the complete record.

RM daemon pages (the legacy "Tools" menu):
`GET /api/rm/conf?format=json` · `GET /api/rm/jmx[?qry=…]` · `GET /api/rm/stacks` (text) · `GET /api/rm/metrics` (if exposed).
`GET /api/rm/logs` returns a **synthesized** JSON listing from RM HTML; `GET /api/rm/logs/{file}?offset&length` returns text.
The listing is not included in the passthrough wire proof, since its JSON deliberately differs from the daemon HTML.

NodeManager passthrough (host must be in the RM node list ⇒ SSRF guard):
`GET /api/nm/{host:port}/{path}` ⇒ `http(s)://{host:port}/ws/v1/node/{path}` for the NM resources above;
`GET /api/nm/{host:port}/conf|jmx` ⇒ daemon pages. The harness tests every known NodeManager, including its daemon endpoints.

## 4. Spark (resolved per YARN application)

`{appId}` = YARN application id (`application_<ts>_<n>`); the backend resolves the Spark REST base (RM web-proxy for live, History Server
for finished) and the Spark attempt id. `?attempt=N` overrides the default (latest).

`GET /api/spark/{appId}/source` (synthesized)
```json
{ "mode": "live-proxy|history|none", "baseUrl": "http://rm:8088/proxy/application_1_1", "sparkAppId": "application_1_1",
  "attempt": "1|null", "available": true, "reason": null, "hint": null }
```
Passthrough (Spark REST under `/api/v1/applications/{sparkAppId}[/{attempt}]/…`; query forwarded; same JSON as Spark):
```
GET /api/spark/{appId}/application                       (application info incl. attempts[])
GET /api/spark/{appId}/jobs[?status=]                    GET …/jobs/{jobId}
GET /api/spark/{appId}/stages[?status&details&withSummaries&quantiles&taskStatus]
GET /api/spark/{appId}/stages/{stageId}                  GET …/stages/{stageId}/{stageAttemptId}[?details&withSummaries&quantiles]
GET /api/spark/{appId}/stages/{stageId}/{stageAttemptId}/taskSummary[?quantiles]
GET /api/spark/{appId}/stages/{stageId}/{stageAttemptId}/taskList[?offset&length&sortBy&status]
GET /api/spark/{appId}/executors   GET …/allexecutors     GET …/executors/{execId}/threads (if supported)
GET /api/spark/{appId}/storage/rdd   GET …/storage/rdd/{rddId}
GET /api/spark/{appId}/environment
GET /api/spark/{appId}/sql[?details&planDescription&offset&length]   GET …/sql/{executionId}[?details&planDescription]
GET /api/spark/{appId}/connect/sessions[?offset&length]              GET …/connect/sessions/{sessionId}?userId={base64url}
GET /api/spark/{appId}/connect/operations[?offset&length]            GET …/connect/operations/detail?jobTag={encoded}
GET /api/spark/{appId}/streaming/{statistics|receivers|batches|…}
```
Spark failures map to: `404 not_found` (unknown app/path), `503 unavailable` (`error.code="unavailable"` with `hint`, e.g. no history server
for a finished app), `502` unreachable.

The four Connect resources exist in Spark 4.3 and newer. On a classic Spark 4.3 application they answer `200` with empty
arrays; before 4.3 the upstream `404` is preserved. A Connect session's `userId` query is the unpadded URL-safe Base64
encoding Spark itself expects. `modifiedConfigs` on SQL executions and `desc` on SQL plan nodes are optional 4.3 additions.

For Spark 2.x, SQL list and execution routes retain the same response schema: when Spark's SQL REST route answers 404 and
the application document reports a 2.x version, burrow reads the Spark UI's SQL list and execution pages and converts their
tables and plan DOT. HTML is parsed on the server and is never returned to the browser. If those pages are unavailable, the API
returns the upstream failure with a retry hint.

**DAG (synthesized — parsed from Spark HTML, never forwarded)**
`GET /api/spark/{appId}/dag/jobs/{jobId}` · `GET /api/spark/{appId}/dag/stages/{stageId}/{stageAttemptId}`
```ts
type Dag = {
  kind: "job" | "stage";
  granularity: "rdd" | "stage";          // "stage" = REST-only fallback (no RDD detail)
  jobId?: number;
  edgesInferred?: boolean;                // true ⇒ edges came from the REST-only fallback; never authoritative
  stages: DagStage[];                     // job: every stage of the job incl. skipped; stage: exactly one
  edges: DagEdge[];                       // cross-stage edges (node ids); job kind, and stage kind when the page has them
};
type DagStage   = { stageId: number; attempt?: number; skipped: boolean; label: string;
                    status?: string;            // fallback only (REST stage status)
                    rddIds?: number[];          // fallback only (REST rddIds)
                    clusters: DagCluster[]; nodes: DagNode[]; edges: DagEdge[] };   // intra-stage
type DagCluster = { id: string; name: string; parentId: string | null };            // operation scopes, may nest
type DagNode    = { id: number; name: string; callsite: string; cached: boolean; clusterId: string | null;
                    barrier?: boolean; determinism?: "determinate" | "unordered" | "indeterminate" };
type DagEdge    = { from: number | null; to: number | null; fromStage?: number | null; toStage?: number | null };
```
Verified against real captures (see `docs/spark-rest-and-dag.md`, fixtures for Spark 3.5.9, 3.5.10, 4.2.0 and 4.3.0):
Spark's REST API **never** exposes the RDD operation graph — it is emitted as a DOT graph in the job/stage page HTML
(`#dag-viz-metadata`); the SQL plan DAG *is* in REST (`/sql/{id}?details=true&planDescription=true` → `nodes[]`/`edges[]`);
SKIPPED stages have no DAG on their own stage page, so the extractor must read the enclosing **job** page for them;
structured streaming has no REST surface at all (HTML only).
The authoritative field set is finalised by the Spark-discovery slice in `docs/spark-rest-and-dag.md`; additive changes only.

## 5. Logs

```
GET /api/logs/containers/{containerId}?node=host:port&user=U&app=application_…
  → { "source": "nm|jhs|ats", "node": "host:port|null", "files": [ { "name": "stdout", "size": 123, "lastModified": 1767… } ] }
GET /api/logs/containers/{containerId}/files/{name}?node&user&app&offset=&length=&tail=N&follow=1
  → text/plain; charset=utf-8   headers: x-burrow-log-size (total), x-burrow-log-start, x-burrow-log-end, x-burrow-log-source
     offset/length = byte range; tail=N = last N bytes; both absent = first 1 MiB; hard cap per request (default 8 MiB)
     follow=1 additionally returns x-burrow-log-ended: true when the container is confirmed finished.
GET /api/logs/containers/{containerId}/files/{name}/stream?node&user&app&offset=
  → text/event-stream:  event: chunk  {"start":N,"end":M,"text":"…"} · event: eof {} · event: error {…}
```
`node`/`user`/`app` are hints the SPA already knows (from RM attempt/container lists); the backend validates `node` against the RM node list.

## 6. Events (SSE) — push invalidation, pull data

`GET /api/events?topics=t1,t2,…` (`text/event-stream`). A **topic is an API resource path without `/api/`** including its canonical query
(e.g. `yarn/metrics`, `yarn/apps?states=RUNNING`, `yarn/apps/application_1_1`, `spark/application_1_1/jobs`).
The list is split on **literal commas before decoding**: each topic is percent-encoded on its own and joined with `,`, so a comma
inside a topic's query (`yarn/apps?…&states=NEW,NEW_SAVING,…`) arrives as `%2C` and stays in the topic.
```
event: hello       data: {"serverTime":1767…,"topics":["…"]}
event: invalidate  data: {"topic":"yarn/metrics","etag":"W/\"…\"","at":1767…}
: heartbeat                                            (comment line every 15 s)
```
The hub polls a topic upstream **only while ≥1 subscriber exists**, at a topic-class interval, emitting only when the body hash changes.
The SPA keeps `refetchInterval` as a fallback when the stream is down. Max 64 topics per connection.

## 7. Static

`/` and any non-`/api` path ⇒ embedded SPA (`_shell.html` fallback for unknown paths); hashed `/assets/*` ⇒ `immutable`; precompressed br/gzip served by
`Accept-Encoding`; `index/_shell` ⇒ `no-cache`. Security headers on every response: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
CSP `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; connect-src 'self'`.
Host-header allowlist (loopback + `--allowed-host`); no CORS headers.
