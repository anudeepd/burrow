import type { AppAttempt } from "~/api/schemas";
import { nodeHostPort } from "~/features/app/model";

export interface LogsLinkParts {
  node: string | null;
  containerId: string | null;
  user: string | null;
}

export interface LogTarget {
  containerId: string;
  node: string | null;
  user: string | null;
}

const EMPTY_LOGS_LINK: LogsLinkParts = { node: null, containerId: null, user: null };

/**
 * `/jobhistory/logs/<node>/<containerId>/<containerId>/<user>[/<file>]` — the RM's per-attempt aggregated-log URL
 * (`AppAttemptInfo.logsLink`). The container id, node and user are recoverable from it, which is how a finished
 * application's AM log can be opened when the attempt record omits them.
 */
export function parseLogsLink(link: string | null | undefined): LogsLinkParts {
  if (!link) return EMPTY_LOGS_LINK;
  const match = /\/(?:jobhistory\/)?logs\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)/.exec(link);
  if (!match) return EMPTY_LOGS_LINK;
  return { node: match[1]!, containerId: match[2]!, user: match[4]! };
}

/** The attempt's log source, preferring the current container fields and falling back to the RM's aggregated URL. */
export function logTargetForAttempt(
  attempt: Pick<AppAttempt, "containerId" | "nodeHttpAddress" | "nodeId" | "logsLink">,
): LogTarget | null {
  const parts = parseLogsLink(attempt.logsLink);
  const containerId = attempt.containerId || parts.containerId;
  if (!containerId) return null;
  return {
    containerId,
    node: nodeHostPort(attempt) ?? parts.node,
    user: parts.user,
  };
}

/** Shareable link into Burrow's log viewer; never the upstream JobHistory or NodeManager UI. */
export function logViewerHref(appId: string, target: LogTarget): string {
  const search = new URLSearchParams({ container: target.containerId });
  if (target.node) search.set("node", target.node);
  if (target.user) search.set("user", target.user);
  return `/apps/${encodeURIComponent(appId)}/logs?${search.toString()}`;
}
