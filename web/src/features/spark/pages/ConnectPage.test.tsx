import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { Entity } from "~/ui/datum";
import { parityStore } from "~/state/parity";
import type { SparkConnectOperation, SparkConnectSession } from "../data/schemas";
import { sp } from "../data/queries";
import { sparkSearch } from "../data/search";
import { SparkProvider } from "../ui/context";
import { ConnectPage } from "./ConnectPage";

const APP_ID = "application_1791010984040_0033";
const FIXTURE = resolve(process.cwd(), "../fixtures/spark/4.3.0/spark-connect/rest");
const readJson = (name: string) => JSON.parse(readFileSync(`${FIXTURE}/${name}`, "utf8")) as unknown;
const sessions = readJson("final.connect.sessions.json") as SparkConnectSession[];
const operations = readJson("final.connect.operations.json") as SparkConnectOperation[];

const openSession: SparkConnectSession = {
  ...sessions[0]!,
  sessionId: "session-open",
  finishTimestamp: 0,
  totalTime: 3875,
};
const closedSession: SparkConnectSession = {
  ...sessions[0]!,
  sessionId: "session-closed",
  finishTimestamp: 1_795_933_071_312,
  totalExecution: undefined,
  totalTime: undefined,
};
const sparseSession: SparkConnectSession = {
  ...sessions[0]!,
  sessionId: "session-sparse",
  userId: "",
  startTimestamp: undefined,
  finishTimestamp: undefined,
  totalExecution: undefined,
  totalTime: undefined,
};
const sparseOperation: SparkConnectOperation = {
  operationId: "operation-sparse",
  sessionId: "session-closed",
  userId: "puppyseal",
  state: "OPEN",
  statement: undefined,
  jobTag: undefined,
  startTimestamp: undefined,
  finishTimestamp: undefined,
  duration: undefined,
  executionTime: undefined,
  jobIds: undefined,
  sqlExecIds: undefined,
  detail: "extra detail",
};

function renderConnect(
  sessionRows: SparkConnectSession[] = [openSession, closedSession, sparseSession],
  operationRows: SparkConnectOperation[] = [operations[0]!, sparseOperation],
  configure?: (client: QueryClient) => void,
  seed = true,
) {
  const root = createRootRoute();
  const app = createRoute({ getParentRoute: () => root, path: "/apps/$appId" });
  const spark = createRoute({ getParentRoute: () => app, path: "spark" });
  const route = (path: string, component: () => ReactElement) =>
    createRoute({ getParentRoute: () => spark, path, validateSearch: sparkSearch, component });
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([
        spark.addChildren([
          route("connect", () => <ConnectPage />),
          route("jobs/$jobId", () => <div />),
          route("sql/$executionId", () => <div />),
        ]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [`/apps/${APP_ID}/spark/connect`] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false } } });
  if (seed) {
    client.setQueryData(sp.connectSessions(APP_ID, "static", null).queryKey, sessionRows);
    client.setQueryData(sp.connectOperations(APP_ID, "static", null).queryKey, operationRows);
    for (const session of sessionRows) {
      client.setQueryData(sp.connectSession(APP_ID, session.sessionId, session.userId, "static", null).queryKey, session);
    }
    for (const operation of operationRows) {
      if (operation.jobTag) {
        client.setQueryData(sp.connectOperation(APP_ID, operation.jobTag, "static", null).queryKey, operation);
      }
    }
  }
  configure?.(client);

  const view = render(
    <QueryClientProvider client={client}>
      <Entity id={APP_ID}>
        <SparkProvider
          value={{ appId: APP_ID, kind: "static", sparkAppId: APP_ID, attempt: null, source: null, application: null, resolving: false }}
        >
          <RouterProvider router={router} />
        </SparkProvider>
      </Entity>
    </QueryClientProvider>,
  );
  return { ...view, client, router };
}

function markQueryError(client: QueryClient, queryKey: readonly unknown[], keepData: boolean) {
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (!query) throw new Error("Expected query to be present in the cache");
  query.setState({
    ...query.state,
    data: keepData ? query.state.data : undefined,
    status: "error",
    error: new Error("connect unavailable") as unknown as Error,
    errorUpdatedAt: Date.now(),
    errorUpdateCount: query.state.errorUpdateCount + 1,
    fetchStatus: "idle",
  });
}

beforeEach(() => {
  parityStore.setState(() => ({ enabled: true }));
});

afterEach(() => {
  cleanup();
  parityStore.setState(() => ({ enabled: true }));
  vi.restoreAllMocks();
});

