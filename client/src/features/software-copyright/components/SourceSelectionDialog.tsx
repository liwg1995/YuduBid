import { useMemo, useState } from 'react';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { SourceFileWorkspace } from '../../code-generation/components/SourceFileWorkspace';
import '../../code-generation/codeGeneration.css';
import type { CodeGenerationState } from '../../code-generation/types';
import { useSoftwareRead, useSoftwareTask } from '../hooks/useSoftwareTask';
import { softwareApi } from '../model/workflow';
import type { SoftwareCopyrightAnalysis, SoftwareCopyrightState } from '../types';

type Selection = Pick<CodeGenerationState, 'selectedPaths' | 'sortMode'>;
interface Props {
  state: SoftwareCopyrightState;
  analysis: SoftwareCopyrightAnalysis;
  onClose: () => void;
  onSaved: (state: SoftwareCopyrightState) => void;
}

const compare = new Intl.Collator('zh-CN').compare;
export default function SourceSelectionDialog({ analysis, state, onClose, onSaved }: Props) {
  const [edit, setEdit] = useState<Selection>();
  const task = useSoftwareTask();
  const { data, loading, error, retry } = useSoftwareRead(analysis.projectRoot, async () => {
    const saved = await window.yibiao?.codeGeneration.loadState();
    return saved?.project?.path === analysis.projectRoot ? saved : null;
  });
  const paths = useMemo(() => analysis.candidates.map(file => file.path), [analysis]);
  const selection = useMemo<Selection>(() => {
    if (edit) return edit;
    if (!data) return { selectedPaths: paths, sortMode: 'smart' };
    const candidates = new Set(paths);
    return { selectedPaths: data.selectedPaths.filter(path => candidates.has(path)), sortMode: data.sortMode };
  }, [edit, data, paths]);

  function change(next: string[], sortMode = selection.sortMode) {
    const selected = new Set(next);
    const selectedPaths = sortMode === 'manual' ? next : sortMode === 'path' ? [...next].sort(compare) : paths.filter(file => selected.has(file));
    setEdit({ selectedPaths, sortMode });
  }

  function apply() {
    if (state.options.sourceMode === 'code-generation' && data?.confirmed && data.sortMode === selection.sortMode
      && data.selectedPaths.length === selection.selectedPaths.length && data.selectedPaths.every((file, index) => selection.selectedPaths[index] === file)) {
      onClose();
      return;
    }
    void task.run('正在应用', async () => {
      const next = await softwareApi().saveOptions({ fileSelection: selection });
      onSaved(next);
      onClose();
    }, '已应用源码范围与顺序');
  }

  return <AppDialog open onOpenChange={onClose} preventClose={task.busy} cardClassName="sc-dialog sc-files-dialog"
    title="筛选与排序" description="勾选目录或文件，拖动已选文件调整顺序。生成时按此顺序抽取代码。"
    actions={<>
      {state.draftDir && <small className="sc-push">更改范围后需重新抽取代码，手册和申请表会保留。</small>}
      <button className="secondary-action" onClick={onClose} disabled={task.busy}>取消</button>
      <button className="primary-action" disabled={loading || Boolean(error) || task.busy || !selection.selectedPaths.length} onClick={apply}>
        {task.pending || '应用文件范围'}
      </button>
    </>}>
    {task.failure && <div className="sc-error" role="alert">{task.failure}</div>}
    {loading ? <p role="status">正在读取文件范围…</p> : error ? <WorkspaceLoadError message={error} onRetry={retry} /> :
      <SourceFileWorkspace analysis={analysis} selectedPaths={selection.selectedPaths} sortMode={selection.sortMode} disabled={task.busy} onChange={change} />}
  </AppDialog>;
}
