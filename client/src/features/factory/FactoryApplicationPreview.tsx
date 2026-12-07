import { useState } from 'react';
import { OpenInNewWindowIcon } from '@radix-ui/react-icons';
import { useToast } from '../../shared/ui/ToastProvider';

export default function FactoryApplicationPreview({ projectId, route, entries, applicationAddress, locked }: {
  projectId: string;
  route?: string;
  entries: string[];
  applicationAddress?: string;
  locked?: boolean;
}) {
  const [address, setAddress] = useState(applicationAddress || '');
  const [draft, setDraft] = useState(applicationAddress || '');
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();
  const selected = entries.includes(entry) ? entry : entries[0];
  const api = window.yibiao!.factory;

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return <section className="factory-application-preview" aria-label="应用预览">
    {address ? <div className="factory-actions"><button type="button" className="factory-primary" disabled={busy} onClick={() => void act(async () => {
      if (!await api.projectApplicationPreviewOpen({ id: projectId, route })) throw Error('此工作区的应用预览地址已移除。');
    })}>在浏览器打开应用 <OpenInNewWindowIcon aria-hidden="true" /></button></div>
      : <p className="factory-field-hint">登录和数据操作需要连接本机运行的应用。静态快照可核对页面样式。</p>}
    <details>
      <summary>{address ? '预览设置' : '连接本地应用'}</summary>
      <label>本机应用地址
        <input type="url" value={draft} placeholder="http://127.0.0.1:3000" disabled={busy} onChange={event => setDraft(event.target.value)} />
      </label>
      <button type="button" disabled={busy || draft.trim() === address} onClick={() => void act(async () => {
        const saved = await api.projectApplicationPreviewSave({ id: projectId, address: draft });
        setAddress(saved || '');
        setDraft(saved || '');
      })}>保存地址</button>
      {address && <p className="factory-field-hint">需连接同一地址下同时提供页面和接口的本地服务。留空保存可解除连接。</p>}
    </details>
    {selected && <details open={!address || undefined}>
      <summary>静态快照</summary>
      <label>预览入口
        <select value={selected} disabled={busy} onChange={event => setEntry(event.target.value)}>
          {entries.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <button type="button" disabled={busy || locked} onClick={() => void act(async () => {
        await api.projectPreview({ id: projectId, entry: selected, external: true });
      })}>在浏览器打开静态快照 <OpenInNewWindowIcon aria-hidden="true" /></button>
      <p className="factory-field-hint">{locked ? '当前执行结束后可生成新快照。' : '快照仅含页面文件。登录、保存和查询请使用本地应用预览。'}</p>
    </details>}
    {!address && !selected && <p>当前没有可预览的构建入口。</p>}
  </section>;
}
