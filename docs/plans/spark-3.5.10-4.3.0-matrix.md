# Spark 3.5.10 and 4.3.0 verification plan

## Goal

Prove Burrow's Spark-on-YARN surface against the current Spark 3 maintenance/LTS line and the new Spark 4.3
feature line without regressing the existing 3.5.9 and 4.2.0 evidence.

Target versions:

- **Spark 3.5.10**, released 2026-11-22. This is the stable 3.5 maintenance release.
- **Spark 4.3.0**, released 2026-10-30. This is the first quarterly Spark 4.x feature release.

Sources: <https://spark.apache.org/news/> and <https://spark.apache.org/versioning-policy.html>.

## Implementation status (2026-11-29)

| Item | Result |
|---|---|
| Version-selectable environment | `BURROW_SPARK_PYTHON` selects the PySpark interpreter for spark-submit and the History Server; `.venv` is 4.3.0 and `.venv-spark3510` is 3.5.10 |
| Fixture matrix | 3.5.10: 15 workloads, 352 pages, 356 DAG goldens. 4.3.0: 16 workloads including `spark-connect`, 429 pages, 422 DAG goldens |
| Multi-version parsers | Rust and web corpus tests cover 3.5.9, 3.5.10, 4.2.0 and 4.3.0; 1,510 DAG goldens total |
| REST discovery | 4.3 adds four Connect endpoints, SQL `modifiedConfigs`, SQL plan-node `desc`, and reappears `killedTasksSummary`; 3.5.10 adds/removes no endpoint |
| Product surface | Backend passthrough routes, Spark 4.3+ **Connect** tab with session and operation detail panels, SQL modified configurations, and 4.3 plan-node descriptions |
| Live YARN: 3.5.10 | Cluster ready 5.16 s; `sql_join_agg` succeeded in 11.17 s (`application_1795933883620_0001`); SQL plan 33 nodes / 24 edges; job DAG 5 stages / 22 nodes / 4 cross-stage edges |
| Live YARN: 4.3.0 | Cluster ready 5.02 s; `sql_join_agg` succeeded in 11.19 s (`application_1795933954736_0001`); SQL plan 33 nodes / 24 edges; job DAG 5 stages / 22 nodes / 4 cross-stage edges |
| Live matrix | All 15 Spark 3.5.10 cases and all 16 Spark 4.3.0 cases passed through YARN and History Server checks, including live DStream statistics and the expected failed job |
| Live YARN: Connect | `connect_demo` in API mode exposed one session, three operations and operation detail through Burrow's `/api/spark/{app}/connect/*` routes both live and after History Server replay |
| Browser suite | Full Playwright passed 339/339; stale light baselines were refreshed to the current `burrow` UI |

The checklists below retain the original landing plan. This status table is the execution record.

## Landing order and dependencies

| PR | Change | Depends on | Branches from |
|---|---|---|---|
| **SP1** | Parameterize the Spark test environments and cluster runner | none | trunk |
| **SP2** | Capture and pin the Spark 3.5.10 fixture corpus | SP1 | trunk after SP1 |
| **SP3** | Capture and pin the Spark 4.3.0 fixture corpus | SP1 | trunk after SP1; may land in parallel with SP2 |
| **SP4** | Apply parser/UI compatibility fixes found by SP2/SP3 | SP2, SP3 | trunk after both |
| **SP5** | Run the live YARN/History Server matrix, refresh verification docs and screenshots | SP1, SP2, SP3, and SP4 if needed | trunk after the fixture work |

SP2 and SP3 touch different fixture directories. SP4 is conditional: do not invent changes before the captures show a
real delta.

## Version matrix

| Spark | Role | Python | Java | Fixture root | Live target |
|---|---|---|---|---|---|
| 3.5.9 | Existing regression baseline | 3.11 | 17 | `fixtures/spark/3.5.9` | no re-run required |
| **3.5.10** | Current stable 3.5 maintenance release | 3.11 | 17 | `fixtures/spark/3.5.10` | live + finished |
| 4.2.0 | Existing regression baseline | 3.12 | 17 | `fixtures/spark/4.2.0` | no re-run required |
| **4.3.0** | Current new Spark 4.x feature release | 3.12 | 17 | `fixtures/spark/4.3.0` | live + finished |

## PR SP1: parameterize the Spark test environments and cluster runner

