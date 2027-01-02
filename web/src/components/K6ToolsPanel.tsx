import React, { useMemo, useState } from 'react';
import {
  Activity,
  Calculator,
  Code2,
  Flame,
  Gauge,
  Play,
  Sliders,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { Environment, PerfBaseline, TestCase, TestRun } from '../types';
import { CodeBlock } from './CodeBlock';
import { ActionButton, StatusBadge } from './ui';

type K6Profile = 'constant' | 'ramp' | 'qps' | 'spike';
type PanelTab = 'launcher' | 'generator' | 'trends';

interface K6ToolsPanelProps {
  selectedProjectId: string;
  selectedRef: string;
  envs: Environment[];
  cases: TestCase[];
  runs: TestRun[];
  baselines: PerfBaseline[];
  onRunTriggered: (runId: string) => void;
  onOpenRun: (runId: string) => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

const PROFILES: {
  id: K6Profile;
  label: string;
  executor: string;
  desc: string;
}[] = [
  {
    id: 'constant',
    label: '恒定并发',
    executor: 'constant-vus',
    desc: '固定 VU 持续压测，适合冒烟与稳定性摸底',
  },
  {
    id: 'ramp',
    label: '阶梯爬坡',
    executor: 'ramping-vus',
    desc: '预热 → 峰压保持 → 缓降，观察拐点与恢复能力',
  },
  {
    id: 'qps',
    label: '恒定 QPS',
    executor: 'constant-arrival-rate',
    desc: '精确控制每秒目标请求数，不受响应变慢拖累',
  },
  {
    id: 'spike',
    label: '突发洪峰',
    executor: 'spike (ramping-vus)',
    desc: '模拟瞬间 5x 流量突刺后回落，检验限流与弹性',
  },
];

function parseDurationSeconds(dur: string): number {
  const m = dur.trim().match(/^(\d+)(s|m)$/i);
  if (!m) return 15;
  const val = Number(m[1]);
  return m[2].toLowerCase() === 'm' ? val * 60 : val;
}

function buildK6ScriptPreview(cfg: {
  method: string;
  url: string;
  profile: K6Profile;
  vus: number;
  targetRps: number;
  duration: string;
  expectedStatus: number;
  p95ThresholdMs: number;
  maxErrorRatePct: number;
  thinkTimeMs: number;
  body: string;
  authHeader: string;
}): string {
  const sec = Math.max(8, parseDurationSeconds(cfg.duration));
  let scenario = '';
  if (cfg.profile === 'ramp') {
    const up = Math.max(2, Math.floor(sec / 4));
    const down = Math.max(2, Math.floor(sec / 4));
    const hold = Math.max(2, sec - up - down);
    scenario = `    ramping_load: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '${up}s', target: ${cfg.vus} },
        { duration: '${hold}s', target: ${cfg.vus} },
        { duration: '${down}s', target: 0 },
      ],
    },`;
  } else if (cfg.profile === 'qps') {
    const preVUs = Math.min(200, Math.max(5, Math.floor(cfg.targetRps / 2)));
    const maxVUs = Math.min(500, Math.max(preVUs * 2, cfg.vus));
    scenario = `    constant_qps: {
      executor: 'constant-arrival-rate',
      rate: ${cfg.targetRps},
      timeUnit: '1s',
      duration: '${cfg.duration}',
      preAllocatedVUs: ${preVUs},
      maxVUs: ${maxVUs},
    },`;
  } else if (cfg.profile === 'spike') {
    const baseVUs = Math.max(1, Math.floor(cfg.vus / 5));
    const warm = Math.max(2, Math.floor(sec / 5));
    const surge = Math.max(2, Math.floor(sec / 5));
    const peak = Math.max(2, Math.floor(sec / 3));
    const cool = Math.max(2, sec - warm - surge - peak);
    scenario = `    traffic_spike: {
      executor: 'ramping-vus',
      startVUs: ${baseVUs},
      stages: [
        { duration: '${warm}s', target: ${baseVUs} },
        { duration: '${surge}s', target: ${cfg.vus} },
        { duration: '${peak}s', target: ${cfg.vus} },
        { duration: '${cool}s', target: ${baseVUs} },
      ],
    },`;
  } else {
    scenario = `    constant_load: {
      executor: 'constant-vus',
      vus: ${cfg.vus},
      duration: '${cfg.duration}',
    },`;
  }

  const headers: Record<string, string> = {};
  if (cfg.body.trim()) headers['Content-Type'] = 'application/json';
  if (cfg.authHeader.trim()) headers['Authorization'] = cfg.authHeader.trim();
  const maxErrRatio = (Math.max(0.01, cfg.maxErrorRatePct) / 100).toFixed(4);
  const sleepLine =
    cfg.profile !== 'qps' && cfg.thinkTimeMs > 0
      ? `  sleep(${(cfg.thinkTimeMs / 1000).toFixed(2)});\n`
      : '';

  return `import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
${scenario}
  },
  thresholds: {
    http_req_failed: ['rate<${maxErrRatio}'],
    http_req_duration: ['p(95)<${cfg.p95ThresholdMs}'],
  },
};

const TARGET_URL = ${JSON.stringify(cfg.url || 'https://example.com/api/health')};
const HEADERS = ${JSON.stringify(headers)};
const BODY = ${cfg.body.trim() ? JSON.stringify(cfg.body.trim()) : 'null'};

export default function () {
  const res = http.request(${JSON.stringify(cfg.method)}, TARGET_URL, BODY, { headers: HEADERS });
  check(res, {
    'status is ${cfg.expectedStatus}': (r) => r.status === ${cfg.expectedStatus},
  });
${sleepLine}}`;
}

export function K6ToolsPanel({
  selectedProjectId,
  selectedRef,
  envs,
  cases,
  runs,
  baselines,
  onRunTriggered,
  onOpenRun,
  onCopy,
  onNotify,
}: K6ToolsPanelProps) {
  const [tab, setTab] = useState<PanelTab>('launcher');
  const [launchMode, setLaunchMode] = useState<'adhoc' | 'suite'>('adhoc');

  const k6Suites = useMemo(
    () =>
      cases.filter(
        (c) =>
          c.kind === 'automated' &&
          c.suite_id &&
          (c.module_path === 'k6' || (c.source_path || '').endsWith('.js')),
      ),
    [cases],
  );

  // Ad-hoc & Generator shared state
  const [profile, setProfile] = useState<K6Profile>('constant');
  const [method, setMethod] = useState('GET');
  const [targetUrl, setTargetUrl] = useState(
    () => `${window.location.origin}/api/v1/health`,
  );
  const [vus, setVus] = useState(10);
  const [targetRps, setTargetRps] = useState(30);
  const [duration, setDuration] = useState('15s');
  const [expectedStatus, setExpectedStatus] = useState(200);
  const [p95ThresholdMs, setP95ThresholdMs] = useState(500);
  const [maxErrorRatePct, setMaxErrorRatePct] = useState(1);
  const [thinkTimeMs, setThinkTimeMs] = useState(100);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [authHeader, setAuthHeader] = useState('');
  const [reqBody, setReqBody] = useState('');
  const [runningQuick, setRunningQuick] = useState(false);

  // Repo k6 suite quick launch state
  const [selectedSuiteId, setSelectedSuiteId] = useState('');
  const [selectedEnvId, setSelectedEnvId] = useState('');

  // Recent k6 runs (chronological for trend chart)
  const k6Runs = useMemo(() => {
    const filtered = runs
      .filter((r) => r.runner_type === 'k6' && r.summary?.perf)
      .filter((r) => !selectedProjectId || r.project_id === selectedProjectId);
    return filtered.slice(0, 12).reverse();
  }, [runs, selectedProjectId]);

  const activeBaseline = useMemo(() => {
    if (baselines.length === 0) return null;
    const latestSuite = k6Runs[k6Runs.length - 1]?.suite_id;
    return baselines.find((b) => b.suite_id === latestSuite) || baselines[0];
  }, [baselines, k6Runs]);

  // Little's Law throughput estimator
  const estimate = useMemo(() => {
    const sec = parseDurationSeconds(duration);
    if (profile === 'qps') {
      return {
        rps: targetRps,
        totalReqs: Math.round(targetRps * sec),
      };
    }
    const assumedCycleSec = Math.max(0.05, (thinkTimeMs + 80) / 1000);
    const factor = profile === 'ramp' ? 0.65 : profile === 'spike' ? 0.55 : 1;
    const rps = Math.max(1, Math.round((vus / assumedCycleSec) * factor));
    return {
      rps,
      totalReqs: Math.round(rps * sec),
    };
  }, [profile, vus, targetRps, duration, thinkTimeMs]);

  const generatedScript = useMemo(
    () =>
      buildK6ScriptPreview({
        method,
        url: targetUrl,
        profile,
        vus,
        targetRps,
        duration,
        expectedStatus,
        p95ThresholdMs,
        maxErrorRatePct,
        thinkTimeMs,
        body: reqBody,
        authHeader,
      }),
    [
      method,
      targetUrl,
      profile,
      vus,
      targetRps,
      duration,
      expectedStatus,
      p95ThresholdMs,
      maxErrorRatePct,
      thinkTimeMs,
      reqBody,
      authHeader,
    ],
  );

  const generatedTestopsSnippet = useMemo(
    () => `  - id: perf-${profile}
    name: k6 ${PROFILES.find((p) => p.id === profile)?.label || '压测'}
    type: k6
    script: tests/perf/${profile}_load.js
    tags: [release, manual]
    thresholds:
      p95_regression_pct: 20
      max_error_rate: ${(Math.max(0.01, maxErrorRatePct) / 100).toFixed(4)}`,
    [profile, maxErrorRatePct],
  );

  const handleLaunchQuick = async () => {
    if (!selectedProjectId) {
      onNotify('请先在顶部选择或导入一个项目，再发起压测');
      return;
    }
    setRunningQuick(true);
    try {
      if (launchMode === 'suite' && k6Suites.length > 0) {
        const sid = selectedSuiteId || k6Suites[0].suite_id!;
        const envId = selectedEnvId || envs[0]?.id || undefined;
        const run = await api.triggerRun({
          project_id: selectedProjectId,
          environment_id: envId,
          suite_id: sid,
          git_ref: selectedRef || 'main',
          vus: profile === 'qps' ? undefined : vus,
          duration,
        });
        onNotify(`已触发仓库 k6 套件 ${sid}`);
        onRunTriggered(run.id);
      } else {
        if (!targetUrl.trim().startsWith('http://') && !targetUrl.trim().startsWith('https://')) {
          onNotify('目标 URL 必须以 http:// 或 https:// 开头');
          setRunningQuick(false);
          return;
        }
        const headers: Record<string, string> = {};
        if (reqBody.trim()) headers['Content-Type'] = 'application/json';
        if (authHeader.trim()) headers['Authorization'] = authHeader.trim();
        const run = await api.triggerQuickK6({
          project_id: selectedProjectId,
          suite_name: `quick-k6-${profile}`,
          method,
          url: targetUrl.trim(),
          headers,
          body: reqBody.trim() || undefined,
          profile,
          vus,
          target_rps: targetRps,
          duration,
          expected_status: expectedStatus,
          p95_threshold_ms: p95ThresholdMs,
          max_error_rate: Math.max(0.0001, maxErrorRatePct / 100),
          think_time_ms: thinkTimeMs,
        });
        onNotify(`已发起临时 k6 压测（${PROFILES.find((p) => p.id === profile)?.label}）`);
        onRunTriggered(run.id);
      }
    } catch (err) {
      onNotify(`发起压测失败: ${(err as Error).message}`);
    } finally {
      setRunningQuick(false);
    }
  };

  // SVG Chart calculations
  const chartData = useMemo(() => {
    if (k6Runs.length === 0) return null;
    const p95s = k6Runs.map((r) => r.summary.perf!.p95_ms);
    const rpss = k6Runs.map((r) => r.summary.perf!.rps);
    const baseP95 = activeBaseline?.metrics.p95_ms ?? 0;
    const maxP95 = Math.max(...p95s, baseP95, 10) * 1.15;
    const maxRps = Math.max(...rpss, 10) * 1.15;
    return { p95s, rpss, baseP95, maxP95, maxRps };
  }, [k6Runs, activeBaseline]);

  return (
    <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
      {/* Header & Sub-tabs */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300">
            <Flame className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">k6 压测与流量模拟工作台</div>
            <div className="text-[11px] text-slate-400">
              一键快压任意接口、可视化生成流量模型脚本、追踪 P95 / RPS 性能趋势
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 bg-surface-950 border border-slate-800 rounded-lg p-1 text-xs">
          {[
            { id: 'launcher', label: '快捷压测', icon: Zap },
            { id: 'generator', label: '流量脚本生成', icon: Code2 },
            { id: 'trends', label: `性能趋势 (${k6Runs.length})`, icon: TrendingUp },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as PanelTab)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition ${
                  tab === t.id
                    ? 'bg-indigo-600 text-white font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Quick Launcher */}
      {tab === 'launcher' && (
        <div className="p-4 space-y-4">
          {/* Ad-hoc vs Repo Suite Mode */}
          {k6Suites.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setLaunchMode('adhoc')}
                className={`px-2.5 py-1 rounded-lg border transition ${
                  launchMode === 'adhoc'
                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                    : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                临时单接口快压（免写脚本）
              </button>
              <button
                type="button"
                onClick={() => setLaunchMode('suite')}
                className={`px-2.5 py-1 rounded-lg border transition ${
                  launchMode === 'suite'
                    ? 'bg-indigo-500/15 border-indigo-400/50 text-indigo-200'
                    : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                运行仓库 k6 套件 ({k6Suites.length})
              </button>
            </div>
          )}

          {/* Traffic Model Profile Selector */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {PROFILES.map((p) => {
              const active = profile === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setProfile(p.id)}
                  className={`text-left p-3 rounded-xl border transition space-y-1 ${
                    active
                      ? 'bg-indigo-500/15 border-indigo-400/70 ring-1 ring-indigo-500/20'
                      : 'bg-surface-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-white">{p.label}</span>
                    <span className="text-[10px] font-mono text-indigo-300">{p.executor}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug">{p.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Target Config */}
          {launchMode === 'adhoc' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  className="bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-sky-300"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  className="flex-1 min-w-[240px] bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
                  placeholder="https://your-service.example.com/api/v1/health"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
                <ActionButton
                  variant="success"
                  size="sm"
                  loading={runningQuick}
                  onClick={handleLaunchQuick}
                >
                  <Play className="w-3.5 h-3.5" /> 立即开压
                </ActionButton>
              </div>

              {/* Quick environment URL fill chips */}
              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                <span className="text-slate-500">快捷填入：</span>
                <button
                  type="button"
                  onClick={() => setTargetUrl(`${window.location.origin}/api/v1/health`)}
                  className="px-2 py-0.5 rounded bg-surface-800 border border-slate-700 text-slate-300 hover:border-indigo-400 font-mono"
                >
                  TestPulse Health
                </button>
                {envs.map((env) => (
                  <button
                    key={env.id}
                    type="button"
                    onClick={() => setTargetUrl(env.base_url)}
                    className="px-2 py-0.5 rounded bg-surface-800 border border-slate-700 text-slate-300 hover:border-indigo-400 font-mono"
                  >
                    {env.name}: {env.base_url}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <select
                className="bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white min-w-[200px]"
                value={selectedSuiteId || k6Suites[0]?.suite_id || ''}
                onChange={(e) => setSelectedSuiteId(e.target.value)}
              >
                {k6Suites.map((s) => (
                  <option key={s.id} value={s.suite_id}>
                    {s.suite_id} · {s.title}
                  </option>
                ))}
              </select>
              <select
                className="bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 min-w-[180px]"
                value={selectedEnvId || envs[0]?.id || ''}
                onChange={(e) => setSelectedEnvId(e.target.value)}
              >
                <option value="">默认环境</option>
                {envs.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name} ({env.base_url})
                  </option>
                ))}
              </select>
              <ActionButton
                variant="success"
                size="sm"
                loading={runningQuick}
                onClick={handleLaunchQuick}
              >
                <Play className="w-3.5 h-3.5" /> 运行仓库压测套件
              </ActionButton>
            </div>
          )}

          {/* Load Intensity Controls */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            {profile === 'qps' ? (
              <div className="bg-surface-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>目标 QPS (req/s)</span>
                  <span className="font-mono text-amber-300 font-semibold">{targetRps}</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={300}
                  step={5}
                  value={targetRps}
                  onChange={(e) => setTargetRps(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
            ) : (
              <div className="bg-surface-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1">
                <div className="flex justify-between text-slate-400">
                  <span>{profile === 'constant' ? '并发 VUs' : '峰值 VUs'}</span>
                  <span className="font-mono text-amber-300 font-semibold">{vus}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={200}
                  step={1}
                  value={vus}
                  onChange={(e) => setVus(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
            )}

            <div className="bg-surface-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
              <div className="text-slate-400">压测时长</div>
              <div className="flex gap-1 flex-wrap">
                {['10s', '15s', '30s', '1m', '2m'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDuration(d)}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                      duration === d
                        ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                        : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-surface-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1">
              <div className="text-slate-400">P95 延迟阈值 (ms)</div>
              <input
                type="number"
                min={10}
                step={50}
                value={p95ThresholdMs}
                onChange={(e) => setP95ThresholdMs(Number(e.target.value) || 500)}
                className="w-full bg-surface-800 border border-slate-700 rounded px-2 py-1 font-mono text-white"
              />
            </div>

            <div className="bg-surface-950/60 border border-slate-800 rounded-lg p-2.5 space-y-1">
              <div className="text-slate-400">期望 HTTP 状态 / 错误率上限</div>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  value={expectedStatus}
                  onChange={(e) => setExpectedStatus(Number(e.target.value) || 200)}
                  className="w-16 bg-surface-800 border border-slate-700 rounded px-2 py-1 font-mono text-white"
                  title="期望 HTTP 状态码"
                />
                <div className="flex-1 flex items-center bg-surface-800 border border-slate-700 rounded px-2">
                  <input
                    type="number"
                    min={0.1}
                    max={50}
                    step={0.5}
                    value={maxErrorRatePct}
                    onChange={(e) => setMaxErrorRatePct(Number(e.target.value) || 1)}
                    className="w-full bg-transparent font-mono text-white focus:outline-none"
                    title="错误率阈值 (%)"
                  />
                  <span className="text-slate-500 text-[10px]">%</span>
                </div>
              </div>
            </div>
          </div>

          {/* Optional Headers / Body + Little's Law Estimator Bar */}
          {launchMode === 'adhoc' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2 text-xs bg-surface-950/70 border border-slate-800/80 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2 text-slate-300 flex-wrap">
                  <Calculator className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>
                    预估吞吐 <strong className="text-sky-300 font-mono">~{estimate.rps} RPS</strong> ·
                    预计总请求 <strong className="text-white font-mono">~{estimate.totalReqs.toLocaleString()}</strong> 次
                  </span>
                  <span className="text-slate-500 hidden sm:inline">（安全上限 500 VU / 10m）</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                >
                  <Sliders className="w-3 h-3" /> {showAdvanced ? '收起高级参数' : 'Header / Body / 思考时间'}
                </button>
              </div>

              {showAdvanced && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs bg-surface-950/50 border border-slate-800 rounded-lg p-3">
                  <div>
                    <label className="text-slate-400">Authorization Header（可选）</label>
                    <input
                      type="password"
                      className="mt-1 w-full bg-surface-800 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-white"
                      placeholder="Bearer xxx"
                      value={authHeader}
                      onChange={(e) => setAuthHeader(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-slate-400">思考时间 sleep (ms)</label>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      className="mt-1 w-full bg-surface-800 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-white"
                      value={thinkTimeMs}
                      onChange={(e) => setThinkTimeMs(Number(e.target.value) || 0)}
                    />
                  </div>
                  <div>
                    <label className="text-slate-400">JSON Request Body（POST/PUT）</label>
                    <input
                      className="mt-1 w-full bg-surface-800 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-white"
                      placeholder='{"key":"value"}'
                      value={reqBody}
                      onChange={(e) => setReqBody(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Interactive Traffic Script Generator */}
      {tab === 'generator' && (
        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
            <span className="text-slate-300">
              基于左侧「快捷压测」参数实时生成的标准 k6 <code className="text-amber-300">scenarios</code> 脚本，可直接放入仓库或一键试跑：
            </span>
            <div className="flex items-center gap-2">
              <ActionButton variant="ghost" size="xs" onClick={() => setTab('launcher')}>
                去调整参数
              </ActionButton>
              <ActionButton
                variant="success"
                size="xs"
                loading={runningQuick}
                onClick={handleLaunchQuick}
              >
                <Play className="w-3 h-3" /> 直接用此脚本开压
              </ActionButton>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8">
              <CodeBlock
                code={generatedScript}
                language="javascript"
                title={`tests/perf/${profile}_load.js`}
                maxHeightClass="max-h-80"
                onCopy={onCopy}
              />
            </div>
            <div className="lg:col-span-4 space-y-3">
              <CodeBlock
                code={generatedTestopsSnippet}
                language="yaml"
                title=".testops.yaml 接入片段"
                maxHeightClass="max-h-56"
                onCopy={onCopy}
              />
              <div className="bg-surface-950/70 border border-slate-800 rounded-xl p-3 text-[11px] text-slate-400 space-y-1">
                <div className="font-medium text-slate-200">💡 自动兼容 `scenarios`</div>
                <p>
                  TestPulse 的 k6 执行器已自动识别脚本中的 <code>scenarios</code>，不会传冲突的{' '}
                  <code>--vus/--duration</code> 参数，直接提交到业务仓库即可在 CI/定时任务中稳定运行。
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Performance Trend Chart & Baseline Overview */}
      {tab === 'trends' && (
        <div className="p-4 space-y-4">
          {k6Runs.length === 0 ? (
            <div className="py-8 text-center space-y-3">
              <div className="w-10 h-10 rounded-full bg-surface-800 border border-slate-700 mx-auto flex items-center justify-center text-amber-300">
                <Activity className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm text-slate-200">还没有 k6 压测趋势数据</p>
                <p className="text-xs text-slate-500">
                  点下面按钮用当前环境的健康检查接口跑一次 10 秒轻压，立刻看到 P95 / RPS 趋势与基线对比。
                </p>
              </div>
              <ActionButton
                variant="success"
                size="sm"
                loading={runningQuick}
                onClick={() => {
                  setLaunchMode('adhoc');
                  setDuration('10s');
                  setVus(5);
                  setTab('launcher');
                }}
              >
                <Zap className="w-3.5 h-3.5" /> 去发起首次 10s 冒烟压测
              </ActionButton>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* SVG Trend Chart */}
              <div className="lg:col-span-8 bg-surface-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                  <span className="font-medium text-white flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-indigo-400" />
                    近 {k6Runs.length} 次 k6 压测趋势（P95 延迟 vs RPS）
                  </span>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-sky-300">
                      <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> P95 (ms)
                    </span>
                    <span className="inline-flex items-center gap-1 text-indigo-300">
                      <span className="w-2 h-2 rounded-sm bg-indigo-500/40 inline-block" /> RPS
                    </span>
                    {chartData && chartData.baseP95 > 0 && (
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <span className="w-3 border-t border-dashed border-emerald-400 inline-block" />{' '}
                        基线 P95 ({chartData.baseP95.toFixed(1)}ms)
                      </span>
                    )}
                  </div>
                </div>

                {chartData && (
                  <svg viewBox="0 0 560 170" className="w-full h-44 overflow-visible">
                    {/* Horizontal grid lines */}
                    {[0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y = 140 - ratio * 120;
                      return (
                        <g key={ratio}>
                          <line
                            x1="36"
                            x2="548"
                            y1={y}
                            y2={y}
                            stroke="rgba(148,163,184,0.12)"
                            strokeWidth="1"
                          />
                          <text
                            x="32"
                            y={y + 3}
                            textAnchor="end"
                            className="fill-slate-500 text-[9px] font-mono"
                          >
                            {Math.round(chartData.maxP95 * ratio)}
                          </text>
                        </g>
                      );
                    })}

                    {/* Baseline dashed reference line */}
                    {chartData.baseP95 > 0 && (
                      <line
                        x1="36"
                        x2="548"
                        y1={140 - (chartData.baseP95 / chartData.maxP95) * 120}
                        y2={140 - (chartData.baseP95 / chartData.maxP95) * 120}
                        stroke="#34d399"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                      />
                    )}

                    {/* RPS Bars */}
                    {k6Runs.map((r, i) => {
                      const step = k6Runs.length === 1 ? 0 : 480 / (k6Runs.length - 1);
                      const cx = k6Runs.length === 1 ? 290 : 52 + i * step;
                      const h = (r.summary.perf!.rps / chartData.maxRps) * 110;
                      return (
                        <rect
                          key={`bar-${r.id}`}
                          x={cx - 8}
                          y={140 - h}
                          width={16}
                          height={Math.max(2, h)}
                          rx={3}
                          className="fill-indigo-500/25 hover:fill-indigo-400/45 cursor-pointer transition"
                          onClick={() => onOpenRun(r.id)}
                        >
                          <title>
                            {`${r.suite_id} (${r.git_ref})\nP95: ${r.summary.perf!.p95_ms.toFixed(1)}ms\nRPS: ${r.summary.perf!.rps.toFixed(1)}\n错误率: ${(r.summary.perf!.error_rate * 100).toFixed(2)}%`}
                          </title>
                        </rect>
                      );
                    })}

                    {/* P95 Polyline */}
                    {k6Runs.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2"
                        points={k6Runs
                          .map((r, i) => {
                            const step = 480 / (k6Runs.length - 1);
                            const cx = 52 + i * step;
                            const cy = 140 - (r.summary.perf!.p95_ms / chartData.maxP95) * 120;
                            return `${cx},${cy}`;
                          })
                          .join(' ')}
                      />
                    )}

                    {/* P95 Interactive Dots + X Labels */}
                    {k6Runs.map((r, i) => {
                      const step = k6Runs.length === 1 ? 0 : 480 / (k6Runs.length - 1);
                      const cx = k6Runs.length === 1 ? 290 : 52 + i * step;
                      const cy = 140 - (r.summary.perf!.p95_ms / chartData.maxP95) * 120;
                      const regressed = r.summary.baseline_diff?.regressed || r.status !== 'passed';
                      return (
                        <g
                          key={`dot-${r.id}`}
                          className="cursor-pointer"
                          onClick={() => onOpenRun(r.id)}
                        >
                          <circle
                            cx={cx}
                            cy={cy}
                            r={4.5}
                            className={
                              regressed
                                ? 'fill-rose-400 stroke-surface-950'
                                : 'fill-sky-300 stroke-surface-950'
                            }
                            strokeWidth="1.5"
                          >
                            <title>
                              {`${r.suite_id} (${r.git_ref})\nP95: ${r.summary.perf!.p95_ms.toFixed(1)}ms | RPS: ${r.summary.perf!.rps.toFixed(1)}`}
                            </title>
                          </circle>
                          <text
                            x={cx}
                            y="158"
                            textAnchor="middle"
                            className="fill-slate-500 text-[9px] font-mono"
                          >
                            #{i + 1}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                )}
              </div>

              {/* Latest k6 Runs & Locked Baselines */}
              <div className="lg:col-span-4 space-y-3">
                {activeBaseline && (
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-emerald-200 flex items-center gap-1">
                        <Gauge className="w-3.5 h-3.5" /> 当前基线 ({activeBaseline.suite_id})
                      </span>
                      <span className="font-mono text-[10px] text-emerald-300">
                        {activeBaseline.git_tag || 'baseline'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-200">
                      P95 {activeBaseline.metrics.p95_ms.toFixed(1)}ms · RPS{' '}
                      {activeBaseline.metrics.rps.toFixed(1)} · Err{' '}
                      {(activeBaseline.metrics.error_rate * 100).toFixed(2)}%
                    </div>
                  </div>
                )}

                <div className="bg-surface-950/70 border border-slate-800 rounded-xl divide-y divide-slate-800/80 max-h-48 overflow-y-auto">
                  {[...k6Runs].reverse().map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onOpenRun(r.id)}
                      className="w-full text-left px-3 py-2 hover:bg-surface-800/50 transition text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-100 truncate">{r.suite_id}</span>
                        <StatusBadge status={r.status} />
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        P95 {r.summary.perf!.p95_ms.toFixed(1)}ms · RPS{' '}
                        {r.summary.perf!.rps.toFixed(1)} · Err{' '}
                        {(r.summary.perf!.error_rate * 100).toFixed(2)}%
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
