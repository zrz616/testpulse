import React, { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import type { AssertionResult, HTTPSnapshot } from '../types';

type InspectorTab = 'assertions' | 'response' | 'request' | 'headers' | 'curl';

function prettyFormatBody(raw?: string): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

interface HttpInspectorProps {
  assertions?: AssertionResult[];
  http?: HTTPSnapshot;
  errorMessage?: string;
  rawOutput?: string;
  onCopy: (text: string) => void;
}

export function HttpInspector({
  assertions = [],
  http,
  errorMessage,
  rawOutput,
  onCopy,
}: HttpInspectorProps) {
  const defaultTab: InspectorTab =
    assertions.length > 0 ? 'assertions' : http ? 'response' : 'assertions';
  const [activeTab, setActiveTab] = useState<InspectorTab>(defaultTab);

  const formattedResp = useMemo(() => prettyFormatBody(http?.response_body), [http?.response_body]);
  const formattedReq = useMemo(() => prettyFormatBody(http?.request_body), [http?.request_body]);

  const failedCount = assertions.filter((a) => !a.passed).length;

  const tabs: { id: InspectorTab; label: string; show: boolean }[] = [
    {
      id: 'assertions',
      label: `Assertions (${assertions.length}${failedCount > 0 ? ` · ${failedCount} 失败` : ''})`,
      show: assertions.length > 0 || Boolean(errorMessage) || Boolean(rawOutput),
    },
    { id: 'response', label: `Response ${http?.status_code ? `(${http.status_code})` : ''}`, show: Boolean(http) },
    { id: 'request', label: 'Request', show: Boolean(http) },
    { id: 'headers', label: 'Headers', show: Boolean(http) },
    { id: 'curl', label: 'cURL', show: Boolean(http?.curl_command) },
  ];

  const visibleTabs = tabs.filter((t) => t.show);
  if (visibleTabs.length === 0) return null;

  return (
    <div className="bg-surface-950/80 border border-slate-800/90 rounded-lg overflow-hidden">
      {/* Tab bar */}
      <div className="flex items-center justify-between border-b border-slate-800 px-2 pt-1.5 gap-2">
        <div className="flex items-center gap-1 overflow-x-auto">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-2.5 py-1.5 text-[11px] font-medium border-b-2 transition whitespace-nowrap ${
                activeTab === t.id
                  ? 'border-indigo-400 text-indigo-200'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {http && (
          <div className="text-[11px] font-mono text-slate-400 truncate pb-1 hidden sm:block">
            <span className="text-indigo-300 font-semibold">{http.method}</span> {http.url}
          </div>
        )}
      </div>

      {/* Tab Body */}
      <div className="p-3 text-xs font-mono">
        {activeTab === 'assertions' && (
          <div className="space-y-1.5">
            {errorMessage && (
              <div className="p-2 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200">
                {errorMessage}
              </div>
            )}
            {assertions.map((a, idx) => (
              <div
                key={idx}
                className={`flex items-start justify-between gap-3 px-2 py-1 rounded ${
                  a.passed ? 'bg-emerald-500/5' : 'bg-rose-500/10'
                }`}
              >
                <span className={a.passed ? 'text-emerald-300' : 'text-rose-300'}>
                  {a.passed ? '✓' : '✗'} {a.expression}
                </span>
                <span className="text-slate-400 shrink-0 text-[11px]">
                  {a.expected ? `exp=${a.expected} · ` : ''}actual={a.actual || '-'}
                </span>
              </div>
            ))}
            {rawOutput && (
              <pre className="mt-2 p-2.5 rounded bg-surface-900 text-[11px] text-slate-300 overflow-x-auto max-h-48">
                {rawOutput}
              </pre>
            )}
          </div>
        )}

        {activeTab === 'response' && http && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">
                HTTP Status:{' '}
                <strong
                  className={
                    http.status_code >= 200 && http.status_code < 400
                      ? 'text-emerald-300'
                      : 'text-rose-300'
                  }
                >
                  {http.status_code || 'N/A'}
                </strong>
              </span>
              {formattedResp && (
                <button
                  onClick={() => onCopy(formattedResp)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 text-slate-300"
                >
                  <Copy className="w-3 h-3" /> 复制 Body
                </button>
              )}
            </div>
            <pre className="p-2.5 rounded bg-surface-900 text-[11px] text-slate-200 overflow-x-auto max-h-64 whitespace-pre-wrap break-all">
              {formattedResp || '(empty response body)'}
            </pre>
          </div>
        )}

        {activeTab === 'request' && http && (
          <div className="space-y-2">
            <div className="text-[11px] text-slate-300 break-all">
              <span className="text-indigo-300 font-semibold">{http.method}</span> {http.url}
            </div>
            <pre className="p-2.5 rounded bg-surface-900 text-[11px] text-slate-200 overflow-x-auto max-h-56 whitespace-pre-wrap break-all">
              {formattedReq || '(no request body)'}
            </pre>
          </div>
        )}

        {activeTab === 'headers' && http && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
            <div>
              <div className="text-slate-400 mb-1.5 font-sans font-medium">Request Headers</div>
              <div className="bg-surface-900 rounded p-2 space-y-1 max-h-48 overflow-y-auto">
                {http.request_headers && Object.keys(http.request_headers).length > 0 ? (
                  Object.entries(http.request_headers).map(([k, v]) => (
                    <div key={k} className="break-all">
                      <span className="text-indigo-300">{k}:</span>{' '}
                      <span className={v.includes('REDACTED') ? 'text-amber-300' : 'text-slate-300'}>
                        {v}
                      </span>
                    </div>
                  ))
                ) : (
                  <span className="text-slate-500">(none)</span>
                )}
              </div>
            </div>
            <div>
              <div className="text-slate-400 mb-1.5 font-sans font-medium">Response Headers</div>
              <div className="bg-surface-900 rounded p-2 space-y-1 max-h-48 overflow-y-auto">
                {http.response_headers && Object.keys(http.response_headers).length > 0 ? (
                  Object.entries(http.response_headers).map(([k, v]) => (
                    <div key={k} className="break-all">
                      <span className="text-emerald-300">{k}:</span>{' '}
                      <span className={v.includes('REDACTED') ? 'text-amber-300' : 'text-slate-300'}>
                        {v}
                      </span>
                    </div>
                  ))
                ) : (
                  <span className="text-slate-500">(none)</span>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'curl' && http?.curl_command && (
          <div className="space-y-2">
            <div className="flex justify-end">
              <button
                onClick={() => onCopy(http.curl_command!)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 text-slate-300 text-[11px]"
              >
                <Copy className="w-3 h-3" /> 复制 cURL
              </button>
            </div>
            <pre className="p-2.5 rounded bg-surface-900 text-[11px] text-emerald-200 overflow-x-auto whitespace-pre-wrap break-all">
              {http.curl_command}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
