import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { useState } from 'react';
import { ArrowLeftIcon, Pencil1Icon, StarFilledIcon, StarIcon, TrashIcon } from '@radix-ui/react-icons';
import { MarkdownPreview, useAppDialog } from '../../../shared/ui';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { panelCopy, panelOrder } from '../model/thesisTutorPanelConfig';
import { Sheet, type ToolProps } from './ThesisTutorParts';
import type { ThesisTutorHistoryItem } from '../types';

export function ThesisTutorHistory({ state, busy, run, close, restoreView }: ToolProps & {
  restoreView: (item: ThesisTutorHistoryItem, chapterId?: string) => void;
}) {
  const { confirm, prompt } = useAppDialog();
  const [filter, setFilter] = useState('');
  const [stars, setStars] = useState(false);
  const [id, select] = useState('');
  const item = state.history.find(row => row.id === id);
  const rows = state.history.filter(row => (!filter || row.panel === filter) && (!stars || row.important));
  const history = useCollectionPage(rows, { label: '历史版本', resetKey: `${filter}:${stars}` });
  const save = (entry: ThesisTutorHistoryItem, patch?: Partial<ThesisTutorHistoryItem>) => run('更新历史版本', (api, current) => {
    const history = patch ? current.history.map(row => row.id === entry.id ? { ...row, ...patch } : row)
      : current.history.filter(row => row.id !== entry.id);
    return api.saveHistory({ history });
  });
  async function rename(entry: ThesisTutorHistoryItem) {
    const name = await prompt({ title: '重命名版本', inputLabel: '版本名称', defaultValue: entry.customTitle || entry.title,
      description: '最多 160 字。', confirmLabel: '保存' });
    if (name?.trim()) await save(entry, { customTitle: name.trim().slice(0, 160) });
  }
  async function remove(entry: ThesisTutorHistoryItem) {
    if (await confirm({ title: '删除这个版本？', description: '删除后无法恢复，当前工作稿会保留。',
      danger: true, confirmLabel: '删除' }) && await save(entry)) select('');
  }
  async function restore(entry: ThesisTutorHistoryItem) {
    const chapter = entry.panel === 'writing' ? state.chapters.find(c => c.id === (entry.chapterId || state.activeChapterId)) : undefined;
    const label = chapter?.title || entry.panelLabel;
    if (!await confirm({ title: `恢复到“${label}”？`, description: '将恢复此版本的工作稿和写作要求。当前非空稿件会保留在历史版本中。',
      confirmLabel: '恢复版本' })) return;
    if (await run('恢复历史版本', api => api.saveDraft({ panel: entry.panel, activeChapterId: chapter?.id,
      userInput: entry.input, draft: entry.content, snapshot: true }), '已恢复工作稿和写作要求')) restoreView(entry, chapter?.id);
  }

  return <Sheet title="历史版本" busy={busy} close={close} size={item ? 'tt-reader' : 'tt-library'}
    actions={item && <>
      <button type="button" className="tt-btn tt-danger tt-push" disabled={busy} onClick={() => void remove(item)}><TrashIcon />删除版本</button>
      <button type="button" className="secondary-action" disabled={busy} onClick={() => void rename(item)}><Pencil1Icon />重命名</button>
      <button type="button" className="primary-action" disabled={busy} onClick={() => void restore(item)}>恢复此版本</button>
    </>}>
    {item ? <>
      <div className="tt-row">
        <button type="button" className="tt-btn" onClick={() => select('')}><ArrowLeftIcon />全部版本</button>
        <strong className="tt-ellipsis">{item.customTitle || item.title}</strong>
      </div>
      <div className="tt-body tt-prose">
        {item.input && <details><summary>写作要求</summary><p>{item.input}</p></details>}
        <MarkdownPreview>{unwrapMarkdownDocument(item.content)}</MarkdownPreview>
      </div>
    </> : <>
      <div className="tt-row">
        <select value={filter} aria-label="筛选阶段" onChange={event => setFilter(event.target.value)}>
          <option value="">全部阶段</option>
          {panelOrder.map(panel => <option key={panel} value={panel}>{panelCopy[panel].label}</option>)}
        </select>
        <label className="tt-inline"><input type="checkbox" checked={stars} onChange={() => setStars(!stars)} />只看星标</label>
        <small className="tt-end">最多保留 30 个版本</small>
      </div>
      <div className="tt-body tt-list" key={history.page}>
        {!rows.length && <p className="tt-empty">{state.history.length ? '没有符合条件的版本' : '生成后会在这里保留历史版本。'}</p>}
        {history.items.map(entry => <div className="tt-list-line" key={entry.id}>
          <button type="button" className="tt-item" onClick={() => select(entry.id)}>
            <span><strong>{entry.customTitle || entry.title}</strong>
              <small>{entry.panelLabel} · {new Date(entry.created_at).toLocaleString('zh-CN', { hour12: false })} · <span className="yb-figure">{entry.content.length.toLocaleString()}</span> 字</small>
            </span>
          </button>
          <button type="button" className="tt-btn" title={entry.important ? '取消星标' : '添加星标'} aria-pressed={Boolean(entry.important)}
            disabled={busy} onClick={() => void save(entry, { important: !entry.important })}>{entry.important ? <StarFilledIcon /> : <StarIcon />}</button>
        </div>)}
      </div>
      {history.pagination}
    </>}
  </Sheet>;
}
