#!/usr/bin/env node

import { pathToFileURL } from "node:url";

import { applySonarScope } from "../web/scripts/check-sonar-quality.mjs";

const DEFAULT_HOST = "https://sonarcloud.io";
const DEFAULT_PROJECT = "anudeepd_burrow";
const PAGE_SIZE = 500;

function scopeLabel({ branch, pullRequest }) {
  if (pullRequest) return `pull request #${pullRequest}`;
  if (branch) return `branch ${branch}`;
  return "main branch";
}

function authHeaders(token) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchJson(url, { token, fetcher }) {
  const response = await fetcher(url, { headers: authHeaders(token) });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const error = new Error(`Sonar request failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * @param {{host: string, project: string, token?: string, branch?: string, pullRequest?: string, fetcher?: typeof fetch}} options
 */
export async function fetchSonarQualityGate({ host, project, token, branch, pullRequest, fetcher = fetch }) {
  const url = new URL("/api/qualitygates/project_status", host);
  url.searchParams.set("projectKey", project);
  applySonarScope(url, { branch, pullRequest });
  const payload = await fetchJson(url, { token, fetcher });
  return payload.projectStatus;
}

/**
 * @param {{host: string, project: string, token?: string, branch?: string, pullRequest?: string, fetcher?: typeof fetch}} options
 */
export async function fetchNewCodeIssues({ host, project, token, branch, pullRequest, fetcher = fetch }) {
  const issues = [];
  let page = 1;
  let total = 0;

  do {
    const url = new URL("/api/issues/search", host);
    url.searchParams.set("componentKeys", project);
    url.searchParams.set("resolved", "false");
    url.searchParams.set("inNewCodePeriod", "true");
    url.searchParams.set("ps", String(PAGE_SIZE));
    url.searchParams.set("p", String(page));
    applySonarScope(url, { branch, pullRequest });

    const payload = await fetchJson(url, { token, fetcher });
    issues.push(...(payload.issues ?? []));
    total = Number(payload.total ?? issues.length);
    page += 1;
  } while (issues.length < total && page <= 20);

  return { issues, total };
}

export function formatIssue(issue, project) {
  const rawComponent = String(issue.component ?? "");
  const component = rawComponent.startsWith(`${project}:`) ? rawComponent.slice(project.length + 1) : rawComponent;
  const location = issue.line ? `${component}:${issue.line}` : component;
  const severity = String(issue.severity ?? "UNKNOWN").padEnd(8);
  const rule = String(issue.rule ?? "unknown-rule").padEnd(28);
  return `${severity} ${rule} ${location}  ${issue.message ?? ""}`;
}

function dashboardUrl({ host, project, branch, pullRequest }) {
  const url = new URL("/dashboard", host);
  url.searchParams.set("id", project);
  if (pullRequest) url.searchParams.set("pullRequest", pullRequest);
  else if (branch) url.searchParams.set("branch", branch);
  return url.toString();
}

async function waitForQualityGate(options, waitSeconds) {
  const deadline = Date.now() + waitSeconds * 1000;
  let lastError;

  for (;;) {
    try {
      const gate = await fetchSonarQualityGate(options);
      if (gate?.status && gate.status !== "NONE") return gate;
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      lastError = error;
    }

    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  if (lastError) throw lastError;
  throw new Error(`quality gate was not computed within ${waitSeconds}s`);
}

export async function main() {
  const options = {
    host: process.env.SONAR_HOST_URL || DEFAULT_HOST,
    project: process.env.SONAR_PROJECT_KEY || DEFAULT_PROJECT,
    token: process.env.SONAR_TOKEN || undefined,
    branch: process.env.SONAR_BRANCH || undefined,
    pullRequest: process.env.SONAR_PULL_REQUEST || undefined,
  };
  const waitSeconds = Number(process.env.SONAR_WAIT_SECONDS || "120");
  const gate = await waitForQualityGate(options, Number.isFinite(waitSeconds) ? waitSeconds : 120);
  const { issues, total } = await fetchNewCodeIssues(options);

  console.log(`SonarCloud ${scopeLabel(options)}`);
  console.log(`Quality gate: ${gate.status}`);
  for (const condition of gate.conditions ?? []) {
    if (condition.status !== "OK") {
      console.error(
        `  ${condition.status} ${condition.metricKey}: ${condition.actualValue} ` +
          `(threshold ${condition.comparator} ${condition.errorThreshold})`,
      );
    }
  }

  console.log(`Open new-code issues: ${total}`);
  for (const issue of issues) console.log(`  ${formatIssue(issue, options.project)}`);
  console.log(`Dashboard: ${dashboardUrl(options)}`);

  if (gate.status !== "OK" || total > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Sonar report failed: ${error.message}`);
    process.exitCode = 1;
  });
}