describe("Spark Connect page", () => {
  it("renders session and operation cells for open, closed, and sparse records", async () => {
    renderConnect();

    const sessionTable = await screen.findByRole("table", { name: "Spark Connect sessions" });
    const operationTable = screen.getByRole("table", { name: "Spark Connect operations" });
    expect(sessionTable.textContent).toContain("session-open");
    expect(sessionTable.textContent).toContain("session-closed");
    expect(sessionTable.textContent).toContain("Open");
    expect(operationTable.textContent).toContain("operation-sparse");
    expect(operationTable.textContent).toContain("OPEN");

    fireEvent.click(within(operationTable).getByText(operations[0]!.operationId));
    const operationDetail = await screen.findByRole("region", {
      name: `Details for Spark Connect operation ${operations[0]!.operationId}`,
    });
    expect(within(operationDetail).getByRole("link", { name: operations[0]!.jobIds![0]! })).toBeTruthy();
    expect(within(operationDetail).getByRole("link", { name: operations[0]!.sqlExecIds![0]! })).toBeTruthy();
    fireEvent.click(within(operationDetail).getByRole("button", { name: "Close details" }));
    expect(screen.queryByRole("region", { name: /Details for Spark Connect operation/ })).toBeNull();

    fireEvent.click(within(sessionTable).getByText("session-closed"));
    const sessionDetail = await screen.findByRole("region", { name: "Details for Spark Connect session session-closed" });
    expect(sessionDetail.textContent).toContain("puppyseal");
    fireEvent.click(within(sessionDetail).getByRole("button", { name: "Close details" }));

    fireEvent.click(within(operationTable).getByText("operation-sparse"));
    const sparseDetail = await screen.findByRole("region", { name: "Details for Spark Connect operation operation-sparse" });
    expect(sparseDetail.textContent).toContain("extra detail");
    expect(within(sparseDetail).getAllByText("None")).toHaveLength(2);
  });

  it("renders empty states and initial failures without a misleading empty state", async () => {
    renderConnect([], []);
    expect(await screen.findByText("No Spark Connect sessions")).toBeTruthy();
    expect(screen.getByText("No Spark Connect operations")).toBeTruthy();
    cleanup();

    renderConnect([], [], undefined, false);
    expect(await screen.findAllByText("The Spark source is unreachable")).toHaveLength(2);
    for (const retry of screen.getAllByRole("button", { name: "Retry now" })) fireEvent.click(retry);
    expect(screen.queryByText("No Spark Connect sessions")).toBeNull();
    expect(screen.queryByText("No Spark Connect operations")).toBeNull();
  });

  it("shows stale list banners and retries both lists", async () => {
    renderConnect([openSession], [operations[0]!], (client) => {
      markQueryError(client, sp.connectSessions(APP_ID, "static", null).queryKey, true);
      markQueryError(client, sp.connectOperations(APP_ID, "static", null).queryKey, true);
    });

    expect(await screen.findByText(/Could not refresh the Connect session list/)).toBeTruthy();
    expect(screen.getByText(/Could not refresh the Connect operation list/)).toBeTruthy();
    for (const retry of screen.getAllByRole("button", { name: "Retry now" })) fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole("table", { name: "Spark Connect sessions" })).toBeTruthy());
  });

  it("shows stale detail banners and retries the selected detail resources", async () => {
    renderConnect([openSession], [operations[0]!], (client) => {
      markQueryError(client, sp.connectSession(APP_ID, openSession.sessionId, openSession.userId, "static", null).queryKey, true);
      markQueryError(client, sp.connectOperation(APP_ID, operations[0]!.jobTag!, "static", null).queryKey, true);
    });

    const sessionTable = await screen.findByRole("table", { name: "Spark Connect sessions" });
    fireEvent.click(within(sessionTable).getByText(openSession.sessionId));
    expect(await screen.findByText(/Could not refresh the Connect session detail/)).toBeTruthy();

    const operationTable = screen.getByRole("table", { name: "Spark Connect operations" });
    fireEvent.click(within(operationTable).getByText(operations[0]!.operationId));
    expect(await screen.findByText(/Could not refresh the Connect operation detail/)).toBeTruthy();
    for (const retry of screen.getAllByRole("button", { name: "Retry now" }).slice(-2)) fireEvent.click(retry);
  });

  it("sorts both tables and changes their column visibility", async () => {
    renderConnect();
    const sessionTable = await screen.findByRole("table", { name: "Spark Connect sessions" });
    const operationTable = screen.getByRole("table", { name: "Spark Connect operations" });

    for (const header of within(sessionTable).getAllByRole("columnheader")) {
      if (header.hasAttribute("aria-sort")) fireEvent.click(header.querySelector("button")!);
    }
    for (const header of within(operationTable).getAllByRole("columnheader")) {
      if (header.hasAttribute("aria-sort")) fireEvent.click(header.querySelector("button")!);
    }

    fireEvent.click(
      within(screen.getByRole("group", { name: "Spark Connect sessions table controls" })).getByRole("button", {
        name: /Choose columns/,
      }),
    );
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "User" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Spark Connect operations table controls" })).getByRole("button", {
        name: /Choose columns/,
      }),
    );
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Statement" }));

    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:connect-export");
    const clickAnchor = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const sessionControls = screen.getByRole("group", { name: "Spark Connect sessions table controls" });
    fireEvent.click(within(sessionControls).getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /CSV/ }));
    const operationControls = screen.getByRole("group", { name: "Spark Connect operations table controls" });
    fireEvent.click(within(operationControls).getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /JSON/ }));
    await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(2));
    expect(clickAnchor).toHaveBeenCalledTimes(2);

    expect(screen.getByRole("table", { name: "Spark Connect sessions" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Spark Connect operations" })).toBeTruthy();
  });
});
