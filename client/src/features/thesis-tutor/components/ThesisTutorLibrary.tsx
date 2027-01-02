import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { useDeferredValue, useState } from 'react';
import { ChevronRightIcon, MagnifyingGlassIcon, PlusIcon } from '@radix-ui/react-icons';
import { useToast } from '../../../shared/ui/ToastProvider';
import { useAppDialog } from '../../../shared/ui';
import { suggestedChecks } from '../model/thesisTutorChecklist';
import { parseOutlinePlanToChapters } from '../model/thesisTutorWorkspaceModel';
import { chapterStatusOptions, checkStatusOptions, feedbackStatusOptions, referenceVerificationOptions } from '../model/thesisTutorWorkspaceOptions';
import type { ThesisTutorBibliographyPreview, ThesisTutorState } from '../types';
import { collections, LibraryEntry, newEntry } from './ThesisLibraryEntry';
import { Sheet, Tabs, type Collection, type ToolProps } from './ThesisTutorParts';

const keys = Object.keys(collections) as Collection[];
type Entry = ThesisTutorState[Collection][number];

function summary(entry: Entry) {
  if ('doi' in entry) return [entry.authors, entry.year, referenceVerificationOptions.find(option => option.value === entry.verificationStatus)?.label];
  if ('goal' in entry) return [chapterStatusOptions.find(option => option.value === entry.status)?.label, `${entry.draft.length.toLocaleString()} 字`];
  if ('priority' in entry) return [entry.source, feedbackStatusOptions.find(option => option.value === entry.status)?.label];
  return [entry.location, checkStatusOptions.find(option => option.value === entry.status)?.label];
}

function EntrySummary({ entry }: { entry: Entry }) {
  const details = summary(entry);
  const label = 'goal' in entry ? details.shift() : details.pop();
  const status = 'doi' in entry ? entry.verificationStatus : entry.status;
  const tone = ['done', 'fixed', 'verified'].includes(status) ? 'success' :
    ['writing', 'drafted', 'doing'].includes(status) ? 'accent' :
    ['invalid', 'issue_found'].includes(status) ? 'danger' :
    ['needs_revision', 'unverified', 'partial', 'todo'].includes(status) ? 'warning' : 'neutral';
  return <small>
    {label && <span className="yb-indicator" data-tone={tone}>{label}</span>}{' '}
    {'goal' in entry ? <span className="yb-figure">{details[0]}</span> : details.filter(Boolean).join(' · ')}
  </small>;
}

function ImportReferences({ preview, close, run, busy }: ToolProps & { preview: ThesisTutorBibliographyPreview }) {
  const { showToast } = useToast();
  const rows = preview.candidates || [];
  const candidates = useCollectionPage(rows, { label: '待导入题录' });
  const [selected, setSelected] = useState(() => rows.map(() => true));
  const count = selected.filter(Boolean).length;
  const save = async () => {
    const ok = await run('导入文献', async (api, state) => {
      const result = await api.commitBibliographyImport({ references: state.references, fileName: preview.fileName || '',
        candidates: rows.filter((_, index) => selected[index]) });
      showToast(`已导入 ${result.addedCount} 条文献，请核验原文`, 'success');
      return result.state;
    });
    if (ok) close();
  };
  return <Sheet title="导入文献" busy={busy} close={close} actions={<>
    <button type="button" className="secondary-action" disabled={busy} onClick={close}>取消</button>
    <button type="button" className="primary-action" disabled={busy || !count} onClick={() => void save()}>导入所选（{count}）</button>
  </>}>
    <div className="tt-row"><span className="tt-ellipsis tt-push" title={preview.fileName}>{preview.fileName}</span>
      <small>重复 <span className="yb-figure">{preview.duplicateCount || 0}</span> 条 · 超出容量 <span className="yb-figure" data-tone={preview.overflowCount ? 'warning' : 'neutral'}>{preview.overflowCount || 0}</span> 条</small>
      {rows.length > 0 && <button type="button" className="tt-btn" onClick={() => setSelected(rows.map(() => count !== rows.length))}>
        {count === rows.length ? '取消全选' : '全选'}</button>}
    </div>
    <div className="tt-body" key={candidates.page}>
      {candidates.items.map((row, index) => <label className="tt-choice" key={index}>
        <input type="checkbox" checked={selected[candidates.offset + index]} disabled={busy}
          onChange={() => setSelected(old => old.map((v, i) => candidates.offset + index === i ? !v : v))} />
        <span>{row.title}<small>{[row.authors, row.year, row.source].filter(Boolean).join(' · ')}</small></span>
      </label>)}
      {!rows.length && <p className="tt-empty">没有可导入的新题录。</p>}
    </div>
    {candidates.pagination}
  </Sheet>;
}

