import React, { useState } from 'react';
import { Clock, Gauge, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { ActionButton, Drawer, NoProjectEmptyState } from '../components/ui';
import type { Environment, PerfBaseline, Schedule } from '../types';

interface SchedulesPageProps {
  selectedProjectId: string;
  envs: Environment[];
  automatedSuites: string[];
  schedules: Schedule[];
  baselines: PerfBaseline[];
  seedingDemo: boolean;
  onReloadProject: (pid: string) => Promise<void>;
  onCreateProject: () => void;
  onSeedDemo: () => void;
  onAskConfirm: (title: string, message: string, action: () => Promise<void>) => void;
  onNotify: (msg: string) => void;
}

export function SchedulesPage({
  selectedProjectId,
  envs,
  automatedSuites,
  schedules,
  baselines,
  seedingDemo,
  onReloadProject,
  onCreateProject,
  onSeedDemo,
  onAskConfirm,
  onNotify,
}: SchedulesPageProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '夜间接口回归',
    suite_id: 'smoke-api',
    environment_id: '',
    git_ref: 'main',
    interval_mins: '1440',
  });

  if (!selectedProjectId) {
    return (
      <NoProjectEmptyState
        title="先选择一个项目，再配置定时回归与性能基线"
        description="支持按小时或每天定时跑 Hurl 回归与 k6 压测，并自动对比已锁定的版本性能基线，发现退化即发飞书告警。"
        seedingDemo={seedingDemo}
        onCreateProject={onCreateProject}
        onSeedDemo={onSeedDemo}
      />
    );
  }

  const openCreate = () => {
    setForm({
      name: '夜间接口回归',
      suite_id: automatedSuites[0] || 'smoke-api',
      environment_id: envs[0]?.id || '',
      git_ref: 'main',
      interval_mins: '1440',
    });
    setDrawerOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createSchedule(selectedProjectId, {
        name: form.name,
        suite_id: form.suite_id,
        environment_id: form.environment_id || undefined,
        git_ref: form.git_ref || 'main',
        interval_mins: Number(form.interval_mins) || 60,
      });
      setDrawerOpen(false);
      await onReloadProject(selectedProjectId);
      onNotify(`已创建定时任务 ${form.name}`);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (sc: Schedule) => {
    try {
      await api.updateSchedule(sc.id, { enabled: !sc.enabled });
      await onReloadProject(selectedProjectId);
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">定时回归与性能基线</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            管理周期回归 / 夜间 k6 压测调度，以及已锁定的版本性能基线台账
          </p>
        </div>
        <ActionButton variant="primary" onClick={openCreate}>
          <Plus className="w-3.5 h-3.5" /> 新建定时任务
        </ActionButton>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
            <Clock className="w-4 h-4 text-indigo-400" /> 定时调度任务 ({schedules.length})
          </h2>
          <div className="divide-y divide-slate-800">
            {schedules.map((sc) => (
              <div key={sc.id} className="py-3 flex items-center justify-between gap-2 text-xs">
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
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggle(sc)}
                    className={`px-2 py-1 rounded border text-[11px] ${
                      sc.enabled
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : 'bg-surface-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {sc.enabled ? '已启用' : '已暂停'}
                  </button>
                  <button
                    onClick={() =>
                      onAskConfirm(
                        `删除定时任务「${sc.name}」`,
                        '删除后将停止该套件的周期自动触发。',
                        async () => {
                          await api.deleteSchedule(sc.id);
                          await onReloadProject(selectedProjectId);
                          onNotify('已删除定时任务');
                        },
                      )
                    }
                    className="text-slate-500 hover:text-rose-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {schedules.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-500">
                暂无定时任务，点击右上角「新建定时任务」配置夜间回归或定时压测。
              </div>
            )}
          </div>
        </div>

        <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
            <Gauge className="w-4 h-4 text-emerald-400" /> k6 性能基线台账 ({baselines.length})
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
                    <div className="font-mono text-slate-100">{b.metrics.p50_ms.toFixed(1)}ms</div>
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
                暂无性能基线。运行一次 k6 压测套件后，在「执行报告」页点击「设为性能基线」即可锁定基准。
              </div>
            )}
          </div>
        </div>
      </div>

      <Drawer
        open={drawerOpen}
        title="新建定时回归 / 压测任务"
        subtitle="TestPulse 后台调度器将按设定间隔自动拉取指定分支执行"
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4 text-sm">
          <div>
            <label className="text-xs text-slate-400">任务名称 *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">Suite ID *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
              value={form.suite_id}
              onChange={(e) => setForm({ ...form, suite_id: e.target.value })}
              required
            />
            {automatedSuites.length > 0 && (
              <div className="flex gap-1.5 flex-wrap mt-1.5">
                {automatedSuites.map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    onClick={() => setForm({ ...form, suite_id: sid })}
                    className="px-2 py-0.5 text-[11px] rounded bg-surface-800 border border-slate-700 text-slate-300 font-mono hover:border-indigo-400"
                  >
                    {sid}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-400">环境</label>
              <select
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2"
                value={form.environment_id}
                onChange={(e) => setForm({ ...form, environment_id: e.target.value })}
              >
                <option value="">默认环境</option>
                {envs.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400">分支 / Tag</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                value={form.git_ref}
                onChange={(e) => setForm({ ...form, git_ref: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-400">执行间隔（分钟）*</label>
            <input
              type="number"
              min={1}
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
              value={form.interval_mins}
              onChange={(e) => setForm({ ...form, interval_mins: e.target.value })}
              required
            />
            <div className="flex gap-1.5 mt-1.5">
              {[
                ['每 30 分钟', '30'],
                ['每小时', '60'],
                ['每 6 小时', '360'],
                ['每天（夜间）', '1440'],
              ].map(([label, val]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setForm({ ...form, interval_mins: val })}
                  className="px-2 py-0.5 text-[11px] rounded bg-surface-800 border border-slate-700 text-slate-400 hover:text-white"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton type="submit" variant="primary" loading={saving}>
              创建定时任务
            </ActionButton>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
