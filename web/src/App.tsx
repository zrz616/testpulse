import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ClipboardCheck,
  Clock,
  FolderGit2,
  Gauge,
  KeyRound,
  Terminal,
} from 'lucide-react';
import { api, getStoredApiKey, setUnauthorizedHandler } from './api';
import { ApiKeyModal, ConfirmDialog } from './components/ui';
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
  if (parts[0] === 'runs') {
    return { tab: 'runs', runId: parts[1] || '', planId: '' };
  }
  if (parts[0] === 'plans') {
    return { tab: 'cases', runId: '', planId: parts[1] || '' };
  }
  if (parts[0] === 'cases') {
    return { tab: 'cases', runId: '', planId: '' };
  }
  if (parts[0] === 'projects') {
    return { tab: 'projects', runId: '', planId: '' };
  }
  if (parts[0] === 'schedules') {
    return { tab: 'schedules', runId: '', planId: '' };
  }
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
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => localStorage.getItem('testpulse_project_id') || '',
  );
  const [envs, setEnvs] = useState<Environment[]>([]);
  const [cases, setCases] = useState<TestCase[]>([]);
  const [plans, setPlans] = useState<TestPlan[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [baselines, setBaselines] = useState<PerfBaseline[]>([]);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [refreshing, setRefreshing] = useState(false);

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
    setTimeout(() => setToast(''), 3500);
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

  // Keep URL hash in sync with navigation state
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
    try {
      localStorage.setItem('testpulse_project_id', id);
    } catch {
      // ignore
    }
  };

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
      if (!pid) return;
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
      } catch (err) {
        notify(`加载项目详情失败: ${(err as Error).message}`);
      }
    },
    [notify],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => setApiKeyModalOpen(true));
    loadCore();
  }, [loadCore]);

  useEffect(() => {
    if (selectedProjectId) loadProjectData(selectedProjectId);
  }, [selectedProjectId, loadProjectData]);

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
      <aside className="w-60 bg-surface-900 border-r border-slate-800/80 flex flex-col shrink-0">
        <div className="p-5 border-b border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold tracking-tight text-white">TestPulse</div>
              <div className="text-[11px] text-slate-400">Git-Native TestOps</div>
            </div>
          </div>
          <button
            onClick={() => setApiKeyModalOpen(true)}
            className={`p-1.5 rounded-md border transition ${
              getStoredApiKey()
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
            }`}
            title="配置 API Key"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          {[
            { id: 'dashboard', label: '总览看板', icon: Gauge },
            { id: 'projects', label: '项目与环境', icon: FolderGit2 },
            { id: 'runs', label: '执行报告', icon: Terminal },
            { id: 'cases', label: '用例与验收计划', icon: ClipboardCheck },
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
                    ? 'bg-indigo-500/15 text-indigo-200 border border-indigo-500/30'
                    : 'text-slate-400 hover:bg-surface-800 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800/80">
          <label className="block text-[11px] uppercase tracking-wider text-slate-500 mb-1">
            当前项目
          </label>
          <select
            className="w-full bg-surface-800 border border-slate-700 rounded-md px-2.5 py-1.5 text-sm text-slate-200"
            value={selectedProjectId}
            onChange={(e) => selectProject(e.target.value)}
          >
            {projects.length === 0 && <option value="">暂无项目</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.scm_type})
              </option>
            ))}
          </select>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 overflow-y-auto">
        {toast && (
          <div className="fixed top-4 right-4 z-50 bg-indigo-600 text-white text-sm px-4 py-2 rounded-lg shadow-lg">
            {toast}
          </div>
        )}

        {tab === 'dashboard' && (
          <DashboardPage
            stats={stats}
            refreshing={refreshing}
            onRefresh={loadCore}
            onOpenRun={openRun}
            onGoProjects={() => setTab('projects')}
          />
        )}

        {tab === 'projects' && (
          <ProjectsPage
            projects={projects}
            selectedProjectId={selectedProjectId}
            envs={envs}
            automatedSuites={automatedSuites}
            onSelectProject={selectProject}
            onReloadAll={loadCore}
            onReloadProject={loadProjectData}
            onRunTriggered={async (runId) => {
              await loadCore();
              openRun(runId);
            }}
            onAskConfirm={handleAskConfirm}
            onNotify={notify}
          />
        )}

        {tab === 'runs' && (
          <RunsPage
            runs={runs}
            selectedProjectId={selectedProjectId}
            selectedRunId={selectedRunId}
            onSelectRun={setSelectedRunId}
            onReloadRuns={loadCore}
            onReloadBaselines={() => loadProjectData(selectedProjectId)}
            onCopy={handleCopy}
            onNotify={notify}
          />
        )}

        {tab === 'cases' && (
          <CasesPlansPage
            selectedProjectId={selectedProjectId}
            cases={cases}
            plans={plans}
            selectedPlanId={selectedPlanId}
            onSelectPlan={setSelectedPlanId}
            onReloadProject={loadProjectData}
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
            onReloadProject={loadProjectData}
            onAskConfirm={handleAskConfirm}
            onNotify={notify}
          />
        )}
      </main>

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
