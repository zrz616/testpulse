import React from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { ActionButton, StatusBadge } from '../components/ui';
import type { DashboardStats } from '../types';

interface DashboardPageProps {
  stats: DashboardStats | null;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenRun: (runId: string) => void;
  onGoProjects: () => void;
}

export function DashboardPage({
  stats,
  refreshing,
  onRefresh,
  onOpenRun,
  onGoProjects,
}: DashboardPageProps) {
  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">持续测试总览</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            业务仓库直连 · Hurl 接口自动化 · k6 压测基线 · 人工 QA 验收闭环
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton variant="primary" onClick={onGoProjects}>
            <Play className="w-3.5 h-3.5" /> 管理与触发测试
          </ActionButton>
          <ActionButton variant="ghost" loading={refreshing} onClick={onRefresh}>
            <RefreshCw className="w-3.5 h-3.5" /> 刷新
          </ActionButton>
        </div>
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
        <div className="px-4 py-3 border-b border-slate-800 font-medium text-sm flex items-center justify-between">
          <span>最近测试执行</span>
          <span className="text-xs text-slate-500">点击任意记录直达报告页（URL 可分享）</span>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-surface-800/60 text-slate-400 text-xs">
            <tr>
              <th className="text-left px-4 py-2.5">套件</th>
              <th className="text-left px-4 py-2.5">引擎 / 来源</th>
              <th className="text-left px-4 py-2.5">分支 / 目标环境</th>
              <th className="text-left px-4 py-2.5">结果</th>
              <th className="text-left px-4 py-2.5">通过率</th>
              <th className="text-right px-4 py-2.5">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {(stats?.recent_runs ?? []).map((r) => (
              <tr
                key={r.id}
                onClick={() => onOpenRun(r.id)}
                className="hover:bg-surface-800/50 cursor-pointer transition"
              >
                <td className="px-4 py-2.5 font-medium text-slate-100">{r.suite_id}</td>
                <td className="px-4 py-2.5 text-slate-400 text-xs">
                  {r.runner_type} · {r.trigger_source}
                </td>
                <td className="px-4 py-2.5 text-slate-300">
                  <span className="font-mono text-xs">{r.git_ref}</span>
                  <span className="text-slate-500 ml-2 text-xs">{r.target_base_url}</span>
                </td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={r.status} />
                </td>
                <td className="px-4 py-2.5 text-slate-300 text-xs">
                  {r.summary.passed}/{r.summary.total} ({r.summary.pass_rate.toFixed(0)}%)
                </td>
                <td className="px-4 py-2.5 text-right">
                  <span className="text-indigo-400 text-xs font-medium">查看报告 →</span>
                </td>
              </tr>
            ))}
            {(stats?.recent_runs ?? []).length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500 text-sm">
                  暂无执行记录，前往「项目与环境」注册业务仓库并触发首次测试。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
