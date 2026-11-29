/**
 * Spark Connect (4.3+) — sessions and the operations that ran inside them.
 *
 * These resources were added in Spark 4.3 (`SPARK-57941`). The tab is only offered when the application reports
 * 4.3 or newer; older Spark versions answer 404 and never reach this page through navigation.
 */
import { useStableQuery } from "~/api/use-stable-query";
import { Link } from "@tanstack/react-router";
import type { ColumnVisibilityState, SortingState } from "@tanstack/react-table";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { fmtDuration, fmtEpoch, fmtInt } from "~/lib/format";
import { usePref } from "~/state/prefs";
import { DataTable } from "~/ui/data-table/data-table";
import type { ColDef } from "~/ui/data-table/features";
import { Datum } from "~/ui/datum";
import { sp } from "../data/queries";
import type { SparkConnectOperation, SparkConnectSession } from "../data/schemas";
import { PageHeader } from "../ui/PageHeader";
import { SparkEmpty, SparkFailureState, SparkStaleErrorBanner } from "../ui/StateViews";
import { useSpark } from "../ui/context";

const SESSION_VISIBILITY: ColumnVisibilityState = {
  sessionId: true,
  userId: true,
  started: true,
  finished: true,
  totalExecution: true,
  totalTime: true,
};

const OPERATION_VISIBILITY: ColumnVisibilityState = {
  operationId: true,
  state: true,
  session: true,
  started: true,
  duration: true,
  executionTime: true,
  jobs: true,
  sql: true,
  statement: true,
  jobTag: false,
};

function timeCell(value: number | null | undefined, tz: "local" | "utc", running = false) {
  if (!value) return <span className="text-ink-4">{running ? "Open" : "—"}</span>;
  return (
    <span className="whitespace-nowrap text-ink-3">
      <Datum field={running ? "spark.connect.sessions.finishTimestamp" : "spark.connect.sessions.startTimestamp"} raw={value} fmt="epoch">
        {fmtEpoch(value, tz)}
      </Datum>
    </span>
  );
}

