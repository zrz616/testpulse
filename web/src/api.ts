import type {
  DashboardStats,
  DefectLink,
  Environment,
  ManualStatus,
  PerfBaseline,
  PlanItem,
  Project,
  ProjectRefs,
  PublishPlanResponse,
  RunResult,
  SCMRepoSummary,
  SCMStatusResponse,
  Schedule,
  TestCase,
  TestPlan,
  TestRun,
} from './types';

const API_KEY_STORAGE = 'testpulse_api_key';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(cb: () => void) {
  unauthorizedHandler = cb;
}

export function getStoredApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function setStoredApiKey(key: string) {
  try {
    if (key.trim()) {
      localStorage.setItem(API_KEY_STORAGE, key.trim());
    } else {
      localStorage.removeItem(API_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

export function buildEventsUrl(runId: string): string {
  const key = getStoredApiKey();
  const base = `/api/v1/runs/${runId}/events`;
  return key ? `${base}?api_key=${encodeURIComponent(key)}` : base;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const apiKey = getStoredApiKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    unauthorizedHandler?.();
    throw new Error('需要有效的 API Key（HTTP 401）');
  }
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

  getSCMStatus: () => request<SCMStatusResponse>('/api/v1/scm/status'),
  listSCMRepos: (scmType: 'github' | 'gitlab', q = '', baseUrl = '') => {
    const params = new URLSearchParams({ scm_type: scmType });
    if (q.trim()) params.set('q', q.trim());
    if (baseUrl.trim()) params.set('base_url', baseUrl.trim());
    return request<SCMRepoSummary[]>(`/api/v1/scm/repos?${params.toString()}`);
  },

  listProjects: () => request<Project[]>('/api/v1/projects'),
  createProject: (body: Partial<Project>) =>
    request<Project>('/api/v1/projects', { method: 'POST', body: JSON.stringify(body) }),
  updateProject: (id: string, body: Partial<Project>) =>
    request<Project>(`/api/v1/projects/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteProject: (id: string) =>
    request<void>(`/api/v1/projects/${id}`, { method: 'DELETE' }),
  listProjectRefs: (projectId: string) =>
    request<ProjectRefs>(`/api/v1/projects/${projectId}/refs`),
  getProjectFile: (projectId: string, path: string, ref = '') => {
    const params = new URLSearchParams({ path });
    if (ref.trim()) params.set('ref', ref.trim());
    return request<{ path: string; ref: string; content: string }>(
      `/api/v1/projects/${projectId}/file?${params.toString()}`,
    );
  },
  validateYaml: (kind: 'manifest' | 'manual', content: string, path = '') =>
    request<{ valid: boolean; error?: string; suites?: number; count?: number }>(
      '/api/v1/validate/yaml',
      {
        method: 'POST',
        body: JSON.stringify({ kind, content, path }),
      },
    ),
  importManualYaml: (projectId: string, content: string, path = '') =>
    request<{ imported: number; cases: TestCase[] }>(
      `/api/v1/projects/${projectId}/cases/import-yaml`,
      {
        method: 'POST',
        body: JSON.stringify({ content, path }),
      },
    ),
  syncManifest: (projectId: string, ref = '') =>
    request<{
      manifest?: unknown;
      git_ref: string;
      synced_automated: number;
      synced_manual: number;
      synced_cases: number;
    }>(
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
  updateEnvironment: (envId: string, body: Partial<Environment>) =>
    request<Environment>(`/api/v1/environments/${envId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteEnvironment: (envId: string) =>
    request<void>(`/api/v1/environments/${envId}`, { method: 'DELETE' }),

  listCases: (projectId: string) =>
    request<TestCase[]>(`/api/v1/projects/${projectId}/cases`),
  createCase: (projectId: string, body: Partial<TestCase>) =>
    request<TestCase>(`/api/v1/projects/${projectId}/cases`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCase: (caseId: string, body: Partial<TestCase>) =>
    request<TestCase>(`/api/v1/cases/${caseId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteCase: (caseId: string) =>
    request<void>(`/api/v1/cases/${caseId}`, { method: 'DELETE' }),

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
      sync_from_git?: boolean;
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
  triggerQuickK6: (body: {
    project_id: string;
    suite_name?: string;
    custom_script?: string;
    method?: string;
    url?: string;
    headers?: Record<string, string>;
    body?: string;
    profile?: 'constant' | 'ramp' | 'qps' | 'spike';
    vus?: number;
    target_rps?: number;
    duration?: string;
    expected_status?: number;
    p95_threshold_ms?: number;
    max_error_rate?: number;
    think_time_ms?: number;
  }) =>
    request<TestRun>('/api/v1/k6/quick-run', { method: 'POST', body: JSON.stringify(body) }),
  getRunDetail: (runId: string) =>
    request<{ run: TestRun; results: RunResult[] }>(`/api/v1/runs/${runId}`),
  cancelRun: (runId: string) =>
    request<TestRun>(`/api/v1/runs/${runId}/cancel`, { method: 'POST' }),
  listBaselines: (projectId: string) =>
    request<PerfBaseline[]>(`/api/v1/projects/${projectId}/baselines`),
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
  ingestJUnit: async (projectId: string, suiteId: string, gitRef: string, xmlText: string) => {
    const apiKey = getStoredApiKey();
    const headers: Record<string, string> = { 'Content-Type': 'application/xml' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const res = await fetch(
      `/api/v1/projects/${projectId}/junit?suite_id=${encodeURIComponent(suiteId)}&git_ref=${encodeURIComponent(gitRef)}`,
      { method: 'POST', headers, body: xmlText },
    );
    if (res.status === 401) {
      unauthorizedHandler?.();
      throw new Error('需要有效的 API Key（HTTP 401）');
    }
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as TestRun;
  },

  listSchedules: (projectId: string) =>
    request<Schedule[]>(`/api/v1/projects/${projectId}/schedules`),
  createSchedule: (projectId: string, body: Partial<Schedule>) =>
    request<Schedule>(`/api/v1/projects/${projectId}/schedules`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSchedule: (id: string, body: { enabled?: boolean; interval_mins?: number; name?: string }) =>
    request<Schedule>(`/api/v1/schedules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteSchedule: (id: string) =>
    request<void>(`/api/v1/schedules/${id}`, { method: 'DELETE' }),
};
