import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export type CodeLanguage = 'yaml' | 'json' | 'javascript' | 'bash' | 'log' | 'markdown' | 'text';

interface CodeBlockProps {
  code: string;
  language?: CodeLanguage;
  title?: string;
  showLineNumbers?: boolean;
  maxHeightClass?: string;
  className?: string;
  onCopy?: (text: string) => void;
}

const LANG_LABEL: Record<CodeLanguage, string> = {
  yaml: 'YAML',
  json: 'JSON',
  javascript: 'k6 JS',
  bash: 'cURL / Bash',
  log: 'LOG',
  markdown: 'Markdown',
  text: 'TEXT',
};

const LANG_BADGE_CLS: Record<CodeLanguage, string> = {
  yaml: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  json: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  javascript: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  bash: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  log: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  markdown: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  text: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
};

function renderYamlScalar(raw: string): React.ReactNode {
  // Split inline comment (# ...) outside quotes
  let value = raw;
  let comment = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || raw[i - 1] === ' ')) {
      value = raw.slice(0, i);
      comment = raw.slice(i);
      break;
    }
  }

  const trimmed = value.trim();
  let renderedVal: React.ReactNode = <span className="text-slate-100">{value}</span>;

  if (!trimmed) {
    renderedVal = value;
  } else if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    renderedVal = <span className="text-emerald-300">{value}</span>;
  } else if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1);
    const lead = value.slice(0, value.indexOf('['));
    const trail = value.slice(value.lastIndexOf(']') + 1);
    const items = inner.split(',');
    renderedVal = (
      <>
        {lead}
        <span className="text-slate-400">[</span>
        {items.map((item, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <span className="text-slate-500">,</span>}
            <span className="text-teal-300">{item}</span>
          </React.Fragment>
        ))}
        <span className="text-slate-400">]</span>
        {trail}
      </>
    );
  } else if (/^(true|false|null|~)$/i.test(trimmed)) {
    renderedVal = <span className="text-fuchsia-300 font-medium">{value}</span>;
  } else if (/^(P0|P1|P2|P3)$/.test(trimmed)) {
    const pCls =
      trimmed === 'P0'
        ? 'text-rose-300 font-semibold'
        : trimmed === 'P1'
          ? 'text-amber-300 font-semibold'
          : 'text-indigo-300';
    renderedVal = <span className={pCls}>{value}</span>;
  } else if (/^-?\d+(\.\d+)?(ms|s|m|h|%)?$/.test(trimmed)) {
    renderedVal = <span className="text-amber-300">{value}</span>;
  }

  return (
    <>
      {renderedVal}
      {comment && <span className="text-slate-500 italic">{comment}</span>}
    </>
  );
}

