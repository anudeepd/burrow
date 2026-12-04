import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/api/client")>();
  return { ...actual, apiGet: vi.fn().mockRejectedValue(new Error("offline")) };
});

const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } = await import("@tanstack/react-router");
const { attemptValue, SparkShell } = await import("./SparkShell");
const { apiGet, ApiError } = await import("~/api/client");
const { parityStore } = await import("~/state/parity");
const { prefsStore, setPrefs } = await import("~/state/prefs");
const { sp } = await import("../data/queries");
const { sparkSearch } = await import("../data/search");

const APP_ID = "application_1791010984040_0033";
const application = {
  id: APP_ID,
  name: "word count stream",
  attempts: [
    {
      attemptId: "1",
      startTime: "2026-10-03T07:13:47.313GMT",
      endTime: "1969-12-31T23:59:59.999GMT",
      lastUpdated: "2026-10-03T07:13:47.313GMT",
      sparkUser: "alice",
      appSparkVersion: "3.5.9",
    },
    {
      attemptId: "2",
      startTime: "2026-10-04T08:00:00.000GMT",
      endTime: "1969-12-31T23:59:59.999GMT",
      lastUpdated: "2026-10-04T08:00:00.000GMT",
      sparkUser: "bob",
      appSparkVersion: "4.0.0",
    },
  ],
};

function renderShell(
  search = "",
  mode: "live-proxy" | "history" | "none" = "live-proxy",
  configure?: (client: InstanceType<typeof QueryClient>) => void,
  validate: (search: Record<string, unknown>) => Record<string, unknown> = sparkSearch,
) {
  const root = createRootRoute();
  const app = createRoute({ getParentRoute: () => root, path: "/apps/$appId" });
  const spark = createRoute({ getParentRoute: () => app, path: "spark" });
  const page = (path: string) =>
    createRoute({
      getParentRoute: () => spark,
      path,
      validateSearch: validate,
      component: () => (
        <SparkShell appId={APP_ID}>
          <p>Page content</p>
        </SparkShell>
      ),
    });
  const pages = ["jobs", "stages", "executors", "storage", "environment", "sql", "connect", "streaming", "timeline"].map(page);
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([spark.addChildren(pages)])]),
    history: createMemoryHistory({ initialEntries: [`/apps/${APP_ID}/spark/jobs${search}`] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnMount: false } } });
  client.setQueryData(sp.source(APP_ID, new URLSearchParams(search).get("attempt")).queryKey, {
    mode,
    ...(mode === "none" ? {} : { baseUrl: mode === "history" ? "http://history:18080" : "http://driver:4040" }),
    sparkAppId: mode === "history" ? APP_ID : "local-1791011628127",
    available: mode !== "none",
    attempt: "2",
  });
  client.setQueryData(sp.application(APP_ID, mode === "history" ? "static" : "live").queryKey, application);
  configure?.(client);
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, client };
}

afterEach(() => {
  cleanup();
  vi.mocked(apiGet).mockReset().mockRejectedValue(new Error("offline"));
  parityStore.setState(() => ({ enabled: false }));
  prefsStore.setState(() => ({ ...prefsStore.get(), livePaused: false }));
});

