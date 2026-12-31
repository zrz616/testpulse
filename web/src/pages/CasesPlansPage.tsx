import React, { useEffect, useState } from 'react';
import { Bug, Copy, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { api } from '../api';
import { ActionButton, Drawer, StatusBadge } from '../components/ui';
import type {
  ManualStatus,
  ManualStep,
  PlanItem,
  PublishPlanResponse,
  TestCase,
  TestPlan,
} from '../types';

interface CasesPlansPageProps {
  selectedProjectId: string;
  cases: TestCase[];
  plans: TestPlan[];
  selectedPlanId: string;
  onSelectPlan: (planId: string) => void;
  onReloadProject: (pid: string) => Promise<void>;
  onAskConfirm: (title: string, message: string, action: () => Promise<void>) => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

export function CasesPlansPage({
  selectedProjectId,
  cases,
  plans,
  selectedPlanId,
  onSelectPlan,
  onReloadProject,
  onAskConfirm,
  onCopy,
  onNotify,
}: CasesPlansPageProps) {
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
    module_path: 'core',
    title: '',
    priority: 'P1' as 'P0' | 'P1' | 'P2' | 'P3',
    steps: [{ action: '', expected: '' }] as ManualStep[],
  });
  const [savingCase, setSavingCase] = useState(false);

  // Create Plan Drawer
  const [planDrawerOpen, setPlanDrawerOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    name: '',
    git_ref: 'main',
    pr_number: '',
    description: '',
  });
  const [savingPlan, setSavingPlan] = useState(false);

  const caseById = new Map(cases.map((c) => [c.id, c]));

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

  const openCreateCase = () => {
    setEditingCaseId(null);
    setCaseForm({
      module_path: 'core',
      title: '',
      priority: 'P1',
      steps: [{ action: '', expected: '' }],
    });
    setCaseDrawerOpen(true);
  };

  const openEditCase = (tc: TestCase) => {
    setEditingCaseId(tc.id);
    setCaseForm({
      module_path: tc.module_path || 'core',
      title: tc.title,
      priority: tc.priority,
      steps:
        tc.steps && tc.steps.length > 0 ? tc.steps : [{ action: '', expected: '' }],
    });
    setCaseDrawerOpen(true);
  };

  const handleSaveCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !caseForm.title.trim()) return;
    setSavingCase(true);
    const cleanedSteps = caseForm.steps.filter(
      (s) => s.action.trim() || s.expected.trim(),
    );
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
    if (!selectedProjectId || !planForm.name.trim()) return;
    setSavingPlan(true);
    try {
      const plan = await api.createPlan(selectedProjectId, {
        name: planForm.name,
        description: planForm.description,
        git_ref: planForm.git_ref || 'main',
        pr_number: planForm.pr_number ? Number(planForm.pr_number) : 0,
        case_ids: cases.map((c) => c.id),
      });
      setPlanDrawerOpen(false);
      setPlanForm({ name: '', git_ref: 'main', pr_number: '', description: '' });
      await onReloadProject(selectedProjectId);
      onSelectPlan(plan.id);
      onNotify(`已创建验收计划 ${plan.name}（关联 ${cases.length} 条用例）`);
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
      onNotify(`已为人工用例创建 Issue #${link.issue_number}`);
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
      onNotify(verdict === 'approved' ? '已提交验收通过结论' : '已提交打回修改结论');
    } catch (err) {
      onNotify(`提交验收结论失败: ${(err as Error).message}`);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">用例目录与人工验收计划</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            手工验收 + 仓库自动化用例统一台账，支持行内备注、一键提 Issue 与验收结论回写
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton variant="ghost" disabled={!selectedProjectId} onClick={openCreateCase}>
            <Plus className="w-3.5 h-3.5" /> 新建手工用例
          </ActionButton>
          <ActionButton
            variant="success"
            disabled={!selectedProjectId}
            onClick={() => setPlanDrawerOpen(true)}
          >
            <Plus className="w-3.5 h-3.5" /> 新建验收计划
          </ActionButton>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Test Case Catalog */}
        <div className="lg:col-span-5 bg-surface-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[78vh]">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-sm font-medium">
            <span>用例目录 ({cases.length})</span>
            <span className="text-xs text-slate-500">手工 + .testops.yaml</span>
          </div>
          <div className="divide-y divide-slate-800 overflow-y-auto flex-1 px-4">
            {cases.map((tc) => (
              <div key={tc.id} className="py-3 flex items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-indigo-400 font-mono">{tc.priority}</span>
                    <span className="text-slate-500">[{tc.module_path}]</span>
                    <span className="text-slate-100 font-medium">{tc.title}</span>
                  </div>
                  {tc.steps && tc.steps.length > 0 && (
                    <div className="text-[11px] text-slate-500 mt-1 space-y-0.5">
                      {tc.steps.map((s, idx) => (
                        <div key={idx}>
                          {idx + 1}. {s.action} → {s.expected}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-surface-800 text-slate-400 text-[10px]">
                    {tc.kind}
                  </span>
                  {tc.kind === 'manual' && (
                    <button
                      onClick={() => openEditCase(tc)}
                      className="p-1 text-slate-500 hover:text-white"
                      title="编辑用例"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() =>
                      onAskConfirm(
                        `删除用例「${tc.title}」`,
                        '删除后将从用例目录和关联的验收计划中移除。',
                        async () => {
                          await api.deleteCase(tc.id);
                          await onReloadProject(selectedProjectId);
                          onNotify('已删除用例');
                        },
                      )
                    }
                    className="p-1 text-slate-500 hover:text-rose-400"
                    title="删除用例"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {cases.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-500">
                暂无用例，点击右上角「新建手工用例」或前往项目页同步 `.testops.yaml`。
              </div>
            )}
          </div>
        </div>

        {/* Right: Acceptance Plans */}
        <div className="lg:col-span-7 bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-semibold text-white text-sm">发版 / PR 人工验收计划</h2>
            {selectedPlanId && (
              <ActionButton variant="ghost" size="xs" onClick={() => onCopy(window.location.href)}>
                <Copy className="w-3 h-3" /> 复制验收链接
              </ActionButton>
            )}
          </div>

          <div className="flex gap-2 flex-wrap">
            {plans.map((p) => (
              <button
                key={p.id}
                onClick={() => onSelectPlan(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs border flex items-center gap-1.5 transition ${
                  selectedPlanId === p.id
                    ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                    : 'bg-surface-800 border-slate-700 text-slate-300 hover:border-slate-600'
                }`}
              >
                <span>
                  {p.name} ({p.git_ref}
                  {p.pr_number ? ` #${p.pr_number}` : ''})
                </span>
                <StatusBadge status={p.status} />
              </button>
            ))}
            {plans.length === 0 && (
              <div className="text-xs text-slate-500 py-4">
                暂无验收计划，点击右上角「新建验收计划」开始发版或 PR 验收。
              </div>
            )}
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
                            <div className="text-[11px] text-slate-400 mt-0.5 space-y-0.5">
                              {fullCase.steps.map((s, idx) => (
                                <div key={idx}>
                                  {idx + 1}. {s.action} → 预期：{s.expected}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {(['pass', 'fail', 'blocked', 'pending'] as ManualStatus[]).map((st) => (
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
                          ))}
                          {(item.manual_status === 'fail' || item.manual_status === 'blocked') && (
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
                          placeholder="填写验收备注 / 复现说明（失焦自动保存）"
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
                            onClick={() => handleUpdatePlanItem(item, item.manual_status, draft)}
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
              </div>

              {/* Publish Verdict */}
              <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5 text-indigo-400" /> 提交验收结论（回写 PR/MR 与飞书）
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
                  <ActionButton
                    variant="success"
                    size="sm"
                    loading={publishing}
                    onClick={() => handlePublishPlanVerdict('approved')}
                  >
                    ✅ QA Approved（验收通过）
                  </ActionButton>
                  <ActionButton
                    variant="danger"
                    size="sm"
                    loading={publishing}
                    onClick={() => handlePublishPlanVerdict('changes_requested')}
                  >
                    ❌ Changes Requested（打回修改）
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
                      <ActionButton
                        variant="ghost"
                        size="xs"
                        onClick={() => onCopy(publishResult.markdown)}
                      >
                        <Copy className="w-3 h-3" /> 复制结论 Markdown
                      </ActionButton>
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

      {/* Drawer: Create / Edit Manual Case */}
      <Drawer
        open={caseDrawerOpen}
        title={editingCaseId ? '编辑测试用例' : '新建手工测试用例'}
        subtitle="支持添加多条操作步骤与预期结果"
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
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
                <option value="P3">P3</option>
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

      {/* Drawer: Create Acceptance Plan */}
      <Drawer
        open={planDrawerOpen}
        title="新建发版 / PR 验收计划"
        subtitle={`将自动关联当前项目下 ${cases.length} 条用例`}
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
              <label className="text-xs text-slate-400">目标分支 / Tag</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                value={planForm.git_ref}
                onChange={(e) => setPlanForm({ ...planForm, git_ref: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">关联 PR / MR 号（可选）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                placeholder="如 61"
                value={planForm.pr_number}
                onChange={(e) => setPlanForm({ ...planForm, pr_number: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-400">备注说明（可选）</label>
            <textarea
              rows={3}
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 text-xs"
              placeholder="本次发版变更范围或重点关注项..."
              value={planForm.description}
              onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setPlanDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton type="submit" variant="success" loading={savingPlan}>
              创建计划
            </ActionButton>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
