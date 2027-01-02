import { useEffect, useState } from 'react';
import AppDialog from '../../shared/ui/AppDialog';
import { useToast } from '../../shared/ui/ToastProvider';

type Factory = NonNullable<Window['yibiao']>['factory'];
type RemovalPreview = Awaited<ReturnType<Factory['conversationRemovalPreview']>>;
interface Props {
  id: string;
  onClose: () => void;
  onRemoved: () => Promise<void>;
}

function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, '');
}

export default function FactoryConversationRemove({id, onClose, onRemoved}: Props) {
  const [info, setInfo] = useState<RemovalPreview>();
  const [mode, setMode] = useState<'keep' | 'all'>('keep');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const {showToast} = useToast();

  useEffect(() => {
    let disposed = false;
    setMode('keep');
    setInfo(undefined);
    setError('');
    void window.yibiao!.factory.conversationRemovalPreview({id})
      .then(value => { if (!disposed) setInfo(value); })
      .catch(error => { if (!disposed) setError(message(error)); });
    return () => { disposed = true; };
  }, [id, revision]);

  async function remove() {
    if (!info || busy || info.id !== id) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.yibiao!.factory.conversationRemove({
        id, mode, expectedUpdatedAt:info.updatedAt, expectedScope:info.scope,
      });
      if (!result.retained) {
        const current = localStorage.getItem('factory-active-requirement');
        if (info.workflows.some(item => item.id === current)) localStorage.removeItem('factory-active-requirement');
      }
      onClose();
      showToast(result.workspaceOnly ? '对话已删除，文件超出快照上限。可从交付档案打开原工作区。'
        : !result.retained ? '对话及专属内容已移至系统废纸篓。'
        : result.retainedId ? '对话已删除，产物可在交付档案中查看。' : '对话已删除。',
        result.workspaceOnly ? 'info' : 'success');
      try { await onRemoved(); }
      catch { showToast('对话已删除，请重新打开开发对话以刷新列表。', 'error'); }
    } catch (error) {
      setError(message(error));
      setBusy(false);
    }
  }

  return <AppDialog open title="删除对话" cardClassName="factory-page factory-req-dialog factory-remove-dialog"
    preventClose={busy} onOpenChange={open => { if (!open) onClose(); }} actions={<>
      <button disabled={busy} onClick={onClose}>取消</button>
      {error ? <button className="factory-primary" onClick={() => setRevision(value => value + 1)}>重新核对范围</button>
        : <button className={mode === 'keep' ? 'factory-primary' : 'factory-danger'}
          disabled={busy || !info || (mode === 'all' && !info.canDeleteAll)} onClick={() => void remove()}>
          {busy ? '正在处理…' : mode === 'keep' ? '删除对话并保留产物' : '删除全部内容'}
        </button>}
    </>}>
    <div className="factory-remove-body">
      {error && <p role="alert" className="factory-error">{error}</p>}
      {!info && !error && <p role="status">正在核对删除范围…</p>}
      {info && <>
        <p>{info.title}</p>
        <div className="factory-remove-options">
          <label>
            <input type="radio" name="conversation-removal" checked={mode === 'keep'} disabled={busy} onChange={() => setMode('keep')} />
            <span><strong>仅删除对话，保留产物</strong>
              <small>保留工作区和流程。文件超过 5,000 个或 64 MB 时，交付档案保留原目录入口，不生成新的文件快照。</small>
            </span>
          </label>
          <label>
            <input type="radio" name="conversation-removal" checked={mode === 'all'} disabled={busy || !info.canDeleteAll} onChange={() => setMode('all')} />
            <span><strong>删除对话及所有专属内容</strong>
              <small>将对话、专属工作区、关联流程、阶段成果、交付档案和检查点移至系统废纸篓。保留共享项目、独立流程和原始仓库。</small>
            </span>
          </label>
        </div>
        {info.reason && <p className="factory-field-hint">{info.reason}</p>}
        {info.workflows.length > 0 && <div className="factory-removal-scope" aria-live="polite">
          <strong>{mode === 'all' ? '将一并移除' : '将保留'} {info.workflows.length} 个流程{info.workspaceCount > 0 && `、${info.workspaceCount} 个工作区`}</strong>
          <ul>{info.workflows.map(task => <li key={task.id}>{task.takeover && '接管 · '}{task.title}</li>)}</ul>
        </div>}
        {info.workspacePath && <p className="factory-storage-path"><span>当前产物保存位置</span><code>{info.workspacePath}</code></p>}
      </>}
    </div>
  </AppDialog>;
}
