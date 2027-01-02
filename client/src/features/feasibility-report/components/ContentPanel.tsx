import { CheckCircledIcon, FileTextIcon, GearIcon, Pencil2Icon } from '@radix-ui/react-icons';
import type { FigureRequest, FigureResponse } from '../../../shared/types/figure';
import { figureBlocks, reviewProse } from '../../../shared/utils/figureDocument.mjs';
import ReportActionMenu from './ReportActionMenu';
import ReportGenerationDialog from './ReportGenerationDialog';
import * as Dialog from '@radix-ui/react-dialog';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineItem } from '../../../shared/types/outline';
import { AppDialog, MarkdownPreview, useAppDialog, useToast } from '../../../shared/ui';
import FeasibilityOutlineNavigator, { outlineEntries } from './FeasibilityOutlineNavigator';
import FeasibilityMarkdownWorkspace from './FeasibilityMarkdownWorkspace';
import AnalysisTaskFeedback from './AnalysisTaskFeedback';
import './feasibilityContentDesign.css';
import type { FeasibilityBackgroundTaskState, FeasibilityContentGenerationOptions, FeasibilityReportState } from '../types';
import { isTaskRunning } from './TaskProgressCard';

const FigureTools = lazy(() => import('../../technical-plan/components/FigureTools'));
const ContentWordPreview = lazy(() => import('../../technical-plan/components/ContentWordPreview'));

interface LeafEntry { item: OutlineItem; path: string[] }
function collectLeaves(items: OutlineItem[], parents: string[] = []): LeafEntry[] {
  return items.flatMap((item) => {
    const path = [...parents, item.title];
    return item.children?.length ? collectLeaves(item.children, path) : [{ item, path }];
  });
}

function buildFullMarkdown(items: OutlineItem[], level = 1): string {
  return items.map((item) => {
    const heading = `${'#'.repeat(Math.min(6, level))} ${item.title}`;
    const body = item.children?.length ? buildFullMarkdown(item.children, level + 1) : String(item.content || '').trim();
    return `${heading}\n\n${body}`.trim();
  }).join('\n\n');
}

function countMermaid(items: OutlineItem[]) {
  return collectLeaves(items).reduce((sum, { item }) => sum + (String(item.content || '').match(/```mermaid[\s\S]*?```/gi) || []).length, 0);
}

const defaultGenerationOptions: FeasibilityContentGenerationOptions = {
  useAiImages: false,
  useSvgImages: false,
  useVisioImages: false,
  maxAiImages: 6,
  useMermaidImages: true,
  useTechnicalDiagrams: true,
  autoReview: false,
};

function normalizeGenerationOptions(options: FeasibilityContentGenerationOptions | undefined, imageModelAvailable: boolean, technicalDiagramAvailable: boolean, leafCount: number): FeasibilityContentGenerationOptions {
  const source = { ...defaultGenerationOptions, ...(options || {}) };
  return {
    useSvgImages: Boolean(source.useSvgImages),
    useVisioImages: Boolean(source.useVisioImages),
    useAiImages: Boolean(source.useAiImages && imageModelAvailable && source.maxAiImages > 0),
    maxAiImages: Math.max(0, Math.min(Math.round(Number(source.maxAiImages) || 0), Math.max(1, leafCount))),
    useMermaidImages: Boolean(source.useMermaidImages),
    useTechnicalDiagrams: Boolean(source.useTechnicalDiagrams && technicalDiagramAvailable),
    autoReview: Boolean(source.autoReview),
  };
}

