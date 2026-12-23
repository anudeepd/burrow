import { afterEach, beforeEach, vi } from "vitest";

/**
 * Global test setup (Bun test, using Bun's built-in Vitest-compatible module).
 *
 * Strict schemas are ON for tests (docs/contracts/api.md §1, PLAN §8 P1): a fixture or mock response with a key the
 * schema does not list throws instead of being silently preserved.
 */
(globalThis as { __BURROW_STRICT_SCHEMAS__?: boolean }).__BURROW_STRICT_SCHEMAS__ = true;
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true, writable: true });

// DOM gaps that app code touches. Kept minimal: only APIs a component actually calls during a unit test.
if (typeof globalThis.IntersectionObserver === "undefined") {
  class NoopIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "";
    readonly scrollMargin = "";
    readonly thresholds: readonly number[] = [];
    disconnect(): void {}
    observe(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
    unobserve(): void {}
  }
  globalThis.IntersectionObserver = NoopIntersectionObserver as unknown as typeof IntersectionObserver;
}

if (typeof globalThis.ResizeObserver === "undefined") {
  class NoopResizeObserver implements ResizeObserver {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  }
  globalThis.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;
}

if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// The DOM emulator has no meaningful page-scroll model; keep calls deterministic.
if (typeof window !== "undefined") {
  window.scrollTo = () => {};
}
function disableNativeEventSource() {
  Object.defineProperty(globalThis, "EventSource", {
    configurable: true,
    value: undefined,
    writable: true,
  });
  if (typeof window !== "undefined") {
    Object.defineProperty(window, "EventSource", {
      configurable: true,
      value: undefined,
      writable: true,
    });
  }
}

function isolateNetwork() {
  disableNativeEventSource();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`Unexpected fetch in test: ${String(input)}`);
    }),
  );
}

disableNativeEventSource();
beforeEach(isolateNetwork);
afterEach(isolateNetwork);
afterEach(async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await promise;
});
