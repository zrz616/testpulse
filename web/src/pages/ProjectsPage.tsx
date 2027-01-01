import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FolderGit2,
  Globe,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import { CodeBlock } from '../components/CodeBlock';
import { LazyYamlEditor } from '../components/LazyYamlEditor';
import { ActionButton, Drawer } from '../components/ui';
import type {
  Environment,
  Project,
  ProjectRefs,
  SCMRepoSummary,
  SCMStatusResponse,
  SCMType,
} from '../types';

const SAMPLE_MANIFEST = `version: 1
manual_path: tests/manual # 可选，自动扫描该目录下 *.yaml 手工用例
suites:
  - id: smoke-api
    name: API 冒烟测试
    type: hurl
    path: tests/api/smoke
    tags: [pr, postsync, smoke]
  - id: perf-smoke
    name: k6 压测
    type: k6
    script: tests/perf/smoke_load.js
    defaults:
      vus: 10
      duration: 30s`;

interface KVRow {
  key: string;
  value: string;
  masked: boolean;
}

interface ProjectsPageProps {
  projects: Project[];
  selectedProjectId: string;
  selectedRef: string;
  projectRefs: ProjectRefs | null;
  scmStatus: SCMStatusResponse | null;
  envs: Environment[];
  automatedSuites: string[];
  openCreateSignal: number;
  seedingDemo: boolean;
  onSelectProject: (id: string) => void;
  onSeedDemo: () => void;
  onReloadAll: () => Promise<void>;
  onReloadProject: (pid: string) => Promise<void>;
  onRefreshRefs: (pid: string, fallbackBranch?: string) => Promise<void>;
  onRunTriggered: (runId: string) => void;
  onAskConfirm: (title: string, message: string, action: () => Promise<void>) => void;
  onCopy: (text: string) => void;
  onNotify: (msg: string) => void;
}

