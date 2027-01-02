import React from 'react';
import {
  ArrowRight,
  ClipboardCheck,
  FolderGit2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Terminal,
} from 'lucide-react';
import { K6ToolsPanel } from '../components/K6ToolsPanel';
import { ActionButton, StatusBadge } from '../components/ui';
import type {
  DashboardStats,
  Environment,
  PerfBaseline,
  Project,
  TestCase,
  TestRun,
} from '../types';

interface DashboardPageProps {
  stats: DashboardStats | null;
  projects: Project[];
  selectedProjectId: string;
  selectedRef: string;
  envs: Environment[];
  cases: TestCase[];
  runs: TestRun[];
  baselines: PerfBaseline[];
  refreshing: boolean;
  seedingDemo: boolean;
  onRefresh: () => void;
  onSeedDemo: () => void;
  onRunTriggered: (runId: string) => void;
  onOpenRun: (runId: string) => void;
  onNavigate: (tab: 'projects' | 'runs' | 'cases' | 'schedules') => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

export function DashboardPage({
  stats,
  projects,
  selectedProjectId,
  selectedRef,
  envs,
  cases,
  runs,
  baselines,
  refreshing,
  seedingDemo,
  onRefresh,
  onSeedDemo,
  onRunTriggered,
  onOpenRun,
  onNavigate,
  onCopy,
  onNotify,
}: DashboardPageProps) {
  const isEmpty = projects.length === 0;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">测试总览</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            以业务仓库为核心，串联 Hurl 接口自动化、k6 压测基线与发版人工验收
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isEmpty && (
            <>
              <ActionButton variant="success" onClick={() => onNavigate('projects')}>
                <Play className="w-3.5 h-3.5" /> 触发测试
              </ActionButton>
              <ActionButton variant="primary" onClick={() => onNavigate('cases')}>
                <ClipboardCheck className="w-3.5 h-3.5" /> 进入验收计划
              </ActionButton>
            </>
          )}
          <ActionButton variant="ghost" loading={refreshing} onClick={onRefresh}>
            <RefreshCw className="w-3.5 h-3.5" /> 刷新
          </ActionButton>
        </div>
      </div>

      {/* Onboarding Quickstart Card when DB is empty */}
      {isEmpty && (
        <div className="bg-gradient-to-br from-indigo-950/60 via-surface-900 to-surface-900 border border-indigo-500/30 rounded-2xl p-6 space-y-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-1.5 max-w-2xl">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                欢迎使用 TestPulse · 3 步上手
              </div>
              <h2 className="text-xl font-semibold text-white">
                还没有接入任何业务项目，先选一种方式开始
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                在 TestPulse 里，所有测试环境、用例、验收计划和执行报告都归属到具体的<strong>项目（业务仓库）</strong>下。你可以点下面蓝色按钮一键生成体验数据，试完一键删除无残留。
              </p>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <ActionButton variant="primary" size="md" loading={seedingDemo} onClick={onSeedDemo}>
                <Rocket className="w-4 h-4" /> 一键导入体验项目
              </ActionButton>
              <ActionButton variant="ghost" size="md" onClick={() => onNavigate('projects')}>
                <Plus className="w-4 h-4" /> 注册我的仓库
              </ActionButton>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                step: '第一步',
                title: '注册项目与环境',
                desc: '关联你的 GitHub / GitLab 业务仓库，配置测试环境 BASE_URL 与环境变量（如 Token）。',
                icon: FolderGit2,
                action: () => onNavigate('projects'),
                cta: '去配置项目',
              },
              {
                step: '第二步',
                title: '管理用例与验收清单',
                desc: '同步仓库里的 .testops.yaml 自动化套件，或新建手工验证用例，发起 PR / 发版验收计划。',
                icon: ClipboardCheck,
                action: () => onNavigate('cases'),
                cta: '看用例与验收',
              },
              {
                step: '第三步',
                title: '触发测试 & 回写报告',
                desc: '一键运行 Hurl 接口测试 / k6 压测或导入单测 JUnit XML，失败直接复制 curl 或一键提 Issue。',
                icon: Terminal,
                action: () => onNavigate('runs'),
                cta: '看执行报告',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="bg-surface-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                        {item.step}
                      </span>
                      <Icon className="w-4 h-4 text-slate-400" />
                    </div>
                    <div className="font-medium text-white text-sm">{item.title}</div>
                    <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
                  </div>
                  <button
                    onClick={item.action}
                    className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 font-medium"
                  >
                    {item.cta} <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {[
          { label: '接入项目', value: stats?.project_count ?? 0, hint: 'GitHub / GitLab' },
          { label: '测试用例', value: stats?.test_case_count ?? 0, hint: '手工 + 自动化' },
          { label: '验收计划', value: stats?.test_plan_count ?? 0, hint: 'PR / 发版验收' },
          { label: '累计执行', value: stats?.total_runs ?? 0, hint: `${stats?.active_runs ?? 0} 个运行中` },
          {
            label: '近期通过率',
            value: `${(stats?.recent_pass_rate ?? 0).toFixed(1)}%`,
            hint: '近 30 天',
          },
        ].map((card) => (
          <div
            key={card.label}
            className="bg-surface-900 border border-slate-800 rounded-xl p-4"
          >
            <div className="text-xs text-slate-400">{card.label}</div>
            <div className="text-2xl font-semibold text-white mt-1">{card.value}</div>
            <div className="text-[11px] text-slate-500 mt-1">{card.hint}</div>
          </div>
        ))}
      </div>

      {/* k6 Load Testing & Traffic Simulation Workbench */}
      {!isEmpty && (
        <K6ToolsPanel
          selectedProjectId={selectedProjectId}
          selectedRef={selectedRef}
          envs={envs}
          cases={cases}
          runs={runs}
          baselines={baselines}
          onRunTriggered={onRunTriggered}
          onOpenRun={onOpenRun}
          onCopy={onCopy}
          onNotify={onNotify}
        />
      )}

      {/* Recent Runs Table */}
      <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 font-medium text-sm flex items-center justify-between">
          <span>最近测试执行</span>
          <span className="text-xs text-slate-500">点击任意行直达详情报告</span>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-surface-800/60 text-slate-400 text-xs">
            <tr>
              <th className="text-left px-4 py-2.5">套件</th>
              <th className="text-left px-4 py-2.5">引擎 / 触发方式</th>
              <th className="text-left px-4 py-2.5">分支 / 目标环境</th>
              <th className="text-left px-4 py-2.5">状态</th>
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
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500 text-xs">
                  暂无执行记录。点击上方「一键导入体验项目」或前往「项目与环境」触发首次测试。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
