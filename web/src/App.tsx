import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bug,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  FolderGit2,
  Gauge,
  Play,
  Plus,
  RefreshCw,
  Send,
  StopCircle,
  Terminal,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { api } from './api';
import type {
  DashboardStats,
  Environment,
  ManualStatus,
  ManualStep,
  PerfBaseline,
  PlanItem,
  Project,
  PublishPlanResponse,
  RunResult,
  Schedule,
  SCMType,
  TestCase,
  TestPlan,
  TestRun,
} from './types';

type Tab = 'dashboard' | 'projects' | 'runs' | 'cases' | 'schedules';

function statusBadge(status: string) {
  const map: Record<string, string> = {
    passed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    pass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    fail: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    error: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    cancelled: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
    running: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    queued: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    blocked: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    pending: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    open: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border ${
        map[status] || 'bg-slate-500/15 text-slate-300 border-slate-500/30'
      }`}
    >
      {status.toUpperCase()}
    </span>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('dashboard');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [envs, setEnvs] = useState<Environment[]>([]);
  const [cases, setCases] = useState<TestCase[]>([]);
  const [plans, setPlans] = useState<TestPlan[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [baselines, setBaselines] = useState<PerfBaseline[]>([]);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [runDetail, setRunDetail] = useState<{ run: TestRun; results: RunResult[] } | null>(null);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [planDetail, setPlanDetail] = useState<{ plan: TestPlan; items: PlanItem[] } | null>(null);
  const [toast, setToast] = useState<string>('');

  // Form states
  const [newProj, setNewProj] = useState({
    name: '',
    scm_type: 'github' as SCMType,
    repo_url: '',
    default_branch: 'main',
    feishu_webhook_url: '',
  });
  const [newEnv, setNewEnv] = useState({ name: 'test', base_url: 'http://localhost:8080' });
  const [triggerForm, setTriggerForm] = useState({
    suite_id: 'smoke-api',
    environment_id: '',
    target_base_url: '',
    git_ref: 'main',
    vus: '',
    duration: '',
  });
  const [newCase, setNewCase] = useState({
    module_path: 'core',
    title: '',
    priority: 'P1' as 'P0' | 'P1' | 'P2' | 'P3',
    stepAction: '',
    stepExpected: '',
  });
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanPR, setNewPlanPR] = useState('');
  const [itemDrafts, setItemDrafts] = useState<Record<string, { assignee: string; notes: string }>>(
    {},
  );
  const [publishForm, setPublishForm] = useState({
    pr_number: '',
    summary_notes: '',
    post_pr_comment: true,
    notify_feishu: true,
  });
  const [publishResult, setPublishResult] = useState<PublishPlanResponse | null>(null);
  const [newSchedule, setNewSchedule] = useState({
    name: '夜间接口回归',
    suite_id: 'smoke-api',
    environment_id: '',
    git_ref: 'main',
    interval_mins: '1440',
  });

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const automatedSuites = Array.from(
    new Set(cases.filter((c) => c.kind === 'automated' && c.suite_id).map((c) => c.suite_id!)),
  );
  const caseById = new Map(cases.map((c) => [c.id, c]));

  const loadCore = async () => {
    try {
      const [d, p, r] = await Promise.all([api.getDashboard(), api.listProjects(), api.listRuns()]);
      setStats(d);
      setProjects(p);
      setRuns(r);
      if (!selectedProjectId && p.length > 0) {
        setSelectedProjectId(p[0].id);
      }
    } catch (e) {
      notify(`加载失败: ${(e as Error).message}`);
    }
  };

  const loadProjectData = async (pid: string) => {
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
  };

  useEffect(() => {
    loadCore();
    const hash = window.location.hash;
    if (hash.startsWith('#/runs/')) {
      setSelectedRunId(hash.replace('#/runs/', ''));
      setTab('runs');
    } else if (hash.startsWith('#/plans/')) {
      setSelectedPlanId(hash.replace('#/plans/', ''));
      setTab('cases');
    }
  }, []);

  useEffect(() => {
    if (selectedProjectId) loadProjectData(selectedProjectId);
  }, [selectedProjectId]);

  // Fetch run detail + subscribe to SSE live log stream while active
  useEffect(() => {
    if (!selectedRunId) {
      setRunDetail(null);
      setLiveLogs([]);
      return;
    }
    let alive = true;
    setLiveLogs([]);
    const fetchDetail = async () => {
      try {
        const d = await api.getRunDetail(selectedRunId);
        if (alive) setRunDetail(d);
      } catch {
        // ignore transient errors
      }
    };
    fetchDetail();

    const es = new EventSource(`/api/v1/runs/${selectedRunId}/events`);
    es.onmessage = (ev) => {
      if (alive && ev.data) {
        setLiveLogs((prev) => [...prev.slice(-200), ev.data]);
      }
    };

    const timer = setInterval(() => {
      if (runDetail && (runDetail.run.status === 'queued' || runDetail.run.status === 'running')) {
        fetchDetail();
      }
    }, 1500);

    return () => {
      alive = false;
      es.close();
      clearInterval(timer);
    };
  }, [selectedRunId, runDetail?.run.status]);

  useEffect(() => {
    if (!selectedPlanId) {
      setPlanDetail(null);
      setPublishResult(null);
      return;
    }
    api
      .getPlanDetail(selectedPlanId)
      .then((d) => {
        setPlanDetail(d);
        setPublishResult(null);
        setPublishForm((prev) => ({
          ...prev,
          pr_number: d.plan.pr_number ? String(d.plan.pr_number) : '',
        }));
        const drafts: Record<string, { assignee: string; notes: string }> = {};
        for (const it of d.items) {
          drafts[it.id] = { assignee: it.assignee || '', notes: it.notes || '' };
        }
        setItemDrafts(drafts);
      })
      .catch(() => {});
  }, [selectedPlanId]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createProject(newProj);
      setNewProj({
        name: '',
        scm_type: 'github',
        repo_url: '',
        default_branch: 'main',
        feishu_webhook_url: '',
      });
      setSelectedProjectId(created.id);
      await loadCore();
      notify(`已创建项目 ${created.name}`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleCreateEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      await api.createEnvironment(selectedProjectId, { ...newEnv, variables: {} });
      await loadProjectData(selectedProjectId);
      notify(`已添加环境 ${newEnv.name}`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleDeleteEnv = async (envId: string) => {
    try {
      await api.deleteEnvironment(envId);
      await loadProjectData(selectedProjectId);
      notify('已删除环境');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleSyncManifest = async () => {
    if (!selectedProjectId) return;
    try {
      const res = await api.syncManifest(selectedProjectId);
      await loadProjectData(selectedProjectId);
      notify(`已同步 .testops.yaml，更新 ${res.synced_cases} 条自动化用例`);
    } catch (err) {
      notify(`同步失败: ${(err as Error).message}`);
    }
  };

  const handleTriggerRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      const run = await api.triggerRun({
        project_id: selectedProjectId,
        environment_id: triggerForm.environment_id || undefined,
        suite_id: triggerForm.suite_id,
        git_ref: triggerForm.git_ref || 'main',
        target_base_url: triggerForm.target_base_url || undefined,
        vus: triggerForm.vus ? Number(triggerForm.vus) : undefined,
        duration: triggerForm.duration || undefined,
      });
      setSelectedRunId(run.id);
      setTab('runs');
      await loadCore();
      notify(`已触发运行 ${run.suite_id}`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleCancelRun = async (runId: string) => {
    try {
      await api.cancelRun(runId);
      setRunDetail(await api.getRunDetail(runId));
      await loadCore();
      notify('已发送取消指令');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleUploadJUnit = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedProjectId) return;
    try {
      const text = await file.text();
      const run = await api.ingestJUnit(selectedProjectId, file.name.replace(/\.xml$/i, ''), 'main', text);
      await loadCore();
      setSelectedRunId(run.id);
      notify(`已导入 JUnit 报告：通过 ${run.summary.passed}/${run.summary.total}`);
    } catch (err) {
      notify(`导入失败: ${(err as Error).message}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !newCase.title.trim()) return;
    const steps: ManualStep[] = [];
    if (newCase.stepAction.trim() || newCase.stepExpected.trim()) {
      steps.push({ action: newCase.stepAction.trim(), expected: newCase.stepExpected.trim() });
    }
    try {
      await api.createCase(selectedProjectId, {
        module_path: newCase.module_path,
        title: newCase.title,
        priority: newCase.priority,
        kind: 'manual',
        tags: [],
        steps,
      });
      setNewCase({ module_path: 'core', title: '', priority: 'P1', stepAction: '', stepExpected: '' });
      await loadProjectData(selectedProjectId);
      notify('已新建手工用例');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleDeleteCase = async (caseId: string) => {
    try {
      await api.deleteCase(caseId);
      await loadProjectData(selectedProjectId);
      notify('已删除用例');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !newPlanName.trim()) return;
    try {
      const plan = await api.createPlan(selectedProjectId, {
        name: newPlanName,
        description: '',
        git_ref: 'main',
        pr_number: newPlanPR ? Number(newPlanPR) : 0,
        case_ids: cases.map((c) => c.id),
      });
      setNewPlanName('');
      setNewPlanPR('');
      await loadProjectData(selectedProjectId);
      setSelectedPlanId(plan.id);
      notify(`已创建验收计划 ${plan.name}（关联 ${cases.length} 条用例）`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleUpdatePlanItem = async (
    item: PlanItem,
    status: ManualStatus,
    overrideDraft?: { assignee: string; notes: string },
  ) => {
    const draft = overrideDraft || itemDrafts[item.id] || { assignee: item.assignee, notes: item.notes };
    try {
      await api.updatePlanItem(item.id, {
        manual_status: status,
        assignee: draft.assignee,
        notes: draft.notes,
      });
      if (selectedPlanId) {
        setPlanDetail(await api.getPlanDetail(selectedPlanId));
      }
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleCreatePlanItemDefect = async (item: PlanItem) => {
    try {
      const draft = itemDrafts[item.id];
      if (draft && (draft.notes !== item.notes || draft.assignee !== item.assignee)) {
        await api.updatePlanItem(item.id, {
          manual_status: item.manual_status,
          assignee: draft.assignee,
          notes: draft.notes,
        });
      }
      const link = await api.createPlanItemDefect(item.id);
      notify(`已为人工用例创建 Issue #${link.issue_number}`);
      if (selectedPlanId) {
        setPlanDetail(await api.getPlanDetail(selectedPlanId));
      }
    } catch (err) {
      notify(`提单失败: ${(err as Error).message}`);
    }
  };

  const handlePublishPlanVerdict = async (verdict: 'approved' | 'changes_requested') => {
    if (!selectedPlanId) return;
    try {
      const res = await api.publishPlanVerdict(selectedPlanId, {
        verdict,
        pr_number: publishForm.pr_number ? Number(publishForm.pr_number) : undefined,
        summary_notes: publishForm.summary_notes,
        post_pr_comment: publishForm.post_pr_comment,
        notify_feishu: publishForm.notify_feishu,
      });
      setPublishResult(res);
      await loadProjectData(selectedProjectId);
      setPlanDetail(await api.getPlanDetail(selectedPlanId));
      notify(verdict === 'approved' ? '已提交验收通过结论' : '已提交打回修改结论');
    } catch (err) {
      notify(`提交验收结论失败: ${(err as Error).message}`);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      await api.createSchedule(selectedProjectId, {
        name: newSchedule.name,
        suite_id: newSchedule.suite_id,
        environment_id: newSchedule.environment_id || undefined,
        git_ref: newSchedule.git_ref || 'main',
        interval_mins: Number(newSchedule.interval_mins) || 60,
      });
      await loadProjectData(selectedProjectId);
      notify(`已创建定时任务 ${newSchedule.name}`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleToggleSchedule = async (sc: Schedule) => {
    try {
      await api.updateSchedule(sc.id, { enabled: !sc.enabled });
      await loadProjectData(selectedProjectId);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      await api.deleteSchedule(id);
      await loadProjectData(selectedProjectId);
      notify('已删除定时任务');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text);
    notify('已复制到剪贴板');
  };

  const handleCreateDefect = async (resultId: string) => {
    try {
      const link = await api.createDefect(resultId);
      notify(`已创建 Issue #${link.issue_number}`);
      if (selectedRunId) {
        setRunDetail(await api.getRunDetail(selectedRunId));
      }
    } catch (err) {
      notify(`提单失败: ${(err as Error).message}`);
    }
  };

  return (
    <div className="min-h-screen flex bg-surface-950 text-slate-100">
      {/* Sidebar */}
      <aside className="w-60 bg-surface-900 border-r border-slate-800/80 flex flex-col">
        <div className="p-5 border-b border-slate-800/80 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold tracking-tight text-white">TestPulse</div>
            <div className="text-[11px] text-slate-400">Git-Native TestOps</div>
          </div>
        </div>

        <nav className="p-3 space-y-1 flex-1">
          {[
            { id: 'dashboard', label: '总览看板', icon: Gauge },
            { id: 'projects', label: '项目与触发', icon: FolderGit2 },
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
            onChange={(e) => setSelectedProjectId(e.target.value)}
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

        {/* Dashboard */}
        {tab === 'dashboard' && (
          <div className="space-y-6 max-w-6xl">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-semibold text-white">持续测试总览</h1>
                <p className="text-sm text-slate-400 mt-0.5">
                  业务仓库直连 · Hurl 接口自动化 · k6 压测基线 · 人工 QA 验收闭环
                </p>
              </div>
              <button
                onClick={loadCore}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded-lg"
              >
                <RefreshCw className="w-4 h-4" /> 刷新
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              {[
                { label: '接入项目', value: stats?.project_count ?? 0 },
                { label: '测试用例', value: stats?.test_case_count ?? 0 },
                { label: '总执行次数', value: stats?.total_runs ?? 0 },
                { label: '运行中任务', value: stats?.active_runs ?? 0 },
                { label: '近期通过率', value: `${(stats?.recent_pass_rate ?? 0).toFixed(1)}%` },
              ].map((card) => (
                <div
                  key={card.label}
                  className="bg-surface-900 border border-slate-800 rounded-xl p-4"
                >
                  <div className="text-xs text-slate-400">{card.label}</div>
                  <div className="text-2xl font-semibold text-white mt-1">{card.value}</div>
                </div>
              ))}
            </div>

            <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 font-medium text-sm">
                最近测试执行
              </div>
              <table className="w-full text-sm">
                <thead className="bg-surface-800/60 text-slate-400 text-xs">
                  <tr>
                    <th className="text-left px-4 py-2.5">套件</th>
                    <th className="text-left px-4 py-2.5">引擎</th>
                    <th className="text-left px-4 py-2.5">分支 / 环境</th>
                    <th className="text-left px-4 py-2.5">结果</th>
                    <th className="text-left px-4 py-2.5">通过率</th>
                    <th className="text-right px-4 py-2.5">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {(stats?.recent_runs ?? []).map((r) => (
                    <tr key={r.id} className="hover:bg-surface-800/40">
                      <td className="px-4 py-2.5 font-medium text-slate-100">{r.suite_id}</td>
                      <td className="px-4 py-2.5 text-slate-400">{r.runner_type}</td>
                      <td className="px-4 py-2.5 text-slate-300">
                        <span className="font-mono text-xs">{r.git_ref}</span>
                        <span className="text-slate-500 ml-2 text-xs">{r.target_base_url}</span>
                      </td>
                      <td className="px-4 py-2.5">{statusBadge(r.status)}</td>
                      <td className="px-4 py-2.5 text-slate-300">
                        {r.summary.passed}/{r.summary.total} ({r.summary.pass_rate.toFixed(0)}%)
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => {
                            setSelectedRunId(r.id);
                            setTab('runs');
                          }}
                          className="text-indigo-400 hover:text-indigo-300 text-xs font-medium"
                        >
                          查看报告 →
                        </button>
                      </td>
                    </tr>
                  ))}
                  {(stats?.recent_runs ?? []).length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        暂无执行记录，请先在「项目与触发」注册项目并触发测试。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Projects & Trigger */}
        {tab === 'projects' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-6xl">
            <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="font-semibold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-400" /> 注册业务仓库
              </h2>
              <form onSubmit={handleCreateProject} className="space-y-3 text-sm">
                <input
                  className="w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                  placeholder="项目名称（如 admin-video）"
                  value={newProj.name}
                  onChange={(e) => setNewProj({ ...newProj, name: e.target.value })}
                  required
                />
                <div className="grid grid-cols-3 gap-2">
                  <select
                    className="bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                    value={newProj.scm_type}
                    onChange={(e) =>
                      setNewProj({ ...newProj, scm_type: e.target.value as SCMType })
                    }
                  >
                    <option value="github">GitHub</option>
                    <option value="gitlab">GitLab</option>
                    <option value="local">Local 目录</option>
                  </select>
                  <input
                    className="col-span-2 bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                    placeholder="仓库 URL 或本地路径"
                    value={newProj.repo_url}
                    onChange={(e) => setNewProj({ ...newProj, repo_url: e.target.value })}
                    required
                  />
                </div>
                <input
                  className="w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                  placeholder="飞书 Webhook URL（可选）"
                  value={newProj.feishu_webhook_url}
                  onChange={(e) =>
                    setNewProj({ ...newProj, feishu_webhook_url: e.target.value })
                  }
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg font-medium text-white"
                >
                  创建项目
                </button>
              </form>

              <div className="pt-4 border-t border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-medium">环境配置</span>
                  <button
                    onClick={handleSyncManifest}
                    className="text-xs px-2.5 py-1 bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded-md"
                  >
                    同步 .testops.yaml
                  </button>
                </div>
                <form onSubmit={handleCreateEnv} className="flex gap-2 mb-3 text-sm">
                  <input
                    className="w-28 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5"
                    placeholder="环境名"
                    value={newEnv.name}
                    onChange={(e) => setNewEnv({ ...newEnv, name: e.target.value })}
                  />
                  <input
                    className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5"
                    placeholder="https://admin-video-test.tapmaster.io"
                    value={newEnv.base_url}
                    onChange={(e) => setNewEnv({ ...newEnv, base_url: e.target.value })}
                  />
                  <button className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs">
                    添加
                  </button>
                </form>
                <div className="space-y-1.5">
                  {envs.map((env) => (
                    <div
                      key={env.id}
                      className="flex items-center justify-between bg-surface-800/70 px-3 py-2 rounded-lg text-xs"
                    >
                      <div>
                        <span className="font-medium text-indigo-300 mr-2">{env.name}</span>
                        <span className="font-mono text-slate-400">{env.base_url}</span>
                      </div>
                      <button
                        onClick={() => handleDeleteEnv(env.id)}
                        className="text-slate-500 hover:text-rose-400"
                        title="删除环境"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Trigger panel */}
            <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="font-semibold text-white flex items-center gap-2">
                <Play className="w-4 h-4 text-emerald-400" /> 触发测试套件（Hurl / k6）
              </h2>
              <form onSubmit={handleTriggerRun} className="space-y-3 text-sm">
                <div>
                  <label className="text-xs text-slate-400">Suite ID（来自 .testops.yaml）</label>
                  <input
                    className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                    value={triggerForm.suite_id}
                    onChange={(e) =>
                      setTriggerForm({ ...triggerForm, suite_id: e.target.value })
                    }
                    required
                  />
                  {automatedSuites.length > 0 && (
                    <div className="flex gap-1.5 flex-wrap mt-1.5">
                      {automatedSuites.map((sid) => (
                        <button
                          key={sid}
                          type="button"
                          onClick={() => setTriggerForm({ ...triggerForm, suite_id: sid })}
                          className={`px-2 py-0.5 text-[11px] rounded border font-mono ${
                            triggerForm.suite_id === sid
                              ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                              : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                          }`}
                        >
                          {sid}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-slate-400">Git Ref（分支/Tag）</label>
                    <input
                      className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                      value={triggerForm.git_ref}
                      onChange={(e) =>
                        setTriggerForm({ ...triggerForm, git_ref: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">选择环境</label>
                    <select
                      className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                      value={triggerForm.environment_id}
                      onChange={(e) =>
                        setTriggerForm({ ...triggerForm, environment_id: e.target.value })
                      }
                    >
                      <option value="">自定义 BASE_URL</option>
                      {envs.map((env) => (
                        <option key={env.id} value={env.id}>
                          {env.name} ({env.base_url})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-xs text-slate-400">
                    动态覆写 BASE_URL（可选，如 PR 预览环境域名）
                  </label>
                  <input
                    className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                    placeholder="http://localhost:8080"
                    value={triggerForm.target_base_url}
                    onChange={(e) =>
                      setTriggerForm({ ...triggerForm, target_base_url: e.target.value })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                    placeholder="k6 VUs 覆写（可选）"
                    value={triggerForm.vus}
                    onChange={(e) => setTriggerForm({ ...triggerForm, vus: e.target.value })}
                  />
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                    placeholder="k6 Duration（如 30s）"
                    value={triggerForm.duration}
                    onChange={(e) =>
                      setTriggerForm({ ...triggerForm, duration: e.target.value })
                    }
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg font-medium text-white"
                >
                  立即执行
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Runs & Report Detail */}
        {tab === 'runs' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 font-medium text-sm flex items-center justify-between">
                <span>执行记录</span>
                <div className="flex items-center gap-2">
                  {selectedProjectId && (
                    <label className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded cursor-pointer text-slate-300">
                      <Upload className="w-3 h-3" /> 导入 JUnit
                      <input
                        type="file"
                        accept=".xml"
                        className="hidden"
                        onChange={handleUploadJUnit}
                      />
                    </label>
                  )}
                  <button onClick={loadCore} className="text-xs text-indigo-400">
                    刷新
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-800/80 max-h-[75vh] overflow-y-auto">
                {runs.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setSelectedRunId(r.id)}
                    className={`w-full text-left p-3.5 hover:bg-surface-800/60 transition ${
                      selectedRunId === r.id ? 'bg-indigo-500/10 border-l-2 border-indigo-400' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-sm text-white">{r.suite_id}</span>
                      {statusBadge(r.status)}
                    </div>
                    <div className="text-xs text-slate-400 mt-1 flex justify-between">
                      <span>
                        {r.runner_type} · {r.git_ref} ({r.trigger_source})
                      </span>
                      <span>
                        {r.summary.passed}/{r.summary.total} · {r.summary.duration_ms}ms
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              {!runDetail ? (
                <div className="bg-surface-900 border border-slate-800 rounded-xl p-10 text-center text-slate-500">
                  在左侧选择一次执行以查看详细断言、HTTP 快照、SSE 实时日志与 k6 指标。
                </div>
              ) : (
                <>
                  <div className="bg-surface-900 border border-slate-800 rounded-xl p-5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <h2 className="text-lg font-semibold text-white">
                            {runDetail.run.suite_id}
                          </h2>
                          {statusBadge(runDetail.run.status)}
                        </div>
                        <div className="text-xs text-slate-400 mt-1 font-mono">
                          Ref: {runDetail.run.git_ref} · Target: {runDetail.run.target_base_url} ·
                          Duration: {runDetail.run.summary.duration_ms}ms
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {(runDetail.run.status === 'queued' ||
                          runDetail.run.status === 'running') && (
                          <button
                            onClick={() => handleCancelRun(runDetail.run.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs bg-rose-600 hover:bg-rose-500 rounded-lg text-white"
                          >
                            <StopCircle className="w-3.5 h-3.5" /> 取消运行
                          </button>
                        )}
                        {runDetail.run.summary.perf && (
                          <button
                            onClick={async () => {
                              await api.promoteBaseline(runDetail.run.id);
                              await loadProjectData(selectedProjectId);
                              notify('已将该次压测设为版本性能基线');
                            }}
                            className="px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 rounded-lg"
                          >
                            设为性能基线
                          </button>
                        )}
                      </div>
                    </div>

                    {runDetail.run.summary.perf && (
                      <div className="grid grid-cols-5 gap-2 mt-4 pt-4 border-t border-slate-800 text-center">
                        {[
                          ['P50', `${runDetail.run.summary.perf.p50_ms.toFixed(1)}ms`],
                          ['P95', `${runDetail.run.summary.perf.p95_ms.toFixed(1)}ms`],
                          ['P99', `${runDetail.run.summary.perf.p99_ms.toFixed(1)}ms`],
                          ['RPS', `${runDetail.run.summary.perf.rps.toFixed(1)}`],
                          [
                            '错误率',
                            `${(runDetail.run.summary.perf.error_rate * 100).toFixed(2)}%`,
                          ],
                        ].map(([k, v]) => (
                          <div key={k} className="bg-surface-800 rounded-lg p-2.5">
                            <div className="text-[11px] text-slate-400">{k}</div>
                            <div className="text-sm font-semibold text-white mt-0.5">{v}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {runDetail.run.summary.baseline_diff && (
                      <div
                        className={`mt-3 px-3 py-2 rounded-lg border text-xs flex items-center justify-between ${
                          runDetail.run.summary.baseline_diff.regressed
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                            : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                        }`}
                      >
                        <span>
                          基线对比（{runDetail.run.summary.baseline_diff.baseline_tag || 'Baseline'}
                          ）：{runDetail.run.summary.baseline_diff.reason}
                        </span>
                        <span className="font-mono">
                          P95 {runDetail.run.summary.baseline_diff.p95_delta_pct >= 0 ? '+' : ''}
                          {runDetail.run.summary.baseline_diff.p95_delta_pct.toFixed(1)}% · RPS{' '}
                          {runDetail.run.summary.baseline_diff.rps_delta_pct >= 0 ? '+' : ''}
                          {runDetail.run.summary.baseline_diff.rps_delta_pct.toFixed(1)}%
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Per-case results */}
                  <div className="space-y-3">
                    {runDetail.results.map((res) => (
                      <div
                        key={res.id}
                        className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            {res.status === 'passed' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-400" />
                            )}
                            <span className="font-medium text-sm text-white">{res.name}</span>
                            <span className="text-xs text-slate-500 font-mono">
                              ({res.duration_ms}ms)
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {res.detail.http?.curl_command && (
                              <button
                                onClick={() => handleCopy(res.detail.http!.curl_command!)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded"
                              >
                                <Copy className="w-3 h-3" /> 复制 curl
                              </button>
                            )}
                            {res.status === 'failed' && (
                              <button
                                onClick={() => handleCreateDefect(res.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 rounded"
                              >
                                <Bug className="w-3 h-3" /> 一键提 Issue
                              </button>
                            )}
                          </div>
                        </div>

                        {res.defects && res.defects.length > 0 && (
                          <div className="flex gap-1.5 flex-wrap">
                            {res.defects.map((d) => (
                              <a
                                key={d.id}
                                href={d.issue_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:underline"
                              >
                                <Bug className="w-3 h-3" /> {d.scm_type} #{d.issue_number}
                              </a>
                            ))}
                          </div>
                        )}

                        {res.detail.assertions && res.detail.assertions.length > 0 && (
                          <div className="bg-surface-950/70 rounded-lg p-2.5 space-y-1 text-xs font-mono">
                            {res.detail.assertions.map((a, idx) => (
                              <div key={idx} className="flex justify-between">
                                <span className={a.passed ? 'text-emerald-300' : 'text-rose-300'}>
                                  {a.passed ? '✓' : '✗'} {a.expression}
                                </span>
                                <span className="text-slate-400">actual={a.actual || '-'}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {res.detail.http && (
                          <div className="text-xs text-slate-400 font-mono bg-surface-950/60 p-2.5 rounded-lg">
                            <div>
                              <span className="text-indigo-300">{res.detail.http.method}</span>{' '}
                              {res.detail.http.url} →{' '}
                              <span className="text-emerald-300">
                                HTTP {res.detail.http.status_code}
                              </span>
                            </div>
                            {res.detail.http.response_body && (
                              <pre className="mt-1.5 text-[11px] text-slate-300 overflow-x-auto max-h-32">
                                {res.detail.http.response_body}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {(runDetail.run.logs || liveLogs.length > 0) && (
                    <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
                      <div className="text-xs font-medium text-slate-400 mb-2 flex items-center justify-between">
                        <span>执行日志</span>
                        {(runDetail.run.status === 'queued' ||
                          runDetail.run.status === 'running') && (
                          <span className="text-sky-400 animate-pulse">● SSE 实时流</span>
                        )}
                      </div>
                      <pre className="text-xs font-mono text-slate-300 bg-surface-950 p-3 rounded-lg overflow-x-auto max-h-60">
                        {runDetail.run.logs || liveLogs.join('\n')}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Cases & Acceptance Plans */}
        {tab === 'cases' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-6xl">
            <div className="lg:col-span-5 bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-4">
              <h2 className="font-semibold text-white text-sm">用例目录（手工 + 仓库自动化）</h2>
              <form onSubmit={handleCreateCase} className="space-y-2 text-sm">
                <div className="flex gap-2">
                  <input
                    className="w-24 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                    placeholder="模块"
                    value={newCase.module_path}
                    onChange={(e) => setNewCase({ ...newCase, module_path: e.target.value })}
                  />
                  <select
                    className="w-16 bg-surface-800 border border-slate-700 rounded-lg px-1.5 py-1.5 text-xs"
                    value={newCase.priority}
                    onChange={(e) =>
                      setNewCase({
                        ...newCase,
                        priority: e.target.value as 'P0' | 'P1' | 'P2' | 'P3',
                      })
                    }
                  >
                    <option value="P0">P0</option>
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                  </select>
                  <input
                    className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                    placeholder="手工验收用例标题"
                    value={newCase.title}
                    onChange={(e) => setNewCase({ ...newCase, title: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                    placeholder="操作步骤（可选）"
                    value={newCase.stepAction}
                    onChange={(e) => setNewCase({ ...newCase, stepAction: e.target.value })}
                  />
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                    placeholder="预期结果（可选）"
                    value={newCase.stepExpected}
                    onChange={(e) => setNewCase({ ...newCase, stepExpected: e.target.value })}
                  />
                </div>
                <button className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-xs text-white">
                  添加用例
                </button>
              </form>

              <div className="divide-y divide-slate-800 max-h-[55vh] overflow-y-auto">
                {cases.map((tc) => (
                  <div key={tc.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-indigo-400 mr-1.5 font-mono">{tc.priority}</span>
                      <span className="text-slate-500 mr-1.5">[{tc.module_path}]</span>
                      <span className="text-slate-100 font-medium">{tc.title}</span>
                      {tc.steps && tc.steps.length > 0 && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          步骤: {tc.steps[0].action} → 预期: {tc.steps[0].expected}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded bg-surface-800 text-slate-400">
                        {tc.kind}
                      </span>
                      <button
                        onClick={() => handleDeleteCase(tc.id)}
                        className="text-slate-500 hover:text-rose-400"
                        title="删除用例"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-semibold text-white text-sm">发版 / PR 人工验收计划</h2>
                <form onSubmit={handleCreatePlan} className="flex gap-2">
                  <input
                    className="w-40 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs"
                    placeholder="计划名（如 PR-61 验收）"
                    value={newPlanName}
                    onChange={(e) => setNewPlanName(e.target.value)}
                  />
                  <input
                    className="w-20 bg-surface-800 border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono"
                    placeholder="PR #"
                    value={newPlanPR}
                    onChange={(e) => setNewPlanPR(e.target.value)}
                  />
                  <button className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs">
                    新建计划
                  </button>
                </form>
              </div>

              <div className="flex gap-2 flex-wrap">
                {plans.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setSelectedPlanId(p.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-1.5 ${
                      selectedPlanId === p.id
                        ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                        : 'bg-surface-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    <span>
                      {p.name} ({p.git_ref}
                      {p.pr_number ? ` #${p.pr_number}` : ''})
                    </span>
                    {statusBadge(p.status)}
                  </button>
                ))}
              </div>

              {planDetail && (
                <div className="space-y-4 border-t border-slate-800 pt-3">
                  <div className="grid grid-cols-4 gap-2 text-center text-xs">
                    {[
                      [
                        'Pass',
                        planDetail.items.filter((i) => i.manual_status === 'pass').length,
                        'text-emerald-300',
                      ],
                      [
                        'Fail',
                        planDetail.items.filter((i) => i.manual_status === 'fail').length,
                        'text-rose-300',
                      ],
                      [
                        'Blocked',
                        planDetail.items.filter((i) => i.manual_status === 'blocked').length,
                        'text-amber-300',
                      ],
                      [
                        'Pending',
                        planDetail.items.filter((i) => i.manual_status === 'pending').length,
                        'text-slate-400',
                      ],
                    ].map(([label, cnt, cls]) => (
                      <div key={label as string} className="bg-surface-800/70 rounded-lg py-1.5">
                        <span className="text-slate-400 mr-1.5">{label}</span>
                        <span className={`font-semibold ${cls}`}>{cnt as number}</span>
                      </div>
                    ))}
                  </div>

                  <div className="divide-y divide-slate-800">
                    {planDetail.items.map((item) => {
                      const draft = itemDrafts[item.id] || {
                        assignee: item.assignee || '',
                        notes: item.notes || '',
                      };
                      const dirty =
                        draft.assignee !== (item.assignee || '') ||
                        draft.notes !== (item.notes || '');
                      const fullCase = caseById.get(item.case_id);
                      return (
                        <div key={item.id} className="py-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="text-xs">
                              <span className="text-slate-100 font-medium">{item.case_title}</span>
                              <span className="text-slate-500 ml-2">
                                {item.module_path} · {item.kind} · {item.priority}
                              </span>
                              {fullCase?.steps && fullCase.steps.length > 0 && (
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  步骤：{fullCase.steps[0].action} → 预期：{fullCase.steps[0].expected}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              {(['pass', 'fail', 'blocked', 'pending'] as ManualStatus[]).map(
                                (st) => (
                                  <button
                                    key={st}
                                    onClick={() => handleUpdatePlanItem(item, st)}
                                    className={`px-2 py-1 text-[11px] rounded border ${
                                      item.manual_status === st
                                        ? 'bg-indigo-600 border-indigo-400 text-white'
                                        : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                ),
                              )}
                              {(item.manual_status === 'fail' ||
                                item.manual_status === 'blocked') && (
                                <button
                                  onClick={() => handleCreatePlanItemDefect(item)}
                                  className="ml-1 inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/30 rounded"
                                >
                                  <Bug className="w-3 h-3" /> 提 Issue
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 text-xs">
                            <input
                              className="w-24 bg-surface-800/80 border border-slate-700/80 rounded px-2 py-1 text-slate-200 placeholder:text-slate-500"
                              placeholder="验收人"
                              value={draft.assignee}
                              onChange={(e) =>
                                setItemDrafts({
                                  ...itemDrafts,
                                  [item.id]: { ...draft, assignee: e.target.value },
                                })
                              }
                              onBlur={() =>
                                dirty && handleUpdatePlanItem(item, item.manual_status, draft)
                              }
                            />
                            <input
                              className="flex-1 bg-surface-800/80 border border-slate-700/80 rounded px-2.5 py-1 text-slate-200 placeholder:text-slate-500"
                              placeholder="填写验收备注 / 复现说明（失焦或点击保存自动落库）"
                              value={draft.notes}
                              onChange={(e) =>
                                setItemDrafts({
                                  ...itemDrafts,
                                  [item.id]: { ...draft, notes: e.target.value },
                                })
                              }
                              onBlur={() =>
                                dirty && handleUpdatePlanItem(item, item.manual_status, draft)
                              }
                            />
                            {dirty && (
                              <button
                                onClick={() =>
                                  handleUpdatePlanItem(item, item.manual_status, draft)
                                }
                                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 rounded text-[11px] text-white"
                              >
                                保存
                              </button>
                            )}
                          </div>

                          {item.defects && item.defects.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {item.defects.map((d) => (
                                <a
                                  key={d.id}
                                  href={d.issue_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:underline"
                                >
                                  <Bug className="w-3 h-3" /> {d.scm_type} #{d.issue_number}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Publish QA Verdict Panel */}
                  <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <Send className="w-3.5 h-3.5 text-indigo-400" /> 提交验收结论（回写 PR/MR
                        与飞书）
                      </span>
                      <div className="flex items-center gap-3 text-xs text-slate-300">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={publishForm.post_pr_comment}
                            onChange={(e) =>
                              setPublishForm({ ...publishForm, post_pr_comment: e.target.checked })
                            }
                          />
                          回写 PR/MR 评论
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={publishForm.notify_feishu}
                            onChange={(e) =>
                              setPublishForm({ ...publishForm, notify_feishu: e.target.checked })
                            }
                          />
                          推送飞书卡片
                        </label>
                      </div>
                    </div>

                    <div className="flex gap-2 text-xs">
                      <input
                        className="w-24 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono"
                        placeholder="PR/MR #"
                        value={publishForm.pr_number}
                        onChange={(e) =>
                          setPublishForm({ ...publishForm, pr_number: e.target.value })
                        }
                      />
                      <input
                        className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5"
                        placeholder="填写整体验收总结（如：核心流程通过，可合并发版）"
                        value={publishForm.summary_notes}
                        onChange={(e) =>
                          setPublishForm({ ...publishForm, summary_notes: e.target.value })
                        }
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handlePublishPlanVerdict('approved')}
                        className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs font-medium text-white"
                      >
                        ✅ QA Approved（验收通过）
                      </button>
                      <button
                        onClick={() => handlePublishPlanVerdict('changes_requested')}
                        className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 rounded-lg text-xs font-medium text-white"
                      >
                        ❌ Changes Requested（打回修改）
                      </button>
                    </div>

                    {publishResult && (
                      <div className="bg-surface-900 border border-slate-800 rounded-lg p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-300 font-medium">回写结果：</span>
                            {publishResult.pr_comment_posted && (
                              <span className="text-emerald-300">✓ PR/MR 评论已发布</span>
                            )}
                            {publishResult.pr_comment_error && (
                              <span className="text-amber-300">
                                PR 评论跳过/失败: {publishResult.pr_comment_error}
                              </span>
                            )}
                            {publishResult.feishu_sent && (
                              <span className="text-emerald-300">✓ 飞书卡片已发送</span>
                            )}
                            {publishResult.feishu_error && (
                              <span className="text-amber-300">
                                飞书未发: {publishResult.feishu_error}
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => handleCopy(publishResult.markdown)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded text-[11px]"
                          >
                            <Copy className="w-3 h-3" /> 复制结论 Markdown
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono text-slate-300 bg-surface-950 p-2 rounded overflow-x-auto max-h-40 whitespace-pre-wrap">
                          {publishResult.markdown}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Schedules & Performance Baselines */}
        {tab === 'schedules' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-6xl">
            <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
                <Clock className="w-4 h-4 text-indigo-400" /> 定时回归 / 夜间压测任务
              </h2>
              <form onSubmit={handleCreateSchedule} className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2"
                    placeholder="任务名称"
                    value={newSchedule.name}
                    onChange={(e) => setNewSchedule({ ...newSchedule, name: e.target.value })}
                    required
                  />
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 font-mono"
                    placeholder="Suite ID"
                    value={newSchedule.suite_id}
                    onChange={(e) => setNewSchedule({ ...newSchedule, suite_id: e.target.value })}
                    required
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2 py-2"
                    value={newSchedule.environment_id}
                    onChange={(e) =>
                      setNewSchedule({ ...newSchedule, environment_id: e.target.value })
                    }
                  >
                    <option value="">默认环境</option>
                    {envs.map((env) => (
                      <option key={env.id} value={env.id}>
                        {env.name}
                      </option>
                    ))}
                  </select>
                  <input
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 font-mono"
                    placeholder="分支（main）"
                    value={newSchedule.git_ref}
                    onChange={(e) => setNewSchedule({ ...newSchedule, git_ref: e.target.value })}
                  />
                  <input
                    type="number"
                    min={1}
                    className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 font-mono"
                    placeholder="间隔（分钟）"
                    value={newSchedule.interval_mins}
                    onChange={(e) =>
                      setNewSchedule({ ...newSchedule, interval_mins: e.target.value })
                    }
                  />
                </div>
                <button className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-white font-medium">
                  创建定时任务
                </button>
              </form>

              <div className="divide-y divide-slate-800">
                {schedules.map((sc) => (
                  <div key={sc.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-medium text-slate-100">
                        {sc.name}{' '}
                        <span className="font-mono text-indigo-300 ml-1">({sc.suite_id})</span>
                      </div>
                      <div className="text-slate-400 mt-0.5">
                        分支 `{sc.git_ref}` · 每 {sc.interval_mins} 分钟 · 下次执行{' '}
                        {new Date(sc.next_run_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleToggleSchedule(sc)}
                        className={`px-2 py-1 rounded border text-[11px] ${
                          sc.enabled
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-surface-800 border-slate-700 text-slate-400'
                        }`}
                      >
                        {sc.enabled ? '已启用' : '已暂停'}
                      </button>
                      <button
                        onClick={() => handleDeleteSchedule(sc.id)}
                        className="text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {schedules.length === 0 && (
                  <div className="py-6 text-center text-xs text-slate-500">
                    暂无定时任务，可为接口回归或夜间 k6 压测配置周期执行。
                  </div>
                )}
              </div>
            </div>

            <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
              <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
                <Gauge className="w-4 h-4 text-emerald-400" /> k6 性能基线台账
              </h2>
              <div className="space-y-3">
                {baselines.map((b) => (
                  <div
                    key={b.id}
                    className="bg-surface-800/70 border border-slate-700/80 rounded-lg p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white font-mono">{b.suite_id}</span>
                      <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-mono">
                        {b.git_tag || 'baseline'}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="bg-surface-900 rounded p-1.5">
                        <div className="text-[10px] text-slate-400">P50</div>
                        <div className="font-mono text-slate-100">
                          {b.metrics.p50_ms.toFixed(1)}ms
                        </div>
                      </div>
                      <div className="bg-surface-900 rounded p-1.5">
                        <div className="text-[10px] text-slate-400">P95</div>
                        <div className="font-mono text-emerald-300">
                          {b.metrics.p95_ms.toFixed(1)}ms
                        </div>
                      </div>
                      <div className="bg-surface-900 rounded p-1.5">
                        <div className="text-[10px] text-slate-400">RPS</div>
                        <div className="font-mono text-slate-100">{b.metrics.rps.toFixed(1)}</div>
                      </div>
                      <div className="bg-surface-900 rounded p-1.5">
                        <div className="text-[10px] text-slate-400">错误率</div>
                        <div className="font-mono text-slate-100">
                          {(b.metrics.error_rate * 100).toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                {baselines.length === 0 && (
                  <div className="py-10 text-center text-xs text-slate-500">
                    暂无性能基线。运行一次 k6 压测套件后，在「执行报告」页点击「设为性能基线」即可锁定版本基准。
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
