import React, { useEffect, useState } from 'react';
import { AlertTriangle, FolderGit2, KeyRound, Loader2, Plus, Rocket, X } from 'lucide-react';
import { getStoredApiKey, setStoredApiKey } from '../api';

const STATUS_LABELS: Record<string, string> = {
  passed: '已通过',
  pass: '通过',
  failed: '失败',
  fail: '失败',
  error: '执行异常',
  cancelled: '已取消',
  running: '运行中',
  queued: '排队中',
  blocked: '阻塞',
  pending: '待测',
  open: '进行中',
  archived: '已归档',
  skipped: '已跳过',
};

export function StatusBadge({ status }: { status: string }) {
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
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${
        map[status] || 'bg-slate-500/15 text-slate-300 border-slate-500/30'
      }`}
    >
      {STATUS_LABELS[status] || status}
    </span>
  );
}

interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  variant?: 'primary' | 'success' | 'danger' | 'ghost';
  size?: 'xs' | 'sm' | 'md';
}

export function ActionButton({
  loading,
  variant = 'ghost',
  size = 'sm',
  children,
  disabled,
  className = '',
  ...rest
}: ActionButtonProps) {
  const variants: Record<string, string> = {
    primary: 'bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-500/50',
    success: 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500/50',
    danger: 'bg-rose-600/90 hover:bg-rose-500 text-white border border-rose-500/50',
    ghost: 'bg-surface-800 hover:bg-surface-700 text-slate-200 border border-slate-700',
  };
  const sizes: Record<string, string> = {
    xs: 'px-2 py-1 text-[11px] gap-1',
    sm: 'px-3 py-1.5 text-xs gap-1.5',
    md: 'px-4 py-2 text-sm gap-2',
  };
  return (
    <button
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
}

interface NoProjectEmptyStateProps {
  title: string;
  description: string;
  seedingDemo: boolean;
  onCreateProject: () => void;
  onSeedDemo: () => void;
}

export function NoProjectEmptyState({
  title,
  description,
  seedingDemo,
  onCreateProject,
  onSeedDemo,
}: NoProjectEmptyStateProps) {
  return (
    <div className="max-w-2xl mx-auto mt-10 bg-surface-900 border border-slate-800 rounded-2xl p-8 text-center space-y-5">
      <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300 mx-auto">
        <FolderGit2 className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        <p className="text-sm text-slate-400 leading-relaxed">{description}</p>
      </div>
      <div className="flex items-center justify-center gap-3 flex-wrap pt-1">
        <ActionButton variant="primary" size="md" loading={seedingDemo} onClick={onSeedDemo}>
          <Rocket className="w-4 h-4" /> 一键导入体验项目（随时可删）
        </ActionButton>
        <ActionButton variant="ghost" size="md" onClick={onCreateProject}>
          <Plus className="w-4 h-4" /> 手动注册我的业务仓库
        </ActionButton>
      </div>
    </div>
  );
}

interface DrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export function Drawer({ open, title, subtitle, onClose, children }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-50 w-full max-w-lg bg-surface-900 border-l border-slate-800 shadow-2xl flex flex-col h-full">
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">{title}</h3>
            {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-surface-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认删除',
  loading,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/65" onClick={onCancel} />
      <div className="relative z-50 w-full max-w-sm bg-surface-900 border border-slate-700 rounded-xl p-5 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-semibold text-white text-sm">{title}</h4>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <ActionButton variant="ghost" onClick={onCancel} disabled={loading}>
            取消
          </ActionButton>
          <ActionButton variant="danger" loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </ActionButton>
        </div>
      </div>
    </div>
  );
}

interface ApiKeyModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function ApiKeyModal({ open, onClose, onSaved }: ApiKeyModalProps) {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (open) setValue(getStoredApiKey());
  }, [open]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setStoredApiKey(value);
    onSaved();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <form
        onSubmit={handleSave}
        className="relative z-50 w-full max-w-md bg-surface-900 border border-slate-700 rounded-xl p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-white font-semibold text-sm">
            <KeyRound className="w-4 h-4 text-indigo-400" /> 配置 TestPulse API Key
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          仅当服务端开启 <code className="text-indigo-300">TESTPULSE_API_KEY</code>{' '}
          时需要填写（保存在当前浏览器 <code className="text-slate-300">localStorage</code>）。留空保存可清除本地 Key。
        </p>
        <input
          type="password"
          autoFocus
          className="w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
          placeholder="输入 TESTPULSE_API_KEY..."
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <div className="flex justify-end gap-2">
          <ActionButton type="button" variant="ghost" onClick={onClose}>
            取消
          </ActionButton>
          <ActionButton type="submit" variant="primary">
            保存并刷新
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