export default function ContentPanel({ projectId, state, onStateChange, disabled = false, onDirtyChange, onBusyChange }: { projectId: string; state: FeasibilityReportState; disabled?: boolean; onStateChange: (state: FeasibilityReportState) => void; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const operationRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const rememberDialogTrigger = () => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogTriggerRef.current = active?.closest('details')?.querySelector<HTMLElement>('summary') || active;
  };
  const restoreDialogFocus = (event: Event) => {
    const trigger = dialogTriggerRef.current;
    if (trigger?.isConnected && trigger.getClientRects().length && !trigger.matches(':disabled')) {
      event.preventDefault(); trigger.focus({ preventScroll: true });
    }
  };
  const [issues, setIssues] = useState<FigureResponse['issues']>();
  const editBase = useRef('');
  const figureAction = useCallback((payload: FigureRequest) => {
    const api = window.yibiao?.feasibilityReport;
    if (!api?.figureAction) throw new Error('绘图服务尚未就绪，请重启客户端后重试。');
    return api.figureAction({ ...payload, projectId });
  }, [projectId]);
  const [pending, setPending] = useState('');
  const [operationError, setOperationError] = useState('');
  const [submittedTask, setSubmittedTask] = useState<FeasibilityBackgroundTaskState>();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string[]>(() => outlineEntries(state.outlineData?.outline || []).filter(entry => entry.item.children?.length).map(entry => entry.item.id));
  const [navOpen, setNavOpen] = useState(true);
  const leaves = useMemo(() => collectLeaves(state.outlineData?.outline || []), [state.outlineData]);
  const [selectedId, setSelectedId] = useState(leaves[0]?.item.id || '');
  const selected = leaves.find((entry) => entry.item.id === selectedId) || leaves[0];
  const chapterNumbers = useMemo(() => new Map(outlineEntries(state.outlineData?.outline || []).map(entry => [entry.item.id, entry.number])), [state.outlineData]);
  const selectedNumber = selected ? chapterNumbers.get(selected.item.id) : undefined;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(selected?.item.content || '');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [wordPreviewOpen, setWordPreviewOpen] = useState(false);
  const [generationDialogOpen, setGenerationDialogOpen] = useState(false);
  const [imageModelStatus, setImageModelStatus] = useState<'untested' | 'available' | 'unavailable'>('untested');
  const [technicalDiagramAvailable, setTechnicalDiagramAvailable] = useState(false);
  const [draftGenerationOptions, setDraftGenerationOptions] = useState<FeasibilityContentGenerationOptions>(state.contentGenerationOptions || defaultGenerationOptions);
  useEffect(() => {
    if (!leaves.some((entry) => entry.item.id === selectedId)) setSelectedId(leaves[0]?.item.id || '');
  }, [leaves, selectedId]);
  useEffect(() => { if (!editing) setDraft(selected?.item.content || ''); }, [editing, selected?.item.content, selected?.item.id]);
  const taskSnapshot = submittedTask && ![state.contentTask?.task_id, state.humanWritingTask?.task_id].includes(submittedTask.task_id) ? submittedTask : undefined;
  useEffect(() => { if (submittedTask && [state.contentTask?.task_id, state.humanWritingTask?.task_id].includes(submittedTask.task_id)) setSubmittedTask(undefined); }, [submittedTask, state.contentTask, state.humanWritingTask]);
  const dirty = editing && draft !== editBase.current;
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);
  useEffect(() => { onBusyChange?.(Boolean(pending)); return () => onBusyChange?.(false); }, [pending, onBusyChange]);
  const contentRunning = isTaskRunning(state.contentTask) || (taskSnapshot?.type === 'feasibility-content' && isTaskRunning(taskSnapshot));
  const humanWritingRunning = isTaskRunning(state.humanWritingTask) || (taskSnapshot?.type === 'feasibility-human-writing' && isTaskRunning(taskSnapshot));
  const running = contentRunning || humanWritingRunning;
  const humanWritingStats = state.humanWritingTask?.stats && typeof state.humanWritingTask.stats === 'object' ? state.humanWritingTask.stats as { currentNodeId?: unknown } : undefined;
  const reviewingNodeId = humanWritingRunning && typeof humanWritingStats?.currentNodeId === 'string' ? humanWritingStats.currentNodeId : '';
  const failedIds = leaves.filter(({ item }) => state.contentSections[item.id]?.status === 'error').map(({ item }) => item.id);
  const completed = leaves.filter(({ item }) => String(item.content || '').trim()).length;

  const isPending = ({ item }: LeafEntry) => !item.content?.trim() || state.contentSections[item.id]?.status === 'error';
  const selectedIndex = leaves.indexOf(selected);
  const nextPending = leaves.find((entry, index) => index > selectedIndex && isPending(entry)) || leaves.find(isPending);
  const targetCount = leaves.filter(isPending).length;
  const hasContentTargets = targetCount > 0;
  const locked = disabled || running || Boolean(pending);
  const bridge = () => { const api = window.yibiao?.feasibilityReport; if (!api) throw new Error('可研报告本地服务尚未就绪'); return api; };
  const runOperation = async (label: string, operation: () => Promise<void>) => {
    if (operationRef.current) return;
    operationRef.current = true; setPending(label); setOperationError('');
    try { await operation(); }
    catch (error) { const message = `${label}失败：${error instanceof Error ? error.message : String(error)}`; setOperationError(message); showToast(message, 'error'); }
    finally { operationRef.current = false; setPending(''); }
  };
  const discardDraft = () => !dirty ? Promise.resolve(true) : confirm({
    title: '本节正文尚未保存', description: '继续后，本节未保存的修改会丢失。',
    confirmLabel: '放弃修改并继续', cancelLabel: '继续编辑', danger: true,
  });
  const cancelEditing = async () => { if (locked || operationRef.current || !await discardDraft()) return; setDraft(selected?.item.content || ''); setEditing(false); setOperationError(''); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-content-edit]')?.focus()); };
  const selectSection = async (id: string, locate = false) => {
    if (pending || !leaves.some(entry => entry.item.id === id)) return;
    if (id !== selected?.item.id) {
      if (!await discardDraft()) return;
      setSelectedId(id); setEditing(false); setOperationError('');
    }
    if (locate) {
      const number = chapterNumbers.get(id);
      const parents = [...chapterNumbers].filter(([, prefix]) => number?.startsWith(prefix + '.')).map(([key]) => key);
      setQuery('');
      setExpanded(current => [...new Set([...current, ...parents])]);
    }
    setNavOpen(false);
    requestAnimationFrame(() => {
      const root = rootRef.current;
      if (!root) return;
      if (root.clientWidth <= 720) root.querySelector<HTMLElement>('[data-content-heading]')?.focus();
      else if (locate) root.querySelector('.feasibility-content-nav [data-current-section]')?.scrollIntoView({ block: 'nearest' });
    });
  };
  const launch = async (payload: { sectionIds?: string[]; regenerateAll?: boolean; contentGenerationOptions?: FeasibilityContentGenerationOptions }) => {
    setSubmittedTask(await bridge().startContent({ projectId, ...payload })); setEditing(false); setGenerationDialogOpen(false); showToast('正文生成已在后台启动', 'info');
  };
  const start = async (payload: { sectionIds?: string[]; regenerateAll?: boolean; contentGenerationOptions?: FeasibilityContentGenerationOptions } = {}, description?: string) => {
    if (locked || !leaves.length || !state.keyParametersMarkdown.trim()) return;
    await runOperation('启动正文生成', async () => { if (!await discardDraft()) return; if (description && !await confirm({ title: '重新生成正文', description, confirmLabel: '确认重新生成', danger: true })) return; await launch(payload); });
  };
  const openGenerationDialog = async () => {
    if (locked) return;
    rememberDialogTrigger();
    await runOperation('读取生成配置', async () => {
      if (!window.yibiao?.config) throw new Error('配置服务尚未就绪');
      const config = await window.yibiao.config.load();
      const status = config?.image_model?.status || 'untested';
      const available = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
      setImageModelStatus(status); setTechnicalDiagramAvailable(available);
      setDraftGenerationOptions(normalizeGenerationOptions(state.contentGenerationOptions, status === 'available', available, leaves.length)); setGenerationDialogOpen(true);
    });
  };
  const persistGenerationOptions = async () => {
    const options = normalizeGenerationOptions(draftGenerationOptions, imageModelStatus === 'available', technicalDiagramAvailable, leaves.length);
    onStateChange(await bridge().saveContentGenerationOptions({ projectId, contentGenerationOptions: options })); setDraftGenerationOptions(options); return options;
  };
  const saveGenerationOptions = () => runOperation('保存生成配置', async () => { await persistGenerationOptions(); setGenerationDialogOpen(false); showToast('生成配置已保存', 'success'); });
  const startConfiguredGeneration = () => runOperation('启动正文生成', async () => { if (!hasContentTargets || !await discardDraft()) return; const options = await persistGenerationOptions(); await launch({ contentGenerationOptions: options }); });
  const pause = () => runOperation('请求暂停', async () => { await bridge().pauseContent({ projectId }); showToast('已请求暂停，当前小节完成后生效', 'info'); });
  const regenerateCurrent = () => selected && start({ sectionIds: [selected.item.id] }, selected.item.content?.trim() ? `将重新撰写“${selected.item.title}”，新内容返回后覆盖保存。其他小节保留。` : undefined);
  const regenerateAll = () => start({ regenerateAll: true }, completed ? `将逐节覆盖已完成的 ${completed} 个小节，未处理的小节保留原文。` : undefined);
  const save = async () => {
    if (!selected || locked || !dirty) return;
    await runOperation('保存正文', async () => {
      if (!draft.trim() && selected.item.content?.trim() && !await confirm({ title: '清空本节正文', description: '保存空内容后，本节已保存正文将被清空。', confirmLabel: '确认清空', danger: true })) return;
      onStateChange(await bridge().saveChapterContent({ projectId, nodeId: selected.item.id, content: draft, expectedContent: editBase.current })); setEditing(false); showToast('本节正文已保存', 'success'); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-content-edit]')?.focus());
    });
  };
  const humanize = async (sectionIds?: string[]) => {
    if (locked || !(sectionIds?.length || completed)) return;
    await runOperation('启动审校', async () => {
      if (!await discardDraft() || !await confirm({ title: sectionIds?.length === 1 ? '审校当前小节' : '审校全部正文', description: `审校将逐节覆盖已保存正文；事实、数字、表格与图片须保持不变，失败时保留原正文。`, confirmLabel: '开始审校' })) return;
      setSubmittedTask(await bridge().startHumanWriting({ projectId, sectionIds })); setEditing(false); showToast('自然化审校已在后台启动', 'info');
    });
  };
  const fullMarkdown = useMemo(() => previewOpen ? buildFullMarkdown(state.outlineData?.outline || []) : '', [previewOpen, state.outlineData]);
  const pictureCount = useMemo(() => leaves.reduce((n, leaf) => n + figureBlocks(leaf.item.content || '').length, 0), [leaves]);
  const startLabel = state.contentTask?.status === 'paused' ? '继续生成' : completed ? '补写正文' : '生成正文';
  const sectionContent = selected?.item.content || '';
  const sectionFigures = useMemo(() => figureBlocks(sectionContent), [sectionContent]);
  const sectionChars = useMemo(() => reviewProse(editing ? draft : sectionContent).replace(/\s/g, '').length, [draft, editing, sectionContent]);
  const checkFigures = () => runOperation('检查配图', async () => {
    const result = await bridge().figureAction({ projectId, action: 'check' });
    if (!result.issues?.length) showToast('未发现本地配图缺失或重复等问题', 'success');
    else setIssues(result.issues);
  });
  const saveFigures = async (content: string) => {
    if (!selected || locked || operationRef.current) throw new Error('当前小节暂时不可保存');
    operationRef.current = true;
    setPending('保存配图');
    try {
      const result = await bridge().saveChapterContent({ projectId, nodeId: selected.item.id, content, expectedContent: sectionContent });
      onStateChange(result);
      showToast('配图已保存到本节', 'success');
    } finally { operationRef.current = false; setPending(''); }
  };
  const beginEdit = () => {
    editBase.current = sectionContent;
    setDraft(sectionContent);
    setEditing(true);
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLTextAreaElement>('.feasibility-content-reading textarea')?.focus());
  };
  const mermaidCount = useMemo(() => countMermaid(state.outlineData?.outline || []), [state.outlineData]);

  const activeTask = taskSnapshot || (humanWritingRunning || (state.humanWritingTask?.updated_at || '') > (state.contentTask?.updated_at || '') ? state.humanWritingTask : state.contentTask);
  const summary = activeTask?.stats as {reviewFailed?: number; failed?: number; images?: Record<string, {success?: number; failed?: number}>} | undefined;
  const results = Object.values(summary?.images || {});
  const failedFigures = results.reduce((sum, item) => sum + (item.failed || 0), 0);
  const drawn = results.reduce((sum, item) => sum + (item.success || 0), 0);
  const sectionStatus = (item?: OutlineItem) => {
    if (item && item.id === reviewingNodeId) return { label: '审校中', tone: 'accent' };
    const status = item && state.contentSections[item.id]?.status;
    if (status === 'error') return { label: '失败', detail: item?.content?.trim() ? '生成失败，已有正文保留' : '生成失败', tone: 'danger' };
    if (status === 'running') return { label: '生成中', tone: 'accent' };
    return item?.content?.trim() ? { label: '已保存', detail: '已保存正文', tone: 'success' } : { label: '待生成', tone: 'neutral' };
  };
  const selectedStatus = sectionStatus(selected?.item);
  return <div className="feasibility-content-design feasibility-analysis-panel" ref={rootRef}
    onKeyDown={event => {
      if (editing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !event.nativeEvent.isComposing) {
        event.preventDefault(); void save();
      }
    }}>
    <div className="feasibility-content-actions">
      <div className="fr-content-totals">
        <progress value={completed} max={leaves.length || 1} aria-label="已写小节" />
        <strong className="yb-figure" data-tone={completed > 0 && completed === leaves.length ? 'success' : 'accent'}>{completed} / {leaves.length} 节</strong>
        {pictureCount + mermaidCount > 0 && <span><b className="yb-figure">{pictureCount + mermaidCount}</b> 张图</span>}
        {failedIds.length > 0 && <button type="button" onClick={() => void selectSection(failedIds[0], true)}>{failedIds.length} 节失败</button>}
      </div>
      <div>
        <button className="secondary-action" type="button" disabled={!completed || editing}
          onClick={() => { rememberDialogTrigger(); setPreviewOpen(true); }}><FileTextIcon />整篇预览</button>
        <ReportActionMenu label="全文操作" disabled={editing || Boolean(pending)} actions={[
          { label: '检查配图', disabled: locked || !pictureCount, onSelect: () => void checkFigures() },
          { label: '审校全文', disabled: locked || !completed, onSelect: () => void humanize() },
          { label: '重试失败小节', disabled: locked || !failedIds.length, onSelect: () => void start({ sectionIds: failedIds }) },
          { label: '重新生成全部', danger: true, disabled: locked || !completed, onSelect: () => void regenerateAll() },
        ]}/>
        {contentRunning ? <button type="button" className="primary-action" disabled={Boolean(pending) || state.contentTask?.status === 'pausing'}
          onClick={() => void pause()}>{state.contentTask?.status === 'pausing' ? '暂停中…' : '暂停生成'}</button>
          : <button type="button" className={hasContentTargets ? 'primary-action' : 'secondary-action'}
            disabled={locked || editing || !leaves.length || !state.keyParametersMarkdown.trim()}
            title="选择自动配图和审校方式，保存配置或开始生成" onClick={() => void openGenerationDialog()}>
            <GearIcon />{pending === '读取生成配置' ? '读取配置中…' : hasContentTargets ? startLabel : '生成配置'}
          </button>}
      </div>
    </div>
    {operationError && <div className="feasibility-operation-error" role="alert">{operationError}</div>}
    {!editing && activeTask && (activeTask.status === 'success' ? <details className="feasibility-content-completed"><summary className="yb-figure" data-tone={summary?.failed || failedFigures || summary?.reviewFailed ? 'warning' : 'success'}>{activeTask.type === 'feasibility-human-writing' ? '上次审校' : '上次生成'}{summary?.failed ? ` · ${summary.failed} 节未完成` : '已完成'}
        {drawn > 0 && ` · 配图 ${drawn} 张`}{failedFigures > 0 && ` · ${failedFigures} 次绘图失败`}
        {Boolean(summary?.reviewFailed) && ` · ${summary?.reviewFailed} 节审校失败`} · 查看过程</summary><ol>{(activeTask.logs || []).slice(-12).map((log, index) => <li key={index}>{log}</li>)}</ol></details> : <AnalysisTaskFeedback task={activeTask} hasResult={Boolean(completed)} subject={activeTask.type === 'feasibility-human-writing' ? '正文审校' : '正文生成'} />)}
    <div className="feasibility-content-pane-toggle"><button type="button" className="secondary-action" aria-expanded={navOpen} onClick={() => setNavOpen(value => !value)}>{navOpen ? '阅读本节' : '章节目录'}</button><span>{selected?.item.title}</span></div>
    <section className={`feasibility-content-columns${navOpen ? ' show-nav' : ''}`}>
      <aside className="feasibility-content-nav">
        <header>
          <strong>章节目录</strong>
          {nextPending && <button type="button" disabled={Boolean(pending)} title={`跳到${nextPending.item.title}`}
            onClick={() => void selectSection(nextPending.item.id, true)}>定位待写</button>}
        </header>
        <input type="search" aria-label="搜索正文章节" placeholder="搜索名称或编号"
          value={query} onChange={event => setQuery(event.target.value)} />
        <div>
          <FeasibilityOutlineNavigator items={state.outlineData?.outline || []} selectedId={selected?.item.id || ''}
            query={query} expanded={expanded} onExpand={setExpanded} onSelect={id => void selectSection(id)} leafOnly
            statusForItem={sectionStatus} />
        </div>
      </aside>
      <div className="feasibility-content-reading"><div key={selected?.item.id + '-heading'} className="feasibility-content-context"><strong data-content-heading tabIndex={-1}>{selectedNumber && <span className="feasibility-content-section-number">{selectedNumber}</span>}{selected?.item.title || '尚无可生成小节'}</strong>{state.contentSections[selected?.item.id || '']?.error && <details><summary>失败原因</summary><p role="alert">{state.contentSections[selected?.item.id || '']?.error}</p></details>}{selected && <details><summary>写作说明</summary><p>{selected.item.description || '未设置写作说明。'}</p></details>}</div>
      <FeasibilityMarkdownWorkspace key={selected?.item.id} title="本节正文" content={editing ? draft : sectionContent}
        editing={editing} disabled={locked} status={pending || (editing ? dirty ? '未保存修改' : '编辑中' : selectedStatus.detail || selectedStatus.label)}
        statusTone={pending ? 'accent' : editing ? dirty ? 'warning' : 'accent' : selectedStatus.tone}
        note={editing ? 'Ctrl / ⌘ + S 保存' : `${sectionChars.toLocaleString()} 字 · ${sectionFigures.length + countMermaid(selected ? [selected.item] : [])} 张图`}
        onChange={setDraft} empty={<div className="feasibility-pane-empty">
          <strong>{selected ? '本节尚未撰写' : '暂无可写小节'}</strong>
          <p>{selected ? '可直接编辑，或根据目录和关键参数生成本节。' : '请返回报告目录添加小节。'}</p>
          {selected && <button type="button" className="primary-action" disabled={locked} onClick={() => void regenerateCurrent()}>生成本节</button>}
        </div>}
        actions={selected ? editing ? <>
          <button type="button" className="secondary-action" disabled={locked} onClick={() => void cancelEditing()}>取消编辑</button>
          <button type="button" className="primary-action" disabled={locked || !dirty} onClick={() => void save()}>
            <CheckCircledIcon />{pending === '保存正文' ? '保存中…' : '保存本节'}
          </button></> : <>
          <button data-content-edit type="button" className="secondary-action" disabled={locked} onClick={beginEdit}><Pencil2Icon />编辑本节</button>
          <Suspense fallback={<button className="secondary-action" disabled>加载绘图…</button>}>
            <FigureTools projectId={projectId} nodeId={selected.item.id} chapterTitle={selected.item.title}
              figureAction={figureAction} content={sectionContent} save={saveFigures} disabled={locked} defaults={state.contentGenerationOptions}/>
          </Suspense>
          {sectionContent.trim() && <ReportActionMenu label="更多" disabled={locked} actions={[
            { label: 'Word 预览', onSelect: () => { rememberDialogTrigger(); setWordPreviewOpen(true); } },
            { label: '审校本节', onSelect: () => void humanize([selected.item.id]) },
            { label: '重新生成本节', danger: true, onSelect: () => void regenerateCurrent() },
          ]}/>}
        </> : null} />
      </div>
    </section>
    <ReportGenerationDialog open={generationDialogOpen} onClose={() => setGenerationDialogOpen(false)}
      pending={pending} error={operationError} options={draftGenerationOptions} onChange={setDraftGenerationOptions}
      total={leaves.length} targetCount={targetCount} startLabel={startLabel} imageModelStatus={imageModelStatus}
      diagramAvailable={technicalDiagramAvailable} onSave={() => void saveGenerationOptions()} onStart={() => void startConfiguredGeneration()} />
    <AppDialog open={Boolean(issues?.length)} onOpenChange={() => setIssues(undefined)} title="需要核对的配图"
      description="选择问题可前往对应小节，请在配图管理中核对或重绘。" cardClassName="fr-figure-audit">
      {issues?.map((issue, i) => <button key={i} type="button" className="secondary-action"
        onClick={() => { setIssues(undefined); void selectSection(issue.nodeId, true); }}>
        <strong>{issue.title} · 第 {issue.index + 1} 张</strong>
        <span>{issue.reason}</span>
      </button>)}
    </AppDialog>
    <Dialog.Root open={previewOpen} onOpenChange={setPreviewOpen}><Dialog.Portal><Dialog.Overlay className="detail-help-modal" /><Dialog.Content onCloseAutoFocus={restoreDialogFocus} className="detail-help-card feasibility-full-preview"><header className="detail-help-head"><div><Dialog.Title>可行性研究报告整篇预览</Dialog.Title><Dialog.Description>{completed}/{leaves.length} 小节已完成，包含 {pictureCount + mermaidCount} 张配图。</Dialog.Description></div><Dialog.Close type="button" className="detail-help-close" aria-label="关闭整篇预览">×</Dialog.Close></header><div className="feasibility-full-preview-body markdown-viewer"><MarkdownPreview>{fullMarkdown}</MarkdownPreview></div></Dialog.Content></Dialog.Portal></Dialog.Root>
    <Dialog.Root open={wordPreviewOpen} onOpenChange={setWordPreviewOpen}><Dialog.Portal><Dialog.Overlay className="content-word-overlay" /><Dialog.Content onCloseAutoFocus={restoreDialogFocus} className="content-word-dialog"><div className="content-word-dialog-head"><div><Dialog.Title>{selected?.item.title || 'Word 预览'}</Dialog.Title><Dialog.Description>按本地基础排版预览当前小节；最终文件以实际导出排版为准。</Dialog.Description></div><Dialog.Close type="button" className="secondary-action">关闭</Dialog.Close></div>{wordPreviewOpen && selected ? <Suspense fallback={<div className="content-word-status">正在加载预览组件…</div>}><ContentWordPreview projectId={projectId} sectionId={selected.item.id} title={selected.item.title} content={selected.item.content || ''} projectName={state.projectInfo.projectName || state.projectName} documentProfile="feasibility-report" /></Suspense> : null}</Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}
