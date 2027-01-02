import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ClipboardCheck,
  Clock,
  FolderGit2,
  Gauge,
  GitBranch,
  KeyRound,
  Plus,
  RefreshCw,
  Rocket,
  Terminal,
} from 'lucide-react';
import { api, getStoredApiKey, setUnauthorizedHandler } from './api';
import { ActionButton, ApiKeyModal, ConfirmDialog } from './components/ui';
import { CasesPlansPage } from './pages/CasesPlansPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { RunsPage } from './pages/RunsPage';
import { SchedulesPage } from './pages/SchedulesPage';
import type {
  DashboardStats,
  Environment,
  PerfBaseline,
  Project,
  ProjectRefs,
  SCMStatusResponse,
  Schedule,
  TestCase,
  TestPlan,
  TestRun,
} from './types';

type Tab = 'dashboard' | 'projects' | 'runs' | 'cases' | 'schedules';

interface RouteState {
  tab: Tab;
  runId: string;
  planId: string;
}

function parseHash(): RouteState {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  if (parts[0] === 'runs') return { tab: 'runs', runId: parts[1] || '', planId: '' };
  if (parts[0] === 'plans') return { tab: 'cases', runId: '', planId: parts[1] || '' };
  if (parts[0] === 'cases') return { tab: 'cases', runId: '', planId: '' };
  if (parts[0] === 'projects') return { tab: 'projects', runId: '', planId: '' };
  if (parts[0] === 'schedules') return { tab: 'schedules', runId: '', planId: '' };
  return { tab: 'dashboard', runId: '', planId: '' };
}

function writeHash(tab: Tab, runId: string, planId: string) {
  let target = `#/${tab}`;
  if (tab === 'runs' && runId) target = `#/runs/${runId}`;
  if (tab === 'cases' && planId) target = `#/plans/${planId}`;
  if (window.location.hash !== target) {
    window.history.replaceState(null, '', target);
  }
}

