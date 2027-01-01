import React, { useEffect, useMemo, useState } from 'react';
import {
  Bug,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCode2,
  GitBranch,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import { CodeBlock } from '../components/CodeBlock';
import { LazyYamlEditor } from '../components/LazyYamlEditor';
import { ActionButton, Drawer, NoProjectEmptyState, StatusBadge } from '../components/ui';
import type {
  ManualStatus,
  ManualStep,
  PlanItem,
  ProjectRefs,
  PublishPlanResponse,
  TestCase,
  TestPlan,
} from '../types';

const SAMPLE_MANUAL_YAML = `module: 认证与权限
cases:
  - id: login-invalid-pwd
    title: 错误密码登录应返回明确提示
    priority: P0
    tags: [auth, smoke]
    steps:
      - action: 在登录页输入正确账号和错误密码后点击提交
        expected: 页面提示「用户名或密码错误」，不出现 500 报错
      - action: 连续输错 5 次密码
        expected: 触发限流提示，防止暴力破解`;

const MANUAL_STATUS_OPTIONS: { value: ManualStatus; label: string; activeCls: string }[] = [
  { value: 'pass', label: '通过', activeCls: 'bg-emerald-600 border-emerald-400 text-white' },
  { value: 'fail', label: '失败', activeCls: 'bg-rose-600 border-rose-400 text-white' },
  { value: 'blocked', label: '阻塞', activeCls: 'bg-amber-600 border-amber-400 text-white' },
  { value: 'pending', label: '待测', activeCls: 'bg-slate-600 border-slate-400 text-white' },
];

interface CasesPlansPageProps {
  selectedProjectId: string;
  selectedRef: string;
  selectedPRNumber: number;
  projectRefs: ProjectRefs | null;
  cases: TestCase[];
  plans: TestPlan[];
  selectedPlanId: string;
  seedingDemo: boolean;
  onSelectRef: (ref: string, prNumber?: number) => void;
  onSelectPlan: (planId: string) => void;
  onReloadProject: (pid: string) => Promise<void>;
  onCreateProject: () => void;
  onSeedDemo: () => void;
  onAskConfirm: (title: string, message: string, action: () => Promise<void>) => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

export function CasesPlansPage({
  selectedProjectId,
  selectedRef,
  selectedPRNumber,
  projectRefs,
  cases,
  plans,
  selectedPlanId,
  seedingDemo,
  onSelectRef,
  onSelectPlan,
  onReloadProject,
  onCreateProject,
  onSeedDemo,
  onAskConfirm,
  onCopy,
  onNotify,
}: CasesPlansPageProps) {
  const [subTab, setSubTab] = useState<'plans' | 'cases'>('plans');
  const [itemFilter, setItemFilter] = useState<'all' | 'pending' | 'problem'>('all');
  const [planDetail, setPlanDetail] = useState<{ plan: TestPlan; items: PlanItem[] } | null>(null);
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
  const [publishing, setPublishing] = useState(false);
  const [defectLoadingId, setDefectLoadingId] = useState<string | null>(null);

  // Create/Edit Case Drawer
  const [caseDrawerOpen, setCaseDrawerOpen] = useState(false);
  const [editingCaseId, setEditingCaseId] = useState<string | null>(null);
  const [caseForm, setCaseForm] = useState({
    module_path: '核心功能',
    title: '',
    priority: 'P1' as 'P0' | 'P1' | 'P2' | 'P3',
    steps: [{ action: '', expected: '' }] as ManualStep[],
  });
  const [savingCase, setSavingCase] = useState(false);

  // Git YAML sync bar & YAML Editor Drawer (lazy CodeMirror 6)
  const [syncingGit, setSyncingGit] = useState(false);
  const [showYamlGuide, setShowYamlGuide] = useState(false);
  const [yamlDrawerOpen, setYamlDrawerOpen] = useState(false);
  const [yamlDrawerTitle, setYamlDrawerTitle] = useState('YAML 手工用例编写与导入');
  const [yamlDrawerSub, setYamlDrawerSub] = useState('');
  const [yamlEditorText, setYamlEditorText] = useState(SAMPLE_MANUAL_YAML);
  const [yamlLoadingFile, setYamlLoadingFile] = useState(false);
  const [yamlValidating, setYamlValidating] = useState(false);
  const [yamlImporting, setYamlImporting] = useState(false);
  const [yamlCheck, setYamlCheck] = useState<{ valid: boolean; message: string } | null>(null);

  // Create Plan Drawer with selectable case subset + Git branch sync
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    name: '',
    git_ref: 'main',
    pr_number: '',
    description: '',
    sync_from_git: false,
    selectedCaseIds: [] as string[],
  });
  const [savingPlan, setSavingPlan] = useState(false);

  const caseById = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases]);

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

  if (!selectedProjectId) {
    return (
      <NoProjectEmptyState
        title="先选择一个项目，再管理测试用例与验收计划"
        description="测试用例和发版验收清单都按业务仓库隔离管理。你可以先导入一个演示项目立刻体验完整流程，或者直接注册你自己的仓库。"
        seedingDemo={seedingDemo}
        onCreateProject={onCreateProject}
        onSeedDemo={onSeedDemo}
      />
    );
  }

  const openCreateCase = () => {
    setEditingCaseId(null);
    setCaseForm({
      module_path: '核心功能',
      title: '',
      priority: 'P1',
      steps: [{ action: '', expected: '' }],
    });
    setCaseDrawerOpen(true);
  };

  const openEditCase = (tc: TestCase) => {
    setEditingCaseId(tc.id);
    setCaseForm({
      module_path: tc.module_path || '核心功能',
      title: tc.title,
      priority: tc.priority,
      steps: tc.steps && tc.steps.length > 0 ? tc.steps : [{ action: '', expected: '' }],
    });
    setCaseDrawerOpen(true);
  };

  const openCreatePlan = () => {
    const hasGitManual = cases.some((c) => c.kind === 'manual' && !!c.source_path);
    const activeRef = selectedRef || projectRefs?.default_branch || 'main';
    const defaultName =
      selectedPRNumber > 0 ? `PR #${selectedPRNumber} 验收 (${activeRef})` : `${activeRef} 验收计划`;
    setPlanForm({
      name: defaultName,
      git_ref: activeRef,
      pr_number: selectedPRNumber > 0 ? String(selectedPRNumber) : '',
      description: '',
      sync_from_git: cases.length === 0 || hasGitManual,
      selectedCaseIds: cases.filter((c) => !c.source_path || !hasGitManual).map((c) => c.id),
    });
    setPlanDrawerOpen(true);
  };

  const handleSyncGitCases = async () => {
    if (!selectedProjectId) return;
    setSyncingGit(true);
    try {
      const targetRef = selectedRef || projectRefs?.default_branch || 'main';
      const res = await api.syncManifest(selectedProjectId, targetRef);
      await onReloadProject(selectedProjectId);
      onNotify(
        `已从分支 ${res.git_ref} 同步：Git YAML 手工用例 ${res.synced_manual} 条，自动化套件 ${res.synced_automated} 条`,
      );
    } catch (err) {
      onNotify(`从 Git 同步失败: ${(err as Error).message}`);
    } finally {
      setSyncingGit(false);
    }
  };

  const openYamlWorkbench = () => {
    setYamlDrawerTitle('YAML 手工用例编写与导入');
    setYamlDrawerSub('带语法高亮与 Tab 缩进，可实时校验后直接导入用例库，或复制提交到 Git 仓库');
    setYamlEditorText(SAMPLE_MANUAL_YAML);
    setYamlCheck(null);
    setYamlLoadingFile(false);
    setYamlDrawerOpen(true);
  };

  const openRepoYamlFile = async (sourcePath: string) => {
    if (!selectedProjectId || !sourcePath) return;
    const cleanPath = sourcePath.split('#')[0];
    setYamlDrawerTitle(`查看仓库 YAML：${cleanPath}`);
    setYamlDrawerSub(`分支：${selectedRef || 'main'}（可在编辑器中试改、校验并复制）`);
    setYamlCheck(null);
    setYamlLoadingFile(true);
    setYamlDrawerOpen(true);
    try {
      const file = await api.getProjectFile(selectedProjectId, cleanPath, selectedRef);
      setYamlEditorText(file.content);
    } catch (err) {
      setYamlEditorText(SAMPLE_MANUAL_YAML);
      setYamlCheck({
        valid: false,
        message: `读取 ${cleanPath} 失败: ${(err as Error).message}`,
      });
    } finally {
      setYamlLoadingFile(false);
    }
  };

  const handleValidateManualYaml = async () => {
    setYamlValidating(true);
    try {
      const res = await api.validateYaml('manual', yamlEditorText);
      if (res.valid) {
        setYamlCheck({
          valid: true,
          message: `校验通过：共解析出 ${res.count ?? 0} 条手工用例`,
        });
      } else {
        setYamlCheck({ valid: false, message: res.error || 'YAML 格式不合法' });
      }
    } catch (err) {
      setYamlCheck({ valid: false, message: (err as Error).message });
    } finally {
      setYamlValidating(false);
    }
  };

  const handleImportManualYaml = async () => {
    if (!selectedProjectId) return;
    setYamlImporting(true);
    try {
      const res = await api.importManualYaml(selectedProjectId, yamlEditorText);
      await onReloadProject(selectedProjectId);
      setYamlDrawerOpen(false);
      setSubTab('cases');
      onNotify(`已从 YAML 成功导入 ${res.imported} 条手工用例`);
    } catch (err) {
      setYamlCheck({ valid: false, message: (err as Error).message });
    } finally {
      setYamlImporting(false);
    }
  };

  const handleSaveCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!caseForm.title.trim()) return;
    setSavingCase(true);
    const cleanedSteps = caseForm.steps.filter((s) => s.action.trim() || s.expected.trim());
    try {
      if (editingCaseId) {
        const cur = caseById.get(editingCaseId);
        await api.updateCase(editingCaseId, {
          project_id: selectedProjectId,
          module_path: caseForm.module_path,
          title: caseForm.title,
          priority: caseForm.priority,
          kind: cur?.kind || 'manual',
          source_path: cur?.source_path,
          suite_id: cur?.suite_id,
          tags: cur?.tags || [],
          steps: cleanedSteps,
        });
        onNotify('已更新测试用例');
      } else {
        await api.createCase(selectedProjectId, {
          module_path: caseForm.module_path,
          title: caseForm.title,
          priority: caseForm.priority,
          kind: 'manual',
          tags: [],
          steps: cleanedSteps,
        });
        onNotify('已新建手工用例');
      }
      setCaseDrawerOpen(false);
      await onReloadProject(selectedProjectId);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingCase(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planForm.name.trim()) return;
    setSavingPlan(true);
    try {
      const plan = await api.createPlan(selectedProjectId, {
        name: planForm.name,
        description: planForm.description,
        git_ref: planForm.git_ref || 'main',
        pr_number: planForm.pr_number ? Number(planForm.pr_number) : 0,
        case_ids: planForm.selectedCaseIds,
        sync_from_git: planForm.sync_from_git,
      });
      setPlanDrawerOpen(false);
      await onReloadProject(selectedProjectId);
      onSelectPlan(plan.id);
      setSubTab('plans');
      onNotify(
        planForm.sync_from_git
          ? `已从分支 ${plan.git_ref} 拉取 YAML 用例快照并创建验收计划「${plan.name}」`
          : `已创建验收计划「${plan.name}」（关联 ${planForm.selectedCaseIds.length} 条用例）`,
      );
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingPlan(false);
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
      onNotify((err as Error).message);
    }
  };

  const handleCreatePlanItemDefect = async (item: PlanItem) => {
    setDefectLoadingId(item.id);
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
      onNotify(`已为该用例创建 Issue #${link.issue_number}`);
      if (selectedPlanId) {
        setPlanDetail(await api.getPlanDetail(selectedPlanId));
      }
    } catch (err) {
      onNotify(`提单失败: ${(err as Error).message}`);
    } finally {
      setDefectLoadingId(null);
    }
  };

  const handlePublishPlanVerdict = async (verdict: 'approved' | 'changes_requested') => {
    if (!selectedPlanId) return;
    setPublishing(true);
    try {
      const res = await api.publishPlanVerdict(selectedPlanId, {
        verdict,
        pr_number: publishForm.pr_number ? Number(publishForm.pr_number) : undefined,
        summary_notes: publishForm.summary_notes,
        post_pr_comment: publishForm.post_pr_comment,
        notify_feishu: publishForm.notify_feishu,
      });
      setPublishResult(res);
      await onReloadProject(selectedProjectId);
      setPlanDetail(await api.getPlanDetail(selectedPlanId));
      onNotify(verdict === 'approved' ? '已提交「验收通过」结论' : '已提交「打回修改」结论');
    } catch (err) {
      onNotify(`提交验收结论失败: ${(err as Error).message}`);
    } finally {
      setPublishing(false);
    }
  };

  const totalItems = planDetail?.items.length || 0;
  const passCnt = planDetail?.items.filter((i) => i.manual_status === 'pass').length || 0;
  const failCnt = planDetail?.items.filter((i) => i.manual_status === 'fail').length || 0;
  const blockedCnt = planDetail?.items.filter((i) => i.manual_status === 'blocked').length || 0;
  const pendingCnt = planDetail?.items.filter((i) => i.manual_status === 'pending').length || 0;

  const visibleItems = (planDetail?.items || []).filter((it) => {
    if (itemFilter === 'pending') return it.manual_status === 'pending';
    if (itemFilter === 'problem')
      return it.manual_status === 'fail' || it.manual_status === 'blocked';
    return true;
  });

  return (
    <div className="space-y-5 max-w-6xl">
      {/* Header + Sub-tabs */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">用例与人工验收</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            在「用例库」维护验证步骤，在「人工验收计划」里逐条打勾、记备注、提 Issue 并回写 PR/飞书
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ActionButton variant="ghost" onClick={openYamlWorkbench}>
            <FileCode2 className="w-3.5 h-3.5 text-sky-400" /> YAML 编写 / 导入
          </ActionButton>
          <ActionButton variant="ghost" onClick={openCreateCase}>
            <Plus className="w-3.5 h-3.5" /> 新建手工用例
          </ActionButton>
          <ActionButton variant="success" onClick={openCreatePlan}>
            <Plus className="w-3.5 h-3.5" /> 新建验收计划
          </ActionButton>
        </div>
      </div>

      {/* Sub-navigation bar (full width, clean separation) */}
      <div className="flex items-center gap-2 border-b border-slate-800">
        <button
          onClick={() => setSubTab('plans')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition ${
            subTab === 'plans'
              ? 'border-indigo-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" /> 人工验收计划 ({plans.length})
        </button>
        <button
          onClick={() => setSubTab('cases')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition ${
            subTab === 'cases'
              ? 'border-indigo-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <ListChecks className="w-4 h-4" /> 用例库 ({cases.length})
        </button>
      </div>

      {/* Sub-tab 1: Acceptance Plans (Full Width) */}
      {subTab === 'plans' && (
        <div className="space-y-4">
          {plans.length === 0 ? (
            <div className="bg-surface-900 border border-dashed border-slate-700 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-300">当前项目还没有验收计划</p>
              <p className="text-xs text-slate-500">
                每次 PR 预览或发版前，新建一个验收计划勾选要测的用例，完成后可一键发飞书或评论到 PR。
              </p>
              <ActionButton variant="success" onClick={openCreatePlan}>
                <Plus className="w-3.5 h-3.5" /> 创建第一个验收计划
              </ActionButton>
            </div>
          ) : (
            <>
              {/* Plan selector pills */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex gap-2 flex-wrap">
                  {plans.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => onSelectPlan(p.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-2 transition ${
                        selectedPlanId === p.id
                          ? 'bg-indigo-500/20 border-indigo-400 text-white font-medium'
                          : 'bg-surface-900 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <span>
                        {p.name} ({p.git_ref}
                        {p.pr_number ? ` #${p.pr_number}` : ''})
                      </span>
                      <StatusBadge status={p.status} />
                    </button>
                  ))}
                </div>
                {selectedPlanId && (
                  <ActionButton
                    variant="ghost"
                    size="xs"
                    onClick={() => onCopy(window.location.href)}
                  >
                    <Copy className="w-3 h-3" /> 复制验收链接
                  </ActionButton>
                )}
              </div>

              {planDetail && (
                <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-5">
                  {/* Visual Progress Bar + Filter */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                      <div className="flex items-center gap-4">
                        <span className="text-emerald-300 font-medium">通过 {passCnt}</span>
                        <span className="text-rose-300 font-medium">失败 {failCnt}</span>
                        <span className="text-amber-300 font-medium">阻塞 {blockedCnt}</span>
                        <span className="text-slate-400">待测 {pendingCnt}</span>
                        <span className="text-slate-500">共 {totalItems} 条</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {[
                          { id: 'all', label: '全部' },
                          { id: 'pending', label: `只看待测 (${pendingCnt})` },
                          { id: 'problem', label: `只看失败/阻塞 (${failCnt + blockedCnt})` },
                        ].map((f) => (
                          <button
                            key={f.id}
                            onClick={() => setItemFilter(f.id as 'all' | 'pending' | 'problem')}
                            className={`px-2.5 py-1 rounded-md border text-[11px] ${
                              itemFilter === f.id
                                ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                                : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {totalItems > 0 && (
                      <div className="h-2 w-full bg-surface-800 rounded-full overflow-hidden flex">
                        <div
                          className="bg-emerald-500 transition-all"
                          style={{ width: `${(passCnt / totalItems) * 100}%` }}
                        />
                        <div
                          className="bg-rose-500 transition-all"
                          style={{ width: `${(failCnt / totalItems) * 100}%` }}
                        />
                        <div
                          className="bg-amber-500 transition-all"
                          style={{ width: `${(blockedCnt / totalItems) * 100}%` }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Checklist items */}
                  <div className="divide-y divide-slate-800">
                    {visibleItems.map((item) => {
                      const draft = itemDrafts[item.id] || {
                        assignee: item.assignee || '',
                        notes: item.notes || '',
                      };
                      const dirty =
                        draft.assignee !== (item.assignee || '') ||
                        draft.notes !== (item.notes || '');
                      const fullCase = caseById.get(item.case_id);
                      const steps =
                        item.steps && item.steps.length > 0 ? item.steps : fullCase?.steps;
                      const sourcePath = item.source_path || fullCase?.source_path;
                      return (
                        <div key={item.id} className="py-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-4 flex-wrap">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-mono text-indigo-400">
                                  {item.priority}
                                </span>
                                <span className="text-xs px-1.5 py-0.5 rounded bg-surface-800 text-slate-400">
                                  {item.module_path}
                                </span>
                                <span className="text-sm font-medium text-white">
                                  {item.case_title}
                                </span>
                                {sourcePath && item.kind === 'manual' && (
                                  <button
                                    type="button"
                                    onClick={() => openRepoYamlFile(sourcePath)}
                                    title={`点击查看仓库 YAML 源文件：${sourcePath}`}
                                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono hover:bg-emerald-500/25 transition"
                                  >
                                    <GitBranch className="w-2.5 h-2.5" /> {sourcePath}
                                  </button>
                                )}
                              </div>
                              {steps && steps.length > 0 && (
                                <div className="text-xs text-slate-400 pl-2 border-l-2 border-slate-800 space-y-0.5">
                                  {steps.map((s, idx) => (
                                    <div key={idx}>
                                      <span className="text-slate-500">{idx + 1}.</span> {s.action}{' '}
                                      <span className="text-emerald-400/80">→ 预期：{s.expected}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {MANUAL_STATUS_OPTIONS.map((opt) => (
                                <button
                                  key={opt.value}
                                  onClick={() => handleUpdatePlanItem(item, opt.value)}
                                  className={`px-2.5 py-1 text-xs rounded-md border transition ${
                                    item.manual_status === opt.value
                                      ? opt.activeCls
                                      : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                              {(item.manual_status === 'fail' ||
                                item.manual_status === 'blocked') && (
                                <ActionButton
                                  variant="danger"
                                  size="xs"
                                  loading={defectLoadingId === item.id}
                                  onClick={() => handleCreatePlanItemDefect(item)}
                                >
                                  <Bug className="w-3 h-3" /> 提 Issue
                                </ActionButton>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 text-xs">
                            <input
                              className="w-28 bg-surface-800/80 border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-slate-200 placeholder:text-slate-500"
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
                              className="flex-1 bg-surface-800/80 border border-slate-700/80 rounded-lg px-3 py-1.5 text-slate-200 placeholder:text-slate-500"
                              placeholder="记录验收备注或 Bug 复现说明（离开输入框自动保存）"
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
                              <ActionButton
                                variant="primary"
                                size="xs"
                                onClick={() =>
                                  handleUpdatePlanItem(item, item.manual_status, draft)
                                }
                              >
                                保存
                              </ActionButton>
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
                    {visibleItems.length === 0 && (
                      <div className="py-8 text-center text-xs text-slate-500">
                        当前筛选条件下没有匹配条目。
                      </div>
                    )}
                  </div>

                  {/* Publish Verdict Panel */}
                  <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <Send className="w-3.5 h-3.5 text-indigo-400" /> 提交验收结论（同步 PR/MR 与飞书群）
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
                        className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-3 py-1.5"
                        placeholder="填写整体验收总结（例如：核心流程全部通过，可合并上线）"
                        value={publishForm.summary_notes}
                        onChange={(e) =>
                          setPublishForm({ ...publishForm, summary_notes: e.target.value })
                        }
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <ActionButton
                        variant="success"
                        size="sm"
                        loading={publishing}
                        onClick={() => handlePublishPlanVerdict('approved')}
                      >
                        ✅ 验收通过（QA Approved）
                      </ActionButton>
                      <ActionButton
                        variant="danger"
                        size="sm"
                        loading={publishing}
                        onClick={() => handlePublishPlanVerdict('changes_requested')}
                      >
                        ❌ 打回修改（Changes Requested）
                      </ActionButton>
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
                                PR 评论跳过: {publishResult.pr_comment_error}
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
                          <ActionButton
                            variant="ghost"
                            size="xs"
                            onClick={() => onCopy(publishResult.markdown)}
                          >
                            <Copy className="w-3 h-3" /> 复制结论 Markdown
                          </ActionButton>
                        </div>
                        <CodeBlock
                          code={publishResult.markdown}
                          language="markdown"
                          title="QA 验收结论 Markdown"
                          showLineNumbers={false}
                          maxHeightClass="max-h-48"
                          onCopy={onCopy}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Sub-tab 2: Test Case Catalog (Full Width) */}
      {subTab === 'cases' && (
        <div className="space-y-3">
          <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 flex-wrap text-sm">
              <div>
                <span className="font-medium text-white">全部测试用例 ({cases.length})</span>
                <span className="ml-2 text-xs text-slate-500">
                  支持 Git 仓库 <code className="text-slate-300">tests/manual/*.yaml</code> 与 Web 临时手工用例共存
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-surface-950 border border-slate-700 rounded-lg px-2 py-1 text-xs">
                  <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
                  <select
                    className="bg-transparent text-emerald-200 font-mono focus:outline-none max-w-[180px]"
                    value={selectedRef || 'main'}
                    onChange={(e) => onSelectRef(e.target.value, 0)}
                  >
                    {(projectRefs?.branches || [{ name: selectedRef || 'main' }]).map((b) => (
                      <option key={b.name} value={b.name} className="bg-surface-900">
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <ActionButton
                  variant="primary"
                  size="xs"
                  loading={syncingGit}
                  onClick={handleSyncGitCases}
                >
                  <RefreshCw className="w-3 h-3" /> 从 {selectedRef || 'main'} 同步 YAML
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="xs"
                  onClick={() => setShowYamlGuide((v) => !v)}
                >
                  <FileCode2 className="w-3 h-3" /> {showYamlGuide ? '收起模板' : 'YAML 模板'}
                </ActionButton>
              </div>
            </div>

            {showYamlGuide && (
              <div className="px-4 py-3 bg-surface-950/80 border-b border-slate-800 space-y-2.5 text-xs">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-slate-300">
                    在业务仓库新增 <code className="text-emerald-300">tests/manual/auth.yaml</code>
                    （可在 <code className="text-slate-200">.testops.yaml</code> 中用{' '}
                    <code className="text-slate-200">manual_path</code> 自定义目录），提交 PR 后即可按分支同步与生成验收快照：
                  </span>
                  <ActionButton variant="primary" size="xs" onClick={openYamlWorkbench}>
                    <FileCode2 className="w-3 h-3" /> 在 YAML 编辑器中编写/导入
                  </ActionButton>
                </div>
                <CodeBlock
                  code={SAMPLE_MANUAL_YAML}
                  language="yaml"
                  title="tests/manual/auth.yaml（示例模板）"
                  onCopy={onCopy}
                />
              </div>
            )}

            <div className="divide-y divide-slate-800">
              {cases.map((tc) => {
                const isGitManual = tc.kind === 'manual' && !!tc.source_path;
                return (
                  <div
                    key={tc.id}
                    className="px-4 py-3.5 flex items-start justify-between gap-4 hover:bg-surface-800/30"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono text-indigo-400">{tc.priority}</span>
                        <span className="text-xs px-1.5 py-0.5 rounded bg-surface-800 text-slate-400">
                          {tc.module_path}
                        </span>
                        <span className="text-sm font-medium text-white">{tc.title}</span>
                        {tc.kind === 'automated' ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-800 border border-slate-700 text-slate-400">
                            仓库自动化
                          </span>
                        ) : isGitManual ? (
                          <button
                            type="button"
                            onClick={() => tc.source_path && openRepoYamlFile(tc.source_path)}
                            title="点击查看仓库 YAML 源文件"
                            className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono hover:bg-emerald-500/25 transition"
                          >
                            <GitBranch className="w-2.5 h-2.5" /> Git YAML · {tc.source_path}
                          </button>
                        ) : (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-800 border border-slate-700 text-slate-400">
                            Web 手工
                          </span>
                        )}
                      </div>
                      {tc.steps && tc.steps.length > 0 && (
                        <div className="text-xs text-slate-400 pl-2 border-l-2 border-slate-800 space-y-0.5">
                          {tc.steps.map((s, idx) => (
                            <div key={idx}>
                              {idx + 1}. {s.action} →{' '}
                              <span className="text-emerald-400/80">{s.expected}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {tc.kind === 'manual' && !isGitManual && (
                        <ActionButton variant="ghost" size="xs" onClick={() => openEditCase(tc)}>
                          <Pencil className="w-3 h-3" /> 编辑
                        </ActionButton>
                      )}
                      <ActionButton
                        variant="ghost"
                        size="xs"
                        onClick={() =>
                          onAskConfirm(
                            `删除用例「${tc.title}」`,
                            isGitManual
                              ? '这只会删除平台缓存记录，下次从 Git 同步该分支时将自动重新拉取。'
                              : '删除后将从用例库和关联的验收计划中移除。',
                            async () => {
                              await api.deleteCase(tc.id);
                              await onReloadProject(selectedProjectId);
                              onNotify('已删除用例');
                            },
                          )
                        }
                      >
                        <Trash2 className="w-3 h-3 text-rose-400" />
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
              {cases.length === 0 && (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-slate-400">用例库还是空的</p>
                  <div className="flex items-center justify-center gap-2">
                    <ActionButton variant="primary" loading={syncingGit} onClick={handleSyncGitCases}>
                      <RefreshCw className="w-3.5 h-3.5" /> 从 Git 同步 YAML / 套件
                    </ActionButton>
                    <ActionButton variant="ghost" onClick={openCreateCase}>
                      <Plus className="w-3.5 h-3.5" /> 手动新建 Web 用例
                    </ActionButton>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Drawer: CodeMirror 6 YAML Workbench & Repo File Viewer */}
      <Drawer
        open={yamlDrawerOpen}
        title={yamlDrawerTitle}
        subtitle={yamlDrawerSub}
        onClose={() => setYamlDrawerOpen(false)}
      >
        <div className="space-y-3 text-xs">
          {yamlLoadingFile ? (
            <div className="py-10 text-center text-slate-400 font-mono">
              正在从分支 {selectedRef || 'main'} 加载 YAML 源文件...
            </div>
          ) : (
            <LazyYamlEditor
              value={yamlEditorText}
              onChange={(val) => {
                setYamlEditorText(val);
                if (yamlCheck) setYamlCheck(null);
              }}
              minHeight="320px"
              maxHeight="480px"
            />
          )}

          {yamlCheck && (
            <div
              className={`rounded-lg px-3 py-2 border font-mono ${
                yamlCheck.valid
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {yamlCheck.valid ? '✓ ' : '✗ '}
              {yamlCheck.message}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <ActionButton variant="ghost" size="xs" onClick={() => onCopy(yamlEditorText)}>
              <Copy className="w-3 h-3" /> 复制 YAML
            </ActionButton>
            <div className="flex items-center gap-2">
              <ActionButton
                variant="ghost"
                size="xs"
                loading={yamlValidating}
                onClick={handleValidateManualYaml}
              >
                <CheckCircle2 className="w-3 h-3 text-sky-400" /> 校验语法
              </ActionButton>
              <ActionButton
                variant="success"
                size="xs"
                loading={yamlImporting}
                onClick={handleImportManualYaml}
              >
                <Upload className="w-3 h-3" /> 导入到当前用例库
              </ActionButton>
            </div>
          </div>
        </div>
      </Drawer>

      {/* Drawer: Create / Edit Manual Case */}
      <Drawer
        open={caseDrawerOpen}
        title={editingCaseId ? '编辑测试用例' : '新建手工测试用例'}
        subtitle="支持添加多条验证步骤与预期结果"
        onClose={() => setCaseDrawerOpen(false)}
      >
        <form onSubmit={handleSaveCase} className="space-y-4 text-sm">
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="text-xs text-slate-400">所属模块</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                value={caseForm.module_path}
                onChange={(e) => setCaseForm({ ...caseForm, module_path: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">优先级</label>
              <select
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2"
                value={caseForm.priority}
                onChange={(e) =>
                  setCaseForm({
                    ...caseForm,
                    priority: e.target.value as 'P0' | 'P1' | 'P2' | 'P3',
                  })
                }
              >
                <option value="P0">P0（核心）</option>
                <option value="P1">P1（重要）</option>
                <option value="P2">P2（普通）</option>
                <option value="P3">P3（低）</option>
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-400">用例标题 *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
              placeholder="如：登录页输入错误密码应提示明确错误信息"
              value={caseForm.title}
              onChange={(e) => setCaseForm({ ...caseForm, title: e.target.value })}
              required
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">验证步骤与预期结果</label>
              <button
                type="button"
                onClick={() =>
                  setCaseForm({
                    ...caseForm,
                    steps: [...caseForm.steps, { action: '', expected: '' }],
                  })
                }
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                + 添加步骤
              </button>
            </div>
            {caseForm.steps.map((s, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500 w-4">{idx + 1}.</span>
                <input
                  className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                  placeholder="操作步骤"
                  value={s.action}
                  onChange={(e) => {
                    const next = [...caseForm.steps];
                    next[idx] = { ...s, action: e.target.value };
                    setCaseForm({ ...caseForm, steps: next });
                  }}
                />
                <input
                  className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
                  placeholder="预期结果"
                  value={s.expected}
                  onChange={(e) => {
                    const next = [...caseForm.steps];
                    next[idx] = { ...s, expected: e.target.value };
                    setCaseForm({ ...caseForm, steps: next });
                  }}
                />
                {caseForm.steps.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setCaseForm({
                        ...caseForm,
                        steps: caseForm.steps.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-slate-500 hover:text-rose-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setCaseDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton type="submit" variant="primary" loading={savingCase}>
              保存用例
            </ActionButton>
          </div>
        </form>
      </Drawer>

      {/* Drawer: Create Acceptance Plan with Case Subset Picker */}
      <Drawer
        open={planDrawerOpen}
        title="新建发版 / PR 验收计划"
        subtitle="勾选本次需要人工验收的用例范围"
        onClose={() => setPlanDrawerOpen(false)}
      >
        <form onSubmit={handleCreatePlan} className="space-y-4 text-sm">
          <div>
            <label className="text-xs text-slate-400">计划名称 *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
              placeholder="如：v1.3.0 发版验收 / PR #61 验收"
              value={planForm.name}
              onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-400">目标分支 / PR</label>
              {projectRefs && projectRefs.branches.length > 0 ? (
                <select
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 font-mono text-xs"
                  value={planForm.git_ref}
                  onChange={(e) => {
                    const nextRef = e.target.value;
                    const matchedPR = projectRefs.pull_requests.find((p) => p.branch === nextRef);
                    setPlanForm({
                      ...planForm,
                      git_ref: nextRef,
                      pr_number: matchedPR ? String(matchedPR.number) : planForm.pr_number,
                    });
                  }}
                >
                  {!projectRefs.branches.some((b) => b.name === planForm.git_ref) &&
                    planForm.git_ref && (
                      <option value={planForm.git_ref}>{planForm.git_ref}</option>
                    )}
                  {projectRefs.branches.map((b) => {
                    const pr = projectRefs.pull_requests.find((p) => p.branch === b.name);
                    return (
                      <option key={b.name} value={b.name}>
                        {b.name}
                        {pr ? ` (PR #${pr.number})` : ''}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <input
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                  value={planForm.git_ref}
                  onChange={(e) => setPlanForm({ ...planForm, git_ref: e.target.value })}
                />
              )}
            </div>
            <div>
              <label className="text-xs text-slate-400">关联 PR / MR 号（可选）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                placeholder="选 PR 分支会自动带入"
                value={planForm.pr_number}
                onChange={(e) => setPlanForm({ ...planForm, pr_number: e.target.value })}
              />
            </div>
          </div>

          {/* Git-Native YAML Snapshot Toggle */}
          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={planForm.sync_from_git}
              onChange={(e) => setPlanForm({ ...planForm, sync_from_git: e.target.checked })}
            />
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-emerald-200 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5" /> 从目标分支拉取{' '}
                <code>tests/manual/*.yaml</code>（分支版本快照）
              </div>
              <div className="text-[11px] text-slate-400">
                勾选后将自动检出 <code className="text-slate-200">{planForm.git_ref || 'main'}</code>{' '}
                分支的 YAML 手工用例并固化为当前计划快照，多分支并发验收互不覆盖。
              </div>
            </div>
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">
                {planForm.sync_from_git
                  ? `额外选入已有用例（可选，已选 ${planForm.selectedCaseIds.length}/${cases.length}）`
                  : `选入用例 (${planForm.selectedCaseIds.length}/${cases.length})`}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPlanForm({ ...planForm, selectedCaseIds: cases.map((c) => c.id) })
                  }
                  className="text-indigo-400 hover:text-indigo-300"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPlanForm({
                      ...planForm,
                      selectedCaseIds: cases.filter((c) => c.priority === 'P0').map((c) => c.id),
                    })
                  }
                  className="text-indigo-400 hover:text-indigo-300"
                >
                  仅选 P0
                </button>
                <button
                  type="button"
                  onClick={() => setPlanForm({ ...planForm, selectedCaseIds: [] })}
                  className="text-slate-400 hover:text-white"
                >
                  清空
                </button>
              </div>
            </div>
            <div className="max-h-52 overflow-y-auto bg-surface-950/60 border border-slate-800 rounded-lg divide-y divide-slate-800/80">
              {cases.map((tc) => {
                const checked = planForm.selectedCaseIds.includes(tc.id);
                return (
                  <label
                    key={tc.id}
                    className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-surface-800/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...planForm.selectedCaseIds, tc.id]
                          : planForm.selectedCaseIds.filter((id) => id !== tc.id);
                        setPlanForm({ ...planForm, selectedCaseIds: next });
                      }}
                    />
                    <span className="font-mono text-indigo-400">{tc.priority}</span>
                    <span className="text-slate-500">[{tc.module_path}]</span>
                    <span className="text-slate-200 truncate">{tc.title}</span>
                  </label>
                );
              })}
              {cases.length === 0 && (
                <div className="px-3 py-4 text-center text-xs text-slate-500">
                  当前用例库为空，可直接勾选上方「从目标分支拉取 YAML」创建验收计划。
                </div>
              )}
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setPlanDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton
              type="submit"
              variant="success"
              loading={savingPlan}
              disabled={!planForm.sync_from_git && planForm.selectedCaseIds.length === 0}
            >
              创建验收计划
            </ActionButton>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
