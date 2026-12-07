import { factoryDisplayName } from './factoryDisplayName';
import { useState } from 'react';
import type { FactoryTask } from '../../shared/types/factory';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';

export default function FactoryMaterialsPanel({ task, refresh }: { task: FactoryTask; refresh: () => Promise<void> }) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ ref: string; name: string; content: string }>();
  const editable = ['ready', 'failed'].includes(task.status) && !task.history.length && !task.importing;
  const total = task.materials.reduce((size, item) => size + item.length, 0);
  async function act(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { showToast((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': Error: /, ''), 'error'); }
    finally { setBusy(false); }
  }
  return <section className="factory-panel factory-material-manager" aria-label="参考资料管理">
    <div><h3>参考资料</h3><p className="factory-field-hint">{task.materials.length} 份 · 已解析 {total.toLocaleString()} / 80,000 字符。运行使用解析正文，请核对内容是否完整。</p></div>
    {task.importing && <p role="status">正在解析资料，请稍候。离开页面后导入仍会继续。</p>}
    {task.importResult && <div className="factory-import-result" data-status={task.importResult.status} role="status"><strong>{task.importResult.status === 'success' ? '上次导入完成' : '上次导入失败'}</strong><p>{task.importResult.name && task.importResult.name + ' · '}{task.importResult.message}</p><small>{new Date(task.importResult.at).toLocaleString('zh-CN', { hour12: false })}</small></div>}
    {!task.materials.length && <p>尚未导入资料。可通过上方「导入资料」添加，也可仅使用交付要求启动。</p>}
    {task.materials.map((item) => <div className="factory-material-row" key={item.ref}><div><strong>{factoryDisplayName(item.name)}</strong><p className="factory-field-hint">{item.length.toLocaleString()} 字符{item.source && (item.source.kind === 'requirements' ? ' · 引用已验收需求规格 · 版本 ' + item.source.outputId.slice(0, 8) : ' · 引用已验收设计说明')}</p></div><div className="factory-actions">
      <button type="button" disabled={busy} onClick={() => void act(async () => { if (!window.yibiao) return; const value = await window.yibiao.factory.getMaterial({ taskId: task.id, ref: item.ref }); setPreview({ ref: item.ref, ...value }); })}>预览正文</button>
      {editable && <button type="button" disabled={busy} onClick={() => void act(async () => {
        if (!await confirm({ title: '移除这份参考资料？', description: '移除后本任务不再使用该资料，原始文件不受影响。需要时可重新导入。', confirmLabel: '移除资料', danger: true })) return;
        if (!window.yibiao) return;
        await window.yibiao.factory.removeMaterial({ taskId: task.id, ref: item.ref });
        if (preview?.ref === item.ref) setPreview(undefined);
        await refresh(); showToast('已从任务中移除资料', 'success');
      })}>移除</button>}
    </div></div>)}
    {!editable && task.materials.length > 0 && <p className="factory-field-hint">资料在首次运行后固定，避免后续产物与依据不一致。</p>}
    {preview && task.materials.some((item) => item.ref === preview.ref) && <section className="factory-material-preview" aria-label="资料正文预览"><div className="factory-preview-header"><h3>{preview.name}</h3><button type="button" onClick={() => setPreview(undefined)}>关闭预览</button></div><pre>{preview.content}</pre></section>}
  </section>;
}
