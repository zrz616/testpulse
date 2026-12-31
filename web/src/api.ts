import type {
  DashboardStats,
  DefectLink,
  Environment,
  ManualStatus,
  PlanItem,
  Project,
  PublishPlanResponse,
  RunResult,
  TestCase,
  TestPlan,
  TestRun,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed.error) msg = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(msg || `HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  getDashboard: () => request<DashboardStats>('/api/v1/dashboard'),

  listProjects: () => request<Project[]>('/api/v1/projects'),
  createProject: (body: Partial<Project>) =>
    request<Project>('/api/v1/projects', { method: 'POST', body: JSON.stringify(body) }),
  deleteProject: (id: string) =>
    request<void>(`/api/v1/projects/${id}`, { method: 'DELETE' }),
  syncManifest: (projectId: string, ref = '') =>
    request<{ manifest: unknown; synced_cases: number }>(
      `/api/v1/projects/${projectId}/sync${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`,
      { method: 'POST' },
    ),

  listEnvironments: (projectId: string) =>
    request<Environment[]>(`/api/v1/projects/${projectId}/environments`),
  createEnvironment: (projectId: string, body: Partial<Environment>) =>
    request<Environment>(`/api/v1/projects/${projectId}/environments`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listCases: (projectId: string) =>
    request<TestCase[]>(`/api/v1/projects/${projectId}/cases`),
  createCase: (projectId: string, body: Partial<TestCase>) =>
    request<TestCase>(`/api/v1/projects/${projectId}/cases`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listPlans: (projectId: string) =>
    request<TestPlan[]>(`/api/v1/projects/${projectId}/plans`),
  createPlan: (
    projectId: string,
    body: {
      name: string;
      description: string;
      git_ref: string;
      pr_number?: number;
      case_ids: string[];
    },
  ) =>
    request<TestPlan>(`/api/v1/projects/${projectId}/plans`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getPlanDetail: (planId: string) =>
    request<{ plan: TestPlan; items: PlanItem[] }>(`/api/v1/plans/${planId}`),
  updatePlanItem: (
    itemId: string,
    body: { manual_status: ManualStatus; assignee: string; notes: string },
  ) =>
    request<PlanItem>(`/api/v1/plan-items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  createPlanItemDefect: (itemId: string, title = '') =>
    request<DefectLink>(`/api/v1/plan-items/${itemId}/defect`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  publishPlanVerdict: (
    planId: string,
    body: {
      verdict: 'approved' | 'changes_requested';
      pr_number?: number;
      summary_notes?: string;
      post_pr_comment: boolean;
      notify_feishu: boolean;
    },
  ) =>
    request<PublishPlanResponse>(`/api/v1/plans/${planId}/publish`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listRuns: (projectId = '') =>
    request<TestRun[]>(`/api/v1/runs${projectId ? `?project_id=${projectId}` : ''}`),
  triggerRun: (body: {
    project_id: string;
    environment_id?: string;
    suite_id: string;
    git_ref?: string;
    target_base_url?: string;
    vus?: number;
    duration?: string;
  }) =>
    request<TestRun>('/api/v1/runs', { method: 'POST', body: JSON.stringify(body) }),
  getRunDetail: (runId: string) =>
    request<{ run: TestRun; results: RunResult[] }>(`/api/v1/runs/${runId}`),
  promoteBaseline: (runId: string, gitTag = '') =>
    request<unknown>(`/api/v1/runs/${runId}/baseline`, {
      method: 'POST',
      body: JSON.stringify({ git_tag: gitTag }),
    }),
  createDefect: (resultId: string, title = '') =>
    request<DefectLink>(`/api/v1/results/${resultId}/defect`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
};