function renderYamlLine(line: string): React.ReactNode {
  if (/^\s*#/.test(line)) {
    return <span className="text-slate-500 italic">{line}</span>;
  }
  const m = line.match(/^(\s*)(-\s+)?([^:#\n][^:\n]*?)(:)(.*)$/);
  if (m) {
    const [, indent, dash, key, colon, rest] = m;
    return (
      <>
        {indent}
        {dash && <span className="text-amber-400 font-semibold">{dash}</span>}
        <span className="text-sky-300 font-medium">{key}</span>
        <span className="text-slate-500">{colon}</span>
        {renderYamlScalar(rest)}
      </>
    );
  }
  const listItem = line.match(/^(\s*)(-\s+)(.*)$/);
  if (listItem) {
    const [, indent, dash, rest] = listItem;
    return (
      <>
        {indent}
        <span className="text-amber-400 font-semibold">{dash}</span>
        {renderYamlScalar(rest)}
      </>
    );
  }
  return <span className="text-slate-200">{line}</span>;
}

function renderJsonLine(line: string): React.ReactNode {
  const tokenRegex =
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:]/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > last) {
      nodes.push(line.slice(last, match.index));
    }
    const full = match[0];
    if (match[1] !== undefined) {
      if (match[2]) {
        nodes.push(
          <span key={idx++} className="text-sky-300">
            {match[1]}
          </span>,
        );
        nodes.push(
          <span key={idx++} className="text-slate-500">
            {match[2]}
          </span>,
        );
      } else {
        nodes.push(
          <span key={idx++} className="text-emerald-300">
            {match[1]}
          </span>,
        );
      }
    } else if (match[3] !== undefined) {
      nodes.push(
        <span key={idx++} className="text-fuchsia-300 font-medium">
          {full}
        </span>,
      );
    } else if (/^[{}\[\],:]$/.test(full)) {
      nodes.push(
        <span key={idx++} className="text-slate-500">
          {full}
        </span>,
      );
    } else {
      nodes.push(
        <span key={idx++} className="text-amber-300">
          {full}
        </span>,
      );
    }
    last = tokenRegex.lastIndex;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

function renderBashLine(line: string): React.ReactNode {
  if (/^\s*#/.test(line)) {
    return <span className="text-slate-500 italic">{line}</span>;
  }
  const tokenRegex =
    /('(?:[^']*)'|"(?:\\.|[^"\\])*")|(https?:\/\/\S+)|(\s--?[a-zA-Z0-9-]+)|\b(curl|GET|POST|PUT|PATCH|DELETE)\b|(REDACTED)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > last) nodes.push(line.slice(last, match.index));
    if (match[1]) {
      const cls = match[1].includes('REDACTED') ? 'text-amber-300' : 'text-emerald-300';
      nodes.push(
        <span key={idx++} className={cls}>
          {match[1]}
        </span>,
      );
    } else if (match[2]) {
      nodes.push(
        <span key={idx++} className="text-cyan-300 underline decoration-cyan-500/40">
          {match[2]}
        </span>,
      );
    } else if (match[3]) {
      nodes.push(
        <span key={idx++} className="text-violet-300">
          {match[3]}
        </span>,
      );
    } else if (match[4]) {
      nodes.push(
        <span key={idx++} className="text-sky-300 font-semibold">
          {match[4]}
        </span>,
      );
    } else if (match[5]) {
      nodes.push(
        <span key={idx++} className="text-amber-300 font-semibold">
          {match[5]}
        </span>,
      );
    }
    last = tokenRegex.lastIndex;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

function renderLogLine(line: string): { content: React.ReactNode; rowCls?: string } {
  let rowCls = '';
  let textCls = 'text-slate-200';
  if (/\b(ERROR|FAIL|FAILED|REGRESSION)\b|✗/i.test(line)) {
    rowCls = 'bg-rose-500/10';
    textCls = 'text-rose-200';
  } else if (/\b(CANCELLED|WARN|WARNING)\b/i.test(line)) {
    rowCls = 'bg-amber-500/10';
    textCls = 'text-amber-200';
  } else if (/\b(PASS|PASSED|SUCCEEDED|OK)\b|✓/i.test(line)) {
    textCls = 'text-emerald-300';
  }
  const tsMatch = line.match(/^(\[\d{2}:\d{2}:\d{2}\])(.*)$/);
  if (tsMatch) {
    return {
      rowCls,
      content: (
        <>
          <span className="text-slate-500">{tsMatch[1]}</span>
          <span className={textCls}>{tsMatch[2]}</span>
        </>
      ),
    };
  }
  return { rowCls, content: <span className={textCls}>{line}</span> };
}

function renderMarkdownLine(line: string): React.ReactNode {
  if (/^#{1,6}\s/.test(line)) {
    return <span className="text-indigo-300 font-semibold">{line}</span>;
  }
  const tokenRegex = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > last) nodes.push(line.slice(last, match.index));
    if (match[1]) {
      nodes.push(
        <span key={idx++} className="text-emerald-300 bg-slate-800/80 px-1 rounded">
          {match[1]}
        </span>,
      );
    } else if (match[2]) {
      nodes.push(
        <span key={idx++} className="text-white font-semibold">
          {match[2]}
        </span>,
      );
    } else if (match[3]) {
      nodes.push(
        <span key={idx++} className="text-sky-300">
          {match[3]}
        </span>,
      );
    }
    last = tokenRegex.lastIndex;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return <span className="text-slate-200">{nodes}</span>;
}

function renderJsLine(line: string): React.ReactNode {
  if (/^\s*\/\//.test(line)) {
    return <span className="text-slate-500 italic">{line}</span>;
  }
  const tokenRegex =
    /(\/\/.*$)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|\b(import|from|export|const|let|var|default|function|return|if|else|true|false|null)\b|\b(\d+(?:\.\d+)?)\b|\b([a-zA-Z_$][\w$]*)(\s*:)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > last) nodes.push(line.slice(last, match.index));
    if (match[1]) {
      nodes.push(
        <span key={idx++} className="text-slate-500 italic">
          {match[1]}
        </span>,
      );
    } else if (match[2]) {
      nodes.push(
        <span key={idx++} className="text-emerald-300">
          {match[2]}
        </span>,
      );
    } else if (match[3]) {
      nodes.push(
        <span key={idx++} className="text-fuchsia-300 font-medium">
          {match[3]}
        </span>,
      );
    } else if (match[4]) {
      nodes.push(
        <span key={idx++} className="text-amber-300">
          {match[4]}
        </span>,
      );
    } else if (match[5]) {
      nodes.push(
        <span key={idx++} className="text-sky-300">
          {match[5]}
        </span>,
      );
      nodes.push(
        <span key={idx++} className="text-slate-500">
          {match[6]}
        </span>,
      );
    }
    last = tokenRegex.lastIndex;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return <span className="text-slate-200">{nodes}</span>;
}

