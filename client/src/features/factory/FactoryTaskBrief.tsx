import { useEffect, useState } from 'react';
import type { FactoryTask } from '../../shared/types/factory';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';

export default function FactoryTaskBrief({ task, refresh, onEditing }: { task: FactoryTask; refresh: () => Promise<void>; onEditing: (editing: boolean) => void }) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [brief, setBrief] = useState(task.brief);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editable = ['ready', 'failed'].includes(task.status) && !task.history.length && !task.importing;
  useEffect(() => { onEditing(editing); }, [editing, onEditing]);
  useEffect(() => registerNavigationBlocker(async () => !editing || !((title !== task.title) || (brief !== task.brief)) || confirm({ title: '交付要求尚未保存', description: '离开将丢弃这次编辑，已保存的要求会保留。', confirmLabel: '放弃编辑并离开' })), [editing, title, brief, task.title, task.brief, confirm]);
  async function save() {
    if (!window.yibiao || busy) return;
    setBusy(true); setError('');
    try {
      await window.yibiao.factory.updateTask({ id: task.id, title, brief });
      await refresh(); setEditing(false); showToast('任务要求已保存', 'success');
    } catch (cause) { setError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': Error: /, '')); }
    finally { setBusy(false); }
  }
  return <section className="factory-panel factory-form" aria-label="交付要求">
    <div className="factory-preview-header"><h3>交付要求</h3>{editable && !editing && <button type="button" onClick={() => { setTitle(task.title); setBrief(task.brief); setEditing(true); }}>编辑要求</button>}</div>
    {editing ? <>
      <label>任务名称<input value={title} maxLength={100} disabled={busy || !editable} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>交付要求<textarea value={brief} rows={8} maxLength={12000} disabled={busy || !editable} onChange={(event) => setBrief(event.target.value)} /></label>
      {error && <p role="alert" className="factory-error">{error}</p>}
      {!editable && <p role="status">任务状态已变化，当前不能修改要求。请关闭编辑并查看运行结果。</p>}
      <div className="factory-actions"><button type="button" disabled={busy} onClick={() => setEditing(false)}>放弃本次编辑</button><button type="button" className="factory-primary" disabled={busy || !editable || !title.trim() || !brief.trim()} onClick={() => void save()}>{busy ? '保存中…' : '保存要求'}</button></div>
    </> : <p className="factory-prewrap">{task.brief}</p>}
    <details><summary>如何判断交付要求是否充分</summary><ul className="factory-preparation-tips"><li>范围：说明要覆盖的模块、业务流程，以及本次不包含的内容。</li><li>依据：导入需求、接口约定或设计资料，检查解析正文是否完整。</li><li>验收：写明重点场景、质量要求和可核对的验收条件。</li><li>待确认：把未知项直接标出，避免将假设当成已确认事实。</li></ul><p className="factory-field-hint">这是人工核对清单，不代表已自动验证资料覆盖率。</p></details>
  </section>;
}