export default function App() {
  const initial = parseHash();
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [selectedRunId, setSelectedRunId] = useState<string>(initial.runId);
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initial.planId);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [scmStatus, setSCMStatus] = useState<SCMStatusResponse | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => localStorage.getItem('testpulse_project_id') || '',
  );
  const [projectRefs, setProjectRefs] = useState<ProjectRefs | null>(null);
  const [loadingRefs, setLoadingRefs] = useState(false);
  const [selectedRef, setSelectedRef] = useState<string>('main');
  const [selectedPRNumber, setSelectedPRNumber] = useState<number>(0);
  const [syncingTopRef, setSyncingTopRef] = useState(false);

  const [envs, setEnvs] = useState<Environment[]>([]);
  const [cases, setCases] = useState<TestCase[]>([]);
  const [plans, setPlans] = useState<TestPlan[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [baselines, setBaselines] = useState<PerfBaseline[]>([]);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [openCreateProjectNonce, setOpenCreateProjectNonce] = useState(0);

  const [toast, setToast] = useState<string>('');
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    loading: boolean;
    action: (() => Promise<void>) | null;
  }>({ open: false, title: '', message: '', loading: false, action: null });

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  }, []);

  const handleCopy = useCallback(
    (text: string) => {
      navigator.clipboard?.writeText(text);
      notify('已复制到剪贴板');
    },
    [notify],
  );

  const handleAskConfirm = useCallback(
    (title: string, message: string, action: () => Promise<void>) => {
      setConfirmState({ open: true, title, message, loading: false, action });
    },
    [],
  );

  const handleConfirmProceed = async () => {
    if (!confirmState.action) return;
    setConfirmState((prev) => ({ ...prev, loading: true }));
    try {
      await confirmState.action();
      setConfirmState({ open: false, title: '', message: '', loading: false, action: null });
    } catch (err) {
      notify((err as Error).message);
      setConfirmState((prev) => ({ ...prev, loading: false }));
    }
  };

  useEffect(() => {
    writeHash(tab, selectedRunId, selectedPlanId);
  }, [tab, selectedRunId, selectedPlanId]);

  useEffect(() => {
    const onHashChange = () => {
      const next = parseHash();
      setTab(next.tab);
      if (next.runId) setSelectedRunId(next.runId);
      if (next.planId) setSelectedPlanId(next.planId);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const selectProject = (id: string) => {
    setSelectedProjectId(id);
    setSelectedPlanId('');
    setProjectRefs(null);
    setSelectedPRNumber(0);
    const p = projects.find((x) => x.id === id);
    setSelectedRef(p?.default_branch || 'main');
    try {
      localStorage.setItem('testpulse_project_id', id);
    } catch {
      // ignore
    }
  };

  const loadRefs = useCallback(async (pid: string, fallbackBranch = 'main') => {
    if (!pid) {
      setProjectRefs(null);
      return;
    }
    setLoadingRefs(true);
    try {
      const refs = await api.listProjectRefs(pid);
      setProjectRefs(refs);
      setSelectedRef((cur) => {
        if (cur && refs.branches.some((b) => b.name === cur)) return cur;
        return refs.default_branch || fallbackBranch || 'main';
      });
    } catch {
      setProjectRefs({
        default_branch: fallbackBranch || 'main',
        branches: [{ name: fallbackBranch || 'main' }],
        pull_requests: [],
      });
    } finally {
      setLoadingRefs(false);
    }
  }, []);

  const loadCore = useCallback(async () => {
    setRefreshing(true);
    try {
      const [d, p, r] = await Promise.all([api.getDashboard(), api.listProjects(), api.listRuns()]);
      setStats(d);
      setProjects(p);
      setRuns(r);
      setSelectedProjectId((cur) => {
        if (cur && p.some((x) => x.id === cur)) return cur;
        return p[0]?.id || '';
      });
    } catch (e) {
      notify(`加载失败: ${(e as Error).message}`);
    } finally {
      setRefreshing(false);
    }
  }, [notify]);

  const loadProjectData = useCallback(
    async (pid: string) => {
      if (!pid) {
        setEnvs([]);
        setCases([]);
        setPlans([]);
        setSchedules([]);
        setBaselines([]);
        return;
      }
      try {
        const [e, c, pl, sc, bl] = await Promise.all([
          api.listEnvironments(pid),
          api.listCases(pid),
          api.listPlans(pid),
          api.listSchedules(pid),
          api.listBaselines(pid),
        ]);
        setEnvs(e);
        setCases(c);
        setPlans(pl);
        setSchedules(sc);
        setBaselines(bl);
        setSelectedPlanId((cur) => (cur && pl.some((x) => x.id === cur) ? cur : pl[0]?.id || ''));
      } catch (err) {
        notify(`加载项目详情失败: ${(err as Error).message}`);
      }
    },
    [notify],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => setApiKeyModalOpen(true));
    loadCore();
    api
      .getSCMStatus()
      .then(setSCMStatus)
      .catch(() => {});
  }, [loadCore]);

  useEffect(() => {
    loadProjectData(selectedProjectId);
    const curProj = projects.find((x) => x.id === selectedProjectId);
    if (selectedProjectId) {
      loadRefs(selectedProjectId, curProj?.default_branch || 'main');
    } else {
      setProjectRefs(null);
    }
  }, [selectedProjectId, loadProjectData, loadRefs]);

  const handleSyncCurrentRef = async () => {
    if (!selectedProjectId) return;
    setSyncingTopRef(true);
    try {
      const res = await api.syncManifest(selectedProjectId, selectedRef);
      await loadProjectData(selectedProjectId);
      notify(
        `已同步分支 ${res.git_ref}：自动化套件 ${res.synced_automated} 条，Git YAML 手工用例 ${res.synced_manual} 条`,
      );
    } catch (err) {
      notify(`同步分支 ${selectedRef} 失败: ${(err as Error).message}`);
    } finally {
      setSyncingTopRef(false);
    }
  };

  // One-click demo seeder so first-time users immediately see a live working workflow (cascading-deletable)
  const handleSeedDemo = async () => {
    setSeedingDemo(true);
    try {
      const demoName = `demo-playground-${Math.floor(Date.now() / 1000) % 1000}`;
      const proj = await api.createProject({
        name: demoName,
        description: '体验演示项目（试完在「项目与环境」点删除即可一键清空所有关联数据）',
        scm_type: 'github',
        repo_url: 'https://github.com/zrz616/testpulse',
        default_branch: 'main',
      });
      await api.createEnvironment(proj.id, {
        name: 'test-env',
        base_url: window.location.origin,
        variables: { APP_ENV: 'demo', API_VERSION: 'v1' },
      });

      const c1 = await api.createCase(proj.id, {
        module_path: '核心主流程',
        title: '登录并校验健康检查接口返回 200',
        priority: 'P0',
        kind: 'manual',
        tags: ['smoke'],
        steps: [
          { action: '打开测试环境首页并访问 /api/v1/health', expected: 'HTTP 200 且 status=ok' },
          { action: '使用测试账号登录系统', expected: '跳转到总览页，无控制台报错' },
        ],
      });
      const c2 = await api.createCase(proj.id, {
        module_path: '权限与安全',
        title: '未携带 Token 访问受保护接口返回 401',
        priority: 'P1',
        kind: 'manual',
        tags: ['security'],
        steps: [{ action: '清除本地凭证后请求私有接口', expected: '返回 401 并弹出鉴权提示' }],
      });
      const c3 = await api.createCase(proj.id, {
        module_path: '异常边界',
        title: '表单提交非法参数给出清晰中文提示',
        priority: 'P1',
        kind: 'manual',
        tags: ['ux'],
        steps: [{ action: '提交空标题或非法 URL', expected: '页面给出明确错误提示，不崩溃' }],
      });

      const plan = await api.createPlan(proj.id, {
        name: 'v1.0 发版验收（演示）',
        description: '体验人工勾选、填写备注、一键提 Issue 与回写验收结论',
        git_ref: 'main',
        pr_number: 1,
        case_ids: [c1.id, c2.id, c3.id],
      });
      const planDet = await api.getPlanDetail(plan.id);
      if (planDet.items[0]) {
        await api.updatePlanItem(planDet.items[0].id, {
          manual_status: 'pass',
          assignee: 'qa',
          notes: '主流程已验证通过',
        });
      }
      if (planDet.items[1]) {
        await api.updatePlanItem(planDet.items[1].id, {
          manual_status: 'fail',
          assignee: 'qa',
          notes: '示例失败备注：此处可测试点击「提 Issue」或「提交验收结论」',
        });
      }

      // Ingest a realistic sample JUnit report so Reports page has immediate visual data
      const sampleJUnit = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="api/smoke" time="0.48">
    <testcase classname="health" name="GET /api/v1/health returns 200 ok" time="0.08"/>
    <testcase classname="projects" name="POST /api/v1/projects creates project" time="0.14"/>
    <testcase classname="auth" name="GET /api/v1/admin rejects expired token" time="0.26">
      <failure message="expected HTTP 401, got 403">AssertionError: status code mismatch on staging preview</failure>
    </testcase>
  </testsuite>
</testsuites>`;
      await api.ingestJUnit(proj.id, 'demo-smoke-suite', 'main', sampleJUnit);

      selectProject(proj.id);
      await loadCore();
      await loadProjectData(proj.id);
      setSelectedPlanId(plan.id);
      setTab('cases');
      notify(`已创建体验项目 ${demoName}，试完可在「项目与环境」一键删除`);
    } catch (err) {
      notify(`导入体验项目失败: ${(err as Error).message}`);
    } finally {
      setSeedingDemo(false);
    }
  };

  const openCreateProjectFlow = () => {
    setTab('projects');
    setOpenCreateProjectNonce((n) => n + 1);
  };

  const automatedSuites = Array.from(
    new Set(cases.filter((c) => c.kind === 'automated' && c.suite_id).map((c) => c.suite_id!)),
  );

  const openRun = (runId: string) => {
    setSelectedRunId(runId);
    setTab('runs');
  };

  return (
    <div className="min-h-screen flex bg-surface-950 text-slate-100">
      {/* Sidebar */}
      <aside className="w-56 bg-surface-900 border-r border-slate-800/80 flex flex-col shrink-0">
        <div className="px-4 py-4 border-b border-slate-800/80 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold tracking-tight text-white">TestPulse</div>
            <div className="text-[11px] text-slate-400">Git-Native 持续测试</div>
          </div>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          {[
            { id: 'dashboard', label: '总览看板', icon: Gauge },
            { id: 'projects', label: '项目与环境', icon: FolderGit2 },
            { id: 'cases', label: '用例与验收计划', icon: ClipboardCheck },
            { id: 'runs', label: '执行报告', icon: Terminal },
            { id: 'schedules', label: '定时回归与基线', icon: Clock },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as Tab)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition ${
                  active
                    ? 'bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 font-medium'
                    : 'text-slate-400 hover:bg-surface-800 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80 text-[11px] text-slate-500 space-y-1">
          <div>流程：选项目 → 建用例/同步 → 跑测试/验收</div>
        </div>
      </aside>

      {/* Right Column: Prominent Top Project & Branch Bar + Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="min-h-14 py-2 bg-surface-900/90 border-b border-slate-800/80 px-6 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
            {/* Project Switcher */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-400 shrink-0">项目</span>
              <select
                className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-white min-w-[160px] max-w-[220px]"
                value={selectedProjectId}
                onChange={(e) => selectProject(e.target.value)}
              >
                {projects.length === 0 && <option value="">尚未导入仓库</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.scm_type})
                  </option>
                ))}
              </select>
            </div>

            {/* Global Branch / PR Switcher */}
            {selectedProjectId && (
              <div className="flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <select
                  className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-emerald-200 min-w-[160px] max-w-[280px]"
                  value={selectedPRNumber > 0 ? `pr:${selectedPRNumber}:${selectedRef}` : `br:${selectedRef}`}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('pr:')) {
                      const [, prNum, ...rest] = val.split(':');
                      setSelectedPRNumber(Number(prNum) || 0);
                      setSelectedRef(rest.join(':'));
                    } else {
                      setSelectedPRNumber(0);
                      setSelectedRef(val.slice(3));
                    }
                  }}
                >
                  {projectRefs && projectRefs.pull_requests.length > 0 && (
                    <optgroup label="进行中的 PR / MR">
                      {projectRefs.pull_requests.map((pr) => (
                        <option key={`pr-${pr.number}`} value={`pr:${pr.number}:${pr.branch}`}>
                          PR #{pr.number} · {pr.branch} ({pr.title.slice(0, 26)})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="仓库分支">
                    {(projectRefs?.branches || [{ name: selectedRef || 'main' }]).map((b) => (
                      <option key={`br-${b.name}`} value={`br:${b.name}`}>
                        {b.name}
                        {b.name === projectRefs?.default_branch ? ' (默认)' : ''}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <button
                  onClick={() =>
                    loadRefs(
                      selectedProjectId,
                      projects.find((p) => p.id === selectedProjectId)?.default_branch || 'main',
                    )
                  }
                  className="p-1.5 rounded-lg bg-surface-800 border border-slate-700 text-slate-400 hover:text-white"
                  title="刷新远程分支与 PR 列表"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRefs ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}

            <ActionButton variant="ghost" size="xs" onClick={openCreateProjectFlow}>
              <Plus className="w-3.5 h-3.5" /> 导入仓库
            </ActionButton>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {selectedProjectId && (
              <ActionButton
                variant="primary"
                size="xs"
                loading={syncingTopRef}
                onClick={handleSyncCurrentRef}
                title={`同步 ${selectedRef} 分支的 .testops.yaml 和 tests/manual/*.yaml`}
              >
                <RefreshCw className="w-3 h-3" /> 同步当前分支
              </ActionButton>
            )}

            {/* Cluster SCM Connection Badges */}
            {scmStatus && (
              <button
                onClick={openCreateProjectFlow}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-800/90 border border-slate-700/80 text-[11px] text-slate-300 hover:border-slate-500 transition"
                title="点击从已连接的 GitHub / GitLab 仓库快速导入项目"
              >
                <span className="inline-flex items-center gap-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      scmStatus.github.connected
                        ? 'bg-emerald-400'
                        : scmStatus.github.configured
                          ? 'bg-amber-400'
                          : 'bg-slate-500'
                    }`}
                  />
                  GitHub{scmStatus.github.username ? ` @${scmStatus.github.username}` : ''}
                </span>
                {scmStatus.gitlab.configured && (
                  <>
                    <span className="text-slate-600">|</span>
                    <span className="inline-flex items-center gap-1">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          scmStatus.gitlab.connected ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      GitLab{scmStatus.gitlab.username ? ` @${scmStatus.gitlab.username}` : ''}
                    </span>
                  </>
                )}
              </button>
            )}

            {projects.length === 0 && (
              <ActionButton
                variant="primary"
                size="xs"
                loading={seedingDemo}
                onClick={handleSeedDemo}
              >
                <Rocket className="w-3.5 h-3.5" /> 一键导入体验项目
              </ActionButton>
            )}
            <button
              onClick={() => setApiKeyModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition ${
                getStoredApiKey()
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="配置 API Key"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{getStoredApiKey() ? '已配 Key' : 'API Key'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 overflow-y-auto">
          {toast && (
            <div className="fixed bottom-5 right-5 z-50 bg-indigo-600 text-white text-sm px-4 py-2.5 rounded-xl shadow-2xl border border-indigo-400/40 max-w-md">
              {toast}
            </div>
          )}

          {tab === 'dashboard' && (
            <DashboardPage
              stats={stats}
              projects={projects}
              selectedProjectId={selectedProjectId}
              selectedRef={selectedRef}
              envs={envs}
              cases={cases}
              runs={runs}
              baselines={baselines}
              refreshing={refreshing}
              seedingDemo={seedingDemo}
              onRefresh={loadCore}
              onSeedDemo={handleSeedDemo}
              onRunTriggered={async (runId) => {
                await loadCore();
                openRun(runId);
              }}
              onOpenRun={openRun}
              onNavigate={(t) => setTab(t)}
              onCopy={handleCopy}
              onNotify={notify}
            />
          )}

          {tab === 'projects' && (
            <ProjectsPage
              projects={projects}
              selectedProjectId={selectedProjectId}
              selectedRef={selectedRef}
              projectRefs={projectRefs}
              scmStatus={scmStatus}
              envs={envs}
              automatedSuites={automatedSuites}
              openCreateSignal={openCreateProjectNonce}
              seedingDemo={seedingDemo}
              onSelectProject={selectProject}
              onSeedDemo={handleSeedDemo}
              onReloadAll={loadCore}
              onReloadProject={loadProjectData}
              onRefreshRefs={(pid, branch) => loadRefs(pid, branch)}
              onRunTriggered={async (runId) => {
                await loadCore();
                openRun(runId);
              }}
              onAskConfirm={handleAskConfirm}
              onCopy={handleCopy}
              onNotify={notify}
            />
          )}

          {tab === 'runs' && (
            <RunsPage
              runs={runs}
              selectedProjectId={selectedProjectId}
              selectedRunId={selectedRunId}
              seedingDemo={seedingDemo}
              onSelectRun={setSelectedRunId}
              onReloadRuns={loadCore}
              onReloadBaselines={() => loadProjectData(selectedProjectId)}
              onGoTrigger={() => setTab('projects')}
              onCreateProject={openCreateProjectFlow}
              onSeedDemo={handleSeedDemo}
              onCopy={handleCopy}
              onNotify={notify}
            />
          )}

          {tab === 'cases' && (
            <CasesPlansPage
              selectedProjectId={selectedProjectId}
              selectedRef={selectedRef}
              selectedPRNumber={selectedPRNumber}
              projectRefs={projectRefs}
              cases={cases}
              plans={plans}
              selectedPlanId={selectedPlanId}
              seedingDemo={seedingDemo}
              onSelectRef={(ref, prNum) => {
                setSelectedRef(ref);
                setSelectedPRNumber(prNum ?? 0);
              }}
              onSelectPlan={setSelectedPlanId}
              onReloadProject={loadProjectData}
              onCreateProject={openCreateProjectFlow}
              onSeedDemo={handleSeedDemo}
              onAskConfirm={handleAskConfirm}
              onCopy={handleCopy}
              onNotify={notify}
            />
          )}

          {tab === 'schedules' && (
            <SchedulesPage
              selectedProjectId={selectedProjectId}
              envs={envs}
              automatedSuites={automatedSuites}
              schedules={schedules}
              baselines={baselines}
              seedingDemo={seedingDemo}
              onReloadProject={loadProjectData}
              onCreateProject={openCreateProjectFlow}
              onSeedDemo={handleSeedDemo}
              onAskConfirm={handleAskConfirm}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Global Modals */}
      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        loading={confirmState.loading}
        onConfirm={handleConfirmProceed}
        onCancel={() =>
          setConfirmState({ open: false, title: '', message: '', loading: false, action: null })
        }
      />

      <ApiKeyModal
        open={apiKeyModalOpen}
        onClose={() => setApiKeyModalOpen(false)}
        onSaved={() => {
          loadCore();
          if (selectedProjectId) loadProjectData(selectedProjectId);
          notify('API Key 已更新');
        }}
      />
    </div>
  );
}
