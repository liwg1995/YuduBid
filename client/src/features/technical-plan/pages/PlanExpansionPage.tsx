import { launchGeneration, withReferenceCheck, type LaunchGeneration } from '../services/generationLaunch';
import useChapterScroll from '../hooks/useChapterScroll';
import VersionComparison from '../components/VersionComparison';
import TaskMeter from '../components/TaskMeter';
import BatchFigures from '../components/BatchFigures';
import { useFigureCheck } from '../components/useFigureCheck';
import FigureTools from '../components/FigureTools';
import { expansionArtwork, mapOriginalImages, originalFigures } from '../../../shared/utils/figureDocument.mjs';
import { expansionWords, repeatedParagraphs } from '../../../shared/utils/expansionText.mjs';
import { ExpansionReview, SectionTargets, type ExpansionIssue } from '../components/ExpansionReview';
import type { ExpansionAction } from '../types';
import ModernTechnicalWorkflow, { type WorkflowAction, type WorkflowStepStatus } from '../components/ModernTechnicalWorkflow';
import ClassicExpansionWorkflow from '../components/ClassicExpansionWorkflow';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import ExpansionSettings from '../components/ExpansionSettings';
import useTenderFiles, { tenderImportHint, writingStatus } from '../components/TenderFiles';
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
import ExpansionTaskDialog from '../components/ExpansionTaskDialog';
import ExpansionFigureRetry, { type FigureRetryPlan, type SvgRetry } from '../components/ExpansionFigureRetry';
import { retrySvgMode } from '../../../shared/utils/expansionDirections.mjs';
import type { ExpansionConfirmation } from '../types';
import { automaticChildren, expansionChapterLabels, expansionScope, isOverviewTitle, overviewWords } from '../../../shared/utils/expansionChapterLabels.mjs';
import { canContinuePlanExpansionAnalysis } from '../services/bidAnalysisWorkflow';
import { AppDialog, AppSwitch, MarkdownRenderer, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, ToolbarDocumentIcon, useAppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import './planExpansion.css';

interface Props { projectId?: string; projectName?: string; onBack: () => void; }
const marker = 'format-preserving-docx-v1:';
const emptyChapters: OutlineItem[] = [];
const emptySections: PlanExpansionPreview['sections'] = [];
const initialExpansionOptions: ContentGenerationOptions = {
  parentMode:'auto', allocation:'smart', minimumWords: 0, tableRequirement: 'moderate', contentConcurrency: 3,
  useMermaidImages: false, useSvgImages:true, imageQuantity:30, maxFiguresPerSection:1, useHtmlImages: false, maxHtmlImages: 1,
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
  const [matches, setMatches] = useState<string[]>();
  const [reviewOpen,setReviewOpen] = useState(false);
  const [retryPlan,setRetryPlan] = useState<FigureRetryPlan>();
  const [view,setView] = useState('merged');
  const [versionKey,setVersionKey] = useState('');
  const [rewriteScope,setRewriteScope] = useState('current');
  const [rewriteWords,setRewriteWords] = useState('');
  const [rebuildSelected,setRebuildSelected] = useState(false);
  const [existingMode,setExistingMode] = useState<'auto'|'append'|'skip'|'replace'>('auto');
  const [applyChanges,setApplyChanges] = useState(false);
  const [rewriteDirection, setRewriteDirection] = useState<string | null>(null);
  const [previewOpen,setPreviewOpen] = useState(false);
  const [factsDirty,setFactsDirty] = useState(false);
  const [sourcesOpen,setSourcesOpen] = useState(false);
  const [knowledgeOpen,setKnowledgeOpen] = useState(false);
  const [exportOpen,setExportOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExpansionExportProgress>();
  const [tenderText,setTenderText] = useState('');
  const [sectionOptions,setSectionOptions] = useState<Record<string,{words:number;direction:string}>>({});
  const [directory, setDirectory] = useState<{ source: string; sections: PlanExpansionPreview['sections'] }>();
  const [action, setAction] = useState('');
  const [confirmation, setConfirmation] = useState<{plan:ExpansionConfirmation; request:Record<string,unknown>}>();
  const [selected, setSelected] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [requirement, setRequirement] = useState('');
  const payload = { workflowKind: 'existing-plan-expansion' as const, projectId };
  const task = state.contentGenerationTask;
  const runtime = state.contentGenerationRuntime;
  const review = runtime?.review;
  const paused = task?.status === 'paused';
  const interrupted = paused || task?.status === 'error';
  const resumable = interrupted && !!runtime?.expand_target_item_ids?.length && (runtime.expansionTaskId
    ? runtime.expansionTaskId === task?.task_id
    : runtime.format_preserving && task?.stats?.content?.expansion_total === runtime.expand_target_item_ids.length);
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
  const { actions: fileManager, dropZone } = useTenderFiles({
    ...payload, disabled: blocked, tenderFile: state.tenderFile,
    onApplied: (next, text) => { setState(next); setTenderText(text); },
  });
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
    const savedDraft = runtime?.draft;
    if (savedDraft) {
      setRequirement(savedDraft.requirement);
      setSectionOptions(savedDraft.sectionOptions);
      setSettings({...initialExpansionOptions,...savedDraft.settings});
      setExistingMode(savedDraft.existingMode ?? (runtime?.replaceExisting ? 'replace' : 'auto'));
      setSelected(savedDraft.selected.filter(id=>chapters.some(item=>item.id===id)));
      return;
    }
    setRequirement(runtime?.requirement || '');
    setSectionOptions(state.contentGenerationRuntime?.sectionOptions || {});
    if (state.contentGenerationOptions) setSettings({...initialExpansionOptions,...state.contentGenerationOptions});
    setSelected(state.contentGenerationRuntime?.expand_target_item_ids || []);
  }, [hydrated]);
  const draft = useMemo(()=>({selected,settings,sectionOptions,requirement,existingMode}),[selected,settings,sectionOptions,requirement,existingMode]);
  useEffect(() => {
    if (!hydrated || !locked || running || stage !== 'expand' || (state.projectId || 'default') !== (projectId || 'default')) return;
    const save = () => window.yibiao?.technicalPlan.managePlanExpansion({workflowKind:'existing-plan-expansion',projectId,marker:originalMarker,action:'draft',draft})
      .catch(error=>console.warn('扩写草稿保存失败',error));
    let pending = true;
    const timer = setTimeout(()=>{pending=false;void save();}, 400);
    return () => { clearTimeout(timer); if (pending) void save(); };
  }, [draft, stage, hydrated, locked, originalMarker, running, projectId, state.projectId]);
  useEffect(()=>{
    if (running || !hydrated || !locked) return;
    const valid = new Set(chapters.map(item=>item.id));
    setSelected(previous=>{
      const next = new Set(previous.filter(id=>valid.has(id)));
      for (const id of previous) for (const child of runtime?.section_phases?.[id]?.childIds || []) if (valid.has(child)) next.add(child);
      return next.size === previous.length && previous.every(id=>next.has(id)) ? previous : [...next];
    });
  },[runtime?.section_phases, running, chapters, locked, hydrated]);
  const titles = useMemo(()=>new Map(sections.map(item=>[item.id,item.title])),[sections]);
  const overviewSections = useMemo(() => new Set(sections.filter((section,i)=>
    !section.synthetic && (sections[i+1]?.level > section.level || isOverviewTitle(section.title))).map(section=>section.id)), [sections]);
  const baseScope = useMemo(() => expansionScope(chapters, sections, selected, settings.parentMode, settings.parentOverrides, existingMode),
    [chapters, sections, selected, settings.parentMode, settings.parentOverrides, existingMode]);
  const rebuildGroups = useMemo(()=>{
    const groups = automaticChildren(chapters,sections,review?.owners);
    const parents = baseScope.targets.filter(id=>groups.has(id));
    const children = new Set(parents.flatMap(id=>groups.get(id)!.map(item=>item.id)));
    return {parents,children};
  },[chapters,sections,review?.owners,baseScope]);
  const rebuildEnabled = existingMode==='replace' && rebuildGroups.parents.length>0;
  useEffect(()=>{ if (!rebuildEnabled) setRebuildSelected(false); },[rebuildEnabled]);
  const rebuilding = running || interrupted ? !!runtime?.rebuildScopes : rebuildEnabled && rebuildSelected;
  const scope = useMemo(()=>{
    if (!rebuilding) return baseScope;
    const overviews = new Set(baseScope.overviews);
    rebuildGroups.parents.forEach(id=>overviews.delete(id));
    return {...baseScope,overviews,targets:baseScope.targets.filter(id=>!rebuildGroups.children.has(id))};
  },[rebuilding,baseScope,rebuildGroups]);
  const pendingFigures = chapters.filter(item=>review?.figureFailures?.[item.id]?.length);
  const issues = useMemo(()=>{
    const list:ExpansionIssue[] = [];
    const repeated = repeatedParagraphs(chapters);
    for (const item of chapters) {
      const {id} = item;
      const title = titles.get(id) || item.title;
      const section = state.contentGenerationSections[id];
      if (section?.status==='error') list.push({id,title,kind:'失败',detail:section.error?.replace(/<(?:!doctype html|html\b)[\s\S]*/i,'服务返回网页') || '章节处理未完成'});
      else if (section?.error) list.push({id,title,kind:'待核验',detail:section.error});
      if (item.expansionLevel && !item.content?.trim()) list.push({id,title,kind:'待生成',detail:'新增目录没有正文，导出时可能只保留标题。'});
      const other = repeated.get(id);
      if (other) list.push({id,title,kind:'重复',detail:`与「${titles.get(other)}」存在相同长段落。`});
      const failedFigures = review?.figureFailures?.[id];
      if (failedFigures?.length) {
        const names:Record<string,string> = {mermaid:'Mermaid 图',html:'HTML 配图',image:'AI 生图',diagram:'技术图谱',visio:'Visio 配图',svg:'SVG 绘图'};
        const details = review?.figureFailureReasons?.[id];
        list.push({id,title,kind:'配图',detail:failedFigures.map(key=>
          `${names[key]} · ${details?.[key] || '未完成，请核对配图设置后重试。'}`).join('　')});
      }
      const warning = runtime?.section_phases?.[id]?.warning;
      if (warning) list.push({id,title,kind:'目录',detail:warning});
    }
    return list;
  },[chapters,titles,state.contentGenerationSections,runtime?.section_phases,review?.figureFailures,review?.figureFailureReasons]);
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
  const saveChange = async (input:Exclude<ExpansionAction,{action:'draft'}>)=>{
    const result = await window.yibiao?.technicalPlan.managePlanExpansion({...payload, marker:originalMarker,...input});
    if (!result) throw new Error('未能保存章节操作');
    setState(result.state);
    setActiveId(result.id);
    setVersionKey('');
    if (input.action !== 'figure') showToast('章节已更新','success');
  };
  const manage = (input:Exclude<ExpansionAction,{action:'draft'}>)=>perform('manage',()=>saveChange(input));
  const reset = () => perform('reset', async () => {
    if (!await confirm({
      title: '重置方案扩写',
      description: '将清空当前项目的导入记录、技术要求解析、扩写目录、事实大纲、参考资料选择和扩写结果，原文件及已导出的文档仍保留。重置前会自动保存，可在项目列表的「项目快照」中恢复。',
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
    setExistingMode('auto');
    setSectionOptions({});
    setRequirement('');
    setFactsDirty(false);
    showToast('方案扩写已重置', 'success');
  });
  const importTender = () => perform('tender', async () => {
    if (state.tenderFile && !await confirm({
      title: '更换技术要求文件？',
      description: '更换后需重新解析技术要求，原事实大纲会清空。原方案、目录和已扩写正文会保留，请按新要求复核。更换前会自动保存项目快照。',
      confirmLabel: '继续选择文件',
      danger: true,
    })) return;
    const result = await window.yibiao?.technicalPlan.importTenderDocument(payload);
    if (!result?.success) {
      if (result?.message === '已取消选择') return;
      throw new Error(result?.message || '技术要求导入失败');
    }
    setState(result.state);
    setTenderText(result.markdown);
    showToast(result.message || '技术要求已导入', 'success');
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
    setState(prepared); go('outline-generation'); setSelected([]); setSectionOptions({}); setActiveId(''); setRequirement('');
    showToast('原稿已导入，章节与格式已锁定', 'success');
  });
  const generationSettings = {
    ...settings,
    useAiImages: !!settings.useAiImages && availability.imageModel,
    useTechnicalDiagrams: !!settings.useTechnicalDiagrams && availability.technicalDiagram,
  };
  const acceptMissing = async (description:string) => {
    const accepted = await confirm({ title:'部分参考资料不可用', description, confirmLabel:'跳过并继续', cancelLabel:'重新选择' });
    if (!accepted) {
      setConfirmation(undefined);
      setKnowledgeOpen(true);
    }
    return accepted;
  };
  const startPlanTask: LaunchGeneration = (method, request) => launchGeneration(method, request, acceptMissing);
  const submitRetry = async (targetItemIds:string[], svgRetries?:SvgRetry[]) => {
    if (!window.yibiao) throw Error('配图服务尚未就绪');
    await window.yibiao.tasks.startContentGeneration({...payload, expandOnly:true, retryFiguresOnly:true,
      targetItemIds, svgRetries, draft, generationOptions:generationSettings});
    setRetryPlan(undefined);
    await reload();
  };
  const retryFigures = () => perform('retryFigures', async () => {
    const kinds = pendingFigures.flatMap(item=>review?.figureFailures?.[item.id] || []);
    const enabled: Record<string,boolean> = {
      image: generationSettings.useAiImages && !!settings.maxAiImages,
      diagram: generationSettings.useTechnicalDiagrams,
      visio: !!settings.useVisioImages, svg: !!settings.useSvgImages, html: !!settings.useHtmlImages && !!settings.maxHtmlImages,
      mermaid: !!settings.useMermaidImages,
    };
    const targets = pendingFigures.filter(item=>review?.figureFailures?.[item.id]?.some(key=>enabled[key]));
    if (!targets.length || settings.imageQuantity === 0) throw Error('请先开启需要重试的配图类型，并将配图比例和数量上限调至大于 0。');
    const paid = kinds.includes('image') && enabled.image;
    const description = `仅重试 ${targets.length} 节中未完成且已启用的配图，保留现有正文和图片。会调用文本模型。${paid?'本次还可能调用图片模型并产生费用。':''}`;
    const ids = targets.map(item=>item.id);
    const rows = targets.filter(item=>enabled.svg && review?.figureFailures?.[item.id]?.includes('svg')).map(item=>{
      const {id} = item;
      const direction = review?.failedSvgDirections?.[id] ?? review?.figureDirections?.[id] ?? review?.records[id]?.direction ?? '';
      const previous = review?.failedSvgModes?.[id];
      const paired = !!review?.flowTableFailures?.[id];
      return {id, title:titles.get(id) || item.title, content:item.content || '', previous, paired, direction,
        reason:review?.figureFailureReasons?.[id]?.svg,
        svgMode:retrySvgMode(settings.svgMode, state.contentGenerationOptions?.svgMode, previous, paired, direction)};
    });
    if (rows.length) return setRetryPlan({targets:ids,description,rows});
    if (await confirm({title:'重试失败配图？', description,confirmLabel:'确认重试'})) await submitRetry(ids);
  });
  const start = (resume = false, rewrite?: { id: string; direction: string }) => perform('start', async () => {
    if (!state.tenderFile) throw new Error('请先导入技术要求或招标文件');
    if (!locked) throw new Error('请导入 DOCX 原方案并提取原稿目录');
    if (!resume && !rewrite && !selected.length) throw new Error('请先选择需要扩写的章节');
    const targets = resume ? runtime?.expand_target_item_ids || [] : rewrite ? [rewrite.id] : scope.targets;
    if (!targets.length) throw new Error('没有需要处理的小节，请检查所选范围和已有正文处理方式。');
    if ((!resume || applyChanges) && settings.allocation==='manual' && targets.some(id=>{
      const words = sectionOptions[id]?.words ?? (overviewSections.has(id) ? overviewWords : 600);
      return !Number.isInteger(words) || words < 100 || words > 5000;
    })) throw new Error('每节新增字数请填写 100–5000 的整数。');
    const count = settings.subchapterCount;
    if ((!resume || applyChanges) && (settings.autoSubchapters || (rebuilding && !rewrite)) && count !== undefined && (!Number.isInteger(count) || count < 1 || count > 8)) {
      throw new Error('下级目录数量请填写 1–8 的整数，或留空由 AI 判断');
    }
    const reviewSingle = !!rewrite && rewriteScope==='current';
    const singleOverview = reviewSingle && overviewSections.has(rewrite.id);
    const generationOptions = {
      ...generationSettings,
      rebuildAutoSubchapters: !rewrite && rebuilding,
      overviewIds: resume ? runtime?.generation_options?.overviewIds : rewrite ? (singleOverview ? [rewrite.id] : []) : targets.filter(id=>scope.overviews.has(id)),
    };
    const skippedIds = !resume && !rewrite && existingMode==='skip' ? scope.included.filter(id=>!targets.includes(id)) : [];
    if (rewrite && rewriteScope !== 'current' && !await confirm({
      title:'确认更新自动子目录？',description:'仅更新本节下由系统创建且没有下级的自动子节。手动编辑的目录、历史来源不明的目录及原稿均保留。',confirmLabel:'继续重写',
    })) return;
    if (!resume && !rewrite && existingMode!=='replace' && settings.allocation!=='manual' && settings.minimumWords && countedWords >= settings.minimumWords && targets.some(id=>!overviewSections.has(id))) {
      if (!await confirm({title:'已达到目标字数',description:`所选正文已有 ${selectedWords} 字，继续将为本次处理的 ${targets.length} 节再扩写一轮。`,confirmLabel:'每节再写一轮',cancelLabel:'调整目标'})) return;
      generationOptions.minimumWords = 0;
    }
    const request = {
      ...payload, expandOnly: true, resume, targetItemIds: targets, draft, applyChanges: resume && applyChanges,
      skippedIds, resumeTaskId:resume ? task?.task_id : undefined,
      replaceExisting:!rewrite && existingMode==='replace', rewriteScope:rewrite ? rewriteScope : 'current',
      rewriteWords:rewrite && rewriteWords ? Number(rewriteWords) : undefined,
      rewriteDirection: rewrite?.direction, requirement, generationOptions,
      sectionOptions:settings.allocation==='manual' ? sectionOptions : {},
    };
    if (reviewSingle || (!rewrite && (!resume || (applyChanges && !runtime?.rewriteDirection && !runtime?.retryFiguresOnly)))) {
      const api = window.yibiao?.tasks;
      if (!api?.previewPlanExpansion) throw Error('请重启客户端后再核对扩写任务。');
      const checked = await withReferenceCheck<ExpansionConfirmation>(
        ids => api.previewPlanExpansion({...request,checkReferences:true,skipReferenceIds:ids}), acceptMissing);
      if (!checked) return;
      if (checked.result.rows.length) {
        if (reviewSingle) setPreviewOpen(false);
        setConfirmation({plan:checked.result,request:{...request,skipReferenceIds:checked.skipReferenceIds}});
        return;
      }
    }
    if (!await startPlanTask('startContentGeneration',request)) return;
    setApplyChanges(false);
    if (rewrite) {
      setPreviewOpen(false);
      setRewriteDirection(null);
      if (stage !== 'expand') go('expand');
    }
    await reload();
  });
  const [includeToc, setIncludeToc] = useState(false);
  const figureCheck = useFigureCheck(payload,chapters,blocked || interrupted,(item,content)=>saveChange({action:'figure',id:item.id,content,expected:item.content || ''}));
  const hasVisio = (items: typeof chapters): boolean => items.some(item =>
    item.content?.includes('yibiao-asset://generated-images/visio-') || (item.children && hasVisio(item.children)));
  const requestExport = async () => {
    if (blocked || !chapters.length) return;
    const hasExpansion = (items: typeof chapters): boolean => items.some(item =>
      Boolean(item.content?.trim()) || Boolean(item.children?.length && hasExpansion(item.children)));
    if (!hasExpansion(chapters) && !issues.length && !interrupted && !await confirm({
      title: '尚未扩写章节',
      description: '检测到尚未扩写任何章节，是否继续导出当前方案？',
      confirmLabel: '继续导出',
      cancelLabel: '返回扩写',
    })) return;
    if (!await figureCheck.check()) return;
    if ((issues.length || paused || task?.status==='error' || task?.status==='stopped') && !await confirm({
      title:'导出前检查',description:[
        paused || task?.status==='error' || task?.status==='stopped' ? '任务尚未全部完成，将导出当前已保存的内容。' : '',
        ...['待生成','失败','待核验','重复','目录','配图'].map(kind=>{const n=issues.filter(issue=>issue.kind===kind).length;return n ? `${kind} ${n} 节` : '';}),
        ...issues.slice(0,3).map(issue=>issue.title),
      ].filter(Boolean).join(' · '),confirmLabel:'继续导出',cancelLabel:'返回检查',
    })) {setReviewOpen(true);return;}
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
        includeToc: !original && includeToc,
        figureIndex: !original && settings.figureIndex,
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
    setRewriteDirection(null);
    setCompareVersions(false); setView('merged'); setVersionKey(''); setRewriteScope('current'); setRewriteWords('');
    retryPreview();
    setPreviewOpen(true);
  }, [retryPreview]);

  const {originalWords, addedWords, replacedOverviewWords, parentCount} = scope;
  const targetIds = (running || interrupted) && runtime?.expand_target_item_ids ? runtime.expand_target_item_ids : scope.targets;
  const selectionSummary = <span className="expansion-selection-count">已选 <strong>{selected.length - parentCount}</strong> 个小节 · {parentCount} 个上级目录 · <b>处理 {targetIds.length} 节</b></span>;
  const selectedWords = originalWords + addedWords;
  const onlyOverviews = !rebuilding && targetIds.length > 0 && targetIds.every(id=>scope.overviews.has(id));
  const replacing = running || interrupted ? runtime?.replaceExisting : existingMode === 'replace';
  const countedWords = replacing && (running || interrupted)
    ? (task?.stats?.content?.current_words ?? originalWords)
    : replacing ? 0 : selectedWords - replacedOverviewWords;
  const includesNewChapter = chapters.some(item => item.expansionLevel && targetIds.includes(item.id));
  const secondaryButton = modern ? undefined : 'secondary-action';
  const generationActions = running ? <>
    <button type="button" className={secondaryButton} disabled={Boolean(action) || task?.status !== 'running'}
      onClick={() => void perform('pause', async () => { await window.yibiao?.tasks.pauseContentGeneration(payload); await reload(); })}>暂停扩写</button>
    <button type="button" className={modern ? 'is-danger' : 'danger-action'} disabled={Boolean(action) || task?.status === 'stopping'}
      onClick={() => void perform('stop', async () => { await window.yibiao?.tasks.stopContentGeneration(payload); await reload(); })}>停止扩写</button>
  </> : <>
    {!interrupted && pendingFigures.length>0 && <button type="button" className={secondaryButton} disabled={blocked} onClick={()=>void retryFigures()}>重试失败配图（{pendingFigures.length}）</button>}
    <BatchFigures defaults={settings} items={chapters} {...payload} disabled={blocked || interrupted} save={(item,content)=>saveChange({action:'figure',id:item.id,content,expected:item.content || ''})}/>
    {resumable && <button type="button" className={secondaryButton} disabled={blocked} onClick={() => void start(true)}>继续未完成章节</button>}
    {interrupted ? <button type="button" className="danger-action" disabled={blocked} onClick={()=>void perform('stop',async()=>{await window.yibiao?.tasks.stopContentGeneration(payload); await reload();})}>结束任务</button>
    : <button type="button" className={modern ? 'is-primary' : 'primary-action'} disabled={blocked || needsDirectory || !targetIds.length} onClick={() => void start()}>{includesNewChapter ? '生成所选章节' : '开始扩写'}</button>}
  </>;
  const taskActions = <>
    {(task || issues.length > 0) && (
      <button type="button" className={secondaryButton} onClick={() => setReviewOpen(true)}>
        {task ? '检查与日志' : '检查待处理项'}{issues.length ? `（${issues.length}）` : ''}
      </button>
    )}
    {generationActions}
  </>;
  const incompleteFigures = task?.status==='success' && pendingFigures.length > 0;
  const failure = incompleteFigures && pendingFigures.length===1 && review?.figureFailureReasons?.[pendingFigures[0].id];
  const latestMessage = failure && Object.values(failure).length ? `正文已保留。${Object.values(failure).join(' ')}` : task?.error || task?.logs?.at(-1) || '';
  // 旧项目可能已保存网关返回的完整错误页。
  const taskMessage = /<!doctype\s+html\b|<html\b/i.test(latestMessage)
    ? '模型服务返回了网页。请检查模型 API 地址或网关状态，再点击“继续未完成章节”。'
    : latestMessage;
  const progressStats = task?.stats?.content;
  const progressDetail = progressStats?.expansion_total ? <>
    <span>已完成 <b className="expansion-completed">{progressStats.expansion_completed || 0} / {progressStats.expansion_total}</b> 节</span>
    {' · '}<span>处理中 <b className="expansion-active">{progressStats.expansion_active_item_ids?.length || 0}</b> 节</span>
    {!!progressStats.expansion_failed && <>{' · '}<span className="expansion-failed">失败 <b>{progressStats.expansion_failed}</b> 节</span></>}
  </> : undefined;
  const taskProgress = task ? <section className={modern ? 'modern-expand-progress expansion-task-strip' : 'classic-expansion-progress'} data-expansion-status={task.status} aria-label="扩写任务状态">
    <span className="expansion-state">{incompleteFigures ? `${pendingFigures.length} 节待配图` : task.status === 'success' ? '已完成' : task.status === 'pausing' ? '暂停中' : task.status === 'stopping' ? '停止中' : running ? '扩写中' : task.status === 'error' ? '扩写失败' : task.status==='stopped' ? '已停止' : '已暂停'}</span>
    <p title={taskMessage} role={task.status === 'error' ? 'alert' : 'status'}>{taskMessage}</p>
    <TaskMeter task={task}/>
    {running && <div className="expansion-progress-meter" data-waiting={task.progress === 0 || undefined}>
      <TaskProgressSummary
        label={task.stats?.content?.phase === 'illustrating' ? '图示补充' : task.stats?.content?.phase === 'auditing' ? '一致性检查' : '扩写正文'}
        detail={progressDetail}
        percent={task.progress || 0} status={task.status === 'running' ? 'active' : 'normal'} />
    </div>}
    {task.status === 'success' && <button type="button" className={secondaryButton} onClick={() => void go('content-edit')}>查看最新正文</button>}
  </section> : null;
  const selectionActions = <>
    <button type="button" className={secondaryButton} disabled={blocked || interrupted || matches?.length===0} onClick={() => setSelected(matches ? [...new Set([...selected,...matches])] : chapters.map(item => item.id))}>{matches ? '全选搜索结果' : modern ? '全部选择' : '全选'}</button>
    <button type="button" className={secondaryButton} disabled={blocked || interrupted || !selected.length} onClick={() => setSelected([])}>{modern ? '清空选择' : '清空'}</button>
  </>;
  const chapterSelection = <ExpansionChapterTree chapters={chapters} sections={sections} activeId={active?.id} workingIds={workingIds}
    branchControl={id => <select className="expansion-parent-mode" aria-label={`上级正文：${titles.get(id)}`}
      disabled={blocked || interrupted} value={settings.parentOverrides?.[id] ?? 'default'}
      onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}
      onChange={event=>{
        const parentOverrides = {...settings.parentOverrides};
        const value = event.target.value;
        if (value === 'skip' || value === 'write') parentOverrides[id] = value;
        else delete parentOverrides[id];
        setSettings({...settings,parentOverrides});
      }}>
      <option value="default">默认·{settings.parentMode==='leaves' ? '标题' : '概述'}</option>
      <option value="write">写概述</option><option value="skip">仅标题</option>
    </select>}
    selected={selected} disabled={blocked || interrupted} onMatches={setMatches} selecting onActive={openPreview} onSelect={setSelected} />;
  const wordSummary = <div className="expansion-word-summary">
    {progressStats?.current_words !== undefined && <small>
      <span>{running ? '本次' : '上次'}任务正文合计 <b className="words-total">{progressStats.current_words.toLocaleString()}</b> 字</span>
      {!!progressStats.minimum_words && <> / <span>目标 <b className="words-target">{progressStats.minimum_words.toLocaleString()}</b> 字</span></>}
    </small>}
    <small>
      <span>原稿 <b className="words-original">{originalWords.toLocaleString()}</b> 字</span>
      {' · '}<span>扩写 <b className="words-added">{addedWords.toLocaleString()}</b> 字</span>
      {' · '}<span>{settings.allocation === 'manual' ? '逐节指定' : onlyOverviews && !running && !interrupted ? '概述逐节确认，默认 500 字' : settings.minimumWords ? <>
        {replacing && !running && !interrupted ? '重新生成需约' : '还需约'} <b className="words-remaining">{Math.max(0, settings.minimumWords - countedWords).toLocaleString()}</b> 字
      </> : '每节一轮'}</span>
    </small>
  </div>;
  const fields = <>
    {resumable && <label className="expansion-resume-choice"><span>继续时应用新参数和方向（范围沿用上次任务）</span><AppSwitch aria-label="继续时应用新参数和方向" disabled={blocked} checked={applyChanges} onCheckedChange={setApplyChanges} /></label>}
    {interrupted && !resumable && <p>本次任务没有可用断点，请结束任务后重新选择章节。</p>}
    <div className="modern-expand-setting-group">
      {!modern && wordSummary}
      {!interrupted && <label><span><strong>已有扩写正文</strong><small>{existingMode==='auto' ? '概述和上级目录重写本节，普通小节继续追加。' : existingMode==='replace' ? '整节重写所选内容。默认保留下级目录，可在篇幅设置中重建自动子节。' : existingMode==='skip' ? '只处理还没有扩写正文的章节，保留原稿。' : '保留原稿和现有扩写，在其后补写。'}</small></span><select aria-label="已有扩写正文" value={existingMode} disabled={blocked} onChange={event=>setExistingMode(event.target.value as typeof existingMode)}>
        <option value="auto">按章节处理</option><option value="append">继续追加</option><option value="skip">跳过已写</option><option value="replace">重新生成</option>
      </select></label>}
      <label><span><strong>上级目录正文</strong><small>上级目录和概述类小节默认约 500 字，优先一段，最多两段。不配图、不加表，逐节设置优先。</small></span>
        <select aria-label="上级目录正文" disabled={blocked || interrupted} value={settings.parentMode ?? 'auto'}
          onChange={event=>setSettings({...settings,parentMode:event.target.value as ContentGenerationOptions['parentMode']})}>
          <option value="auto">智能判断</option><option value="leaves">仅扩写末级小节</option><option value="all">同时扩写上级目录</option>
        </select>
      </label>
      {selected.some(id=>sections.find(section=>section.id===id)?.synthetic) && <small>原稿开头没有标题，不能创建下级目录。</small>}
    </div>
    {settings.allocation==='manual' && <SectionTargets selected={targetIds} titles={titles} overviews={scope.overviews} options={sectionOptions} onChange={setSectionOptions} disabled={blocked}/>}
    <ExpansionSettings chapters={chapters} options={settings} onChange={setSettings} disabled={blocked}
      rebuild={existingMode==='replace' ? {active:rebuilding,parents:rebuildGroups.parents.length,
        children:rebuildGroups.children.size,locked:interrupted,change:setRebuildSelected} : undefined}
      technicalDiagramAvailable={availability.technicalDiagram} imageModelAvailable={availability.imageModel} />
    <div className="modern-expand-setting-group expansion-direction">
      <h4>扩写方向（可选）</h4>
      <textarea aria-label="扩写方向" rows={3} maxLength={4000} value={requirement} disabled={blocked}
        onChange={event => setRequirement(event.target.value)} placeholder={onlyOverviews ? '概括整体目标和主要思路，说明各部分如何配合。' : '补充实施步骤、风险应对、验收方法等。未知信息可略过。'} />
    </div>
  </>;
  const sources = review?.records[activeId]?.references || [];
  const versions = review?.versions[activeId] || [];
  const version = previewOpen && versions.find(entry=>entry.key===versionKey) || undefined;
  const [compareVersions,setCompareVersions] = useState(false);
  const comparing = version && compareVersions;
  const expandedContent = version?.content ?? readingActive?.content ?? '';
  const {content: addedContent,replacements} = useMemo(()=>originalFigures(expandedContent),[expandedContent]);
  const summaryOnly = version ? version.summaryOnly : readingActive?.summaryOnly;
  const hideSource = summaryOnly || (version ? version.sourceReplaced : readingActive?.sourceReplaced);
  const mode = previewOpen ? view : 'merged';
  const shownBlocks = useMemo(()=>mode==='source' ? sourceBlocks : sourceBlocks && mapOriginalImages(sourceBlocks,replacements),[sourceBlocks,replacements,mode]);
  const { first:firstExpansion, removed:removedFigures } = useMemo(() => expansionArtwork(addedContent), [addedContent]);
  const previewBusy = interrupted ? '请先继续或结束未完成的任务' : blocked ? '正在处理项目，请稍后再试' : '';
  const closePreview = () => {
    setPreviewOpen(false);
    setVersionKey('');
    setRewriteDirection(null);
  };
  const replacedWords = mode==='source' ? 0 : (version ? version.summarySourceWords : readingActive?.summarySourceWords) || 0;
  const visibleSourceWords = Math.max(0, expansionWords(sourceText)-replacedWords);
  const restore = async (includeChildren:boolean) => {
    if (!version || !await confirm({title:'恢复历史版本？',description:includeChildren?'将替换正文和可安全恢复的自动子目录，保留手动目录。':'只替换本节扩写正文。',confirmLabel:'确认恢复'})) return;
    await manage({action:'restore', id:activeId,key:version.key,includeChildren});
  };
  const inlineScroll = useChapterScroll(JSON.stringify([sourceKey, readingActive?.id]));
  const previewScroll = useChapterScroll(JSON.stringify([sourceKey, readingActive?.id, mode, versionKey, !!comparing]));
  const previewTitle = sections.find(section => section.id === readingActive?.id)?.title || readingActive?.title || 'Word 预览';
  const reading = useMemo(() => readingVisible && readingActive && <article className="content-word-page">
    <h1>{previewTitle}</h1>
    <div className="expansion-reading-body">
      {mode === 'added' || (hideSource && mode!=='source') ? null : previewLoading ? <p role="status">正在读取原稿内容…</p>
        : shownBlocks?.length ? <ExpansionOriginalPreview blocks={replacedWords ? shownBlocks.filter(block=>block.type!=='paragraph' || !block.sourceProse) : shownBlocks} />
          : locked && sourceText && !replacedWords ? <p className="expansion-original-text">{sourceText}</p>
            : !expandedContent && !sourceText
              ? <p>{readingActive.expansionLevel ? '该章节待生成。可在第六步选中该章节生成正文。' : '本节没有独立正文，可选择子章节查看。'}</p>
              : null}
      {previewError && <p role="alert">{previewError}</p>}
       {mode==='source' ? null : locked ? (mode==='added'?expandedContent:addedContent) && <div className={mode==='compare'?'expansion-highlight':undefined}><MarkdownRenderer>{mode==='added'?expandedContent:addedContent}</MarkdownRenderer></div>
        : sourceText && <MarkdownRenderer>{sourceText}</MarkdownRenderer>}
    </div>
  </article>, [readingVisible, readingActive, previewTitle, previewLoading, shownBlocks, hideSource, replacedWords, sourceText, expandedContent, addedContent, previewError, locked, mode]);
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
      {figureCheck.dialog}
      {retryPlan && <ExpansionFigureRetry plan={retryPlan} busy={blocked || interrupted}
        onCancel={()=>setRetryPlan(undefined)}
        onConfirm={rows=>void perform('retryFigures',()=>submitRetry(retryPlan.targets,rows))}/>}
      {confirmation && <ExpansionTaskDialog plan={confirmation.plan} options={generationSettings} requirement={requirement}
        busy={!!action} onCancel={()=>{if(confirmation.request.rewriteDirection) setPreviewOpen(true);setConfirmation(undefined);}}
        onConfirm={confirmedPlan=>void perform('confirmExpansion',async()=>{
          if (!await startPlanTask('startContentGeneration',{...confirmation.request,confirmedPlan})) return;
          if (confirmation.request.rewriteDirection) {
            setRewriteDirection(null);
            if (stage !== 'expand') go('expand');
          }
          setConfirmation(undefined);
          setRebuildSelected(false);
          setApplyChanges(false);
          await reload();
        })}/>}
      <ExpansionReview open={reviewOpen} issues={issues} logs={task?.logs || []} disabled={blocked || interrupted}
        onClose={()=>setReviewOpen(false)} onPreview={id=>{setReviewOpen(false);openPreview(id);}}
        onAccept={id=>void manage({action:'accept',id})} onDismissFigures={id=>void manage({action:'dismissFigures',id})} />
      {sourcesOpen && <AppDialog open title="本节扩写参考资料" onOpenChange={setSourcesOpen}
        description="下列条目曾提供给模型作为方法参考。位置按知识条目中的字符计。"
        actions={<button type="button" className="primary-action" onClick={()=>setSourcesOpen(false)}>关闭</button>}>
        <ol>{sources.map((row,i)=><li key={i} style={{overflowWrap:'anywhere'}}>
          <strong>{row.document || '参考文档'}</strong> · {row.title}（第 {row.start}–{row.end} 字符）
        </li>)}</ol>
      </AppDialog>}
      <ExpansionKnowledgeDialog open={knowledgeOpen} onOpenChange={setKnowledgeOpen} selectedIds={state.referenceKnowledgeDocumentIds} onSave={async referenceKnowledgeDocumentIds=>{const saved=await window.yibiao?.technicalPlan.saveOutlineConfig({...payload,outlineMode:state.outlineMode,referenceKnowledgeDocumentIds});if(saved)setState(saved);showToast('参考资料已保存','success');}}/>
      <BidWordExportDialog toc={{enabled:includeToc,change:setIncludeToc}} open={exportOpen} onOpenChange={setExportOpen} allowOriginal={locked} originalAvailable={locked} preferredMode={locked?'original-template':'basic'} disabled={blocked} onOriginal={() => exportPlanWord('original-template')} onConfirm={exportPlanWord} description={exportOpen && locked && hasVisio(chapters)
        ? '保留原稿版式时，新增的 Visio 图也可编辑。在已安装 Visio 的 Windows 桌面版 Word 中双击图形即可编辑。'
        : '原方案格式保留原稿版式。选择模板、优化排版或基础格式时，正文、内嵌图片和表格会一起重新排版。'}/>
      {exportProgress && <ExpansionWordExportProgress progress={exportProgress} onClose={() => setExportProgress(undefined)} />}

      {stage==='document-analysis'?<section className="plan-expansion-import-panel" {...dropZone}>
        <h2>导入技术要求</h2>
        <p>{(state.tenderFile?.fileCount || 0) > 1 ? writingStatus(state.tenderFile) : state.tenderFile ? '可继续添加技术要求或招标附件。' : tenderImportHint}</p>
        <div className="tender-files-actions">
          {state.tenderFile && (state.tenderFile.fileCount || 1) === 1 && <button type="button" className="secondary-action" disabled={blocked} onClick={() => void importTender()}>更换技术要求文件</button>}
          {fileManager}
        </div>
        {state.tenderFile && <p>{(state.tenderFile.fileCount || 0)>1 && '当前主文件 · '}{state.tenderFile.fileName}</p>}
        <div className="plan-expansion-source-preview"><MarkdownRenderer allowRawHtml={false}>{tenderText||'尚未导入技术要求。'}</MarkdownRenderer></div></section>
      :stage==='bid-analysis'?<BidAnalysisPage projectId={projectId} workflowKind="existing-plan-expansion" generationScope="technical" hasTenderFile={Boolean(state.tenderFile)} mode="key" tasks={state.bidAnalysisTasks} task={state.bidAnalysisTask} progress={state.bidAnalysisProgress} onModeChange={()=>{}} onTasksChange={updater=>setState(prev=>({...prev,bidAnalysisTasks:updater(prev.bidAnalysisTasks)}))} onProgressChange={progress=>setState(prev=>({...prev,bidAnalysisProgress:progress}))} onRequiredResultChange={(projectOverview,techRequirements)=>setState(prev=>({...prev,projectOverview,techRequirements}))}/>
      :stage==='global-facts'?<GlobalFactsPage startPlanTask={startPlanTask} projectId={projectId} workflowKind="existing-plan-expansion" outlineData={state.outlineData} globalFacts={state.globalFacts} task={state.globalFactsTask} missingFactPolicy="placeholder" onDraftDirtyChange={setFactsDirty} onGlobalFactsSaved={async globalFacts=>{const saved=await window.yibiao?.technicalPlan.saveGlobalFacts({...payload,globalFacts});if(saved)setState(saved);}}/>
      :!hydrated?<p>正在读取项目…</p>:!state.originalPlanFile?<div className="plan-expansion-empty"><h2>导入已有技术方案</h2><p>从 DOCX 原稿自动提取目录、正文、表格与图片。</p><button className="primary-action" disabled={blocked} onClick={()=>void importOriginal()}>选择原方案</button></div>
      :stage==='outline-generation' ? <ExpansionDirectoryWorkspace
        chapters={chapters} sections={sections} active={active} onSelect={setActiveId}
        disabled={blocked || interrupted || !locked || !sections.length || !saveExpansionChapter}
        owners={review?.owners}
        onManage={async operation=>{
          if (!active) return;
          if (['merge','join','delete'].includes(operation) && !await confirm({title:operation==='delete'?'删除新增目录？':'合并新增目录？',description:`「${active.title}」的目录项将移除，${operation==='delete'?'该节正文也将删除。':'正文将追加到目标章节。'}`,confirmLabel:'确认操作',danger:true})) return;
          await manage({id:active.id,action:operation});
        }}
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
                {selectionSummary}
              </div>
              <div className="modern-expand-select-tools">{selectionActions}</div>
            </div>
            <div className="modern-expand-list">{chapterSelection}</div>
            <div className="modern-expand-selection-footer"><span>所选正文</span><strong>{selectedWords.toLocaleString('zh-CN')} 字</strong></div>
          </section>
          <section className="modern-expand-settings">
            <div className="modern-expand-panel-head expansion-settings-head">
              <div><h3>扩写参数</h3><p>按目标控制篇幅，按内容需要添加图示。</p></div>
              {wordSummary}
            </div>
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
                <div className="content-expand-title-block"><strong>扩写范围</strong>{selectionSummary}<span>所选正文 {selectedWords.toLocaleString('zh-CN')} 字</span></div>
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
          <WordPreviewViewport key={readingActive?.id} scrollRef={inlineScroll} inline>{reading}</WordPreviewViewport>
        </div>
      </>}
      <WordPreviewDialog open={previewOpen} onOpenChange={open=>{if (!open) closePreview();}} title={previewTitle}
        description={mode==='source' ? `原稿 ${visibleSourceWords} 字` : hideSource ? `${summaryOnly?'已重写概述':'已重新生成'} · 合计 ${expansionWords(addedContent)} 字` : `${replacedWords ? '已重写概述 · 保留原稿' : '原稿'} ${visibleSourceWords} 字 · 扩写 ${expansionWords(addedContent)} 字 · 合计 ${visibleSourceWords+expansionWords(addedContent)} 字`}
        className="expansion-original-modal">
        <WordPreviewViewport scrollRef={previewOpen ? previewScroll : undefined} key={JSON.stringify([readingActive?.id,versionKey,!!comparing])}>
          {version && comparing ? <VersionComparison before={version.content} after={active?.content || ''}
            previousChildren={version.children} currentChildren={chapters.filter((item,i)=>review?.owners[item.id]===activeId && (!sections[i+1] || sections[i+1].level<=sections[i].level))}/> : reading}
        </WordPreviewViewport>
        <footer className="expansion-rewrite expansion-direction">
          {locked && readingActive?.id === activeId && (
            rewriteDirection === null
              ? <>
                <select aria-label="预览方式" disabled={!!comparing} value={view} onChange={event=>setView(event.target.value)}>
                  <option value="merged">合并预览</option><option value="added">仅看扩写</option><option value="compare">高亮扩写</option>
                  {!readingActive.expansionLevel && <option value="source">仅看原稿</option>}
                </select>
                {versions.length>0 && <select aria-label="历史版本" value={versionKey} onChange={event=>{setVersionKey(event.target.value); setCompareVersions(!!event.target.value);}}>
                  <option value="">当前版本</option>
                  {versions.map(entry=><option key={entry.key} value={entry.key}>{new Date(entry.date).toLocaleString()} · {expansionWords(entry.content)} 字</option>)}
                </select>}
                {version ? <>
                  <button type="button" className="secondary-action" onClick={()=>setCompareVersions(!comparing)}>{comparing?'单独预览历史版':'与当前版对比'}</button>
                  <span>{version.model || '历史版本'} · {version.direction || '未指定方向'} · {version.children.length} 个自动子节</span>
                  <button type="button" className="secondary-action" disabled={blocked || interrupted} onClick={()=>void restore(false)}>恢复正文</button>
                  {!!version.children.length && <button type="button" className="secondary-action" disabled={blocked || interrupted} onClick={()=>void restore(true)}>连同子目录恢复</button>}
                </> : <>
                  <span role="status">{previewBusy || review?.records[activeId]?.model}</span>
                  {sources.length > 0 && <button type="button" className="secondary-action" onClick={()=>setSourcesOpen(true)}>参考资料（{sources.length}）</button>}
                  <FigureTools key={activeId} {...payload} nodeId={activeId} content={expandedContent} sourceBlocks={hideSource ? undefined : sourceBlocks} chapterTitle={readingActive.title} defaults={settings} disabled={blocked || interrupted || previewLoading || mode==='source'} save={content=>saveChange({action:'figure',id:activeId,content,expected:expandedContent})}/>
                  <button type="button" className="secondary-action" disabled={!!previewBusy} title={previewBusy || undefined}
                    onClick={() => { setRewriteDirection(''); }}>{firstExpansion ? '扩写本节' : '重新扩写'}</button>
                </>}
              </>
              : <>
                <select aria-label="重新扩写范围" value={rewriteScope} onChange={event=>setRewriteScope(event.target.value)}>
                  <option value="current">仅本节正文</option>
                  <option value="tree" disabled={!!sections.find(s=>s.id===activeId && (s.synthetic || s.level>=9))}>重建自动下级目录</option>
                  {Object.values(review?.owners || {}).includes(activeId) && <option value="keep">保留目录并重写自动子节</option>}
                </select>
                <input type="number" aria-label="重写目标字数" placeholder={firstExpansion ? '新增字数（可选）' : '沿用原篇幅'} min={100} max={200000} value={rewriteWords} onChange={event=>setRewriteWords(event.target.value)}/>
                <label>{firstExpansion ? '本节扩写方向' : '重新扩写方向'}
                  <textarea autoFocus required rows={3} maxLength={4000} disabled={blocked}
                    placeholder={rewriteScope==='current' && overviewSections.has(activeId) ? '用一段话概括本节目标和整体思路，细节留给下文。' : '例如：减少背景介绍，重点写实施步骤和验收方法。'}
                    value={rewriteDirection} onChange={event => setRewriteDirection(event.target.value)} />
                </label>
                <span>{rewriteScope==='current' && overviewSections.has(activeId) ? '概述默认约 500 字，优先一段，最多两段，不带入原图表。下一步可逐项确认。' : rewriteScope==='current' && existingMode==='replace' ? '将整节重新生成，不带入原有文字和图表。下一步可确认字数和图型。' : <>{removedFigures > 0 && `将移除 ${removedFigures} 张旧扩写配图，保留手动插入的素材。`}{rewriteScope !== 'current' ? '成功后同步更新自动子节，原稿与手动目录保留。' : firstExpansion ? '只扩写当前小节，保留原稿和已有配图。' : '成功后只替换本节扩写内容。'}</>}</span>
                <button type="button" className="secondary-action" disabled={blocked}
                  onClick={() => setRewriteDirection(null)}>取消</button>
                <button type="button" className="primary-action" disabled={blocked || interrupted || !rewriteDirection.trim() || (!!rewriteWords && (!Number.isInteger(Number(rewriteWords)) || Number(rewriteWords)<100 || Number(rewriteWords)>200000))}
                  onClick={() => void start(false, { id: activeId, direction: rewriteDirection.trim() })}>{firstExpansion ? '确认扩写本节' : '确认重新扩写'}</button>
              </>
          )}
          {rewriteDirection === null && <button type="button" className="primary-action" onClick={closePreview}>确定</button>}
        </footer>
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