**Goal:** one command selects the PySpark/Spark version; the cluster's ResourceManager, NodeManagers, JobHistory
Server and Spark History Server run against that same Spark distribution.

**Files**

- `Makefile`
- `cluster/cluster.py`
- `cluster/README.md`
- `fixtures/spark/tools/run_all.sh` and `run_workload.py` only if the version root needs an explicit override

**Change**

- Create `.venv-spark3510` with `pyspark==3.5.10`; make the primary `.venv` install `pyspark==4.3.0`.
- Replace the hard-coded `.venv` lookup in `cluster/cluster.py` with an environment override such as
  `BURROW_SPARK_PYTHON`, defaulting to `.venv/bin/python`.
- Use that interpreter consistently for `spark_home()`, `_spark_version()`, `spark-defaults.conf`, `spark-submit`
  and the Spark History Server.
- Document the two environment commands and the one-cluster-at-a-time rule.

**Verification**

- [ ] `.venv-spark3510/bin/python -c 'import pyspark; print(pyspark.__version__)'` prints `3.5.10`.
- [ ] `.venv/bin/python -c 'import pyspark; print(pyspark.__version__)'` prints `4.3.0`.
- [ ] `BURROW_SPARK_PYTHON=.venv-spark3510/bin/python cluster/cluster.py setup` renders configs whose
  `SPARK_HOME` points at the 3.5.10 PySpark distribution.
- [ ] `BURROW_SPARK_PYTHON=.venv-spark3510/bin/python cluster/cluster.py status` reports Spark `3.5.10`.
- [ ] The same two checks with the default interpreter report Spark `4.3.0`.
- [ ] `bun run scripts/check-bundle-budget.ts` is not affected; run it only if SP4 touches the web bundle.

**Perf**

- [ ] Time `cluster.py up` for each version in the same environment and record it in `docs/verification.md`.
  Fail if either takes more than 2× the existing 4.2.0 startup time without a documented cause.

## PR SP2: capture and pin Spark 3.5.10

**Goal:** add a complete second 3.5-generation capture without weakening the 3.5.9 baseline.

**Files**

- `fixtures/spark/3.5.10/**`
- `fixtures/spark/3.5.10/rest-keys.json`
- `crates/burrow/tests/spark_dag.rs`
- `web/src/features/dag/goldens.test.ts`
- `docs/spark-rest-and-dag.md`

**Change**

- Run all 15 workloads under `.venv-spark3510`:

```bash
WORKLOADS="rdd-wordcount df-join-aqe window-sql sql-cache-union python-udf broadcast-join task-retries job-failed stage-retry shared-stages-multijob barrier-scopes big-dag dstream structured-streaming long-running" \
  bash fixtures/spark/tools/run_all.sh .venv-spark3510/bin/python

.venv-spark3510/bin/python fixtures/spark/tools/dagparse.py regen fixtures/spark/3.5.10
.venv-spark3510/bin/python fixtures/spark/tools/dagparse.py --verify fixtures/spark/3.5.10
.venv-spark3510/bin/python fixtures/spark/tools/keycensus.py fixtures/spark/3.5.10
```

- Check every workload produced `MANIFEST.json`, `rest/`, `html/`, DAG goldens (where a graph exists), and a
  `rest-keys.json`.
- Replace the hard-coded `["4.2.0", "3.5.9"]` loops and global totals with a fixture-version discovery helper plus
  per-version inventory assertions. Keep exact counts per version so a silently skipped workload fails.
- Update the web golden-corpus version list. Add 3.5.10 DAG samples to the position fixtures only where a rendered
  browser check needs one.

**Verification**

- [ ] `dagparse.py --verify fixtures/spark/3.5.10` exits 0 with every golden validated.
- [ ] 15 workload directories exist; every one has a readable manifest and REST capture.
- [ ] Diff `fixtures/spark/3.5.9/rest-keys.json` against 3.5.10. Record every added/removed key path in
  `docs/spark-rest-and-dag.md`. No difference is a valid result.
- [ ] `cargo test -p burrow --test spark_dag` passes with 3.5.9 and 3.5.10 in the loop.
- [ ] `cargo test -p burrow --test spark_routes` passes.
- [ ] `cd web && bun run test` passes with the extended golden corpus.
- [ ] A captured 3.5.10 `job-failed` payload still produces the expected optional error fields and no schema failure.

**Live**

- [ ] Start the cluster with the 3.5.10 interpreter, submit `sql_join_agg`, and confirm
  `Spark History` reports `3.5.10` before the app reaches RUNNING.
