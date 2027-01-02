import { useState } from 'react';
import { CopyIcon, TrashIcon } from '@radix-ui/react-icons';
import { useAppDialog } from '../../../shared/ui';
import {
  chapterStatusOptions, checkCategoryOptions, checkSeverityOptions, checkStatusOptions, feedbackPriorityOptions,
  feedbackStatusOptions, referenceTypeOptions, referenceVerificationOptions,
} from '../model/thesisTutorWorkspaceOptions';
import {
  createLocalChapter, createLocalCheckItem, createLocalFeedback, createLocalReference, extractResultTitle,
} from '../model/thesisTutorWorkspaceModel';
import type { ThesisTutorState } from '../types';
import { FormFields, Sheet, Tabs, useCopy, type Collection, type Groups, type ToolProps } from './ThesisTutorParts';

type Entry = ThesisTutorState[Collection][number];
type DoiRecord = Awaited<ReturnType<NonNullable<Window['yibiao']>['thesisTutor']['lookupDoi']>>;
const forms: Record<Collection, Groups> = {
  chapters: {
    章节信息: [
      { key: 'title', label: '章节标题', limit: 160, wide: true },
      { key: 'status', label: '写作进度', options: chapterStatusOptions },
      { key: 'goal', label: '章节目标', limit: 3000, rows: 4 },
    ],
    本章材料: [{ key: 'material', label: '章节材料', limit: 12000, rows: 10 }],
    导师意见: [{ key: 'advisorFeedback', label: '本章修改意见', limit: 5000, rows: 10 }],
  },
  references: {
    题录: [
      { key: 'title', label: '文献标题', limit: 260, wide: true },
      { key: 'authors', label: '作者', limit: 240 },
      { key: 'year', label: '年份', limit: 40 },
      { key: 'source', label: '来源', limit: 300 },
      { key: 'type', label: '类型', options: referenceTypeOptions },
      { key: 'doi', label: 'DOI', limit: 200, wide: true, placeholder: '可选，填写后可联网核对题录' },
    ],
    内容: [
      { key: 'keywords', label: '关键词', limit: 500, wide: true },
      { key: 'summary', label: '摘要', limit: 5000, rows: 3 },
      { key: 'keyPoints', label: '核心观点', limit: 5000, rows: 3 },
      { key: 'citation', label: '引用格式', limit: 1200, rows: 2 },
    ],
    核验: [
      { key: 'verificationStatus', label: '核验状态', options: referenceVerificationOptions },
      { key: 'verificationSource', label: '核验来源', limit: 500 },
      { key: 'evidenceLocator', label: '原文位置', wide: true, limit: 500, placeholder: '页码、章节、图表编号或原文链接' },
      { key: 'verificationNotes', label: '核验备注', limit: 1500, rows: 3 },
    ],
    检索: [
      { key: 'searchDatabase', label: '检索数据库', limit: 200 },
      { key: 'searchedAt', label: '检索时间', limit: 40 },
      { key: 'searchQuery', label: '检索式', limit: 1200, rows: 3 },
      { key: 'screeningNote', label: '筛选依据', limit: 1200, rows: 3 },
    ],
    关联章节: [],
  },
  feedbackItems: {
    反馈内容: [
      { key: 'title', label: '反馈标题', limit: 180, wide: true },
      { key: 'priority', label: '优先级', options: feedbackPriorityOptions },
      { key: 'status', label: '状态', options: feedbackStatusOptions },
      { key: 'source', label: '来源', limit: 160, wide: true },
      { key: 'originalFeedback', label: '反馈原文', limit: 5000, rows: 4 },
    ],
    修改记录: [
      { key: 'actionPlan', label: '修改计划', limit: 5000, rows: 4 },
      { key: 'revisionNotes', label: '修改说明', limit: 5000, rows: 4 },
    ],
    关联章节: [],
  },
  checkItems: {
    检查内容: [
      { key: 'title', label: '检查项名称', limit: 180, wide: true },
      { key: 'category', label: '分类', options: checkCategoryOptions },
      { key: 'severity', label: '严重程度', options: checkSeverityOptions },
      { key: 'location', label: '问题位置', limit: 500 },
      { key: 'status', label: '处理状态', options: checkStatusOptions },
      { key: 'issue', label: '问题说明', limit: 5000, rows: 4 },
    ],
    修改记录: [
      { key: 'suggestion', label: '修改建议', limit: 5000, rows: 4 },
      { key: 'revisionNotes', label: '修改说明', limit: 5000, rows: 4 },
    ],
  },
};

export const collections = {
  chapters: { name: '章节', label: '章节', max: 30 },
  references: { name: '文献', label: '文献', max: 80 },
  feedbackItems: { name: '反馈', label: '导师反馈', max: 80 },
  checkItems: { name: '检查项', label: '终稿检查', max: 120 },
};

export function newEntry(collection: Collection, source = ''): Entry {
  const title = extractResultTitle(source);
  const content = source.slice(0, 5000);
  switch (collection) {
    case 'chapters': return createLocalChapter('');
    case 'references': return { ...createLocalReference(title), summary: content };
    case 'feedbackItems': return { ...createLocalFeedback(title), originalFeedback: content };
    case 'checkItems': return { ...createLocalCheckItem(title), issue: content, status: source ? 'issue_found' : 'unchecked' };
  }
}

const verificationFields = new Set(['title', 'authors', 'year', 'source', 'citation', 'doi', 'summary', 'keyPoints', 'evidenceLocator']);

