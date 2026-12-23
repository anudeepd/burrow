import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/**
 * Coverage-only Vitest config (`bun run test:coverage`). Unit tests run with `bun run test` through Bun test.
 *
 * - Bun 1.5's coverage reporter emits line and function data only, while the Sonar quality gate requires 100% branch coverage.
 * - schemas run in STRICT mode via `test.setup.ts`, so a test fixture with an unknown key fails loudly — that is the
 *   P1 "no key left behind" gate in miniature.
 * - e2e specs (`e2e/**`) are Playwright's; vitest must not pick them up.
 */
export default defineConfig({
  plugins: [viteReact()],
  resolve: { tsconfigPaths: true },
  test: {
    environment: "happy-dom",
    pool: "threads",
    maxWorkers: 2,
    testTimeout: 10_000,
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**", "dist/**", "dev/**"],
    setupFiles: ["./test.setup.ts"],
    restoreMocks: true,
    reporters: ["default"],
    coverage: {
      provider: "istanbul",
      reporter: ["lcov", "text"],
      reportsDirectory: "coverage",
      include: ["src/**/*.{ts,tsx}", "public/theme-init.js"],
      exclude: ["src/**/*.{test,spec}.{ts,tsx}", "src/**/__tests__/**", "src/**/*.d.ts", "src/**/*.gen.ts"],
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
        perFile: true,
      },
    },
  },
});