export function ConnectPage() {
  const { appId, kind, attempt } = useSpark();
  const tz = usePref("tz");
  const sessionsQ = useStableQuery({ ...sp.connectSessions(appId, kind, attempt), retry: false });
  const operationsQ = useStableQuery({ ...sp.connectOperations(appId, kind, attempt), retry: false });
  const sessions = sessionsQ.data ?? [];
  const operations = operationsQ.data ?? [];
  const [sessionSorting, setSessionSorting] = useState<SortingState>([]);
  const [operationSorting, setOperationSorting] = useState<SortingState>([{ id: "started", desc: true }]);
  const [sessionVisibility, setSessionVisibility] = useState<ColumnVisibilityState>(SESSION_VISIBILITY);
  const [operationVisibility, setOperationVisibility] = useState<ColumnVisibilityState>(OPERATION_VISIBILITY);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [selectedOperationId, setSelectedOperationId] = useState<string | null>(null);
  const selectedSession = useMemo(
    () => sessions.find((session) => session.sessionId === selectedSessionId) ?? null,
    [selectedSessionId, sessions],
  );
  const selectedOperation = useMemo(
    () => operations.find((operation) => operation.operationId === selectedOperationId) ?? null,
    [operations, selectedOperationId],
  );
  const sessionDetailQ = useStableQuery({
    ...sp.connectSession(appId, selectedSession?.sessionId ?? "", selectedSession?.userId ?? "", kind, attempt),
    enabled: selectedSession !== null,
  });
  const operationDetailQ = useStableQuery({
    ...sp.connectOperation(appId, selectedOperation?.jobTag ?? "", kind, attempt),
    enabled: selectedOperation?.jobTag != null,
  });
  const sessionDetail = sessionDetailQ.data ?? selectedSession;
  const operationDetail = operationDetailQ.data ?? selectedOperation;

  const sessionColumns = useMemo<ColDef<SparkConnectSession>[]>(
    () => [
      {
        id: "sessionId",
        accessorFn: (session) => session.sessionId,
        size: 340,
        meta: { label: "Session ID", pinned: true },
        cell: ({ row }) => (
          <Datum field="spark.connect.sessions.sessionId" raw={row.original.sessionId} className="block truncate font-mono text-small" />
        ),
      },
      {
        id: "userId",
        accessorFn: (session) => session.userId,
        size: 140,
        meta: { label: "User" },
        cell: ({ row }) => <Datum field="spark.connect.sessions.userId" raw={row.original.userId} className="truncate" />,
      },
      {
        id: "started",
        accessorFn: (session) => session.startTimestamp ?? -1,
        size: 170,
        meta: { label: "Started", exportValue: (session: SparkConnectSession) => session.startTimestamp },
        cell: ({ row }) => timeCell(row.original.startTimestamp, tz),
      },
      {
        id: "finished",
        accessorFn: (session) => session.finishTimestamp ?? 0,
        size: 170,
        meta: { label: "Finished", exportValue: (session: SparkConnectSession) => session.finishTimestamp },
        cell: ({ row }) => timeCell(row.original.finishTimestamp, tz, true),
      },
      {
        id: "totalExecution",
        accessorFn: (session) => session.totalExecution ?? -1,
        size: 110,
        meta: { label: "Operations", align: "end", exportValue: (session: SparkConnectSession) => session.totalExecution },
        cell: ({ row }) => (
          <Datum field="spark.connect.sessions.totalExecution" raw={row.original.totalExecution} fmt="int" className="tnum" />
        ),
      },
      {
        id: "totalTime",
        accessorFn: (session) => session.totalTime ?? -1,
        size: 130,
        meta: { label: "Total time", align: "end", exportValue: (session: SparkConnectSession) => session.totalTime },
        cell: ({ row }) => (
          <Datum field="spark.connect.sessions.totalTime" raw={row.original.totalTime} fmt="ms" className="tnum whitespace-nowrap">
            {row.original.totalTime == null ? undefined : fmtDuration(row.original.totalTime)}
          </Datum>
        ),
      },
    ],
    [tz],
  );

  const operationColumns = useMemo<ColDef<SparkConnectOperation>[]>(
    () => [
      {
        id: "operationId",
        accessorFn: (operation) => operation.operationId,
        size: 320,
        meta: { label: "Operation ID", pinned: true },
        cell: ({ row }) => (
          <Datum
            field="spark.connect.operations.operationId"
            raw={row.original.operationId}
            className="block truncate font-mono text-small"
          />
        ),
      },
      {
        id: "state",
        accessorFn: (operation) => operation.state,
        size: 110,
        meta: { label: "State" },
        cell: ({ row }) => <Datum field="spark.connect.operations.state" raw={row.original.state} className="text-ink-2" />,
      },
      {
        id: "session",
        accessorFn: (operation) => operation.sessionId,
        size: 260,
        meta: { label: "Session" },
        cell: ({ row }) => (
          <Datum
            field="spark.connect.operations.sessionId"
            raw={row.original.sessionId}
            className="block truncate font-mono text-micro text-ink-3"
          />
        ),
      },
      {
        id: "started",
        accessorFn: (operation) => operation.startTimestamp ?? -1,
        size: 170,
        meta: { label: "Started", exportValue: (operation: SparkConnectOperation) => operation.startTimestamp },
        cell: ({ row }) =>
          row.original.startTimestamp ? (
            <span className="whitespace-nowrap text-ink-3">
              <Datum field="spark.connect.operations.startTimestamp" raw={row.original.startTimestamp} fmt="epoch">
                {fmtEpoch(row.original.startTimestamp, tz)}
              </Datum>
            </span>
          ) : (
            <span className="text-ink-4">—</span>
          ),
      },
      {
        id: "duration",
        accessorFn: (operation) => operation.duration ?? -1,
        size: 120,
        meta: { label: "Duration", align: "end", exportValue: (operation: SparkConnectOperation) => operation.duration },
        cell: ({ row }) => (
          <Datum field="spark.connect.operations.duration" raw={row.original.duration} fmt="ms" className="tnum whitespace-nowrap">
            {row.original.duration == null ? undefined : fmtDuration(row.original.duration)}
          </Datum>
        ),
      },
      {
        id: "executionTime",
        accessorFn: (operation) => operation.executionTime ?? -1,
        size: 130,
        meta: { label: "Execution", align: "end", exportValue: (operation: SparkConnectOperation) => operation.executionTime },
        cell: ({ row }) => (
          <Datum
            field="spark.connect.operations.executionTime"
            raw={row.original.executionTime}
            fmt="ms"
            className="tnum whitespace-nowrap"
          >
            {row.original.executionTime == null ? undefined : fmtDuration(row.original.executionTime)}
          </Datum>
        ),
      },
      {
        id: "jobs",
        enableSorting: false,
        size: 120,
        meta: { label: "Jobs" },
        cell: ({ row }) => (
          <span className="tnum text-ink-2" title={row.original.jobIds?.join(", ") || undefined}>
            <Datum field="spark.connect.operations.jobIds" raw={row.original.jobIds?.length ?? 0} fmt="int" />
          </span>
        ),
      },
      {
        id: "sql",
        enableSorting: false,
        size: 100,
        meta: { label: "SQL" },
        cell: ({ row }) => (
          <span className="tnum text-ink-2" title={row.original.sqlExecIds?.join(", ") || undefined}>
            <Datum field="spark.connect.operations.sqlExecIds" raw={row.original.sqlExecIds?.length ?? 0} fmt="int" />
          </span>
        ),
      },
      {
        id: "statement",
        enableSorting: false,
        size: 360,
        meta: { label: "Statement" },
        cell: ({ row }) => (
          <Datum
            field="spark.connect.operations.statement"
            raw={row.original.statement}
            className="block max-w-96 truncate font-mono text-micro text-ink-3"
            title={row.original.statement ?? undefined}
          />
        ),
      },
      {
        id: "jobTag",
        enableSorting: false,
        size: 320,
        meta: { label: "Job tag", defaultVisible: false },
        cell: ({ row }) => (
          <Datum field="spark.connect.operations.jobTag" raw={row.original.jobTag} className="block truncate font-mono text-micro" />
        ),
      },
    ],
    [tz],
  );

  const sessionError = sessionsQ.error && sessionsQ.data === undefined;
  const operationError = operationsQ.error && operationsQ.data === undefined;

  return (
    <div data-page-motion="content" className="flex min-h-0 flex-1 flex-col gap-4">
      <PageHeader title="Connect" hideTitle>
        <span className="text-small text-ink-3 tnum">
          {fmtInt(sessions.filter((session) => !session.finishTimestamp).length)} open · {fmtInt(sessions.length)} sessions ·{" "}
          {fmtInt(operations.length)} operations
        </span>
      </PageHeader>

      {sessionsQ.error && sessionsQ.data !== undefined && (
        <SparkStaleErrorBanner error={sessionsQ.error} subject="the Connect session list" onRetry={() => void sessionsQ.refetch()} />
      )}
      <section aria-label="Spark Connect sessions" className="flex min-h-0 flex-col gap-2">
        <h3 className="text-body font-semibold text-ink">Sessions</h3>
        <DataTable<SparkConnectSession>
          data={sessions}
          loading={sessionsQ.isPending}
          contentIdentity={JSON.stringify([appId, attempt, "connect-sessions"])}
          error={
            sessionError ? (
              <SparkFailureState error={sessionsQ.error} subject="the Connect session list" onRetry={() => void sessionsQ.refetch()} />
            ) : undefined
          }
          empty={
            sessionError ? undefined : (
              <SparkEmpty title="No Spark Connect sessions">
                Spark 4.3 returns a session only after a Spark Connect client connects to this application.
              </SparkEmpty>
            )
          }
          maxHeight={320}
          columns={sessionColumns}
          getRowId={(session) => session.sessionId}
          label="Spark Connect sessions"
          storageKey="spark-connect-sessions"
          sorting={sessionSorting}
          onSortingChange={setSessionSorting}
          columnVisibility={sessionVisibility}
          onColumnVisibilityChange={setSessionVisibility}
          defaultVisibility={SESSION_VISIBILITY}
          exportName={`spark-connect-sessions-${appId}`}
          onRowActivate={(session) => setSelectedSessionId(session.sessionId)}
        />
      </section>

      {sessionDetail && (
        <SessionDetail
          session={sessionDetail}
          tz={tz}
          failed={sessionDetailQ.error}
          onRetry={() => void sessionDetailQ.refetch()}
          onClose={() => setSelectedSessionId(null)}
        />
      )}

      {operationsQ.error && operationsQ.data !== undefined && (
        <SparkStaleErrorBanner error={operationsQ.error} subject="the Connect operation list" onRetry={() => void operationsQ.refetch()} />
      )}
      <section aria-label="Spark Connect operations" className="flex min-h-0 flex-col gap-2">
        <h3 className="text-body font-semibold text-ink">Operations</h3>
        <DataTable<SparkConnectOperation>
          data={operations}
          loading={operationsQ.isPending}
          contentIdentity={JSON.stringify([appId, attempt, "connect-operations"])}
          error={
            operationError ? (
              <SparkFailureState
                error={operationsQ.error}
                subject="the Connect operation list"
                onRetry={() => void operationsQ.refetch()}
              />
            ) : undefined
          }
          empty={
            operationError ? undefined : (
              <SparkEmpty title="No Spark Connect operations">
                Operations appear when a Spark Connect client submits a DataFrame or SQL action.
              </SparkEmpty>
            )
          }
          maxHeight={420}
          columns={operationColumns}
          getRowId={(operation) => operation.operationId}
          label="Spark Connect operations"
          storageKey="spark-connect-operations"
          sorting={operationSorting}
          onSortingChange={setOperationSorting}
          columnVisibility={operationVisibility}
          onColumnVisibilityChange={setOperationVisibility}
          defaultVisibility={OPERATION_VISIBILITY}
          exportName={`spark-connect-operations-${appId}`}
          rowVersion={(operation) => `${operation.state}:${operation.finishTimestamp ?? 0}`}
          onRowActivate={(operation) => setSelectedOperationId(operation.operationId)}
        />
      </section>

      {operationDetail && (
        <OperationDetail
          appId={appId}
          attempt={attempt}
          operation={operationDetail}
          tz={tz}
          failed={operationDetailQ.error}
          onRetry={() => void operationDetailQ.refetch()}
          onClose={() => setSelectedOperationId(null)}
        />
      )}
    </div>
  );
}