export function ProjectsPage({
  projects,
  selectedProjectId,
  selectedRef,
  projectRefs,
  scmStatus,
  envs,
  automatedSuites,
  openCreateSignal,
  seedingDemo,
  onSelectProject,
  onSeedDemo,
  onReloadAll,
  onReloadProject,
  onRefreshRefs,
  onRunTriggered,
  onAskConfirm,
  onCopy,
  onNotify,
}: ProjectsPageProps) {
  const currentProject = projects.find((p) => p.id === selectedProjectId) || null;

  const [projDrawerOpen, setProjDrawerOpen] = useState(false);
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<'github' | 'gitlab' | 'manual'>('github');
  const [repoSearch, setRepoSearch] = useState('');
  const [scmRepos, setScmRepos] = useState<SCMRepoSummary[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoError, setRepoError] = useState('');
  const [importingRepoURL, setImportingRepoURL] = useState('');
  const [autoSyncOnImport, setAutoSyncOnImport] = useState(true);
  const [projForm, setProjForm] = useState({
    name: '',
    description: '',
    scm_type: 'github' as SCMType,
    repo_url: '',
    scm_base_url: '',
    default_branch: 'main',
    exclude_branches: '',
    feishu_webhook_url: '',
  });
  const [savingProj, setSavingProj] = useState(false);

  const [envDrawerOpen, setEnvDrawerOpen] = useState(false);
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [envForm, setEnvForm] = useState({ name: 'test', base_url: 'http://localhost:8080' });
  const [kvRows, setKvRows] = useState<KVRow[]>([]);
  const [savingEnv, setSavingEnv] = useState(false);

  const [triggerDrawerOpen, setTriggerDrawerOpen] = useState(false);
  const [triggerForm, setTriggerForm] = useState({
    suite_id: 'smoke-api',
    environment_id: '',
    target_base_url: '',
    git_ref: 'main',
    vus: '',
    duration: '',
  });
  const [triggering, setTriggering] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // .testops.yaml Viewer / Validator Drawer (lazy CodeMirror 6)
  const [manifestDrawerOpen, setManifestDrawerOpen] = useState(false);
  const [manifestYaml, setManifestYaml] = useState(SAMPLE_MANIFEST);
  const [manifestSourceNote, setManifestSourceNote] = useState('');
  const [loadingManifest, setLoadingManifest] = useState(false);
  const [validatingManifest, setValidatingManifest] = useState(false);
  const [manifestCheck, setManifestCheck] = useState<{
    valid: boolean;
    message: string;
  } | null>(null);

  const openManifestEditor = async () => {
    if (!selectedProjectId) return;
    setManifestDrawerOpen(true);
    setManifestCheck(null);
    setLoadingManifest(true);
    try {
      const file = await api.getProjectFile(selectedProjectId, '.testops.yaml', selectedRef);
      setManifestYaml(file.content);
      setManifestSourceNote(`已从分支 ${file.ref} 读取 ${file.path}`);
    } catch {
      setManifestYaml(SAMPLE_MANIFEST);
      setManifestSourceNote(`分支 ${selectedRef || 'main'} 尚未检测到 .testops.yaml，已加载推荐模板供编辑校验`);
    } finally {
      setLoadingManifest(false);
    }
  };

  const handleValidateManifest = async () => {
    setValidatingManifest(true);
    try {
      const res = await api.validateYaml('manifest', manifestYaml);
      if (res.valid) {
        setManifestCheck({
          valid: true,
          message: `校验通过：共解析出 ${res.suites ?? 0} 个自动化套件`,
        });
      } else {
        setManifestCheck({ valid: false, message: res.error || 'YAML 校验失败' });
      }
    } catch (err) {
      setManifestCheck({ valid: false, message: (err as Error).message });
    } finally {
      setValidatingManifest(false);
    }
  };

  const fetchSCMRepos = async (provider: 'github' | 'gitlab', query = '') => {
    setLoadingRepos(true);
    setRepoError('');
    try {
      const list = await api.listSCMRepos(provider, query);
      setScmRepos(list);
    } catch (err) {
      setScmRepos([]);
      setRepoError((err as Error).message);
    } finally {
      setLoadingRepos(false);
    }
  };

  const openCreateProject = () => {
    setEditingProjId(null);
    setRepoSearch('');
    setRepoError('');
    const defaultMode: 'github' | 'gitlab' | 'manual' = scmStatus?.github.connected
      ? 'github'
      : scmStatus?.gitlab.connected
        ? 'gitlab'
        : 'github';
    setImportMode(defaultMode);
    setProjForm({
      name: '',
      description: '',
      scm_type: 'github',
      repo_url: '',
      scm_base_url: '',
      default_branch: 'main',
      exclude_branches: '',
      feishu_webhook_url: '',
    });
    setProjDrawerOpen(true);
    if (defaultMode === 'github' || defaultMode === 'gitlab') {
      fetchSCMRepos(defaultMode, '');
    }
  };

  useEffect(() => {
    if (openCreateSignal > 0) {
      openCreateProject();
    }
  }, [openCreateSignal]);

  const handleImportRepo = async (repo: SCMRepoSummary) => {
    setImportingRepoURL(repo.repo_url);
    try {
      const created = await api.createProject({
        name: repo.name,
        description: repo.description || repo.full_name,
        scm_type: repo.scm_type,
        repo_url: repo.repo_url,
        scm_base_url: repo.scm_base_url || '',
        default_branch: repo.default_branch || 'main',
      });
      let syncNote = '';
      if (autoSyncOnImport) {
        try {
          const res = await api.syncManifest(created.id, created.default_branch);
          syncNote = `，并自动同步了 ${res.synced_automated} 条自动化套件与 ${res.synced_manual} 条 YAML 手工用例`;
        } catch {
          syncNote = '（默认分支暂未检测到 .testops.yaml 或 tests/manual/*.yaml，可切换其他分支后再同步）';
        }
      }
      setProjDrawerOpen(false);
      await onReloadAll();
      onSelectProject(created.id);
      await onReloadProject(created.id);
      onNotify(`已一键导入仓库 ${repo.full_name}${syncNote}`);
    } catch (err) {
      onNotify(`导入失败: ${(err as Error).message}`);
    } finally {
      setImportingRepoURL('');
    }
  };

  const openEditProject = (p: Project) => {
    setEditingProjId(p.id);
    setImportMode('manual');
    setProjForm({
      name: p.name,
      description: p.description || '',
      scm_type: p.scm_type,
      repo_url: p.repo_url,
      scm_base_url: p.scm_base_url || '',
      default_branch: p.default_branch || 'main',
      exclude_branches: (p.exclude_branches || []).join(', '),
      feishu_webhook_url: p.feishu_webhook_url || '',
    });
    setProjDrawerOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProj(true);
    const excludeList = projForm.exclude_branches
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      name: projForm.name,
      description: projForm.description,
      scm_type: projForm.scm_type,
      repo_url: projForm.repo_url,
      scm_base_url: projForm.scm_base_url,
      default_branch: projForm.default_branch,
      exclude_branches: excludeList,
      feishu_webhook_url: projForm.feishu_webhook_url,
    };
    try {
      if (editingProjId) {
        await api.updateProject(editingProjId, payload);
        onNotify(`已更新项目 ${projForm.name}`);
        await onReloadAll();
        if (editingProjId === selectedProjectId) {
          await onRefreshRefs(editingProjId, projForm.default_branch);
        }
      } else {
        const created = await api.createProject(payload);
        onSelectProject(created.id);
        onNotify(`已创建项目 ${created.name}`);
        await onReloadAll();
      }
      setProjDrawerOpen(false);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingProj(false);
    }
  };

  const openCreateEnv = () => {
    setEditingEnvId(null);
    setEnvForm({ name: 'test', base_url: 'http://localhost:8080' });
    setKvRows([{ key: '', value: '', masked: false }]);
    setEnvDrawerOpen(true);
  };

  const openEditEnv = (env: Environment) => {
    setEditingEnvId(env.id);
    setEnvForm({ name: env.name, base_url: env.base_url });
    const rows = Object.entries(env.variables || {}).map(([k, v]) => ({
      key: k,
      value: v,
      masked: /token|secret|pass|key/i.test(k),
    }));
    setKvRows(rows.length > 0 ? rows : [{ key: '', value: '', masked: false }]);
    setEnvDrawerOpen(true);
  };

  const handleSaveEnv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    setSavingEnv(true);
    const variables: Record<string, string> = {};
    for (const row of kvRows) {
      if (row.key.trim()) variables[row.key.trim()] = row.value;
    }
    try {
      if (editingEnvId) {
        await api.updateEnvironment(editingEnvId, {
          project_id: selectedProjectId,
          name: envForm.name,
          base_url: envForm.base_url,
          variables,
        });
        onNotify(`已更新环境 ${envForm.name}`);
      } else {
        await api.createEnvironment(selectedProjectId, {
          name: envForm.name,
          base_url: envForm.base_url,
          variables,
        });
        onNotify(`已添加环境 ${envForm.name}`);
      }
      setEnvDrawerOpen(false);
      await onReloadProject(selectedProjectId);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSavingEnv(false);
    }
  };

  const handleSyncManifest = async () => {
    if (!selectedProjectId) return;
    setSyncing(true);
    try {
      const res = await api.syncManifest(selectedProjectId, selectedRef);
      await onReloadProject(selectedProjectId);
      onNotify(
        `已同步 ${res.git_ref || selectedRef}：自动化套件 ${res.synced_automated} 条，Git YAML 手工用例 ${res.synced_manual} 条`,
      );
    } catch (err) {
      onNotify(`同步失败: ${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  };

  const openTriggerDrawer = (presetEnvId = '') => {
    setTriggerForm((prev) => ({
      ...prev,
      suite_id: automatedSuites[0] || prev.suite_id || 'smoke-api',
      environment_id: presetEnvId || envs[0]?.id || '',
      git_ref: selectedRef || currentProject?.default_branch || 'main',
    }));
    setTriggerDrawerOpen(true);
  };

  const handleTriggerRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    setTriggering(true);
    try {
      const run = await api.triggerRun({
        project_id: selectedProjectId,
        environment_id: triggerForm.environment_id || undefined,
        suite_id: triggerForm.suite_id,
        git_ref: triggerForm.git_ref || 'main',
        target_base_url: triggerForm.target_base_url || undefined,
        vus: triggerForm.vus ? Number(triggerForm.vus) : undefined,
        duration: triggerForm.duration || undefined,
      });
      setTriggerDrawerOpen(false);
      onNotify(`已触发运行 ${run.suite_id}`);
      onRunTriggered(run.id);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setTriggering(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">项目与环境管理</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            注册 GitHub / GitLab 业务仓库，配置测试环境变量，一键同步 `.testops.yaml` 并触发运行
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {currentProject && (
            <>
              <ActionButton variant="ghost" onClick={openManifestEditor}>
                <FileCode2 className="w-3.5 h-3.5 text-sky-400" /> 查看 / 校验 .testops.yaml
              </ActionButton>
              <ActionButton variant="ghost" loading={syncing} onClick={handleSyncManifest}>
                <RefreshCw className="w-3.5 h-3.5" /> 同步 .testops.yaml
              </ActionButton>
              <ActionButton variant="success" onClick={() => openTriggerDrawer()}>
                <Play className="w-3.5 h-3.5" /> 触发测试套件
              </ActionButton>
            </>
          )}
          <ActionButton variant="primary" onClick={openCreateProject}>
            <Plus className="w-3.5 h-3.5" /> 注册项目
          </ActionButton>
        </div>
      </div>

      {/* Projects Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => {
          const active = p.id === selectedProjectId;
          return (
            <div
              key={p.id}
              onClick={() => onSelectProject(p.id)}
              className={`bg-surface-900 rounded-xl p-4 border cursor-pointer transition space-y-2.5 ${
                active
                  ? 'border-indigo-500/70 ring-1 ring-indigo-500/30'
                  : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FolderGit2 className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span className="font-semibold text-white text-sm truncate">{p.name}</span>
                  {active && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                      当前
                    </span>
                  )}
                </div>
                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    onClick={() => openEditProject(p)}
                    className="p-1 text-slate-400 hover:text-white rounded hover:bg-surface-800"
                    title="编辑项目"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() =>
                      onAskConfirm(
                        `删除项目「${p.name}」`,
                        '删除后将级联清理该项目下的所有环境、用例、验收计划与执行报告，不可恢复。',
                        async () => {
                          await api.deleteProject(p.id);
                          await onReloadAll();
                          onNotify(`已删除项目 ${p.name}`);
                        },
                      )
                    }
                    className="p-1 text-slate-400 hover:text-rose-400 rounded hover:bg-surface-800"
                    title="删除项目"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              {p.description && <p className="text-xs text-slate-400 line-clamp-2">{p.description}</p>}
              <div className="text-xs font-mono text-slate-500 truncate">{p.repo_url}</div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-800/80 gap-2">
                <span className="uppercase">{p.scm_type}</span>
                <span className="truncate">
                  默认分支: {p.default_branch}
                  {p.exclude_branches && p.exclude_branches.length > 0
                    ? ` · 排除: ${p.exclude_branches.join(', ')}`
                    : ''}
                </span>
              </div>
            </div>
          );
        })}

        {projects.length === 0 && (
          <div className="col-span-full bg-surface-900 border border-dashed border-slate-700 rounded-2xl p-10 text-center space-y-4">
            <div className="space-y-1">
              <p className="text-base font-medium text-white">还没有注册任何业务仓库</p>
              <p className="text-xs text-slate-400">
                可以直接导入内置体验项目立刻上手，或者手动注册你的 GitHub / GitLab 仓库。
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <ActionButton variant="primary" size="md" loading={seedingDemo} onClick={onSeedDemo}>
                <Rocket className="w-4 h-4" /> 一键导入体验项目
              </ActionButton>
              <ActionButton variant="ghost" size="md" onClick={openCreateProject}>
                <Plus className="w-4 h-4" /> 手动注册项目
              </ActionButton>
            </div>
          </div>
        )}
      </div>

      {/* Environments Section */}
      {currentProject && (
        <div className="bg-surface-900 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Globe className="w-4 h-4 text-sky-400" />
              <span>{currentProject.name} · 测试环境与变量</span>
            </div>
            <ActionButton variant="ghost" size="xs" onClick={openCreateEnv}>
              <Plus className="w-3.5 h-3.5" /> 新建环境
            </ActionButton>
          </div>
          <div className="divide-y divide-slate-800/80">
            {envs.map((env) => {
              const varEntries = Object.entries(env.variables || {});
              return (
                <div
                  key={env.id}
                  className="px-4 py-3 flex items-center justify-between gap-4 flex-wrap hover:bg-surface-800/30"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-sm text-indigo-300">{env.name}</span>
                      <span className="font-mono text-xs text-slate-300 truncate">
                        {env.base_url}
                      </span>
                    </div>
                    {varEntries.length > 0 && (
                      <div className="flex gap-1.5 flex-wrap">
                        {varEntries.map(([k, v]) => (
                          <span
                            key={k}
                            className="text-[11px] font-mono px-2 py-0.5 rounded bg-surface-800 border border-slate-700/80 text-slate-300"
                          >
                            {k}={/token|secret|pass|key/i.test(k) ? '••••••' : v}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <ActionButton
                      variant="ghost"
                      size="xs"
                      onClick={() => openTriggerDrawer(env.id)}
                    >
                      <Play className="w-3 h-3 text-emerald-400" /> 在此环境跑
                    </ActionButton>
                    <ActionButton variant="ghost" size="xs" onClick={() => openEditEnv(env)}>
                      <Pencil className="w-3 h-3" /> 编辑
                    </ActionButton>
                    <ActionButton
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onAskConfirm(
                          `删除环境「${env.name}」`,
                          '确定删除该环境及其所有环境变量配置吗？',
                          async () => {
                            await api.deleteEnvironment(env.id);
                            await onReloadProject(selectedProjectId);
                            onNotify(`已删除环境 ${env.name}`);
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
            {envs.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                暂未配置环境，点击右上角「新建环境」添加测试域名与环境变量。
              </div>
            )}
          </div>
        </div>
      )}

      {/* Helpful .testops.yaml snippet when no automated suites are synced yet */}
      {currentProject && automatedSuites.length === 0 && (
        <div className="bg-surface-900 border border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <FileCode2 className="w-4 h-4 text-sky-400" />
              如何接入自动化套件？在业务仓库根目录放一个{' '}
              <code className="text-sky-300">.testops.yaml</code>，再点右上角「同步 .testops.yaml」
            </div>
            <ActionButton variant="ghost" size="xs" onClick={openManifestEditor}>
              <FileCode2 className="w-3 h-3" /> 在 YAML 编辑器中调试
            </ActionButton>
          </div>
          <CodeBlock
            code={SAMPLE_MANIFEST}
            language="yaml"
            title=".testops.yaml（推荐模板）"
            onCopy={onCopy}
          />
        </div>
      )}

      {/* Drawers */}
      <Drawer
        open={projDrawerOpen}
        title={editingProjId ? '编辑项目配置' : '导入 / 注册业务仓库'}
        subtitle={
          editingProjId
            ? '修改仓库配置与通知选项'
            : '自动复用集群已连接的 GitHub / GitLab 凭证，点选仓库即可一键导入'
        }
        onClose={() => setProjDrawerOpen(false)}
      >
        {!editingProjId && (
          <div className="mb-4 space-y-3">
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-surface-950 border border-slate-800 text-xs">
              {[
                {
                  id: 'github',
                  label: scmStatus?.github.connected
                    ? `GitHub (@${scmStatus.github.username})`
                    : 'GitHub 仓库',
                },
                {
                  id: 'gitlab',
                  label: scmStatus?.gitlab.connected
                    ? `GitLab (@${scmStatus.gitlab.username})`
                    : 'GitLab 仓库',
                },
                { id: 'manual', label: '手动填写' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    const next = m.id as 'github' | 'gitlab' | 'manual';
                    setImportMode(next);
                    if (next === 'github' || next === 'gitlab') {
                      fetchSCMRepos(next, repoSearch);
                    }
                  }}
                  className={`py-1.5 px-2 rounded-md font-medium truncate transition ${
                    importMode === m.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {importMode !== 'manual' && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-surface-800 border border-slate-700 rounded-lg px-3 py-1.5 text-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      className="flex-1 bg-transparent text-white placeholder:text-slate-500 focus:outline-none"
                      placeholder={
                        importMode === 'github'
                          ? '搜索仓库名（未配 Token 时可输用户名如 zrz616）'
                          : '搜索 GitLab 项目名...'
                      }
                      value={repoSearch}
                      onChange={(e) => setRepoSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          fetchSCMRepos(importMode, repoSearch);
                        }
                      }}
                    />
                  </div>
                  <ActionButton
                    type="button"
                    variant="ghost"
                    size="xs"
                    loading={loadingRepos}
                    onClick={() => fetchSCMRepos(importMode, repoSearch)}
                  >
                    刷新
                  </ActionButton>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSyncOnImport}
                    onChange={(e) => setAutoSyncOnImport(e.target.checked)}
                  />
                  导入后自动同步默认分支的 <code>.testops.yaml</code> 与{' '}
                  <code>tests/manual/*.yaml</code>
                </label>

                {repoError && (
                  <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                    拉取列表失败：{repoError}（你也可以切到「手动填写」）
                  </div>
                )}

                <div className="max-h-80 overflow-y-auto bg-surface-950/70 border border-slate-800 rounded-xl divide-y divide-slate-800/80">
                  {loadingRepos && (
                    <div className="py-8 text-center text-xs text-slate-400">
                      正在从 {importMode === 'github' ? 'GitHub' : 'GitLab'} 获取仓库列表...
                    </div>
                  )}
                  {!loadingRepos &&
                    scmRepos
                      .filter(
                        (r) =>
                          !repoSearch.trim() ||
                          r.full_name.toLowerCase().includes(repoSearch.trim().toLowerCase()) ||
                          (r.description || '')
                            .toLowerCase()
                            .includes(repoSearch.trim().toLowerCase()),
                      )
                      .map((r) => {
                        const imported = projects.some(
                          (p) =>
                            p.repo_url.replace(/\.git$/, '').toLowerCase() ===
                            r.repo_url.replace(/\.git$/, '').toLowerCase(),
                        );
                        return (
                          <div
                            key={r.repo_url}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-surface-800/40"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                                <FolderGit2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                <span className="truncate">{r.full_name}</span>
                                {r.private && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-800 text-slate-400">
                                  {r.default_branch}
                                </span>
                              </div>
                              {r.description && (
                                <p className="text-[11px] text-slate-400 truncate">
                                  {r.description}
                                </p>
                              )}
                            </div>
                            {imported ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300 shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" /> 已导入
                              </span>
                            ) : (
                              <ActionButton
                                type="button"
                                variant="primary"
                                size="xs"
                                loading={importingRepoURL === r.repo_url}
                                onClick={() => handleImportRepo(r)}
                              >
                                导入
                              </ActionButton>
                            )}
                          </div>
                        );
                      })}
                  {!loadingRepos && scmRepos.length === 0 && !repoError && (
                    <div className="py-8 text-center text-xs text-slate-500">
                      未发现可导入的仓库，可输入关键词点「刷新」或切换到「手动填写」。
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {(editingProjId || importMode === 'manual') && (
          <form onSubmit={handleSaveProject} className="space-y-4 text-sm">
            <div>
              <label className="text-xs text-slate-400">项目名称 *</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                placeholder="如 admin-video"
                value={projForm.name}
                onChange={(e) => setProjForm({ ...projForm, name: e.target.value })}
                required
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-slate-400">SCM 类型</label>
                <select
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2"
                  value={projForm.scm_type}
                  onChange={(e) =>
                    setProjForm({ ...projForm, scm_type: e.target.value as SCMType })
                  }
                >
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab</option>
                  <option value="local">Local 目录</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="text-xs text-slate-400">默认分支</label>
                <input
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                  value={projForm.default_branch}
                  onChange={(e) => setProjForm({ ...projForm, default_branch: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400">仓库 URL 或本地路径 *</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                placeholder="https://github.com/owner/repo"
                value={projForm.repo_url}
                onChange={(e) => setProjForm({ ...projForm, repo_url: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">自定义 SCM Base URL（可选，如自建 GitLab）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                placeholder="https://gitlab.example.com"
                value={projForm.scm_base_url}
                onChange={(e) => setProjForm({ ...projForm, scm_base_url: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">
                排除分支规则（可选，逗号分隔，支持 <code>*</code> 通配符）
              </label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono text-xs"
                placeholder="如：gitops*, gh-pages, dependabot/*"
                value={projForm.exclude_branches}
                onChange={(e) => setProjForm({ ...projForm, exclude_branches: e.target.value })}
              />
              <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                <span className="text-[11px] text-slate-500">快捷添加：</span>
                {['gitops*', 'gh-pages', 'dependabot/*', 'renovate/*'].map((pat) => (
                  <button
                    key={pat}
                    type="button"
                    onClick={() => {
                      const cur = projForm.exclude_branches
                        .split(/[,\n]/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (!cur.includes(pat)) {
                        setProjForm({ ...projForm, exclude_branches: [...cur, pat].join(', ') });
                      }
                    }}
                    className="px-1.5 py-0.5 text-[11px] font-mono rounded bg-surface-800 border border-slate-700 text-slate-300 hover:border-indigo-400 hover:text-white"
                  >
                    + {pat}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400">飞书 Webhook URL（可选）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                placeholder="留空则使用集群默认飞书群"
                value={projForm.feishu_webhook_url}
                onChange={(e) => setProjForm({ ...projForm, feishu_webhook_url: e.target.value })}
              />
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <ActionButton type="button" variant="ghost" onClick={() => setProjDrawerOpen(false)}>
                取消
              </ActionButton>
              <ActionButton type="submit" variant="primary" loading={savingProj}>
                {editingProjId ? '保存修改' : '创建项目'}
              </ActionButton>
            </div>
          </form>
        )}
      </Drawer>

      <Drawer
        open={envDrawerOpen}
        title={editingEnvId ? '编辑环境与变量' : '新建测试环境'}
        subtitle="环境变量将在 Hurl 与 k6 执行时自动注入"
        onClose={() => setEnvDrawerOpen(false)}
      >
        <form onSubmit={handleSaveEnv} className="space-y-4 text-sm">
          <div>
            <label className="text-xs text-slate-400">环境名称 *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
              placeholder="test / staging / pr-preview"
              value={envForm.name}
              onChange={(e) => setEnvForm({ ...envForm, name: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="text-xs text-slate-400">默认 BASE_URL *</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
              placeholder="https://admin-video-test.tapmaster.io"
              value={envForm.base_url}
              onChange={(e) => setEnvForm({ ...envForm, base_url: e.target.value })}
              required
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs text-slate-400">环境变量（Key-Value）</label>
              <button
                type="button"
                onClick={() => setKvRows([...kvRows, { key: '', value: '', masked: false }])}
                className="text-xs text-indigo-400 hover:text-indigo-300"
              >
                + 添加变量
              </button>
            </div>
            <div className="space-y-2">
              {kvRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    className="w-36 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    placeholder="KEY"
                    value={row.key}
                    onChange={(e) => {
                      const next = [...kvRows];
                      next[idx] = { ...row, key: e.target.value };
                      setKvRows(next);
                    }}
                  />
                  <input
                    type={row.masked ? 'password' : 'text'}
                    className="flex-1 bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                    placeholder="VALUE"
                    value={row.value}
                    onChange={(e) => {
                      const next = [...kvRows];
                      next[idx] = { ...row, value: e.target.value };
                      setKvRows(next);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...kvRows];
                      next[idx] = { ...row, masked: !row.masked };
                      setKvRows(next);
                    }}
                    className="p-1.5 text-slate-400 hover:text-white"
                    title="显示/隐藏敏感值"
                  >
                    {row.masked ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setKvRows(kvRows.filter((_, i) => i !== idx))}
                    className="p-1.5 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setEnvDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton type="submit" variant="primary" loading={savingEnv}>
              保存环境
            </ActionButton>
          </div>
        </form>
      </Drawer>

      <Drawer
        open={manifestDrawerOpen}
        title=".testops.yaml 查看与在线校验"
        subtitle={manifestSourceNote || '支持语法高亮、Tab 缩进与后端实时校验'}
        onClose={() => setManifestDrawerOpen(false)}
      >
        <div className="space-y-3 text-xs">
          {loadingManifest ? (
            <div className="py-10 text-center text-slate-400 font-mono">
              正在从分支 {selectedRef || 'main'} 读取 .testops.yaml...
            </div>
          ) : (
            <LazyYamlEditor
              value={manifestYaml}
              onChange={(val) => {
                setManifestYaml(val);
                if (manifestCheck) setManifestCheck(null);
              }}
              minHeight="320px"
              maxHeight="480px"
            />
          )}

          {manifestCheck && (
            <div
              className={`rounded-lg px-3 py-2 border font-mono ${
                manifestCheck.valid
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {manifestCheck.valid ? '✓ ' : '✗ '}
              {manifestCheck.message}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <span className="text-[11px] text-slate-500">
              提示：改好并校验通过后，复制保存到仓库根目录并提交 PR 即可生效
            </span>
            <div className="flex items-center gap-2">
              <ActionButton variant="ghost" size="xs" onClick={() => onCopy(manifestYaml)}>
                <Copy className="w-3 h-3" /> 复制 YAML
              </ActionButton>
              <ActionButton
                variant="primary"
                size="xs"
                loading={validatingManifest}
                onClick={handleValidateManifest}
              >
                <CheckCircle2 className="w-3 h-3" /> 校验语法
              </ActionButton>
            </div>
          </div>
        </div>
      </Drawer>

      <Drawer
        open={triggerDrawerOpen}
        title="触发测试套件（Hurl / k6）"
        subtitle={currentProject ? `项目：${currentProject.name}` : undefined}
        onClose={() => setTriggerDrawerOpen(false)}
      >
        <form onSubmit={handleTriggerRun} className="space-y-4 text-sm">
          <div>
            <label className="text-xs text-slate-400">Suite ID（来自 .testops.yaml）*</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
              value={triggerForm.suite_id}
              onChange={(e) => setTriggerForm({ ...triggerForm, suite_id: e.target.value })}
              required
            />
            {automatedSuites.length > 0 && (
              <div className="flex gap-1.5 flex-wrap mt-2">
                {automatedSuites.map((sid) => (
                  <button
                    key={sid}
                    type="button"
                    onClick={() => setTriggerForm({ ...triggerForm, suite_id: sid })}
                    className={`px-2 py-0.5 text-[11px] rounded border font-mono ${
                      triggerForm.suite_id === sid
                        ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                        : 'bg-surface-800 border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    {sid}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-400">Git 分支 / Tag</label>
              {projectRefs && projectRefs.branches.length > 0 ? (
                <select
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2 font-mono text-xs"
                  value={triggerForm.git_ref}
                  onChange={(e) => setTriggerForm({ ...triggerForm, git_ref: e.target.value })}
                >
                  {!projectRefs.branches.some((b) => b.name === triggerForm.git_ref) &&
                    triggerForm.git_ref && (
                      <option value={triggerForm.git_ref}>{triggerForm.git_ref}</option>
                    )}
                  {projectRefs.branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
                  value={triggerForm.git_ref}
                  onChange={(e) => setTriggerForm({ ...triggerForm, git_ref: e.target.value })}
                />
              )}
            </div>
            <div>
              <label className="text-xs text-slate-400">预设环境</label>
              <select
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-2.5 py-2"
                value={triggerForm.environment_id}
                onChange={(e) =>
                  setTriggerForm({ ...triggerForm, environment_id: e.target.value })
                }
              >
                <option value="">不选（手动填 BASE_URL）</option>
                {envs.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name} ({env.base_url})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-400">动态覆写 BASE_URL（可选，如 PR 预览域名）</label>
            <input
              className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2 font-mono"
              placeholder="留空则使用所选环境的 BASE_URL"
              value={triggerForm.target_base_url}
              onChange={(e) => setTriggerForm({ ...triggerForm, target_base_url: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-400">k6 VUs 覆写（可选）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                placeholder="如 50"
                value={triggerForm.vus}
                onChange={(e) => setTriggerForm({ ...triggerForm, vus: e.target.value })}
              />
            </div>
            <div>
              <label className="text-xs text-slate-400">k6 Duration（可选）</label>
              <input
                className="mt-1 w-full bg-surface-800 border border-slate-700 rounded-lg px-3 py-2"
                placeholder="如 30s"
                value={triggerForm.duration}
                onChange={(e) => setTriggerForm({ ...triggerForm, duration: e.target.value })}
              />
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <ActionButton type="button" variant="ghost" onClick={() => setTriggerDrawerOpen(false)}>
              取消
            </ActionButton>
            <ActionButton type="submit" variant="success" loading={triggering}>
              <Play className="w-3.5 h-3.5" /> 立即执行
            </ActionButton>
          </div>
        </form>
      </Drawer>
    </div>
  );
}