export function ThesisTutorLibrary(props: ToolProps & { collection: Collection; itemId?: string; seed?: string }) {
  const { state, busy, close, run, go, open, seed, itemId } = props;
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [collection, setCollection] = useState(props.collection);
  const [editor, setEditor] = useState<Entry | undefined>(() => seed ? newEntry(collection, seed) :
    state[collection].find(item => item.id === itemId));
  const [preview, setPreview] = useState<ThesisTutorBibliographyPreview>();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const rows: Entry[] = state[collection];
  const { name, label, max } = collections[collection];
  const visible = query ? rows.filter(item => [item.title, ...summary(item), ...('doi' in item ? [item.doi, item.keywords] : [])]
    .join(' ').toLowerCase().includes(query)) : rows;
  const library = useCollectionPage(visible, { label, resetKey: `${collection}:${query}` });
  const back = () => { setEditor(undefined); setPreview(undefined); setSearch(''); };

  async function addFromPlan() {
    if (!state.profile.outlinePlan.trim()) {
      open({ kind: 'profile', group: '目录与文献' });
      return;
    }
    const added = parseOutlinePlanToChapters(state.profile.outlinePlan)
      .filter(chapter => !state.chapters.some(current => current.title === chapter.title)).slice(0, max - rows.length);
    if (!added.length) return void showToast('目录中没有可补充的新章节', 'info');
    if (!await confirm({ title: `从目录补充 ${added.length} 章？`, description: added.map(c => c.title).join('、'),
      confirmLabel: '补充章节' })) return;
    await run('补充章节', (api, current) => api.saveChapters({ chapters: [...current.chapters, ...added],
      activeChapterId: current.activeChapterId || added[0].id }), '已保留原稿并补充新章节');
    back();
  }

  async function fillChecks() {
    const items = suggestedChecks(state).slice(0, max - rows.length);
    if (!items.length) return void showToast('清单中已包含建议的检查项', 'info');
    if (!await confirm({ title: `补充 ${items.length} 项检查？`, description: '根据目录、文献、数据和反馈补充检查项，保留已有记录。',
      confirmLabel: '补充检查项' })) return;
    await run('补充检查项', (api, current) => api.saveChecks({ checkItems: [...current.checkItems, ...items],
      activeCheckId: current.activeCheckId || items[0].id }), '检查清单已更新');
    back();
  }

  const write = async (id: string) => {
    if (id === state.activeChapterId || await run('切换章节', (api, current) =>
      api.saveChapters({ chapters: current.chapters, activeChapterId: id }))) go('writing');
  };
  if (editor) return <LibraryEntry {...props} close={seed || itemId ? close : back} initial={editor} collection={collection}
    excerpt={Boolean(seed && seed.length > 5000)} />;
  if (preview) return <ImportReferences {...props} preview={preview} close={back} />;

  return <Sheet title="资料库" close={close} busy={busy} size="tt-library">
    <Tabs labels={keys.map(key => collections[key].label)} label="资料分类" selected={label}
      onSelect={next => { setCollection(keys.find(key => collections[key].label === next)!); back(); }} />
    <div className="tt-row tt-library-tools">
      <label className="tt-search">
        <MagnifyingGlassIcon />
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label={`搜索${name}`} placeholder={`搜索${name}（${rows.length}）`} />
      </label>
      {collection === 'chapters' && <button type="button" className="tt-btn" disabled={busy || rows.length >= max} onClick={() => void addFromPlan()}>
        {state.profile.outlinePlan.trim() ? '从目录补充' : '填写目录'}</button>}
      {collection === 'references' && <button type="button" className="tt-btn" disabled={busy || rows.length >= max} onClick={() => void run('读取题录', async api => {
        const result = await api.previewBibliographyImport({ references: state.references });
        if (!result.canceled) setPreview(result);
      })}>导入 RIS / BibTeX</button>}
      {collection === 'checkItems' && <button type="button" className="tt-btn" disabled={busy || rows.length >= max} onClick={() => void fillChecks()}>补充检查清单</button>}
      <button type="button" className="primary-action" disabled={busy || rows.length >= max} onClick={() => setEditor(newEntry(collection))}>
        <PlusIcon />新增{name}</button>
    </div>
    <div className="tt-body tt-list" key={`${collection}:${library.page}`}>
      {rows.length >= max && <p className="tt-note">{name}数量已达上限（{max}）</p>}
      {library.items.map(item => <div className="tt-list-line" key={item.id}>
        <button type="button" className="tt-item" onClick={() => setEditor(item)}>
          <span><strong>{item.title}</strong><EntrySummary entry={item} /></span>
          {collection !== 'chapters' && <ChevronRightIcon />}
        </button>
        {collection === 'chapters' && <button type="button" className="tt-btn tt-accent" disabled={busy} onClick={() => void write(item.id)}>
          {item.id === state.activeChapterId ? '继续写作' : '写这一章'}</button>}
      </div>)}
      {!visible.length && <p className="tt-empty">{query ? `没有匹配的${name}` : `还没有${name}`}</p>}
    </div>
    {library.pagination}
  </Sheet>;
}
