import { describe, expect, it, vi } from "vitest";

import { evaluateSonarMetrics, fetchSonarMetrics } from "../../scripts/check-sonar-quality.mjs";
import { fetchNewCodeIssues, formatIssue } from "../../../scripts/sonar-report.mjs";

const passing = {
  coverage: "100.0",
  line_coverage: "100.0",
  branch_coverage: "100.0",
  duplicated_lines: "0",
  duplicated_lines_density: "0.0",
};

describe("Sonar quality guard", () => {
  it("accepts full coverage and zero duplication", () => {
    expect(evaluateSonarMetrics(passing)).toEqual([]);
  });

  it("rejects incomplete coverage", () => {
    expect(evaluateSonarMetrics({ ...passing, coverage: "99.1" })).toContain("coverage must be 100.0 (got 99.1)");
    expect(evaluateSonarMetrics({ ...passing, branch_coverage: "97.2" })).toContain("branch_coverage must be 100.0 (got 97.2)");
  });

  it("rejects any duplicated lines", () => {
    expect(
      evaluateSonarMetrics({
        ...passing,
        duplicated_lines: "30",
        duplicated_lines_density: "0.2",
      }),
    ).toEqual(["duplicated_lines must be 0 (got 30)", "duplicated_lines_density must be 0 (got 0.2)"]);
  });

  it("rejects missing measures", () => {
    expect(evaluateSonarMetrics({})).toHaveLength(5);
  });
});

describe("Sonar API scope", () => {
  const response = {
    ok: true,
    json: async () => ({ component: { measures: [{ metric: "coverage", value: "100.0" }] } }),
  };
  const fetchedUrl = (fetcher: ReturnType<typeof vi.fn>) => {
    const url = fetcher.mock.calls[0]?.[0];
    if (!(url instanceof URL)) throw new Error("fetch was not called with a URL");
    return url;
  };

  it("queries the branch analysis instead of the main branch", async () => {
    const fetcher = vi.fn().mockResolvedValue(response);

    await fetchSonarMetrics({
      host: "https://sonarcloud.io",
      project: "anudeepd_burrow",
      branch: "fix/sonar",
      fetcher: fetcher as unknown as typeof fetch,
    });

    const url = fetchedUrl(fetcher);
    expect(url.searchParams.get("branch")).toBe("fix/sonar");
    expect(url.searchParams.has("pullRequest")).toBe(false);
  });

  it("queries the pull request analysis", async () => {
    const fetcher = vi.fn().mockResolvedValue(response);

    await fetchSonarMetrics({
      host: "https://sonarcloud.io",
      project: "anudeepd_burrow",
      pullRequest: "42",
      fetcher: fetcher as unknown as typeof fetch,
    });

    const url = fetchedUrl(fetcher);
    expect(url.searchParams.get("pullRequest")).toBe("42");
    expect(url.searchParams.has("branch")).toBe(false);
  });

  it("rejects an ambiguous branch and pull request scope", async () => {
    await expect(
      fetchSonarMetrics({
        host: "https://sonarcloud.io",
        project: "anudeepd_burrow",
        branch: "fix/sonar",
        pullRequest: "42",
        fetcher: vi.fn() as unknown as typeof fetch,
      }),
    ).rejects.toThrow("cannot contain both");
  });
});

describe("Sonar local report", () => {
  it("lists only new-code issues for the selected branch", async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        total: 1,
        issues: [{ component: "anudeepd_burrow:web/src/app.tsx", line: 12, message: "Simplify this." }],
      }),
    });

    const result = await fetchNewCodeIssues({
      host: "https://sonarcloud.io",
      project: "anudeepd_burrow",
      branch: "fix/sonar",
      fetcher: fetcher as unknown as typeof fetch,
    });

    const url = fetcher.mock.calls[0]?.[0];
    if (!(url instanceof URL)) throw new Error("fetch was not called with a URL");
    expect(url.searchParams.get("inNewCodePeriod")).toBe("true");
    expect(url.searchParams.get("branch")).toBe("fix/sonar");
    expect(result.total).toBe(1);
  });

  it("prints a repository-relative issue location", () => {
    expect(
      formatIssue(
        {
          severity: "MAJOR",
          rule: "typescript:S123",
          component: "anudeepd_burrow:web/src/app.tsx",
          line: 12,
          message: "Simplify this.",
        },
        "anudeepd_burrow",
      ),
    ).toBe("MAJOR    typescript:S123              web/src/app.tsx:12  Simplify this.");
  });
});
