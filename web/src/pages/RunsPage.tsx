import React, { useEffect, useMemo, useState } from 'react';
import {
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  StopCircle,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, buildEventsUrl } from '../api';
import { HttpInspector } from '../components/HttpInspector';
import { ActionButton, NoProjectEmptyState, StatusBadge } from '../components/ui';
import type { RunResult, TestRun } from '../types';

interface RunsPageProps {
  runs: TestRun[];
  selectedProjectId: string;
  selectedRunId: string;
  seedingDemo: boolean;
  onSelectRun: (runId: string) => void;
  onReloadRuns: () => Promise<void>;
  onReloadBaselines: () => Promise<void>;
  onGoTrigger: () => void;
  onCreateProject: () => void;
  onSeedDemo: () => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

export function RunsPage({
  runs,
  selectedProjectId,
  selectedRunId,
  seedingDemo,
  onSelectRun,
  onReloadRuns,
  onReloadBaselines,
  onGoTrigger,
  onCreateProject,
  onSeedDemo,
  onCopy,
  onNotify,
}: RunsPageProps) {
  const [runDetail, setRunDetail] = useState<{ run: TestRun; results: RunResult[] } | null>(null);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'passed'>('all');
  const [query, setQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [rerunning, setRerunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [defectLoadingId, setDefectLoadingId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedRunId && runs.length > 0) {
      onSelectRun(runs[0].id);
    }
  }, [selectedRunId, runs, onSelectRun]);

  useEffect(() => {
    if (!selectedRunId) {
      setRunDetail(null);
      setLiveLogs([]);
      return;
    }
    let alive = true;
    setLiveLogs([]);
    const fetchDetail = async (initExpand = false) => {
      try {
        const d = await api.getRunDetail(selectedRunId);
        if (!alive) return;
        setRunDetail(d);
        if (initExpand) {
          const initial: Record<string, boolean> = {};
          const hasFailed = d.results.some((r) => r.status === 'failed');
          for (const r of d.results) {
            initial[r.id] = hasFailed ? r.status === 'failed' : d.results.length <= 3;
          }
          setExpandedIds(initial);
        }
      } catch {
        // ignore transient error
      }
    };
    fetchDetail(true);

    const es = new EventSource(buildEventsUrl(selectedRunId));
    es.onmessage = (ev) => {
      if (alive && ev.data) {
        setLiveLogs((prev) => [...prev.slice(-300), ev.data]);
      }
    };

    const timer = setInterval(() => {
      if (runDetail && (runDetail.run.status === 'queued' || runDetail.run.status === 'running')) {
        fetchDetail(false);
      }
    }, 1500);

    return () => {
      alive = false;
      es.close();
      clearInterval(timer);
    };
  }, [selectedRunId, runDetail?.run.status]);

  const filteredResults = useMemo(() => {
    if (!runDetail) return [];
    return runDetail.results.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          r.case_key.toLowerCase().includes(q) ||
          (r.detail.http?.url || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [runDetail, statusFilter, query]);

  if (!selectedProjectId && runs.length === 0) {
    return (
      <NoProjectEmptyState
        title="还没有执行报告"
        description="接入业务仓库后，可以一键触发 Hurl 接口测试、k6 压测或上传单测 JUnit XML，在这里查看逐条断言、脱敏请求快照与一键复现 cURL。"
        seedingDemo={seedingDemo}
        onCreateProject={onCreateProject}
        onSeedDemo={onSeedDemo}
      />
    );
  }

  const handleRerun = async () => {
    if (!runDetail) return;
    setRerunning(true);
    try {
      const r = runDetail.run;
      const newRun = await api.triggerRun({
        project_id: r.project_id,
        environment_id: r.environment_id || undefined,
        suite_id: r.suite_id,
        git_ref: r.git_ref,
        target_base_url: r.target_base_url || undefined,
      });
      await onReloadRuns();
      onSelectRun(newRun.id);
      onNotify(`已重新触发 ${newRun.suite_id}`);
    } catch (err) {
      onNotify(`重跑失败: ${(err as Error).message}`);
    } finally {
      setRerunning(false);
    }
  };

  const handleCancel = async () => {
    if (!runDetail) return;
    setCancelling(true);
    try {
      await api.cancelRun(runDetail.run.id);
      setRunDetail(await api.getRunDetail(runDetail.run.id));
      await onReloadRuns();
      onNotify('已取消运行');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setCancelling(false);
    }
  };

  const handlePromoteBaseline = async () => {
    if (!runDetail) return;
    setPromoting(true);
    try {
      await api.promoteBaseline(runDetail.run.id);
      await onReloadBaselines();
      onNotify('已将该次压测设为版本性能基线');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setPromoting(false);
    }
  };

  const handleCreateDefect = async (resultId: string) => {
    setDefectLoadingId(resultId);
    try {
      const link = await api.createDefect(resultId);
      onNotify(`已创建 Issue #${link.issue_number}`);
      if (selectedRunId) {
        setRunDetail(await api.getRunDetail(selectedRunId));
      }
    } catch (err) {
      onNotify(`提单失败: ${(err as Error).message}`);
    } finally {
      setDefectLoadingId(null);
    }
  };

  const handleUploadJUnit = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedProjectId) return;
    try {
      const text = await file.text();
      const run = await api.ingestJUnit(
        selectedProjectId,
        file.name.replace(/\.xml$/i, ''),
        'main',
        text,
      );
      await onReloadRuns();
      onSelectRun(run.id);
      onNotify(`已导入 JUnit 报告：通过 ${run.summary.passed}/${run.summary.total}`);
    } catch (err) {
      onNotify(`导入失败: ${(err as Error).message}`);
    } finally {
      e.target.value = '';
    }
  };

  const toggleAll = (expand: boolean) => {
    if (!runDetail) return;
    const next: Record<string, boolean> = {};
    for (const r of runDetail.results) next[r.id] = expand;
    setExpandedIds(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">执行报告中心</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            默认自动展开失败项、折叠通过项；支持一键重跑、复制 cURL 与一键提 Issue
          </p>
        </div>
        <div className="flex items-center gap-2">
          {selectedProjectId && (
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-surface-800 hover:bg-surface-700 border border-slate-700 rounded-lg cursor-pointer text-slate-200 font-medium">
              <Upload className="w-3.5 h-3.5" /> 导入 JUnit XML
              <input type="file" accept=".xml" className="hidden" onChange={handleUploadJUnit} />
            </label>
          )}
          <ActionButton variant="success" onClick={onGoTrigger}>
            <Play className="w-3.5 h-3.5" /> 去触发新测试
          </ActionButton>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Runs List */}
        <div className="lg:col-span-4 bg-surface-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[78vh]">
          <div className="px-4 py-3 border-b border-slate-800 font-medium text-sm flex items-center justify-between">
            <span>执行历史 ({runs.length})</span>
            <button onClick={onReloadRuns} className="text-slate-400 hover:text-white" title="刷新">
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-800/80 overflow-y-auto flex-1">
            {runs.map((r) => (
              <button
                key={r.id}
                onClick={() => onSelectRun(r.id)}
                className={`w-full text-left p-3.5 hover:bg-surface-800/60 transition ${
                  selectedRunId === r.id ? 'bg-indigo-500/10 border-l-2 border-indigo-400' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm text-white truncate">{r.suite_id}</span>
                  <StatusBadge status={r.status} />
                </div>
                <div className="text-xs text-slate-400 mt-1 flex justify-between">
                  <span className="truncate">
                    {r.runner_type} · {r.git_ref} ({r.trigger_source})
                  </span>
                  <span className="shrink-0 ml-2">
                    {r.summary.passed}/{r.summary.total} · {r.summary.duration_ms}ms
                  </span>
                </div>
              </button>
            ))}
            {runs.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-500">
                暂无执行记录，点击右上角「去触发新测试」或「导入 JUnit XML」。
              </div>
            )}
          </div>
        </div>

        {/* Right: Report Detail */}
        <div className="lg:col-span-8 space-y-4">
          {!runDetail ? (
            <div className="bg-surface-900 border border-slate-800 rounded-xl p-12 text-center text-slate-500 text-sm">
              在左侧选择一次执行以查看分 Tab HTTP 快照、断言明细、SSE 实时日志与 k6 指标。
            </div>
          ) : (
            <>
              <div className="bg-surface-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-lg font-semibold text-white">{runDetail.run.suite_id}</h2>
                      <StatusBadge status={runDetail.run.status} />
                    </div>
                    <div className="text-xs text-slate-400 mt-1 font-mono break-all">
                      分支: {runDetail.run.git_ref} · 环境: {runDetail.run.target_base_url || '-'} ·{' '}
                      通过 {runDetail.run.summary.passed}/{runDetail.run.summary.total} ·{' '}
                      {runDetail.run.summary.duration_ms}ms
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <ActionButton
                      variant="ghost"
                      size="xs"
                      onClick={() => onCopy(window.location.href)}
                    >
                      <Copy className="w-3 h-3" /> 复制链接
                    </ActionButton>
                    {runDetail.run.runner_type !== 'junit' && (
                      <ActionButton
                        variant="primary"
                        size="xs"
                        loading={rerunning}
                        onClick={handleRerun}
                      >
                        <RotateCcw className="w-3 h-3" /> 一键重跑
                      </ActionButton>
                    )}
                    {(runDetail.run.status === 'queued' || runDetail.run.status === 'running') && (
                      <ActionButton
                        variant="danger"
                        size="xs"
                        loading={cancelling}
                        onClick={handleCancel}
                      >
                        <StopCircle className="w-3.5 h-3.5" /> 取消运行
                      </ActionButton>
                    )}
                    {runDetail.run.summary.perf && (
                      <ActionButton
                        variant="success"
                        size="xs"
                        loading={promoting}
                        onClick={handlePromoteBaseline}
                      >
                        设为性能基线
                      </ActionButton>
                    )}
                  </div>
                </div>

                {runDetail.run.summary.perf && (
                  <div className="grid grid-cols-5 gap-2 pt-3 border-t border-slate-800 text-center">
                    {[
                      ['P50', `${runDetail.run.summary.perf.p50_ms.toFixed(1)}ms`],
                      ['P95', `${runDetail.run.summary.perf.p95_ms.toFixed(1)}ms`],
                      ['P99', `${runDetail.run.summary.perf.p99_ms.toFixed(1)}ms`],
                      ['RPS', `${runDetail.run.summary.perf.rps.toFixed(1)}`],
                      ['错误率', `${(runDetail.run.summary.perf.error_rate * 100).toFixed(2)}%`],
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
                    className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between flex-wrap gap-2 ${
                      runDetail.run.summary.baseline_diff.regressed
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                    }`}
                  >
                    <span>
                      基线对比（{runDetail.run.summary.baseline_diff.baseline_tag || 'Baseline'}）：
                      {runDetail.run.summary.baseline_diff.reason}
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

              {runDetail.results.length > 0 && (
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    {[
                      { id: 'all', label: `全部 (${runDetail.results.length})` },
                      {
                        id: 'failed',
                        label: `仅失败 (${runDetail.results.filter((r) => r.status === 'failed').length})`,
                      },
                      {
                        id: 'passed',
                        label: `通过 (${runDetail.results.filter((r) => r.status === 'passed').length})`,
                      },
                    ].map((pill) => (
                      <button
                        key={pill.id}
                        onClick={() => setStatusFilter(pill.id as 'all' | 'failed' | 'passed')}
                        className={`px-2.5 py-1 rounded-lg text-xs border transition ${
                          statusFilter === pill.id
                            ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                            : 'bg-surface-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {pill.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                      <input
                        className="bg-surface-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1 text-xs text-slate-200 w-44"
                        placeholder="搜索用例名 / URL..."
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </div>
                    <button
                      onClick={() => toggleAll(true)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      全展开
                    </button>
                    <button
                      onClick={() => toggleAll(false)}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      全折叠
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {filteredResults.map((res) => {
                  const open = Boolean(expandedIds[res.id]);
                  return (
                    <div
                      key={res.id}
                      className={`bg-surface-900 border rounded-xl overflow-hidden ${
                        res.status === 'failed' ? 'border-rose-500/40' : 'border-slate-800'
                      }`}
                    >
                      <div
                        onClick={() => setExpandedIds({ ...expandedIds, [res.id]: !open })}
                        className="px-4 py-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-surface-800/40"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {open ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          {res.status === 'passed' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          )}
                          <span className="font-medium text-sm text-white truncate">{res.name}</span>
                          <span className="text-xs text-slate-500 font-mono shrink-0">
                            {res.duration_ms}ms
                          </span>
                        </div>
                        <div
                          className="flex items-center gap-2 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {res.defects &&
                            res.defects.map((d) => (
                              <a
                                key={d.id}
                                href={d.issue_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:underline"
                              >
                                <Bug className="w-3 h-3" /> #{d.issue_number}
                              </a>
                            ))}
                          {res.status === 'failed' && (
                            <ActionButton
                              variant="danger"
                              size="xs"
                              loading={defectLoadingId === res.id}
                              onClick={() => handleCreateDefect(res.id)}
                            >
                              <Bug className="w-3 h-3" /> 一键提 Issue
                            </ActionButton>
                          )}
                        </div>
                      </div>

                      {open && (
                        <div className="px-4 pb-4 pt-1">
                          <HttpInspector
                            assertions={res.detail.assertions}
                            http={res.detail.http}
                            errorMessage={res.detail.error_message}
                            rawOutput={res.detail.raw_output}
                            onCopy={onCopy}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {(runDetail.run.logs || liveLogs.length > 0) && (
                <div className="bg-surface-900 border border-slate-800 rounded-xl p-4">
                  <div className="text-xs font-medium text-slate-400 mb-2 flex items-center justify-between">
                    <span>执行日志</span>
                    {(runDetail.run.status === 'queued' || runDetail.run.status === 'running') && (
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
    </div>
  );
}
