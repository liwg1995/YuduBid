import { useState } from 'react';
import { FilePlusIcon } from '@radix-ui/react-icons';
import { MarkdownPreview, useAppDialog } from '../../../shared/ui';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { useToast } from '../../../shared/ui/ToastProvider';
import { getPaper } from '../hooks/useThesisTutorLifecycle';
import {
  appendMaterial, chartTemplates, createLocalChapter, createLocalCheckItem, createLocalFeedback, createLocalReference,
  extractResultTitle, panelCopy, panelOrder, splitMaterialBlocks,
} from '../model/thesisTutorPageModel';
import { ActionMenu, Sheet, type ToolProps } from './ThesisTutorParts';

const limit = 50000;

export function ThesisTutorMaterials({ state, panel, close, open, busy, run }: ToolProps) {
  const [text, setText] = useState(state.sourceText);
  const [fileName, setFileName] = useState(state.importedSourceFileName);
  const [view, setView] = useState(state.sourceText ? 'preview' : 'edit');
  const [importing, setImporting] = useState(false);
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const changed = state.sourceText !== text || fileName !== state.importedSourceFileName;
  const saved = text.trim();
  const prior = panelOrder.filter(id => id !== panel && getPaper(state, id).draft.trim());
  const chapter = state.chapters.find(item => item.id === state.activeChapterId);
  const extractLabel = panel === 'literature' ? '拆成文献' : panel === 'review' ? '拆成反馈' :
    panel === 'format' ? '拆成检查项' : panel === 'drafting' || panel === 'writing' ? '放入章节' : '补充档案';

  function append(markdown: string, file?: string) {
    const next = appendMaterial(text, unwrapMarkdownDocument(markdown));
    setText(next);
    setView(next.length > limit ? 'edit' : 'preview');
    if (file) setFileName(file);
  }
  async function importFile() {
    setImporting(true);
    try {
      await run('导入材料', async api => {
        const result = await api.importSource(true);
        if (!result.success) {
          if (result.message === '已取消选择') return null;
          throw new Error(result.message || '无法读取材料');
        }
        append(result.markdown, result.fileName);
      });
    } finally {
      setImporting(false);
    }
  }
  async function save() {
    if (changed && !saved && state.sourceText && !await confirm({ title: '清空参考材料？',
      description: '这份材料在论文的所有阶段共用。已整理的文献和工作稿会保留。', confirmLabel: '清空材料', danger: true })) return;
    if (await run('保存材料', api => api.saveDraft({ sourceText: saved, importedSourceFileName: saved ? fileName : '' }),
      saved ? '参考材料已保存' : '参考材料已清空')) close();
  }

  async function extract() {
    const blocks = splitMaterialBlocks(saved);
    const target = panel === 'literature' ? 'references' : panel === 'review' ? 'feedbackItems' : panel === 'format' ? 'checkItems' : null;
    const toChapter = panel === 'drafting' || panel === 'writing';
    const field = panel === 'methodology' ? 'methodologyNotes' : panel === 'data' ? 'dataSources' : 'schoolRequirements';
    const destination = panel === 'methodology' ? '研究方法' : panel === 'data' ? '数据来源' : '学校要求';
    if (!target && !toChapter && state.profileLocked) return void showToast('请先在论文档案中解锁', 'info');
    if (target && state[target].length + blocks.length > (target === 'checkItems' ? 120 : 80)) {
      return void showToast('资料库剩余容量不足，请先整理条目', 'info');
    }
    const room = toChapter ? 12000 - (chapter?.material.length || 0) : 3000 - state.profile[field].length;
    if (!target && room <= 8) return void showToast('目标字段已满，请先精简内容', 'info');
    const description = target ? `将前 ${blocks.length} 段分别存为条目，每条最多摘取 5,000 字。完整材料仍会保留。` :
      `材料会追加到“${toChapter ? chapter?.title || '新章节' : destination}”，超出容量的部分仍保留在参考材料中。`;
    if (!await confirm({ title: extractLabel, description, confirmLabel: '确认添加' })) return;
    const ok = await run('整理材料', async (api, current) => {
      if (target === 'references') {
        const items = blocks.map((block, i) => ({ ...createLocalReference(extractResultTitle(block) || `文献 ${i + 1}`), summary: block.slice(0, 5000) }));
        return api.saveReferences({ references: [...items, ...current.references], activeReferenceId: items[0].id });
      }
      if (target === 'feedbackItems') {
        const items = blocks.map((block, i) => ({ ...createLocalFeedback(extractResultTitle(block) || `反馈 ${i + 1}`),
          originalFeedback: block.slice(0, 5000), source: fileName }));
        return api.saveFeedback({ feedbackItems: [...items, ...current.feedbackItems], activeFeedbackId: items[0].id });
      }
      if (target === 'checkItems') {
        const items = blocks.map((block, i) => ({ ...createLocalCheckItem(extractResultTitle(block) || `检查项 ${i + 1}`),
          issue: block.slice(0, 5000), status: 'issue_found' as const }));
        return api.saveChecks({ checkItems: [...items, ...current.checkItems], activeCheckId: items[0].id });
      }
      if (toChapter) {
        const item = chapter || createLocalChapter('新章节');
        const updated = { ...item, material: appendMaterial(item.material, saved).slice(0, 12000), updated_at: new Date().toISOString() };
        return api.saveChapters({ chapters: chapter ? current.chapters.map(c => c.id === item.id ? updated : c) : [updated],
          activeChapterId: updated.id });
      }
      return api.saveProfile({ ...current.profile, [field]: appendMaterial(current.profile[field], saved).slice(0, 3000) });
    }, '已添加，完整材料仍保留在参考材料中');
    if (!ok) return;
    if (target || toChapter) open({ kind: 'library', collection: target || 'chapters' });
    else open({ kind: 'profile', group: field === 'schoolRequirements' ? '学校与导师' : '研究与数据' });
  }

  return <Sheet title="参考材料" size="tt-reader" busy={busy} close={close} changed={changed} actions={<>
    <small className={`tt-push${text.length > limit ? ' tt-danger' : ''}`} role="status">
      {text.length > limit ? `请精简 ${(text.length - limit).toLocaleString()} 字后保存` :
        <><span className="yb-figure" data-tone={text.length >= limit * 0.9 ? 'warning' : 'neutral'}>{text.length.toLocaleString()}</span> / 50,000 字 · 所有阶段共用</>}
    </small>
    <button type="button" className="secondary-action" disabled={busy} onClick={close}>{changed ? '取消' : '关闭'}</button>
    {changed && <button type="button" className="primary-action" disabled={busy || text.length > limit} onClick={() => void save()}>保存材料</button>}
  </>}>
    <div className="tt-row tt-wrap">
      <button type="button" className="tt-btn" disabled={busy} onClick={() => void importFile()} title="支持 Word、PDF、Markdown 和 TXT">
        <FilePlusIcon />{importing ? '正在解析…' : text ? '追加文件' : '导入文件'}
      </button>
      {prior.length > 0 && <ActionMenu label="从工作稿添加" align="start" disabled={busy}
        items={prior.map(id => ({ label: panelCopy[id].resultTitle, action: () => append(getPaper(state, id).draft) }))}>从工作稿添加</ActionMenu>}
      {!changed && saved && <button type="button" className="tt-btn" disabled={busy} onClick={() => void extract()}>{extractLabel}</button>}
      <span className="tt-push" />
      <WorkspaceViewControl label="材料视图" value={view} options={[{ value: 'preview', label: '预览', disabled: !saved }, { value: 'edit', label: '编辑' }]}
        onChange={setView} />
    </div>
    {fileName && <small className="tt-ellipsis" title={fileName}>最近导入 · {fileName}</small>}
    {view === 'edit' ? <textarea className="tt-text" aria-label="参考材料内容" value={text} disabled={busy} placeholder={panelCopy[panel].sourcePlaceholder}
      onChange={event => { setText(event.target.value); if (!event.target.value) setFileName(''); }} />
      : <div className="tt-body tt-prose" key={text.length}><MarkdownPreview>{unwrapMarkdownDocument(text)}</MarkdownPreview></div>}
  </Sheet>;
}