function DetailFrame({
  label,
  title,
  onClose,
  children,
}: {
  label: string;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className="flex flex-col gap-3 rounded-lg border border-seam bg-fabric-2 p-4">
      <header className="flex items-start justify-between gap-3">
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        <button
          type="button"
          aria-label="Close details"
          title="Close details"
          onClick={onClose}
          className="rounded-md p-1 text-ink-3 transition-colors duration-(--dur-fast) hover:bg-fabric hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>
      {children}
    </section>
  );
}

function DetailGrid({ children }: { children: React.ReactNode }) {
  return <dl className="grid gap-x-6 gap-y-2 text-small sm:grid-cols-2 xl:grid-cols-4">{children}</dl>;
}

function DetailItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className="min-w-0 break-words text-ink-2">{children}</dd>
    </div>
  );
}

function SessionDetail({
  session,
  tz,
  failed,
  onRetry,
  onClose,
}: {
  session: SparkConnectSession;
  tz: "local" | "utc";
  failed: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <DetailFrame label={`Details for Spark Connect session ${session.sessionId}`} title="Session details" onClose={onClose}>
      {failed ? <SparkStaleErrorBanner error={failed} subject="the Connect session detail" onRetry={onRetry} /> : null}
      <DetailGrid>
        <DetailItem label="Session ID">
          <Datum field="spark.connect.sessions.sessionId" raw={session.sessionId} className="block break-all font-mono text-micro" />
        </DetailItem>
        <DetailItem label="User">
          <Datum field="spark.connect.sessions.userId" raw={session.userId} />
        </DetailItem>
        <DetailItem label="Started">
          <Datum field="spark.connect.sessions.startTimestamp" raw={session.startTimestamp} fmt="epoch">
            {fmtEpoch(session.startTimestamp, tz)}
          </Datum>
        </DetailItem>
        <DetailItem label="Finished">
          <Datum field="spark.connect.sessions.finishTimestamp" raw={session.finishTimestamp} fmt="epoch">
            {session.finishTimestamp ? fmtEpoch(session.finishTimestamp, tz) : "Open"}
          </Datum>
        </DetailItem>
        <DetailItem label="Operations">
          <Datum field="spark.connect.sessions.totalExecution" raw={session.totalExecution} fmt="int" />
        </DetailItem>
        <DetailItem label="Total time">
          <Datum field="spark.connect.sessions.totalTime" raw={session.totalTime} fmt="ms">
            {session.totalTime == null ? undefined : fmtDuration(session.totalTime)}
          </Datum>
        </DetailItem>
      </DetailGrid>
    </DetailFrame>
  );
}

