import { afterEach, describe, expect, it, vi } from "vitest";
import { LineBuffer, type Match } from "./model";

const virtualizer = vi.hoisted(() => ({
  scrollToIndex: vi.fn(),
  measureElement: vi.fn(),
  items: null as { index: number; start: number; size: number; end: number }[] | null,
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (options: {
    count: number;
    estimateSize: () => number;
    getItemKey: (index: number) => string | number;
    measureElement?: (element: Element) => number;
  }) => {
    const size = options.estimateSize();
    const items = Array.from({ length: options.count }, (_, index) => {
      options.getItemKey(index);
      return { index, start: index * size, size, end: (index + 1) * size };
    });
    if (options.measureElement) {
      options.measureElement({ getBoundingClientRect: () => ({ height: 44 }) } as Element);
    }
    return {
      getVirtualItems: () => virtualizer.items ?? items,
      getTotalSize: () => options.count * options.estimateSize(),
      measureElement: virtualizer.measureElement,
      scrollToIndex: virtualizer.scrollToIndex,
    };
  },
}));

const { cleanup, fireEvent, render, screen } = await import("@testing-library/react");
const { LineViewer } = await import("./LineViewer");
const { parityStore } = await import("~/state/parity");
const { prefsStore, setPrefs } = await import("~/state/prefs");
const initialPrefs = prefsStore.get();

function makeBuffer(text: string): LineBuffer {
  const buffer = new LineBuffer();
  buffer.setWindow(text, 0);
  return buffer;
}

const base = {
  version: 0,
  matches: [] as Match[],
  activeMatch: 0,
  visibleIdx: null as number[] | null,
  jumpLine: null as { line: number; n: number } | null,
  search: { query: "", regex: false, caseSensitive: false },
  wrap: false,
  timestamp: "absolute" as const,
  follow: false,
  paused: false,
  parity: false,
};

afterEach(() => {
  cleanup();
  parityStore.setState(() => ({ enabled: true }));
  window.__BURROW_PARITY__ = true;
  setPrefs(initialPrefs);
  virtualizer.scrollToIndex.mockClear();
  virtualizer.measureElement.mockClear();
  virtualizer.items = null;
});