export function ChartTemplates({ state, close, run, busy, showPaper }: ToolProps & { showPaper: () => void }) {
  const current = getPaper(state, 'charts');
  const [ids, setIds] = useState<string[]>([]);
  async function apply() {
    const chosen = chartTemplates.filter(t => ids.includes(t.id));
    const draft = appendMaterial(current.draft, chosen.map(t => t.draft).join('\n\n---\n\n'));
    const userInput = appendMaterial(current.input, chosen.map(t => [t.title, t.userInput, t.sourceText].join('\n')).join('\n\n'));
    if (await run('添加图表', api => api.saveDraft({ panel: 'charts', userInput, draft, snapshot: true }), '已添加图表，可切换到编辑修改图形')) {
      close();
      showPaper();
    }
  }
  return <Sheet title="选择图表模板" close={close} busy={busy} actions={<>
    <button type="button" className="secondary-action" onClick={close} disabled={busy}>取消</button>
    <button type="button" className="primary-action" disabled={!ids.length || busy}
      onClick={() => void apply()}>{current.draft ? '追加到工作稿' : '插入模板'}（{ids.length}）</button>
  </>}>
    <div className="tt-body">{chartTemplates.map(item =>
      <label key={item.id} className="tt-choice"><input type="checkbox" checked={ids.includes(item.id)} disabled={busy}
        onChange={() => setIds(values => values.includes(item.id) ? values.filter(id => id !== item.id) : [...values, item.id])} />
        <span>{item.title}<small>{item.description}</small></span>
      </label>)}</div>
  </Sheet>;
}