function OperationDetail({
  appId,
  attempt,
  operation,
  tz,
  failed,
  onRetry,
  onClose,
}: {
  appId: string;
  attempt: string | null;
  operation: SparkConnectOperation;
  tz: "local" | "utc";
  failed: unknown;
  onRetry: () => void;
  onClose: () => void;
}) {
  return (
    <DetailFrame label={`Details for Spark Connect operation ${operation.operationId}`} title="Operation details" onClose={onClose}>
      {failed ? <SparkStaleErrorBanner error={failed} subject="the Connect operation detail" onRetry={onRetry} /> : null}
      <DetailGrid>
        <DetailItem label="Operation ID">
          <Datum
            field="spark.connect.operations.operationId"
            raw={operation.operationId}
            className="block break-all font-mono text-micro"
          />
        </DetailItem>
        <DetailItem label="State">
          <Datum field="spark.connect.operations.state" raw={operation.state} />
        </DetailItem>
        <DetailItem label="Session">
          <Datum field="spark.connect.operations.sessionId" raw={operation.sessionId} className="block break-all font-mono text-micro" />
        </DetailItem>
        <DetailItem label="User">
          <Datum field="spark.connect.operations.userId" raw={operation.userId} />
        </DetailItem>
        <DetailItem label="Started">
          <Datum field="spark.connect.operations.startTimestamp" raw={operation.startTimestamp} fmt="epoch">
            {fmtEpoch(operation.startTimestamp, tz)}
          </Datum>
        </DetailItem>
        <DetailItem label="Finished">
          <Datum field="spark.connect.operations.finishTimestamp" raw={operation.finishTimestamp} fmt="epoch">
            {fmtEpoch(operation.finishTimestamp, tz)}
          </Datum>
        </DetailItem>
        <DetailItem label="Duration">
          <Datum field="spark.connect.operations.duration" raw={operation.duration} fmt="ms">
            {operation.duration == null ? undefined : fmtDuration(operation.duration)}
          </Datum>
        </DetailItem>
        <DetailItem label="Execution time">
          <Datum field="spark.connect.operations.executionTime" raw={operation.executionTime} fmt="ms">
            {operation.executionTime == null ? undefined : fmtDuration(operation.executionTime)}
          </Datum>
        </DetailItem>
      </DetailGrid>
      <div className="grid gap-3 sm:grid-cols-2">
        <ConnectResourceLinks
          title="Jobs"
          field="spark.connect.operations.jobIds"
          ids={operation.jobIds}
          appId={appId}
          attempt={attempt}
          route="jobs"
        />
        <ConnectResourceLinks
          title="SQL executions"
          field="spark.connect.operations.sqlExecIds"
          ids={operation.sqlExecIds}
          appId={appId}
          attempt={attempt}
          route="sql"
        />
      </div>
      <div className="flex flex-col gap-1">
        <h4 className="text-caption font-semibold text-ink-2">Statement</h4>
        <Datum
          field="spark.connect.operations.statement"
          raw={operation.statement}
          as="pre"
          className="max-h-72 overflow-auto rounded-md border border-seam bg-well p-3 font-mono text-micro leading-normal text-ink-3 whitespace-pre-wrap"
        />
      </div>
      {operation.detail ? (
        <div className="flex flex-col gap-1">
          <h4 className="text-caption font-semibold text-ink-2">Detail</h4>
          <Datum field="spark.connect.operations.detail" raw={operation.detail} as="pre" className="break-words text-micro" />
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <h4 className="text-caption font-semibold text-ink-2">Job tag</h4>
        <Datum field="spark.connect.operations.jobTag" raw={operation.jobTag} className="block break-all font-mono text-micro text-ink-3" />
      </div>
    </DetailFrame>
  );
}

function ConnectResourceLinks({
  title,
  field,
  ids,
  appId,
  attempt,
  route,
}: {
  title: string;
  field: string;
  ids: string[] | null | undefined;
  appId: string;
  attempt: string | null;
  route: "jobs" | "sql";
}) {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-caption font-semibold text-ink-2">{title}</h4>
      {ids?.length ? (
        <div className="flex flex-wrap gap-2">
          {ids.map((id) => (
            <Link
              key={id}
              to={route === "jobs" ? "/apps/$appId/spark/jobs/$jobId" : "/apps/$appId/spark/sql/$executionId"}
              params={{ appId, ...(route === "jobs" ? { jobId: id } : { executionId: id }) }}
              search={{ attempt: attempt ?? undefined }}
              className="rounded-sm border border-seam px-2 py-0.5 font-mono text-micro text-live hover:bg-fabric"
            >
              <Datum field={field} raw={id} />
            </Link>
          ))}
        </div>
      ) : (
        <span className="text-small text-ink-4">None</span>
      )}
    </div>
  );
}
