import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import type { MaterialPreview } from '../../../shared/types/contracts/originalMaterials';
import { useToast } from '../../../shared/ui';
import { ContentToolAction } from './ContentTools';
import './originalMaterials.css';

const modes = ['全部', '待确认', '已分配', '跨章共用'];
const category = (ids: string[]) => Math.min(2, ids.length) + 1;

export default function OriginalMaterials({ projectId, disabled }: { projectId: string; disabled: boolean }) {
  const [data, setData] = useState<MaterialPreview>();
  const [overrides, setOverrides] = useState<MaterialPreview['overrides']>({});
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState(0);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestion, setSuggestion] = useState<{ id: string; ids: string[]; reason: string }>();
  const { showToast } = useToast();
  const request = window.yibiao!.tasks.originalPlanMaterials;
  const scope = { projectId, workflowKind: 'technical-plan' as const };
  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { showToast(error instanceof Error ? error.message : '无法核对原方案', 'error'); }
    finally { setBusy(false); }
  }
  const open = () => run(async () => {
    const next = await request({ ...scope, action: 'preview' });
    setData(next);
    setOverrides(next.overrides);
    setSelected(next.rows.find(row => !row.assigned.length)?.id || next.rows[0]?.id || '');
    setFilter(0);
    setSuggestion(undefined);
    setSearch('');
  });
  const rows = data?.rows.map(row => ({ ...row, assigned: overrides[row.id] ?? (row.over ? [] : row.automatic) })) || [];
  const listed = rows.filter(row => !filter || category(row.assigned) === filter);
  const current = rows.find(row => row.id === selected) || listed[0];
  const options = data?.chapters.filter(chapter => [chapter.id, chapter.title, chapter.parent].join(' ').includes(search.trim()))
    .sort((a,b) => Number(current?.candidates.includes(b.id)) - Number(current?.candidates.includes(a.id))) || [];
  function setIds(ids?: string[]) {
    if (!current) return;
    const next = { ...overrides };
    if (ids) next[current.id] = ids;
    else delete next[current.id];
    setOverrides(next);
  }
  const save = () => run(async () => {
    if (!data) return;
    const { pending } = await request({ ...scope, action:'save', version:data.version, overrides });
    setData(undefined);
    showToast(`取材已保存，${pending} 段待确认。已有全局事实和正文保持不变。`, 'success');
  });
  const suggest = () => run(async () => {
    if (!data || !current) return;
    const { suggestion } = await request({ ...scope, action:'suggest', version:data.version, id:current.id });
    setSuggestion({ ...suggestion, id:current.id });
  });
  return <>
    <ContentToolAction tool="materials" disabled={busy || disabled} onClick={() => void open()}>原方案取材</ContentToolAction>
    <Dialog.Root open={!!data} onOpenChange={open => { if (!busy && !open) setData(undefined); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="content-regenerate-modal" />
        <Dialog.Content className="original-materials">
          <Dialog.Title>原方案取材</Dialog.Title>
          <Dialog.Description>按原文位置核对章节。可勾选多个章节共用，待确认的片段不参与写作。保存只影响之后的解析和写作，已有全局事实与正文请另行核对。</Dialog.Description>
          {data?.outdated && <p role="status">原方案、标段、目录或写作依据已变化，已忽略旧关联。</p>}
          <div className="material-filters">{modes.map((name, index) => <button type="button" key={name}
            className="secondary-action" aria-pressed={filter === index} onClick={() => {
              setFilter(index); setSearch('');
              setSelected(rows.find(row => !index || category(row.assigned) === index)?.id || '');
            }}>{name} {rows.filter(row => !index || category(row.assigned) === index).length}</button>)}</div>
          <div className="material-columns">
            <div className="material-list">{listed.map(row => <button type="button" key={row.id}
              aria-pressed={current?.id === row.id} onClick={() => { setSelected(row.id); setSearch(''); }}>
              <strong>{row.id}　{row.path}</strong>
              <small>{row.location} · {modes[category(row.assigned)]}{row.imageReview ? ' · 含原图' : ''}</small>
            </button>)}{!listed.length && <p>没有此类片段。</p>}</div>
            {current && <>
              <div className="material-source" key={current.id}>
                <strong>{current.path}</strong>
                <small>{current.location} · {overrides[current.id] ? '手动指定' : current.reason}</small>
                {current.conflict && <p role="status">{current.conflict}。请核对并更新原方案，当前片段暂不使用。</p>}
                {current.imageReview && <div className="material-image-review">
                  <strong>原图引用核对</strong>
                  <small>按打开时的分配和正文比对图片地址。原稿可作参考，未引用时请按需核对。</small>
                  <p>{current.imageReview}</p>
                </div>}
                <pre>{current.text}</pre>
              </div>
              <div className="material-targets">
                <strong>承接章节 · 已选 {current.assigned.length}</strong>
                <input type="search" aria-label="查找承接章节" placeholder="搜索编号或标题" value={search} onChange={e => setSearch(e.target.value)} />
                <div>{options.map(chapter => <label key={chapter.id}>
                  <input type="checkbox" disabled={busy || !!current.conflict} checked={current.assigned.includes(chapter.id)}
                    onChange={e => setIds(e.target.checked ? [...current.assigned, chapter.id] : current.assigned.filter(id => id !== chapter.id))} />
                  <span>{chapter.id}　{chapter.title}<small>{chapter.parent}</small></span>
                </label>)}</div>
                <button type="button" className="secondary-action" disabled={busy || !!current.conflict} onClick={() => setIds()}>恢复自动分配</button>
                <button type="button" className="secondary-action" title="将当前片段和候选章节标题发送给已配置的文本模型"
                  disabled={busy || !!current.conflict || current.text.length > 80000} onClick={() => void suggest()}>请 AI 建议归属</button>
                {suggestion?.id === current.id && <div>
                  <small>{suggestion.reason || '未给出建议依据'}</small>
                  {!!suggestion.ids.length && <button type="button" className="secondary-action" onClick={() => setIds(suggestion.ids)}>采用建议 · {suggestion.ids.join('、')}</button>}
                </div>}
              </div>
            </>}
          </div>
          <footer>
            <Dialog.Close className="secondary-action" disabled={busy}>取消</Dialog.Close>
            <button type="button" className="primary-action" disabled={busy || disabled} onClick={() => void save()}>{busy ? '处理中…' : '保存取材'}</button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