describe("LineViewer", () => {
  it("maps filtered matches and jump anchors, measures wrapped rows, and returns to the tail", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const buffer = makeBuffer("10:00:00.000 INFO ready\nstack frame\n10:00:01.000 WARN slow\n");
    const { container } = render(
      <LineViewer
        {...base}
        buffer={buffer}
        matches={[{ line: 2, start: 13, end: 17 }]}
        activeMatch={0}
        visibleIdx={[0, 2]}
        jumpLine={{ line: 1, n: 1 }}
        search={{ query: "WARN", regex: false, caseSensitive: false }}
        wrap
        timestamp="relative"
        follow
      />,
    );

    const log = screen.getByRole("log", { name: "Container log" });
    expect(container.querySelector(".whitespace-pre-wrap")).toBeTruthy();
    expect(screen.getByText("+1,000 ms")).toBeTruthy();
    expect(container.querySelector("mark")?.textContent).toBe("WARN");
    expect(virtualizer.measureElement).toHaveBeenCalled();

    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 200 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 150 },
    });
    fireEvent.scroll(log); // at the bottom: follow stays pinned
    Object.defineProperty(log, "scrollTop", { configurable: true, value: 0 });
    fireEvent.scroll(log); // a real upward scroll releases follow
    fireEvent.click(screen.getByRole("button", { name: "Jump to tail" }));
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(1, { align: "end" });
  });

  it("keeps the reader on the same line when wrap changes", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const buffer = makeBuffer("INFO one\nINFO two\n");
    const view = render(<LineViewer {...base} buffer={buffer} wrap={false} />);
    virtualizer.scrollToIndex.mockClear();
    view.rerender(<LineViewer {...base} buffer={buffer} wrap />);
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(1, { align: "end" });

    const log = screen.getByRole("log", { name: "Container log" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 200 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 0 },
    });
    fireEvent.scroll(log);
    virtualizer.scrollToIndex.mockClear();
    view.rerender(<LineViewer {...base} buffer={buffer} wrap={false} />);
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(0, { align: "start" });
    view.unmount();
  });

  it("does not pin to the tail when unwrap happens before the first scroll", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const buffer = makeBuffer("INFO one\nINFO two\nINFO three\nINFO four\nINFO five\nINFO six\n");
    const longer = makeBuffer(Array.from({ length: 12 }, (_, index) => `INFO ${index + 1}`).join("\n"));
    const view = render(<LineViewer {...base} buffer={buffer} wrap={false} />);
    const log = screen.getByRole("log", { name: "Container log" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 0 },
    });
    // The initial atBottom is true for follow. A count change re-runs the seed before any scroll event.
    view.rerender(<LineViewer {...base} buffer={longer} wrap={false} />);
    virtualizer.scrollToIndex.mockClear();
    view.rerender(<LineViewer {...base} buffer={longer} wrap />);
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(0, { align: "start" });
    view.unmount();
  });

  it("targets the first row actually visible, not the overscan start", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const buffer = makeBuffer("INFO one\nINFO two\nINFO three\nINFO four\nINFO five\nINFO six\n");
    const view = render(<LineViewer {...base} buffer={buffer} wrap={false} />);
    const log = screen.getByRole("log", { name: "Container log" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 300 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 45 },
    });
    // What TanStack returns for a viewport at 45px with overscan: index 0 and 1 are above the visible area.
    virtualizer.items = [
      { index: 0, start: 0, size: 20, end: 20 },
      { index: 1, start: 20, size: 20, end: 40 },
      { index: 2, start: 40, size: 20, end: 60 },
      { index: 3, start: 60, size: 20, end: 80 },
    ];
    fireEvent.scroll(log);
    virtualizer.scrollToIndex.mockClear();
    view.rerender(<LineViewer {...base} buffer={buffer} wrap />);
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(2, { align: "start" });
    view.unmount();
  });

  it("fades an empty log on wrap without choosing a scroll target", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    document.documentElement.removeAttribute("data-motion");
    const buffer = makeBuffer("");
    const view = render(<LineViewer {...base} buffer={buffer} wrap={false} />);
    virtualizer.scrollToIndex.mockClear();
    view.rerender(<LineViewer {...base} buffer={buffer} wrap />);
    expect(virtualizer.scrollToIndex).not.toHaveBeenCalled();
    view.unmount();
  });

  it("pins to the last row while following and at the bottom", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    render(<LineViewer {...base} buffer={makeBuffer("INFO one\nINFO two\n")} follow />);
    expect(virtualizer.scrollToIndex).toHaveBeenCalledWith(1, { align: "end" });
  });

  it("stays pinned when measured rows grow the content without a user scroll", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    render(<LineViewer {...base} buffer={makeBuffer("INFO one\nINFO two\n")} follow />);
    const log = screen.getByRole("log", { name: "Container log" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 200 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 150 },
    });
    fireEvent.scroll(log); // at the bottom, following

    // A wrapped row measured taller grows the content without moving the scroll position.
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 260 });
    fireEvent.scroll(log);
    expect(screen.queryByRole("button", { name: "Jump to tail" })).toBeNull();

    // A real upward scroll still releases follow.
    Object.defineProperty(log, "scrollTop", { configurable: true, value: 100 });
    fireEvent.scroll(log);
    expect(screen.getByRole("button", { name: "Jump to tail" })).toBeTruthy();
  });

  it("renders a zone-less Hadoop stamp as logged locally and converts it in UTC", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const line = "26/10/03 13:21:12 INFO hadoop\n";
    const localEpoch = new Date(2026, 9, 3, 13, 21, 12).getTime();

    setPrefs({ tz: "local" });
    const local = render(<LineViewer {...base} buffer={makeBuffer(line)} timestamp="absolute" />);
    let row = local.container.querySelector<HTMLElement>("[data-line]");
    expect(row?.children[1]?.textContent).toBe("13:21:12.000");
    local.unmount();

    setPrefs({ tz: "utc" });
    const utc = render(<LineViewer {...base} buffer={makeBuffer(line)} timestamp="absolute" />);
    row = utc.container.querySelector<HTMLElement>("[data-line]");
    expect(row?.children[1]?.textContent).toBe(`${new Date(localEpoch).toISOString().slice(11, 19)}.000`);
  });

  it("renders unstamped stack lines, absolute timestamps, and active and inactive search hits", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const buffer = makeBuffer("2026-11-02T12:00:00.000Z INFO startup\nstack frame\nERROR task failed\n10:00:00.000 INFO clock only\n");
    const { container } = render(
      <LineViewer
        {...base}
        buffer={buffer}
        matches={[
          { line: 2, start: 6, end: 10 },
          { line: 2, start: 11, end: 15 },
        ]}
        activeMatch={0}
        search={{ query: "task|fail", regex: true, caseSensitive: false }}
        timestamp="absolute"
      />,
    );

    const rows = [...container.querySelectorAll<HTMLElement>("[data-line]")];
    expect(rows).toHaveLength(4);
    expect(rows[0]?.children[1]?.textContent).not.toBe("");
    expect(rows[1]?.textContent).toContain("stack frame");
    expect(rows[3]?.children[1]?.textContent).toBe("10:00:00.000");
    expect(container.querySelectorAll("mark")).toHaveLength(2);
    expect(container.querySelectorAll('mark[data-active="true"]')).toHaveLength(1);
    expect(container.querySelectorAll('mark[data-active="false"]')).toHaveLength(0);
  });

  it("handles empty filtered results, scrolling back to bottom, and a no-op tail jump", () => {
    parityStore.setState(() => ({ enabled: false }));
    window.__BURROW_PARITY__ = false;
    const { container } = render(
      <LineViewer
        {...base}
        buffer={makeBuffer("")}
        matches={[{ line: 0, start: 0, end: 1 }]}
        visibleIdx={[]}
        jumpLine={{ line: 0, n: 1 }}
        follow
      />,
    );
    const log = screen.getByRole("log", { name: "Container log" });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 100 },
      clientHeight: { configurable: true, value: 50 },
      scrollTop: { configurable: true, value: 0 },
    });
    fireEvent.scroll(log);
    fireEvent.click(screen.getByRole("button", { name: "Jump to tail" }));
    expect(virtualizer.scrollToIndex).not.toHaveBeenCalled();

    Object.defineProperty(log, "scrollTop", { configurable: true, value: 50 });
    fireEvent.scroll(log);
    fireEvent.scroll(log);
    expect(container.querySelector("[data-line]")).toBeNull();
  });
});
