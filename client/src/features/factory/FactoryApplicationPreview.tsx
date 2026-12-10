import { useEffect, useState } from 'react';
import { OpenInNewWindowIcon } from '@radix-ui/react-icons';
import { useToast } from '../../shared/ui/ToastProvider';
import { useFactoryApplicationPreview } from './useFactoryApplicationPreview';

export default function FactoryApplicationPreview({ projectId, route, entries, applicationAddress, locked, sourceHash }: {
  projectId: string;
  route?: string;
  entries: string[];
  applicationAddress?: string;
  locked?: boolean;
  sourceHash?: string;
}) {
  const [address, setAddress] = useState(applicationAddress || '');
  const [draft, setDraft] = useState(applicationAddress || '');
  const [entry, setEntry] = useState('');
  const [mode, setMode] = useState<'application' | 'static'>('application');
  const [busy, setBusy] = useState(false);
  const { state, error, setState } = useFactoryApplicationPreview(projectId);
  const { showToast } = useToast();
  const selected = entries.includes(entry) ? entry : entries[0];
  const api = window.yibiao!.factory;
  const active = state && ['preparing', 'ready', 'stopping'].includes(state.status);
  const preparing = state?.status === 'preparing';
  const ready = state?.status === 'ready';
  const stale = Boolean(ready && (state.outdated || sourceHash && state.sourceHash && sourceHash !== state.sourceHash));
  const blocked = locked && !active;
  useEffect(() => { setAddress(applicationAddress || ''); setDraft(applicationAddress || ''); }, [applicationAddress, projectId]);

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    try { await operation(); }
    catch (error) { showToast(String(error), 'error'); }
    finally { setBusy(false); }
  }
  async function prepare(rebuild = false) {
    if (active) await api.applicationPreviewStop({ id: projectId });
    setState(await api.applicationPreviewPrepare({ id: projectId, mode, entry: selected, rebuild }));
  }
  return <section className="factory-application-preview" aria-label="应用预览">
    <div className="factory-preview-state" data-state={state?.status || 'idle'}>
      <strong role="status" aria-live="polite">{state?.stage || '正在读取预览状态…'}</strong>
      <p>{state?.note || '点击准备预览，系统会检查项目环境、按需安装依赖并启动服务，自动分配可用端口。'}</p>
      {preparing && <p className="factory-field-hint">准备在后台继续，切换页面不会中断。</p>}
      {state?.error && <p role="alert" className="factory-error">{state.error}</p>}
      {error && <p role="alert" className="factory-error">{error}</p>}
      {stale && <p className="factory-field-hint">源码已更新，当前预览对应较早版本，请更新预览。</p>}
      <div className="factory-actions">
        {ready ? <>
          <button type="button" className="factory-primary" disabled={busy} onClick={() => void act(async () => { await api.applicationPreviewView({ id: projectId, route }); })}>查看页面 <OpenInNewWindowIcon aria-hidden="true" /></button>
          <button type="button" disabled={busy} onClick={() => void act(() => prepare(true))}>更新预览</button>
        </> : <button type="button" className="factory-primary" disabled={busy || !state || preparing || state.status === 'stopping' || blocked} onClick={() => void act(() => prepare())}>
          {preparing ? '正在准备…' : state?.status === 'stopping' ? '正在停止…' : state?.status === 'failed' ? '重试准备' : '准备预览'}
        </button>}
        {active && <button type="button" disabled={busy || state.status === 'stopping'} onClick={() => void act(async () => { setState(await api.applicationPreviewStop({ id: projectId })); })}>{preparing ? '取消准备' : '停止预览'}</button>}
      </div>
      {blocked && <p className="factory-field-hint">当前工作区正在执行任务，结束或暂停后可准备预览。</p>}
      {ready && <small>{state.mode === 'static' ? '页面预览 · 仅查看样式' : state.mode === 'external' ? '已连接外部管理的本地服务' : '托管应用服务 · 最长运行30分钟'}</small>}
    </div>
    <details>
      <summary>准备详情与日志</summary>
      {state?.ports?.length ? <p>已自动分配本机端口：{state.ports.join('、')}</p> : null}
      <pre className="factory-project-log">{state?.logs || '暂无运行日志。'}</pre>
    </details>
    <details>
      <summary>高级设置</summary>
      <label>预览方式<select value={mode} disabled={busy || active} onChange={event => setMode(event.target.value as 'application' | 'static')}>
        <option value="application">自动启动应用服务</option>
        <option value="static">仅查看页面样式</option>
      </select></label>
      <p className="factory-field-hint">页面预览使用构建文件，无法进行登录、查询和保存。修改方式前请先停止预览。</p>
      {selected && <label>页面构建入口<select value={selected} disabled={busy || active} onChange={event => setEntry(event.target.value)}>{entries.map(item => <option key={item}>{item}</option>)}</select></label>}
      <label>连接自行启动的本地服务（可选）
        <input type="url" value={draft} placeholder="http://127.0.0.1:3000" disabled={busy || active} onChange={event => setDraft(event.target.value)} />
      </label>
      <button type="button" disabled={busy || active || draft.trim() === address} onClick={() => void act(async () => {
        const saved = await api.projectApplicationPreviewSave({ id: projectId, address: draft });
        setAddress(saved || ''); setDraft(saved || ''); showToast('预览地址设置已保存。', 'success');
      })}>保存地址</button>
      <p className="factory-field-hint">通常无需填写地址。仅在自行启动服务时设置；留空保存可解除连接。系统不会停止自行启动的服务。</p>
    </details>
  </section>;
}
