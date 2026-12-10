import ModernTechnicalWorkflow, { type WorkflowAction, type WorkflowStepStatus } from '../components/ModernTechnicalWorkflow';
import ClassicExpansionWorkflow from '../components/ClassicExpansionWorkflow';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import ExpansionSettings from '../components/ExpansionSettings';
import type { ContentGenerationOptions } from '../types';
import './modernExpand.css';
import ExpansionDirectoryWorkspace from '../components/ExpansionDirectoryWorkspace';
import ExpansionChapterTree from '../components/ExpansionChapterTree';
import ExpansionOriginalPreview from '../components/ExpansionOriginalPreview';
import WordPreviewDialog, { WordPreviewViewport } from '../components/WordPreviewDialog';
import ExpansionWordExportProgress, { type ExpansionExportProgress } from '../components/ExpansionWordExportProgress';
import { isCurrentWordExportEvent, lastWordExportPercent, requireWordExportSuccess } from '../../../shared/utils/wordExportFeedback';
import type { PlanExpansionPreview, PlanExpansionChapterInput } from '../../../shared/types/contracts/technicalPlan';
import type { OutlineItem } from '../../../shared/types/outline';
import ExpansionKnowledgeDialog from '../components/ExpansionKnowledgeDialog';
import BidAnalysisPage from './BidAnalysisPage';
import GlobalFactsPage from './GlobalFactsPage';
import BidWordExportDialog from '../../export-format/components/BidWordExportDialog';
import type { BidExportTemplateRecord, BidWordExportMode } from '../../../shared/types/exportFormat';
import type { TechnicalPlanStep } from '../types';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useTechnicalPlanWorkflow } from '../hooks/useTechnicalPlanWorkflow';
import useExpansionOriginalPreview from '../hooks/useExpansionOriginalPreview';
import { expansionChapterLabels } from '../../../shared/utils/expansionChapterLabels.mjs';
import { canContinuePlanExpansionAnalysis } from '../services/bidAnalysisWorkflow';
import { MarkdownRenderer, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, ToolbarDocumentIcon, useAppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import './planExpansion.css';

interface Props { projectId?: string; projectName?: string; onBack: () => void; }
const marker = 'format-preserving-docx-v1:';
const emptyChapters: OutlineItem[] = [];
const emptySections: PlanExpansionPreview['sections'] = [];
const initialExpansionOptions: ContentGenerationOptions = {
  minimumWords: 0, tableRequirement: 'moderate', contentConcurrency: 3,
  useMermaidImages: true, useHtmlImages: false, maxHtmlImages: 1,
  useTechnicalDiagrams: false, useAiImages: false, maxAiImages: 1, enableConsistencyAudit: true,
};
export default function PlanExpansionPage({ projectId, projectName, onBack }: Props) {
  const { state, setState, hydrated } = useTechnicalPlanWorkflow('existing-plan-expansion', projectId);
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const modern = getStoredUiAppearance() === 'modern';
  const stages: Array<{id:TechnicalPlanStep;label:string}> = [{id:'document-analysis',label:'技术要求导入'},{id:'bid-analysis',label:'技术要求解析'},{id:'outline-generation',label:'目录识别与补充'},{id:'global-facts',label:'事实大纲（可选）'},{id:'content-edit',label:'已有章节'},{id:'expand',label:'选择章节扩写'}];
  const [stage,setStage] = useState<TechnicalPlanStep>('document-analysis');
  const [settings,setSettings] = useState(initialExpansionOptions);
  const [availability,setAvailability] = useState({technicalDiagram:false,imageModel:false});
  const [previewOpen,setPreviewOpen] = useState(false);
  const [factsDirty,setFactsDirty] = useState(false);
  const [knowledgeOpen,setKnowledgeOpen] = useState(false);
  const [exportOpen,setExportOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExpansionExportProgress>();
  const [tenderText,setTenderText] = useState('');
  const [sectionOptions,setSectionOptions] = useState<Record<string,{words:number;direction:string}>>({});
  const [directory, setDirectory] = useState<{ source: string; sections: PlanExpansionPreview['sections'] }>();
  const [action, setAction] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [requirement, setRequirement] = useState('');
  const payload = { workflowKind: 'existing-plan-expansion' as const, projectId };
  const task = state.contentGenerationTask;
  const running = ['running', 'pausing', 'stopping'].includes(task?.status || '');
  const activeTaskChapters = task?.status === 'running' ? task.stats?.content?.expansion_active_item_ids : undefined;
  const workingIds = useMemo(() => new Set(activeTaskChapters), [activeTaskChapters]);
  const originalMarker = state.outlineData?.project_overview || '';
  const locked = originalMarker.startsWith(marker);
  const chapters = state.outlineData?.outline || emptyChapters;
  const active = chapters.find(item => item.id === activeId) || chapters[0];
  // Commit the directory selection before rendering a large chapter body.
  const readingActive = useDeferredValue(active);
  const sourceText = readingActive?.expansionLevel ? undefined : locked ? readingActive?.description : readingActive?.content || readingActive?.description;
  const sourceKey = JSON.stringify([projectId, state.originalPlanFile?.sourcePath, originalMarker]);
  const directoryVisible = stage === 'outline-generation' || stage === 'content-edit' || stage === 'expand';
  const readingVisible = stage === 'content-edit' || previewOpen;
  const { preview: currentPreview, loading: previewLoading, retry: retryPreview } = useExpansionOriginalPreview(
    sourceKey, projectId, readingActive?.id, locked && readingVisible && !readingActive?.expansionLevel,
  );
  const needsDirectory = locked && directoryVisible && directory?.source !== sourceKey;
  const sourceSections = directory?.source === sourceKey ? directory.sections : emptySections;
  const sections = useMemo(() => expansionChapterLabels(chapters, sourceSections), [chapters, sourceSections]);
  const sourceBlocks = currentPreview?.blocks;
  const previewError = currentPreview?.error;
  const saveExpansionChapter = window.yibiao?.technicalPlan.savePlanExpansionChapter;
  const backendReady = typeof window.yibiao?.technicalPlan.preparePlanExpansion === 'function';
  const otherRunning = [state.bidAnalysisTask, state.bidSectionExtractionTask, state.outlineGenerationTask, state.globalFactsTask]
    .some(item => ['running', 'pausing', 'stopping'].includes(item?.status || ''));
  const blocked = Boolean(action) || running || otherRunning || !hydrated || !backendReady;
  const analysisReady = canContinuePlanExpansionAnalysis(state.bidAnalysisTasks, state.bidAnalysisTask?.status);
  const blockedStageReason = (next: TechnicalPlanStep) => {
    if (next === 'document-analysis') return '';
    if (!hydrated) return '正在读取项目。';
    if (!state.tenderFile) return '请先导入技术要求或招标文件。';
    if (next === 'bid-analysis') return '';
    if (!analysisReady) return '请先完成全部 5 项技术要求解析。';
    return next === 'outline-generation' || chapters.length ? '' : '请先导入 DOCX 原稿并提取目录。';
  };
  const canEnter = (next: TechnicalPlanStep) => !blockedStageReason(next);
  useEffect(() => {
    const api = window.yibiao?.technicalPlan.readPlanExpansionPreview;
    if (!needsDirectory || !api) return;
    let cancelled = false;
    void api({ workflowKind: 'existing-plan-expansion', projectId }).then(result => {
      if (!cancelled) setDirectory({ source: sourceKey, sections: result.sections });
    }).catch(error => console.warn('读取扩写目录失败', error));
    return () => { cancelled = true; };
  }, [needsDirectory, projectId, sourceKey]);

  const reload = async () => {
    const saved = await window.yibiao?.technicalPlan.loadState(payload);
    if (saved) setState(saved);
  };
  useEffect(() => {
    if (!hydrated) return;
    const savedStage = state.step === 'generation-settings' ? 'document-analysis' : state.step;
    const initialStage = canEnter(savedStage) ? savedStage
      : canEnter('outline-generation') ? 'outline-generation'
        : canEnter('bid-analysis') ? 'bid-analysis' : 'document-analysis';
    setStage(initialStage);
    setRequirement(state.contentGenerationRuntime?.requirement || '');
    setSectionOptions(state.contentGenerationRuntime?.sectionOptions || {});
    if (state.contentGenerationOptions) setSettings(state.contentGenerationOptions);
    setSelected(state.contentGenerationRuntime?.expand_target_item_ids || []);
  }, [hydrated]);
  const tenderHash = state.tenderFile?.contentHash;
  useEffect(() => {
    if (!hydrated || stage !== 'document-analysis' || tenderHash === undefined) return;
    let cancelled = false;
    void window.yibiao?.technicalPlan.readTenderMarkdown({ workflowKind: 'existing-plan-expansion', projectId }).then(markdown => {
      if (!cancelled) setTenderText(markdown);
    }).catch(error => console.warn('读取扩写技术要求失败', error));
    return () => { cancelled = true; };
  }, [hydrated, stage, projectId, tenderHash]);
  useEffect(() => {
    if (!hydrated || !window.yibiao) return;
    const { tasks } = window.yibiao;
    const unsubscribe = tasks.onTaskEvent<typeof state>(event => {
      const patch = event.technicalPlanPatch || event.technicalPlan;
      const taskScope = event.task as { workflow_kind?: string; project_id?: string };
      if (!patch || (patch.workflowKind || taskScope?.workflow_kind) !== 'existing-plan-expansion'
        || (patch.projectId || taskScope?.project_id || 'default') !== (projectId || 'default')) return;
      setState(previous => {
        const next = { ...previous, ...patch };
        const section = event.contentSection;
        if (section && next.outlineData && !Object.hasOwn(patch, 'outlineData')) {
          next.outlineData = { ...next.outlineData, outline: next.outlineData.outline.map(item => (
            item.id === section.id ? { ...item, content: section.content } : item
          )) };
          next.contentGenerationSections = { ...next.contentGenerationSections, [section.id]: section };
        }
        return next;
      });
    });
    void tasks.getActiveTasks().catch(error => console.warn('获取方案扩写后台任务状态失败', error));
    return unsubscribe;
  }, [hydrated, projectId, setState]);
  useEffect(()=>{void window.yibiao?.config.load().then(config=>setAvailability({technicalDiagram:Boolean(config.skill_settings?.skills?.['technical-diagram']?.enabled),imageModel:config.image_model?.status==='available'})).catch(()=>{});},[]);
  const allowLeave = async () => !factsDirty || await confirm({title:'事实大纲尚未保存',description:'离开后会丢弃当前事实大纲的编辑，请先保存或确认离开。',confirmLabel:'放弃编辑并离开'});
  const go = async (next: TechnicalPlanStep) => {
    if (next === stage || !canEnter(next) || !await allowLeave()) return;
    setFactsDirty(false);
    setStage(next);
    void window.yibiao?.technicalPlan.updateStep({ ...payload, step: next, returnState: false })
      .catch(error => console.warn('保存方案扩写步骤失败', error));
  };
  const perform = async (name: string, callback: () => Promise<void>) => {
    if (action) return;
    setAction(name);
    try { await callback(); } catch (error) { showToast(error instanceof Error ? error.message : '操作失败', 'error'); }
    finally { setAction(''); }
  };
  const reset = () => perform('reset', async () => {
    if (!await confirm({
      title: '重置方案扩写',
      description: '将清空当前项目的导入记录、技术要求解析、扩写目录、事实大纲、参考资料选择和扩写结果，原文件及已导出的文档仍保留。此操作无法撤销。',
      confirmLabel: '确认重置',
      danger: true,
    })) return;
    const result = await window.yibiao?.technicalPlan.clear(payload);
    if (!result?.success) throw new Error(result?.message || '重置方案扩写失败');
    setState(result.state);
    setStage('document-analysis');
    setTenderText('');
    setActiveId('');
    setSelected([]);
    setSettings(initialExpansionOptions);
    setSectionOptions({});
    setRequirement('');
    setFactsDirty(false);
    showToast('方案扩写已重置', 'success');
  });
  const importOriginal = () => perform('import', async () => {
    const reason = blockedStageReason('outline-generation');
    if (reason) throw new Error(reason);
    if (state.originalPlanFile && !await confirm({ title: '更换原方案？', description: '更换后会清空本项目的扩写结果。已有原文件不会被覆盖。', confirmLabel: '更换原方案' })) return;
    const api = window.yibiao?.technicalPlan;
    if (!api) throw new Error('请在桌面客户端中导入');
    const result = await api.importOriginalPlanDocument(payload);
    if (!result.success) { if (result.message) showToast(result.message, 'info'); return; }
    const prepared = await api.preparePlanExpansion(payload);
    setState(prepared); go('outline-generation'); setSelected([]); setActiveId(''); setRequirement('');
    showToast('原稿已导入，章节与格式已锁定', 'success');
  });
  const start = (resume = false) => perform('start', async () => {
    if (!state.tenderFile) throw new Error('请先导入技术要求或招标文件');
    if (!locked) throw new Error('请导入 DOCX 原方案并提取原稿目录');
    if (!resume && !selected.length) throw new Error('请先选择需要扩写的章节');
    await window.yibiao?.tasks.startContentGeneration({ ...payload, expandOnly: true, resume, targetItemIds: selected, requirement, generationOptions:settings, sectionOptions });
    await reload();
  });
  const requestExport = async () => {
    if (blocked || !chapters.length) return;
    const hasExpansion = (items: typeof chapters): boolean => items.some(item =>
      Boolean(item.content?.trim()) || Boolean(item.children?.length && hasExpansion(item.children)));
    if (!hasExpansion(chapters) && !await confirm({
      title: '尚未扩写章节',
      description: '检测到尚未扩写任何章节，是否继续导出当前方案？',
      confirmLabel: '继续导出',
      cancelLabel: '返回扩写',
    })) return;
    setExportOpen(true);
  };
  const exportPlanWord = (mode: BidWordExportMode, template?: BidExportTemplateRecord) => perform('export', async () => {
    const api = window.yibiao?.export;
    if (!api) throw new Error('请在桌面客户端中导出 Word。');
    const original = mode === 'original-template';
    const withLegacyContent = (items: typeof chapters): typeof chapters => items.map((item) => ({
      ...item,
      content: item.content || item.description,
      children: item.children ? withLegacyContent(item.children) : undefined,
    }));

    const requestId = crypto.randomUUID();
    setExportProgress({ status: 'running', percent: 0, message: '请选择 Word 文件的保存位置。' });
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = api.onWordExportProgress(event => {
        if (!isCurrentWordExportEvent(event, requestId) || event.phase !== 'running') return;
        setExportProgress(previous => previous?.status === 'running' ? {
          ...previous,
          percent: Math.max(previous.percent, Math.min(99, lastWordExportPercent(event.progress))),
          message: event.message,
        } : previous);
      });
      const result = await api.exportWord({
        ...payload,
        requestId,
        documentScope: 'bid',
        exportMode: mode,
        preserveOriginalFormat: original,
        exportFormat: template?.config,
        templateId: template?.templateId,
        project_name: projectName || (original ? '方案扩写' : '技术方案扩写'),
        originalSourceMarker: locked ? state.outlineData?.project_overview : undefined,
        originalTemplatePath: locked ? state.originalPlanFile?.sourcePath : undefined,
        outline: locked ? chapters : withLegacyContent(chapters),
      });
      if (result?.canceled) {
        setExportProgress(undefined);
        return;
      }
      requireWordExportSuccess(result);
      setExportProgress({
        status: 'success', percent: 100, message: result.message || '已生成 Word 文件。',
        filePath: result.filePath || result.path, warnings: result.warnings,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出 Word 失败，请重试。';
      setExportProgress(previous => ({ status: 'error', percent: previous?.percent ?? 0, message }));
    } finally {
      unsubscribe?.();
    }
  });
  const stageIndex=stages.findIndex(item=>item.id===stage);
  const nextStage=stages[Math.min(stages.length-1,stageIndex+1)];
  const nextHint = blockedStageReason(nextStage.id);
  const openPreview = useCallback((id: string) => {
    setActiveId(id);
    retryPreview();
    setPreviewOpen(true);
  }, [retryPreview]);
  const selectedWords = useMemo(() => {
    const selectedIds = new Set(selected);
    return chapters.reduce((total, item) => selectedIds.has(item.id)
      ? total + (item.expansionLevel ? 0 : (item.description || '').replace(/\s/g, '').length) + (item.content || '').replace(/\s/g, '').length
      : total, 0);
  }, [chapters, selected]);
  const includesNewChapter = chapters.some(item => item.expansionLevel && selected.includes(item.id));
  const secondaryButton = modern ? undefined : 'secondary-action';
  const taskActions = running ? <>
    <button type="button" className={secondaryButton} disabled={Boolean(action) || task?.status !== 'running'}
      onClick={() => void perform('pause', async () => { await window.yibiao?.tasks.pauseContentGeneration(payload); await reload(); })}>暂停扩写</button>
    <button type="button" className={modern ? 'is-danger' : 'danger-action'} disabled={Boolean(action) || task?.status === 'stopping'}
      onClick={() => void perform('stop', async () => { await window.yibiao?.tasks.stopContentGeneration(payload); await reload(); })}>停止扩写</button>
  </> : <>
    {['paused', 'error'].includes(task?.status || '') && <button type="button" className={secondaryButton} disabled={blocked} onClick={() => void start(true)}>继续未完成章节</button>}
    <button type="button" className={modern ? 'is-primary' : 'primary-action'} disabled={blocked || !selected.length} onClick={() => void start()}>{includesNewChapter ? '生成所选章节' : '开始扩写'}</button>
  </>;
  const taskProgress = task && <section className={modern ? 'modern-expand-progress expansion-task-strip' : 'classic-expansion-progress'} aria-label="扩写任务状态">
    <span>{task.status === 'success' ? '已完成' : running ? '扩写中' : task.status === 'error' ? '扩写失败' : '已暂停'}</span>
    <p role={task.status === 'error' ? 'alert' : 'status'}>{task.error || task.logs?.at(-1)}</p>
    {running && <div className="expansion-progress-meter" data-waiting={task.progress === 0 || undefined}>
      <TaskProgressSummary
        label={task.stats?.content?.phase === 'illustrating' ? '图示补充' : task.stats?.content?.phase === 'auditing' ? '一致性检查' : '扩写正文'}
        detail={task.stats?.content?.expansion_total ? `已完成 ${task.stats.content.expansion_completed || 0} / ${task.stats.content.expansion_total} 章` : undefined}
        percent={task.progress || 0} status="active" />
    </div>}
    {task.status === 'success' && <button type="button" className={secondaryButton} onClick={() => void go('content-edit')}>查看最新正文</button>}
  </section>;
  const selectionActions = <>
    <button type="button" className={secondaryButton} disabled={blocked} onClick={() => setSelected(chapters.map(item => item.id))}>{modern ? '全部选择' : '全选'}</button>
    <button type="button" className={secondaryButton} disabled={blocked || !selected.length} onClick={() => setSelected([])}>{modern ? '清空选择' : '清空'}</button>
  </>;
  const chapterSelection = <ExpansionChapterTree chapters={chapters} sections={sections} activeId={active?.id} workingIds={workingIds}
    selected={selected} disabled={blocked} selecting onActive={openPreview} onSelect={setSelected} />;
  const fields = <>
    <ExpansionSettings options={settings} onChange={setSettings} disabled={blocked} selectedCount={selected.length}
      technicalDiagramAvailable={availability.technicalDiagram} imageModelAvailable={availability.imageModel} />
    <div className="modern-expand-setting-group expansion-direction">
      <h4>扩写方向（可选）</h4>
      <textarea aria-label="扩写方向" rows={3} maxLength={4000} value={requirement} disabled={blocked}
        onChange={event => setRequirement(event.target.value)} placeholder="补充实施步骤、风险应对、验收方法等。未知信息可略过。" />
    </div>
  </>;
  const expandedContent = readingActive?.content;
  const previewTitle = sections.find(section => section.id === readingActive?.id)?.title || readingActive?.title || 'Word 预览';
  const reading = useMemo(() => readingVisible && readingActive && <article className="content-word-page">
    <h1>{previewTitle}</h1>
    <div className="expansion-reading-body">
      {previewLoading ? <p role="status">正在读取原稿内容…</p>
        : sourceBlocks?.length ? <ExpansionOriginalPreview blocks={sourceBlocks} />
          : locked && sourceText ? <p className="expansion-original-text">{sourceText}</p>
            : !expandedContent && !sourceText
              ? <p>{readingActive.expansionLevel ? '该章节待生成。可在第六步选中该章节生成正文。' : '本节没有独立正文，可选择子章节查看。'}</p>
              : null}
      {previewError && <p role="alert">{previewError}</p>}
      {locked ? expandedContent && <MarkdownRenderer>{expandedContent}</MarkdownRenderer>
        : sourceText && <MarkdownRenderer>{sourceText}</MarkdownRenderer>}
    </div>
  </article>, [readingVisible, readingActive, previewTitle, previewLoading, sourceBlocks, sourceText, expandedContent, previewError, locked]);
  const resetAction: WorkflowAction = {
    id: 'reset', label: '重置', variant: 'danger', disabled: blocked,
    tooltip: '清空当前项目的方案扩写流程', onClick: () => void reset(),
  };
  const projectActions: WorkflowAction[] = [
    { id: 'knowledge', label: `参考知识库（${state.referenceKnowledgeDocumentIds.length}）`, disabled: blocked, onClick: () => setKnowledgeOpen(true) },
    { id: 'original', label: state.originalPlanFile ? '更换 DOCX 原稿' : '导入 DOCX 原稿', disabled: blocked || !canEnter('outline-generation'), tooltip: blockedStageReason('outline-generation') || undefined, onClick: () => void importOriginal() },
  ];
  const navigationActions: WorkflowAction[] = [
    { id: 'previous-step', label: '上一步', icon: modern ? undefined : <ToolbarArrowLeftIcon />, disabled: stageIndex <= 0, onClick: () => void go(stages[Math.max(0, stageIndex - 1)].id) },
    stage === 'expand'
      ? { id: 'export-word', label: '导出方案', icon: <ToolbarDocumentIcon />, variant: 'primary', disabled: blocked || !chapters.length, onClick: () => void requestExport() }
      : { id: 'next-step', label: modern ? `下一步：${nextStage.label}` : '下一步', icon: modern ? undefined : <ToolbarArrowRightIcon />, variant: 'primary', disabled: Boolean(nextHint), tooltip: nextHint || nextStage.label, onClick: () => void go(nextStage.id) },
  ];
  const steps = stages.map(item => {
    const done = item.id === 'global-facts' ||
      item.id === 'document-analysis' && state.tenderFile ||
      item.id === 'bid-analysis' && analysisReady ||
      item.id === 'outline-generation' && locked;
    const status: WorkflowStepStatus = done ? 'success' : 'pending';
    return { ...item, available: canEnter(item.id), status };
  });
  const returnToProjects = () => void allowLeave().then(allowed => { if (allowed) onBack(); });
  const changeStage = (next: TechnicalPlanStep) => void go(next);

  const page = (
    <div className={`plan-expansion-page${modern ? '' : ' is-classic'}`}>
      <ExpansionKnowledgeDialog open={knowledgeOpen} onOpenChange={setKnowledgeOpen} selectedIds={state.referenceKnowledgeDocumentIds} onSave={async referenceKnowledgeDocumentIds=>{const saved=await window.yibiao?.technicalPlan.saveOutlineConfig({...payload,outlineMode:state.outlineMode,referenceKnowledgeDocumentIds});if(saved)setState(saved);showToast('参考资料已保存','success');}}/>
      <BidWordExportDialog open={exportOpen} onOpenChange={setExportOpen} allowOriginal={locked} originalAvailable={locked} preferredMode={locked?'original-template':'basic'} disabled={blocked} onOriginal={() => exportPlanWord('original-template')} onConfirm={exportPlanWord} description="原方案格式保留原稿图表和样式；模板及技能导出重新排版正文。"/>
      {exportProgress && <ExpansionWordExportProgress progress={exportProgress} onClose={() => setExportProgress(undefined)} />}

      {stage==='document-analysis'?<section className="plan-expansion-import-panel"><h2>导入技术要求</h2><p>导入技术要求或招标文件，为已有技术方案提供扩写依据。</p><button type="button" className="primary-action" disabled={blocked} onClick={()=>void perform('tender',async()=>{const result=await window.yibiao?.technicalPlan.importTenderDocument(payload);if(result?.success){if(result.state)setState(result.state);else await reload();}})}>{state.tenderFile?'更换技术要求文件':'导入技术要求文件'}</button><p>{state.tenderFile?.fileName}</p><div className="plan-expansion-source-preview"><MarkdownRenderer>{tenderText||'尚未导入技术要求。'}</MarkdownRenderer></div></section>
      :stage==='bid-analysis'?<BidAnalysisPage projectId={projectId} workflowKind="existing-plan-expansion" generationScope="technical" hasTenderFile={Boolean(state.tenderFile)} mode="key" tasks={state.bidAnalysisTasks} task={state.bidAnalysisTask} progress={state.bidAnalysisProgress} onModeChange={()=>{}} onTasksChange={updater=>setState(prev=>({...prev,bidAnalysisTasks:updater(prev.bidAnalysisTasks)}))} onProgressChange={progress=>setState(prev=>({...prev,bidAnalysisProgress:progress}))} onRequiredResultChange={(projectOverview,techRequirements)=>setState(prev=>({...prev,projectOverview,techRequirements}))}/>
      :stage==='global-facts'?<GlobalFactsPage projectId={projectId} workflowKind="existing-plan-expansion" outlineData={state.outlineData} globalFacts={state.globalFacts} task={state.globalFactsTask} missingFactPolicy="placeholder" onDraftDirtyChange={setFactsDirty} onGlobalFactsSaved={async globalFacts=>{const saved=await window.yibiao?.technicalPlan.saveGlobalFacts({...payload,globalFacts});if(saved)setState(saved);}}/>
      :!hydrated?<p>正在读取项目…</p>:!state.originalPlanFile?<div className="plan-expansion-empty"><h2>导入已有技术方案</h2><p>从 DOCX 原稿自动提取目录、正文、表格与图片。</p><button className="primary-action" disabled={blocked} onClick={()=>void importOriginal()}>选择原方案</button></div>
      :stage==='outline-generation' ? <ExpansionDirectoryWorkspace
        chapters={chapters} sections={sections} active={active} onSelect={setActiveId}
        disabled={blocked || task?.status === 'paused' || !locked || !sections.length || !saveExpansionChapter}
        onSave={async (input: PlanExpansionChapterInput) => {
          if (!saveExpansionChapter) throw new Error('请重新启动客户端后保存目录。');
          const result = await saveExpansionChapter({ ...payload, ...input });
          setState(result.state);
          setActiveId(result.id);
        }} />
      :stage==='expand' ? (modern ? <section className="modern-expand-page expansion-editor">
        <header className="modern-expand-header"><div><h2>扩写改写</h2><p>选择章节，为新增目录生成正文，或扩写原稿章节。</p></div><div className="modern-expand-controls">{taskActions}</div></header>
        {taskProgress}
        <div className="modern-expand-workspace">
          <section className="modern-expand-choices">
            <div className="modern-expand-panel-head expansion-selection-head">
              <div className="expansion-selection-summary"><h3>选择小节</h3>
                <span className="expansion-selection-count">已选 <strong>{selected.length}</strong><span>/ {chapters.length}</span></span>
              </div>
              <div className="modern-expand-select-tools">{selectionActions}</div>
            </div>
            <div className="modern-expand-list">{chapterSelection}</div>
            <div className="modern-expand-selection-footer"><span>所选正文</span><strong>{selectedWords.toLocaleString('zh-CN')} 字</strong></div>
          </section>
          <section className="modern-expand-settings">
            <div className="modern-expand-panel-head"><div><h3>扩写参数</h3><p>按目标控制篇幅，按内容需要添加图示。</p></div></div>
            <div className="modern-expand-setting-scroll">{fields}</div>
          </section>
        </div>
      </section> : <section className="plan-step-body expansion-editor classic-expansion-editor">
        <article className="analysis-result-card classic-expansion-card">
          <header className="analysis-result-head">
            <div className="content-expand-title-block"><strong>扩写改写</strong><span>选定扩写范围并设置参数。</span></div>
            <div className="content-expand-task-actions">{taskActions}</div>
          </header>
          {taskProgress}
          <div className="classic-expansion-options">
            <section className="classic-expansion-range">
              <header className="content-expand-section-head">
                <div className="content-expand-title-block"><strong>扩写范围</strong><span>已选 {selected.length} / {chapters.length} 小节 · {selectedWords.toLocaleString('zh-CN')} 字</span></div>
                <div className="content-expand-selection-actions">{selectionActions}</div>
              </header>
              {chapterSelection}
            </section>
            <section className="classic-expansion-fields" aria-label="扩写参数">{fields}</section>
          </div>
        </article>
      </section>)
      : <>
        <div className="expansion-document-toolbar">
          <h2>已有章节</h2><span>查看原稿和已生成的正文。</span>
          {active && <button type="button" className="secondary-action expansion-word-preview-action"
            onClick={() => openPreview(active.id)}>Word 预览</button>}
        </div>
        <div className="plan-expansion-workspace expansion-reading-workspace">
          <aside className="plan-expansion-chapters">
            <div className="plan-expansion-selection"><strong>方案章节</strong></div>
            <ExpansionChapterTree chapters={chapters} sections={sections} activeId={active?.id} workingIds={workingIds} selected={selected} disabled={false} selecting={false} onActive={setActiveId} onSelect={setSelected} />
          </aside>
          <WordPreviewViewport key={readingActive?.id} inline>{reading}</WordPreviewViewport>
        </div>
      </>}
      <WordPreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} title={previewTitle}
        description="按 Word 阅读版式预览当前章节。实际分页和模板样式以导出文件为准。"
        className="expansion-original-modal">
        <WordPreviewViewport key={readingActive?.id}>{reading}</WordPreviewViewport>
      </WordPreviewDialog>
    </div>
  );

  return modern ? (
    <ModernTechnicalWorkflow modern projectName={projectName || '方案扩写'} activeStep={stage} steps={steps}
      nextDisabled={stage !== 'expand' && Boolean(nextHint)} nextHint={nextHint} onStepChange={changeStage}
      onBackToProjects={returnToProjects} actions={[resetAction, ...projectActions, ...navigationActions]}>
      {page}
    </ModernTechnicalWorkflow>
  ) : (
    <ClassicExpansionWorkflow projectName={projectName || '方案扩写'} activeStep={stage} steps={steps}
      onStepChange={changeStage} onBackToProjects={returnToProjects}
      projectActions={projectActions} resetAction={resetAction} navigationActions={navigationActions}>
      {page}
    </ClassicExpansionWorkflow>
  );
}
