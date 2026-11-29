export type SonarIssue = {
  key?: string;
  component?: string;
  line?: number;
  message?: string;
  rule?: string;
  severity?: string;
};

export type SonarCondition = {
  status: string;
  metricKey: string;
  comparator: string;
  actualValue: string;
  errorThreshold: string;
};

export type SonarQualityGate = {
  status: string;
  conditions?: SonarCondition[];
};

export function fetchSonarQualityGate(options: {
  host: string;
  project: string;
  token?: string;
  branch?: string;
  pullRequest?: string;
  fetcher?: typeof fetch;
}): Promise<SonarQualityGate>;

export function fetchNewCodeIssues(options: {
  host: string;
  project: string;
  token?: string;
  branch?: string;
  pullRequest?: string;
  fetcher?: typeof fetch;
}): Promise<{ issues: SonarIssue[]; total: number }>;

export function formatIssue(issue: SonarIssue, project: string): string;

export function main(): Promise<void>;