- [ ] Open the running app's attempt page and confirm the container table, empty state, and aggregated-log links.
- [ ] Open the finished app in Spark History and confirm the SQL execution, plan, jobs, stages and RDD DAG pages.

**Perf**

- [ ] Capture durations for the full 15-workload run and for `spark_dag`; fail if either is more than 1.5× the
  3.5.9 run on the same machine. Record both numbers.

## PR SP3: capture and pin Spark 4.3.0

**Goal:** find real 4.3 REST/UI deltas before shipping compatibility claims.

**Files**

- `fixtures/spark/4.3.0/**`
- `fixtures/spark/4.3.0/rest-keys.json`
- the same Rust/web corpus listings touched by SP2
- `docs/spark-rest-and-dag.md`

**Change**

- Repeat the SP2 capture commands with `.venv/bin/python`.
- Capture the 4.3-only Connect surface with
  `.venv/bin/python fixtures/spark/tools/run_connect_workload.py`, keeping the client session open through the final
  snapshot.
- Produce a key-census diff against 4.2.0 and a golden-shape diff against the existing SQL and DAG contract.
- Exercise the 4.3 additions that can leak into read-only views: SQL `queryId`, `rootExecutionId`,
  `errorMessage`, expanded thread fields, changed task-summary error text, and any new application-attempt fields.
- Keep unknown fields flowing through the passthrough routes. Add optional typed fields only where the UI renders them.

**Verification**

- [ ] `dagparse.py --verify fixtures/spark/4.3.0` exits 0.
- [ ] 16 workload directories (the 15 baseline workloads plus `spark-connect`) and `rest-keys.json` exist.
- [ ] Every 4.3-only key path is listed in `docs/spark-rest-and-dag.md` with the endpoint and type.
- [ ] `spark_dag`, `spark_routes`, the workspace Rust suite, web unit tests and the golden-corpus test pass.
- [ ] A 4.3 SQL execution with a non-empty `nodes[]`/`edges[]` plan renders without missing-field errors.
- [ ] `GET /api/spark/{app}/application` still handles an attempt id only when Spark reports one, including a
  cluster-mode app whose live document omits `attemptId`.

**Live**

- [ ] Repeat the SP2 live checks with 4.3.0.
- [ ] Confirm the live RM web proxy and the finished History Server both resolve through
  `/api/spark/{app}/source`.
- [ ] Confirm `/api/logs/containers/...` still reads the ApplicationMaster log while running and after aggregation.

**Perf**

- [ ] Compare median and p95 latency of `/api/spark/{app}/jobs`, `/stages`, and `/dag/jobs/{id}` against 4.2.0
  on the same cluster. Fail if p95 is more than 1.5× with the same payload sizes; record the values.

## PR SP4: fix only proven compatibility drift

**Goal:** one change per observed mismatch, with a fixture that fails before the fix and passes after it.

**Files**

- determined by the capture diff; likely `crates/burrow-core/src/spark/{dag,resolve,sql_compat}.rs`,
  `web/src/features/spark/**`, or `web/src/features/dag/**`

**Change**

- One fixture-backed failing test per mismatch.
- Keep new REST fields optional at the parser boundary.
- Never branch on version strings when a shape or capability check is available.
- Delete compatibility shims once all call sites use the shape-tolerant path.

**Verification**

- [ ] Each new test fails on the old parser/UI and passes after the change.
- [ ] The full four-version corpus still passes.
- [ ] Typecheck, lint, workspace tests and the browser DAG sample pass.
- [ ] Re-run the exact live scenario that exposed the mismatch.

**Perf**

- [ ] Re-run the SP3 latency comparison. A parser or layout fix must not raise p95 by more than 10% over SP3.

## PR SP5: live YARN matrix and evidence refresh

**Goal:** replace "locally captured" claims with a complete live and history-server record for both target versions.

**Files**

- `docs/verification.md`
- `docs/features.md`
- `README.md`
- `cluster/README.md`
- `web/e2e/spark.spec.ts` and Spark mock data if a version-specific UI test is added
- screenshot baselines only if the visible UI changes

**Change**

- Run the cluster twice, once per target version, because the Spark History Server serves one version at a time:

