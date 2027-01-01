import React, { Suspense } from 'react';
import type { YamlEditorProps } from './YamlEditor';

const YamlEditorImpl = React.lazy(() => import('./YamlEditor'));

export function LazyYamlEditor(props: YamlEditorProps) {
  return (
    <Suspense
      fallback={
        <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-6 text-xs text-slate-400 font-mono text-center">
          正在按需加载 YAML 语法高亮编辑器...
        </div>
      }
    >
      <YamlEditorImpl {...props} />
    </Suspense>
  );
}