describe("SparkShell", () => {
  it("uses the attempt index when Spark does not supply an attempt id", () => {
    expect(attemptValue({} as never, 0)).toBe("0");
    expect(attemptValue({ attemptId: "7" } as never, 1)).toBe("7");
  });

  it("normalizes numeric attempt search values to strings", async () => {
    const view = renderShell("", "live-proxy", undefined, (search) => ({ ...sparkSearch(search), attempt: 2 }));
    expect(await screen.findByRole("heading", { name: "word count stream" })).toBeTruthy();
    expect(view.container.textContent).toContain("4.0.0");
  });

  it("shows resolved application/source details, selects the resolved attempt, and builds page navigation", async () => {
    const view = renderShell();

    expect(await screen.findByRole("heading", { name: "word count stream" })).toBeTruthy();
    expect(screen.getByText("Live driver web proxy")).toBeTruthy();
    expect(screen.getByText("http://driver:4040")).toBeTruthy();
    expect(view.container.textContent).toContain("4.0.0");
    expect(view.container.textContent).toContain("bob");
    expect(screen.getByText("Page content")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Spark pages" }).querySelectorAll("a")).toHaveLength(8);
    expect(screen.getByRole("link", { name: "Jobs" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Live")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Jobs" }));
    expect(screen.getByRole("link", { name: "Jobs" }).getAttribute("aria-current")).toBe("page");
  });

  it("uses history data and falls back to the source attempt for an invalid link", async () => {
    renderShell("?attempt=invalid", "history");
    expect(await screen.findByRole("heading", { name: "word count stream" })).toBeTruthy();
    expect(screen.getByText("Spark History Server")).toBeTruthy();
    expect(screen.getByText("History")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Application attempt" }).textContent).toContain("Attempt 2");
  });

  it("builds each page prefetch key and follows tabs whose data is already cached", async () => {
    const { client } = renderShell();
    await screen.findByRole("heading", { name: "word count stream" });
    const cached = [
      sp.jobs(APP_ID, { kind: "live", attempt: null }),
      sp.stages(APP_ID, { kind: "live", attempt: null }),
      sp.executors(APP_ID, "live", null),
      sp.rdds(APP_ID, "live", null),
      sp.environment(APP_ID, null),
      sp.sql(APP_ID, { kind: "live", attempt: null }),
      sp.streamingStatistics(APP_ID, "live", null),
      sp.allExecutors(APP_ID, "static", null),
    ];
    for (const query of cached) client.setQueryData(query.queryKey, []);

    for (const label of ["Stages", "Executors", "Storage", "Environment", "SQL", "Streaming", "Timeline", "Jobs"]) {
      fireEvent.click(screen.getByRole("link", { name: label }));
      await waitFor(() => expect(screen.getByRole("link", { name: label }).getAttribute("aria-current")).toBe("page"));
    }
  });

  it("adds the Connect page and prefetches both 4.3 REST resources", async () => {
    const { client } = renderShell("", "live-proxy", (queryClient) => {
      queryClient.setQueryData(sp.application(APP_ID, "live").queryKey, {
        ...application,
        attempts: [{ attemptId: "1", appSparkVersion: "4.3.0" }],
      });
    });
    await screen.findByRole("heading", { name: "word count stream" });
    const nav = screen.getByRole("navigation", { name: "Spark pages" });
    expect(nav.querySelectorAll("a")).toHaveLength(9);
    expect(screen.getByRole("link", { name: "Connect" })).toBeTruthy();

    const sessions = sp.connectSessions(APP_ID, "live", null);
    const operations = sp.connectOperations(APP_ID, "live", null);
    client.setQueryData(sessions.queryKey, []);
    client.setQueryData(operations.queryKey, []);
    fireEvent.click(screen.getByRole("link", { name: "Connect" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Connect" }).getAttribute("aria-current")).toBe("page"));
  });

  it("fetches both Connect resources when the Connect tab has no cached data", async () => {
    const { client } = renderShell("", "live-proxy", (queryClient) => {
      queryClient.setQueryData(sp.application(APP_ID, "live").queryKey, {
        ...application,
        attempts: [{ attemptId: "1", appSparkVersion: "4.3.0" }],
      });
    });
    await screen.findByRole("heading", { name: "word count stream" });
    const prefetch = vi.spyOn(client, "prefetchQuery");
    fireEvent.click(screen.getByRole("link", { name: "Connect" }));

    await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2));
    expect(prefetch.mock.calls.map(([options]) => options.queryKey)).toEqual(
      expect.arrayContaining([sp.connectSessions(APP_ID, "live", null).queryKey, sp.connectOperations(APP_ID, "live", null).queryKey]),
    );
  });

  it("ignores a click already handled by the browser", async () => {
    const { client, router } = renderShell();
    await screen.findByRole("heading", { name: "word count stream" });
    const prefetch = vi.spyOn(client, "prefetchQuery");
    const link = screen.getByRole("link", { name: "Stages" });
    const nav = screen.getByRole("navigation", { name: "Spark pages" });
    const preventClick = (event: Event) => event.preventDefault();
    nav.addEventListener("click", preventClick, true);
    fireEvent.click(link);
    nav.removeEventListener("click", preventClick, true);
    for (const init of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      fireEvent.click(link, init);
    }

    expect(prefetch).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toContain("/spark/jobs");
  });

  it("reveals the active navigation tab at either edge", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    renderShell();
    await screen.findByRole("heading", { name: "word count stream" });
    const nav = screen.getByRole("navigation", { name: "Spark pages" });
    const activeTab = screen.getByRole("link", { name: "Jobs" });
    Object.defineProperty(nav, "clientWidth", { configurable: true, value: 100 });
    Object.defineProperty(nav, "scrollLeft", { configurable: true, writable: true, value: 30 });
    vi.spyOn(nav, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 40));
    const tabBounds = vi.spyOn(activeTab, "getBoundingClientRect");
    const reveal = frames.at(-1)!;

    vi.spyOn(nav, "querySelector").mockReturnValue(null);
    act(() => reveal(0));
    vi.mocked(nav.querySelector).mockRestore();

    tabBounds.mockReturnValue(new DOMRect(-20, 0, 40, 40));
    act(() => reveal(0));
    expect(nav.scrollLeft).toBe(10);

    Object.defineProperty(nav, "scrollLeft", { configurable: true, writable: true, value: 0 });
    tabBounds.mockReturnValue(new DOMRect(90, 0, 50, 40));
    act(() => reveal(0));
    expect(nav.scrollLeft).toBe(40);
  });

  it("shows an unavailable source without a URL and selects an explicit valid attempt", async () => {
    const { container } = renderShell("?attempt=1", "none");
    expect(await screen.findByRole("heading", { name: "word count stream" })).toBeTruthy();
    expect(screen.getByText("No source")).toBeTruthy();
    expect(screen.queryByText("http://driver:4040")).toBeNull();
    expect(container.textContent).toContain("3.5.9");
    expect(container.textContent).toContain("alice");
  });

  it("explains missing Spark routes, honors source availability, and reflects paused parity modes", async () => {
    vi.mocked(apiGet).mockRejectedValueOnce(new ApiError("unknown API group '/api/spark'", "http", 404, "not_found"));
    renderShell("", "live-proxy", (client) => {
      client.removeQueries({ queryKey: sp.source(APP_ID, null).queryKey });
    });
    expect(await screen.findByText("No Spark routes in this backend build")).toBeTruthy();
    expect(screen.getByText("History")).toBeTruthy();
    cleanup();

    renderShell("", "none", (client) => {
      client.setQueryData(sp.source(APP_ID, null).queryKey, {
        mode: "none",
        sparkAppId: APP_ID,
        available: true,
      });
    });
    expect(await screen.findByText("No source")).toBeTruthy();
    cleanup();

    setPrefs({ livePaused: true });
    renderShell();
    expect(await screen.findByText("Live paused")).toBeTruthy();
    cleanup();

    parityStore.setState(() => ({ enabled: true }));
    renderShell();
    expect(await screen.findByText("Parity snapshot")).toBeTruthy();
  });

  it("shows the application placeholders while either query is unresolved", async () => {
    const waitingApp = renderShell("", "live-proxy", (client) => {
      client.removeQueries({ queryKey: sp.application(APP_ID, "live").queryKey });
    });
    expect(await screen.findByText("Spark application")).toBeTruthy();
    expect(waitingApp.container.textContent).toContain(APP_ID);
    waitingApp.unmount();
    cleanup();

    vi.mocked(apiGet).mockImplementation(() => new Promise(() => undefined) as never);
    renderShell("", "live-proxy", (client) => {
      client.removeQueries({ queryKey: sp.source(APP_ID, null).queryKey });
      client.removeQueries({ queryKey: sp.application(APP_ID, "live").queryKey });
    });
    expect(await screen.findByText("Loading Spark application…")).toBeTruthy();
  });

  it("shows an application error when the application query has no loaded data", async () => {
    vi.mocked(apiGet).mockRejectedValueOnce("permission denied");
    renderShell("", "live-proxy", (client) => {
      client.removeQueries({ queryKey: sp.application(APP_ID, "live").queryKey });
    });
    expect(await screen.findByRole("heading", { name: "Could not load Spark application details" })).toBeTruthy();
    expect(screen.getByText("permission denied")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Application attempt" })).toBeNull();
  });

  it("prefetches missing page data, shows the pending tab, and navigates after a failed prefetch settles", async () => {
    const { router } = renderShell();
    await screen.findByRole("heading", { name: "word count stream" });
    for (const label of ["Stages", "Executors", "Storage", "Environment", "SQL", "Streaming", "Timeline", "Jobs"]) {
      fireEvent.click(screen.getByRole("link", { name: label }));
      await waitFor(() => expect(screen.getByRole("link", { name: label }).getAttribute("aria-current")).toBe("page"));
    }
    expect(router.state.location.pathname).toContain("/spark/jobs");
  });

  it("drops an older prefetch navigation after the user chooses another page", async () => {
    const { client, router } = renderShell();
    await screen.findByRole("heading", { name: "word count stream" });
    const completions: Array<() => void> = [];
    vi.spyOn(client, "prefetchQuery").mockImplementation(() => new Promise<void>((resolve) => completions.push(resolve)) as never);

    fireEvent.click(screen.getByRole("link", { name: "Stages" }));
    await waitFor(() => expect(completions).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("link", { name: "Stages" }).querySelector('[aria-hidden="true"]')).toBeTruthy());
    fireEvent.click(screen.getByRole("link", { name: "Executors" }));
    await waitFor(() => expect(completions).toHaveLength(2));

    await act(async () => {
      completions[0]?.();
      await Promise.resolve();
    });
    expect(router.state.location.pathname).toContain("/spark/jobs");

    await act(async () => {
      completions[1]?.();
      await Promise.resolve();
    });
    await waitFor(() => expect(router.state.location.pathname).toContain("/spark/executors"));
  });

  it("selects another attempt and retries failed source and application refreshes", async () => {
    const { client, router } = renderShell("", "live-proxy", (client) => {
      const sourceQuery = client.getQueryCache().find({ queryKey: sp.source(APP_ID, null).queryKey })!;
      sourceQuery.setState({ ...sourceQuery.state, status: "error", error: new Error("source refresh failed") });
      const appQuery = client.getQueryCache().find({ queryKey: sp.application(APP_ID, "live").queryKey })!;
      appQuery.setState({ ...appQuery.state, status: "error", error: new Error("application refresh failed") });
    });

    expect(await screen.findByText("Spark source check failed")).toBeTruthy();
    expect(screen.getByText("Spark application refresh failed; showing the last loaded details")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));

    const attempt = screen.getByRole("combobox", { name: "Application attempt" });
    fireEvent.click(attempt);
    const firstAttempt = await screen.findByRole("option", { name: /Attempt 1 ·/ });
    fireEvent.pointerDown(firstAttempt, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(firstAttempt, { button: 0, pointerType: "mouse" });
    fireEvent.click(firstAttempt);
    await waitFor(() => expect(router.state.location.search.attempt).toBe(1));
    expect(client.getQueryData(sp.application(APP_ID, "live").queryKey)).toBeTruthy();

    fireEvent.click(screen.getByRole("combobox", { name: "Application attempt" }));
    const defaultAttempt = await screen.findByRole("option", { name: "Default attempt" });
    fireEvent.pointerDown(defaultAttempt, { button: 0, pointerType: "mouse" });
    fireEvent.pointerUp(defaultAttempt, { button: 0, pointerType: "mouse" });
    fireEvent.click(defaultAttempt);
    await waitFor(() => expect(router.state.location.search.attempt).toBeUndefined());
  });

  it("shows the resolving source placeholder when source data is null", async () => {
    renderShell("", "live-proxy", (client) => {
      client.setQueryData(sp.source(APP_ID, null).queryKey, null as never);
    });
    expect(await screen.findByRole("status", { name: "Resolving the Spark REST source" })).toBeTruthy();
  });
});

describe("Spark source fallback", () => {
  it("shows the resolved base URL when the Spark source is unavailable", async () => {
    renderShell("?attempt=2", "none", (client) => {
      client.setQueryData(sp.source(APP_ID, "2").queryKey, {
        mode: "none",
        baseUrl: "http://history:18080",
        sparkAppId: null,
        attempt: null,
        available: false,
        reason: "source down",
        hint: "check the source",
      });
    });
    expect(await screen.findByText("No source")).toBeTruthy();
    expect(screen.getByText("http://history:18080")).toBeTruthy();
  });
});
