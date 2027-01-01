export type SCMType = 'github' | 'gitlab' | 'local';
export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled';
export type ManualStatus = 'pending' | 'pass' | 'fail' | 'blocked';

export interface Project {
  id: string;
  name: string;
  description: string;
  scm_type: SCMType;
  repo_url: string;
  scm_base_url?: string;
  default_branch: string;
  exclude_branches?: string[];
  scm_credential_ref?: string;
  feishu_webhook_url?: string;
  created_at: string;
}

export interface Environment {
  id: string;
  project_id: string;
  name: string;
  base_url: string;
  variables: Record<string, string>;
}

export interface ManualStep {
  action: string;
  expected: string;
}

export interface TestCase {
  id: string;
  project_id: string;
  module_path: string;
  title: string;
  kind: 'manual' | 'automated';
  source_path?: string;
  suite_id?: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  tags: string[];
  steps?: ManualStep[];
}

export interface TestPlan {
  id: string;
  project_id: string;
  name: string;
  description: string;
  git_ref: string;
  pr_number?: number;
  status: string;
  created_at: string;
}

export interface PlanItem {
  id: string;
  plan_id: string;
  case_id: string;
  case_title?: string;
  module_path?: string;
  kind?: string;
  source_path?: string;
  priority?: string;
  steps?: ManualStep[];
  manual_status: ManualStatus;
  assignee: string;
  notes: string;
  defects?: DefectLink[];
}

export interface PublishPlanResponse {
  plan: TestPlan;
  verdict: string;
  summary: {
    total: number;
    pass: number;
    fail: number;
    blocked: number;
    pending: number;
  };
  pr_comment_posted: boolean;
  pr_comment_error?: string;
  feishu_sent: boolean;
  feishu_error?: string;
  markdown: string;
}

export interface PerfMetrics {
  p50_ms: number;
  p90_ms: number;
  p95_ms: number;
  p99_ms: number;
  avg_ms: number;
  rps: number;
  error_rate: number;
  total_requests: number;
  thresholds_passed: boolean;
}

export interface BaselineDiff {
  baseline_run_id: string;
  baseline_tag?: string;
  p95_delta_pct: number;
  rps_delta_pct: number;
  error_rate_delta: number;
  regressed: boolean;
  reason?: string;
}

export interface RunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  pass_rate: number;
  duration_ms: number;
  perf?: PerfMetrics;
  baseline_diff?: BaselineDiff;
}

export interface TestRun {
  id: string;
  project_id: string;
  plan_id?: string;
  environment_id?: string;
  suite_id: string;
  runner_type: string;
  trigger_source: string;
  git_ref: string;
  commit_sha?: string;
  pr_number?: number;
  target_base_url: string;
  status: RunStatus;
  summary: RunSummary;
  logs?: string;
  started_at?: string;
  finished_at?: string;
  created_at: string;
}

export interface AssertionResult {
  expression: string;
  expected?: string;
  actual?: string;
  passed: boolean;
  message?: string;
}

export interface HTTPSnapshot {
  method: string;
  url: string;
  request_headers?: Record<string, string>;
  request_body?: string;
  status_code: number;
  response_headers?: Record<string, string>;
  response_body?: string;
  curl_command?: string;
}

export interface DefectLink {
  id: string;
  result_id?: string;
  plan_item_id?: string;
  scm_type: SCMType;
  issue_number: string;
  issue_url: string;
  issue_state: string;
}

export interface RunResult {
  id: string;
  run_id: string;
  case_key: string;
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  duration_ms: number;
  detail: {
    error_message?: string;
    assertions?: AssertionResult[];
    http?: HTTPSnapshot;
    raw_output?: string;
  };
  defects?: DefectLink[];
}

export interface DashboardStats {
  project_count: number;
  test_case_count: number;
  test_plan_count: number;
  total_runs: number;
  recent_pass_rate: number;
  active_runs: number;
  recent_runs: TestRun[];
  recent_defects_count: number;
}

export interface Schedule {
  id: string;
  project_id: string;
  environment_id?: string;
  name: string;
  suite_id: string;
  git_ref: string;
  interval_mins: number;
  enabled: boolean;
  last_run_at?: string;
  next_run_at: string;
}

export interface PerfBaseline {
  id: string;
  project_id: string;
  suite_id: string;
  run_id: string;
  git_tag: string;
  metrics: PerfMetrics;
  created_at: string;
}

export interface SCMProviderStatus {
  configured: boolean;
  connected: boolean;
  username?: string;
  base_url?: string;
  error?: string;
}

export interface SCMStatusResponse {
  github: SCMProviderStatus;
  gitlab: SCMProviderStatus;
}

export interface SCMRepoSummary {
  scm_type: SCMType;
  name: string;
  full_name: string;
  description?: string;
  repo_url: string;
  scm_base_url?: string;
  default_branch: string;
  private: boolean;
}

export interface BranchInfo {
  name: string;
  commit_sha?: string;
  protected?: boolean;
}

export interface PullRequestInfo {
  number: number;
  title: string;
  branch: string;
  commit_sha?: string;
  url?: string;
  author?: string;
}

export interface ProjectRefs {
  default_branch: string;
  branches: BranchInfo[];
  pull_requests: PullRequestInfo[];
}