export function CodeBlock({
  code,
  language = 'text',
  title,
  showLineNumbers = true,
  maxHeightClass = 'max-h-72',
  className = '',
  onCopy,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => {
    const normalized = (code || '').replace(/\r\n/g, '\n');
    return normalized.split('\n');
  }, [code]);

  const handleCopy = () => {
    if (onCopy) {
      onCopy(code);
    } else {
      navigator.clipboard?.writeText(code);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`rounded-xl border border-slate-800 bg-[#0b1120] overflow-hidden shadow-inner ${className}`}
    >
      <div className="px-3 py-1.5 bg-surface-900/90 border-b border-slate-800/90 flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-medium ${LANG_BADGE_CLS[language]}`}
          >
            {LANG_LABEL[language]}
          </span>
          {title && <span className="font-mono text-slate-300 truncate">{title}</span>}
          <span className="text-slate-500 font-mono hidden sm:inline">{lines.length} 行</span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 border border-slate-700/80 text-slate-300 hover:text-white transition shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" /> 已复制
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" /> 复制
            </>
          )}
        </button>
      </div>

      <div className={`overflow-auto font-mono text-[12px] leading-relaxed py-2 ${maxHeightClass}`}>
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, i) => {
              let rendered: React.ReactNode = line;
              let rowCls = '';
              if (language === 'yaml') rendered = renderYamlLine(line);
              else if (language === 'json') rendered = renderJsonLine(line);
              else if (language === 'javascript') rendered = renderJsLine(line);
              else if (language === 'bash') rendered = renderBashLine(line);
              else if (language === 'markdown') rendered = renderMarkdownLine(line);
              else if (language === 'log') {
                const res = renderLogLine(line);
                rendered = res.content;
                rowCls = res.rowCls || '';
              } else {
                rendered = <span className="text-slate-200">{line}</span>;
              }
              return (
                <tr key={i} className={`hover:bg-white/[0.03] ${rowCls}`}>
                  {showLineNumbers && (
                    <td className="select-none text-right pr-3 pl-3 text-slate-600 align-top w-9 text-[11px] border-r border-slate-800/60">
                      {i + 1}
                    </td>
                  )}
                  <td className="px-3 whitespace-pre-wrap break-words align-top">
                    {rendered || '\u00A0'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