```bash
# 3.5.10 run
BURROW_SPARK_PYTHON=.venv-spark3510/bin/python .venv-spark3510/bin/python cluster/cluster.py down
BURROW_SPARK_PYTHON=.venv-spark3510/bin/python .venv-spark3510/bin/python cluster/cluster.py up
BURROW_SPARK_PYTHON=.venv-spark3510/bin/python .venv-spark3510/bin/python cluster/cluster.py submit sql_join_agg --wait
BURROW_LIVE=1 RUST_TEST_THREADS=1 cargo test -p burrow --test spark_live --test logs_live -- --nocapture --test-threads=1

# 4.3.0 run
.venv/bin/python cluster/cluster.py down
.venv/bin/python cluster/cluster.py up
.venv/bin/python cluster/cluster.py submit sql_join_agg --wait
BURROW_LIVE=1 RUST_TEST_THREADS=1 cargo test -p burrow --test spark_live --test logs_live -- --nocapture --test-threads=1
```

- Add a version-selectable Spark mock so Playwright can exercise one 4.3 application and one 3.5.10 application.
- Record Spark, Python, Java, Hadoop, cluster timestamps, payload sizes, DAG node/edge counts and the exact commands.
- Add the two versions to the README compatibility statement; keep 2.4.8, 3.3.2, 3.5.9 and 4.2.0 as historical
  evidence until superseded.

**Verification**

- [ ] `cluster.py status` reports the intended Spark version for each run.
- [ ] `spark_live` and `logs_live` pass on both runs.
- [ ] A finished app's attempt page shows the full empty-container explanation and opens aggregated logs in Burrow.
- [ ] Spark 4.3 SQL, jobs, stages, executors, storage, environment and DAG routes render from live/history data.
- [ ] Spark 3.5.10 does the same with its own capture.
- [x] Full Playwright suite passes against the updated mock and snapshots.

**Perf**

- [ ] Record Burrow API latency and browser DAG frame timing on both versions. Fail if either exceeds the existing
  documented budget by more than 10% without a written cause.

## Test scenarios

Run every scenario in each target version.

| Scenario | Spark 3.5.10 | Spark 4.3.0 | Evidence |
|---|---|---|---|
| local `rdd-wordcount` | [ ] | [ ] | REST + HTML + DAG goldens |
| local `df-join-aqe` | [ ] | [ ] | skipped stages, AQE, SQL |
| local `window-sql` | [ ] | [ ] | SQL nodes/edges |
| local `sql-cache-union` | [ ] | [ ] | nested plans, cache |
| local `python-udf` | [ ] | [ ] | Python worker stages |
| local `broadcast-join` | [ ] | [ ] | broadcast + AQE |
| local `task-retries` | [ ] | [ ] | failed/killed tasks |
| local `job-failed` | [ ] | [ ] | classified error text |
| local `stage-retry` | [ ] | [ ] | stage attempts 0/1 |
| local `shared-stages-multijob` | [ ] | [ ] | shared stage IDs |
| local `barrier-scopes` | [ ] | [ ] | barrier stages |
| local `big-dag` | [ ] | [ ] | largest DAG |
| local `dstream` | [ ] | [ ] | `streaming/*` REST and HTML |
| local `structured-streaming` | [ ] | [ ] | HTML-only query UI |
| local `spark-connect` | n/a | [ ] | Connect sessions, operations and detail |
| local `long-running` | [ ] | [ ] | live/final phases |
| YARN running app | [ ] | [ ] | RM proxy, source resolution, logs |
| YARN finished app | [ ] | [ ] | SHS replay, attempt, aggregated logs |
| YARN `spark.api.mode=connect` | n/a | [ ] | live Connect session/operation endpoints |
| SQL plan detail | [ ] | [ ] | execution + plan endpoints |
| Stage task summary/list | [ ] | [ ] | 404 error shape and paging |
| Attempt with no retained containers | [ ] | [ ] | empty state and aggregated logs |

## Exit criteria

- Both target versions have complete fixture captures and live YARN evidence.
- Four-version parser and UI regression tests pass: 3.5.9, 3.5.10, 4.2.0, 4.3.0.
- No unsupported version-specific branch exists without a matching capture and failing-then-passing test.
- README and verification docs state exactly which Spark versions were exercised live and which were fixture-only.

## Out of scope

- Changing Burrow's read-only product boundary.
- Reproducing Spark's interactive Connect client. Burrow only reads the 4.3 session, operation and operation-detail
  resources that Spark publishes.
- Claiming support for every vendor Spark distribution.
- Using a preview release as evidence for a final version.