export function LibraryEntry({ initial, collection, state, busy, close, run, go, excerpt }: ToolProps & {
  collection: Collection; initial: Entry; excerpt?: boolean;
}) {
  const { confirm } = useAppDialog();
  const copy = useCopy();
  const groups = forms[collection];
  const [tab, setTab] = useState(Object.keys(groups)[0]);
  const [draft, setDraft] = useState(initial);
  const [candidate, setCandidate] = useState<DoiRecord>();
  const [checking, setChecking] = useState(false);
  const [adopted, setAdopted] = useState(false);
  const existing = state[collection].some(item => item.id === initial.id);
  const changed = initial !== draft;
  const { name } = collections[collection];

  function update(key: string, value: string) {
    if (key === 'doi') { setCandidate(undefined); setAdopted(false); }
    setDraft(current => 'doi' in current && verificationFields.has(key)
      ? { ...current, [key]: value, verificationStatus: 'unverified' }
      : { ...current, [key]: value });
  }

  async function lookup(doi: string) {
    setChecking(true);
    setAdopted(false);
    setCandidate(undefined);
    try {
      await run('核对 DOI', async api => { setCandidate(await api.lookupDoi(doi)); });
    } finally {
      setChecking(false);
    }
  }

  async function save(remove = false, write = false) {
    if (remove && !await confirm({ title: `删除${name}？`, description: `“${draft.title}”将从资料库移除。${collection === 'references' ? '工作稿中的证据编号会保留，请检查对应引用。' : ''}`,
      confirmLabel: '删除', danger: true })) return;
    const ok = await run(remove ? '删除条目' : '保存条目', async (api, current) => {
      function merge<T extends Entry>(items: T[], entry: T) {
        if (remove) return items.filter(item => item.id !== entry.id);
        if (!existing && items.length >= collections[collection].max) throw new Error(`${name}数量已达上限`);
        const next = { ...entry, updated_at: new Date().toISOString() };
        return existing ? items.map(item => item.id === next.id ? next : item) : [...items, next];
      }
      const id = remove ? '' : draft.id;
      if ('doi' in draft) return api.saveReferences({ references: merge(current.references, draft), activeReferenceId: id });
      if ('priority' in draft) return api.saveFeedback({ feedbackItems: merge(current.feedbackItems, draft), activeFeedbackId: id });
      if ('severity' in draft) return api.saveChecks({ checkItems: merge(current.checkItems, draft), activeCheckId: id });
      return api.saveChapters({ chapters: merge(current.chapters, draft),
        activeChapterId: write || !existing ? id : current.activeChapterId });
    }, `${name}已${remove ? '删除' : '保存'}`);
    if (ok) {
      if (write) go('writing');
      else close();
    }
  }

  return <Sheet title={`${existing ? '编辑' : '新增'}${name}`} close={close} busy={busy} changed={changed}
    actions={<>
      {existing && collection !== 'chapters' && <button type="button" className="tt-btn tt-danger tt-push" disabled={busy}
        onClick={() => void save(true)}><TrashIcon />删除</button>}
      <button type="button" className="secondary-action" disabled={busy} onClick={close}>取消</button>
      {collection === 'chapters' && <button type="button" className="secondary-action" disabled={busy || !draft.title.trim()}
        onClick={() => void save(false, true)}>{changed ? '保存并写作' : '进入写作'}</button>}
      <button type="button" className="primary-action" disabled={busy || !draft.title.trim() || (existing && !changed)}
        onClick={() => void save()}>保存{name}</button>
    </>}>
    <Tabs label="条目分组" labels={Object.keys(groups)} selected={tab} onSelect={setTab} />
    <div className="tt-body" key={tab}>
      {excerpt && <p className="tt-note">已摘取前 5,000 字，完整内容仍在原稿中。</p>}
      <FormFields fields={groups[tab]} value={draft} disabled={busy} update={update} />
      {'doi' in draft && tab === '题录' && <>
        <div className="tt-row tt-follow">
          <button type="button" className="secondary-action" disabled={busy || !draft.doi.trim()}
            onClick={() => void lookup(draft.doi)}>{checking ? '正在核对…' : '联网核对 DOI'}</button>
          {existing && <button type="button" className="tt-btn" onClick={() => void copy(`[证据:${draft.id}]`, '证据编号')}>
            <CopyIcon />复制证据编号</button>}
        </div>
        {candidate && <div className="tt-note" role="status">
          <strong>{candidate.title}</strong><p>{[candidate.authors, candidate.year, candidate.source].filter(Boolean).join(' · ')}</p>
          <button type="button" className="tt-btn tt-accent" onClick={() => {
            setDraft({ ...draft, title: (candidate.title || draft.title).slice(0, 260), authors: (candidate.authors || draft.authors).slice(0, 240),
              year: candidate.year || draft.year, source: (candidate.source || draft.source).slice(0, 300),
              doi: candidate.doi, verificationSource: candidate.url, verificationStatus: 'unverified' });
            setCandidate(undefined);
            setAdopted(true);
          }}>采用候选题录</button>
        </div>}
        {adopted && <p className="tt-note" role="status">题录已填入，请对照原文后再标记为已核验。</p>}
      </>}
      {'verificationStatus' in draft && tab === '核验' && <p className="tt-note">修改题录、引用内容或原文位置后，需重新核验。</p>}
      {'relatedChapterIds' in draft && tab === '关联章节' && (
        state.chapters.length ? state.chapters.map(chapter => {
          const ids = draft.relatedChapterIds;
          const selected = ids.includes(chapter.id);
          return <label className="tt-choice" key={chapter.id}>
            <input type="checkbox" checked={selected} disabled={busy || (!selected && ids.length >= 20)}
              onChange={() => setDraft({ ...draft, relatedChapterIds: selected ? ids.filter(id => id !== chapter.id) : [...ids, chapter.id] })} />
            <span>{chapter.title}</span>
          </label>;
        }) : <p className="tt-empty">可以先保存，创建章节后再关联。</p>
      )}
    </div>
  </Sheet>;
}
