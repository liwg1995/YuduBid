import { BidDocumentTools, BidOutputDialog, IssueRows, type BidDocumentTool } from '../components/BidDocumentTools';
import { LastWordExport, LayoutComparison } from '../components/BidWordRecheck';
import type { BidOutputCheck, BidOutputIssue, ChapterPointer, LastBidExport, LayoutSummary } from '../../../shared/types/contracts/bidOutput';
import { PAPER_DIMENSIONS } from '../../../shared/types/exportFormat';
import { contentArea } from '../../../shared/utils/templateTable.mjs';
import { isCurrentWordExportEvent, requireWordExportSuccess } from '../../../shared/utils/wordExportFeedback';
import './planWorkspace.css';
import { contentChapters, skipsOverview, isBookProtected } from '../../../shared/utils/planChapters.mjs';
import { launchGeneration, type LaunchGeneration } from '../services/generationLaunch';
import { useFigureCheck } from '../components/useFigureCheck';
import { repeatedParagraphs } from '../../../shared/utils/expansionText.mjs';
import ExpansionSettings from '../components/ExpansionSettings';
import PlanExpansionPage from './PlanExpansionPage';
import { buildScoringResponse } from '../services/scoringResponse';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import DocumentAnalysisPage from './DocumentAnalysisPage';
import GenerationSettingsPage, { type GenerationSettingsNavigation } from './GenerationSettingsPage';
import BidAnalysisPage from './BidAnalysisPage';
import OutlineEditPage from './OutlineEditPage';
import GlobalFactsPage from './GlobalFactsPage';
import ContentEditPage from './ContentEditPage';
import ExpandChapterPicker from '../components/ExpandChapterPicker';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import BidSnapshotDialog from '../components/BidSnapshotDialog';
import ModernTechnicalProjects from '../components/ModernTechnicalProjects';
import ModernTechnicalWorkflow, { type WorkflowAction, type WorkflowStepStatus } from '../components/ModernTechnicalWorkflow';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import './modernExpand.css';
import BidWordExportDialog from '../../export-format/components/BidWordExportDialog';
import { useTechnicalPlanWorkflow } from '../hooks/useTechnicalPlanWorkflow';
import { getBidAnalysisTasks } from '../services/bidAnalysisWorkflow';
import { AppSwitch, AgentFloatingPanel, FloatingToolbar, MarkdownRenderer, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, ToolbarDocumentIcon, isLibreOfficeRequiredMessage, useAppDialog, useDocumentParseNotice, useToast } from '../../../shared/ui';
import { countReadableWords } from '../../../shared/utils/wordCount';
import { technicalProjectKey } from '../../../shared/types/contracts/technicalPlan';
import type { BackgroundTaskState, BidAnalysisTasks, ContentGenerationOptions, ContentTableRequirement, GlobalFactGroupState, TechnicalPlanProject, TechnicalPlanProjectList, TechnicalPlanState, TechnicalPlanStep, TechnicalPlanWorkflowKind } from '../types';
import type { BidExportTemplateRecord, BidWordExportMode, OutlineData, OutlineItem, WordExportProgressEvent } from '../../../shared/types';
import type { AgentHostStatus, AgentRunResult, WordLayoutAuditResult } from '../../../shared/types/ipc';
import type { SectionId } from '../../../shared/types/navigation';
import type { PluginNavigationTarget } from '../../../shared/types/plugin';

const steps: TechnicalPlanStep[] = [
  'document-analysis',
  'generation-settings',
  'bid-analysis',
  'outline-generation',
  'global-facts',
  'content-edit',
  'expand',
];

const stepLabels: Record<TechnicalPlanStep, string> = {
  'document-analysis': '上传招标文件',
  'generation-settings': '生成设置',
  'bid-analysis': '招标文件解析',
  'outline-generation': '目录生成',
  'global-facts': '全局事实设定',
  'content-edit': '生成正文',
  expand: '扩写改写',
};

const resetState = {
  workflowKind: 'technical-plan' as TechnicalPlanWorkflowKind,
  step: 'document-analysis' as TechnicalPlanStep,
  tenderFile: null,
  bidSections: [],
  selectedBidSectionId: '',
  bidSectionSource: 'heading' as const,
  bidSectionExtractionTask: undefined,
  originalPlanFile: null,
  projectOverview: '',
  techRequirements: '',
  responseFileRequirements: '',
  bidAnalysisMode: 'key' as const,
  bidAnalysisTasks: {},
  bidAnalysisProgress: 0,
  outlineMode: 'aligned' as const,
  referenceKnowledgeDocumentIds: [] as string[],
  bidAnalysisTask: undefined,
  outlineGenerationTask: undefined,
  globalFactsTask: undefined,
  globalFacts: [] as GlobalFactGroupState[],
  contentGenerationTask: undefined,
  contentGenerationOptions: undefined,
  generationSettingsSnapshot: undefined,
  contentGenerationSections: {},
  contentGenerationPlans: {},
  contentGenerationRuntime: undefined,
  outlineData: null,
};



function findOutlineItem(items: OutlineItem[], itemId: string): OutlineItem | null {
  for (const item of items) {
    if (item.id === itemId) {
      return item;
    }
    if (item.children?.length) {
      const found = findOutlineItem(item.children, itemId);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function countMermaidDiagrams(content: string) {
  const mermaidBlocks = (String(content || '').match(/```mermaid[\s\S]*?```/gi) || []).length;
  const mermaidInkImages = (String(content || '').match(/https:\/\/mermaid\.ink\/img\//gi) || []).length;
  return mermaidBlocks + mermaidInkImages;
}

function countOutlineMermaidDiagrams(items: OutlineItem[]) {
  return contentChapters(items).reduce((sum, item) => sum + countMermaidDiagrams(item.content || ''), 0);
}

function getLeafContent(item: OutlineItem, sections: TechnicalPlanState['contentGenerationSections']) {
  return sections[item.id]?.content || item.content || '';
}

interface ExportProgressState {
  open: boolean;
  running: boolean;
  progress: number;
  message: string;
  warnings: string[];
  mermaidCount: number;
  filePath?: string;
  error?: string;
  combinedBusiness?: boolean;
  layoutChecking?: boolean;
  layoutAudit?: WordLayoutAuditResult;
  previousAudit?: LayoutSummary;
  issues?: BidOutputIssue[];
  chapters?: ChapterPointer[];
  layoutError?: string;
}

const initialExportProgress: ExportProgressState = {
  open: false,
  running: false,
  progress: 0,
  message: '',
  warnings: [],
  mermaidCount: 0,
};

const MAX_UI_TASK_LOGS = 80;

function hasOwnField<T extends object>(value: T, field: PropertyKey) {
  return Object.prototype.hasOwnProperty.call(value, field);
}

function trimTaskLogs(task?: BackgroundTaskState): BackgroundTaskState | undefined {
  if (!task?.logs || task.logs.length <= MAX_UI_TASK_LOGS) {
    return task;
  }

  return { ...task, logs: task.logs.slice(-MAX_UI_TASK_LOGS) };
}

function areRequiredBidAnalysisTasksReady(tasks: BidAnalysisTasks, scope: 'technical' | 'business' | 'complete') {
  return getBidAnalysisTasks('key', scope).every((task) => {
    const state = tasks[task.id];
    return state?.status === 'success' && state.content.trim();
  });
}

function clearOutlineContent(items: OutlineItem[]): OutlineItem[] {
  return items.map((item) => {
    const { content: _content, children, ...rest } = item;
    return children?.length ? { ...rest, children: clearOutlineContent(children) } : rest;
  });
}

function updateOutlineItemContent(items: OutlineItem[], itemId: string, content: string): OutlineItem[] {
  return items.map((item) => {
    if (item.id === itemId) {
      return { ...item, content };
    }

    return item.children?.length
      ? { ...item, children: updateOutlineItemContent(item.children, itemId, content) }
      : item;
  });
}

function resetGeneratedContent(outlineData: OutlineData): OutlineData {
  return {
    ...outlineData,
    outline: clearOutlineContent(outlineData.outline),
  };
}

interface TechnicalPlanHomeProps {
  workflowKind?: TechnicalPlanWorkflowKind;
  navigationTarget?: PluginNavigationTarget | null;
  onSectionChange?: (section: SectionId) => void;
}

interface TechnicalPlanWorkbenchProps extends TechnicalPlanHomeProps {
  projectId?: string;
  projectName?: string;
  onBackToProjects?: () => void;
}

function hasWorkflowSpecificProgress(state: TechnicalPlanState) {
  return Boolean(
    state.originalPlanFile
    || state.outlineData
    || state.globalFacts.length
    || Object.keys(state.contentGenerationSections).length
    || ['outline-generation', 'global-facts', 'content-edit', 'expand'].includes(state.step),
  );
}

const taskStatusLabels: Record<string, string> = {
  running: '运行中',
  pausing: '暂停中',
  stopping: '停止中',
  stopped: '已停止',
  paused: '已暂停',
  success: '已完成',
  error: '失败',
};

const expandTableOptions: Array<{ value: ContentTableRequirement; label: string; description: string }> = [
  { value: 'none', label: '不要', description: '只扩写文字，不新增表格。' },
  { value: 'light', label: '少量', description: '仅在验收、风险、分工等适合时补少量表格。' },
  { value: 'moderate', label: '适中', description: '允许为所选章节适度补充表格。' },
  { value: 'heavy', label: '较多', description: '更积极地补充表格，但仍避免硬插。' },
];

function TechnicalPlanWorkbench({ workflowKind = 'technical-plan', projectId, projectName, navigationTarget, onBackToProjects, onSectionChange }: TechnicalPlanWorkbenchProps) {
  const { hydrated, state, setState } = useTechnicalPlanWorkflow(workflowKind, projectId);
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const { showDocumentParseNotice } = useDocumentParseNotice();
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  const stepPromptPendingRef = useRef(false);
  const [settingsNavigation, setSettingsNavigation] = useState<GenerationSettingsNavigation | null>(null);
  const generationSettingsSaveRef = useRef<(() => Promise<boolean>) | null>(null);
  const reportDraftDirty = useCallback((dirty: boolean) => {
    draftDirtyRef.current = dirty;
    setDraftDirty(dirty);
  }, []);
  const confirmDiscardDraft = useCallback(async () => {
    if (!draftDirtyRef.current) return true;
    if (state.step === 'generation-settings' && generationSettingsSaveRef.current) {
      return generationSettingsSaveRef.current();
    }
    return confirm({
      title: '当前内容尚未保存',
      description: '离开后，本次尚未保存的修改会丢失。',
      confirmLabel: '放弃修改并继续',
    });
  }, [confirm, state.step]);
  useEffect(() => {
    if (!draftDirty) return undefined;
    return registerNavigationBlocker(() => confirmDiscardDraft());
  }, [draftDirty, state.step, confirmDiscardDraft]);

  useEffect(() => {
    if (!hydrated || !navigationTarget?.viewId || navigationTarget.projectId !== projectId) return;
    setState((current) => current.step === navigationTarget.viewId ? current : { ...current, step: navigationTarget.viewId! });
  }, [hydrated, navigationTarget, projectId, setState]);
  const [tenderMarkdown, setTenderMarkdown] = useState('');
  const [originalPlanMarkdown, setOriginalPlanMarkdown] = useState('');
  const [reviewTool, setReviewTool] = useState<BidDocumentTool | null>(null);
  const checkingBlind = reviewTool === 'blind';
  const [blindStatus,setBlindStatus] = useState<{confirmed:boolean;count:number}>();
  const [preflight,setPreflight] = useState<{report:BidOutputCheck; resolve:(ok:boolean) => void}>();
  const [jumpTo,setJumpTo] = useState<ChapterPointer>();
  const [exportProgress, setExportProgress] = useState<ExportProgressState>(initialExportProgress);
  const [checkingExport, setCheckingExport] = useState(false);
  const exportLock = useRef(false);
  useEffect(() => () => { exportLock.current = false; }, [workflowKind, projectId]);
  const [exportChoiceOpen, setExportChoiceOpen] = useState(false);
  const [technicalVolumeOpen, setTechnicalVolumeOpen] = useState(false);
  const [technicalVolumeDraftIds, setTechnicalVolumeDraftIds] = useState<string[]>([]);
  const [contentEditSelectedItemId, setContentEditSelectedItemId] = useState('');
  const [expandStarting, setExpandStarting] = useState(false);
  const expandStartingRef = useRef(false);
  const [expandSelectedItemIds, setExpandSelectedItemIds] = useState<Set<string>>(new Set());
  const [previewExpandItemId, setPreviewExpandItemId] = useState('');
  const [expandTargetWords, setExpandTargetWords] = useState(0);
  const [expandConcurrency, setExpandConcurrency] = useState(3);
  const [expandConsistencyAudit, setExpandConsistencyAudit] = useState(true);
  const [expandTableRequirement, setExpandTableRequirement] = useState<ContentTableRequirement>('none');
  const [expandFigures,setExpandFigures] = useState<Partial<ContentGenerationOptions>>({});
  const [expandUseMermaidImages, setExpandUseMermaidImages] = useState(false);
  const [expandUseHtmlImages, setExpandUseHtmlImages] = useState(false);
  const [expandMaxHtmlImages, setExpandMaxHtmlImages] = useState(10);
  const [expandUseTechnicalDiagrams, setExpandUseTechnicalDiagrams] = useState(false);
  const [expandUseAiImages, setExpandUseAiImages] = useState(false);
  const [expandMaxAiImages, setExpandMaxAiImages] = useState(2);
  const [expandImageModelAvailable, setExpandImageModelAvailable] = useState(false);
  const [expandTechnicalDiagramAvailable, setExpandTechnicalDiagramAvailable] = useState(false);
  const [agentStatus, setAgentStatus] = useState<AgentHostStatus | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRunResult | null>(null);
  const [agentPlanning, setAgentPlanning] = useState(false);
  const [agentContinuousStatus, setAgentContinuousStatus] = useState<'idle' | 'running' | 'paused' | 'blocked' | 'completed'>('idle');
  const [agentContinuousMessage, setAgentContinuousMessage] = useState('一次确认后，自动衔接解析、目录、全局事实和正文生成。');
  const agentContinuousLaunchingRef = useRef(false);
  const agentContinuousPersistenceReadyRef = useRef(false);
  const activeIndex = steps.indexOf(state.step);
  const pendingBidReview = workflowKind === 'technical-plan' && !!state.bidAnalysisTask?.stats?.bidReview && state.bidAnalysisTask.status !== 'stopped';
  const scope = state.contentGenerationOptions?.bidGenerationScope ?? 'technical';
  const bidAnalysisReady = !pendingBidReview && areRequiredBidAnalysisTasksReady(state.bidAnalysisTasks, scope);
  const generationSettingsStale = Boolean(state.generationSettingsSnapshot && (
    state.generationSettingsSnapshot.minimumWords !== (state.contentGenerationOptions?.minimumWords || 0)
    || (state.generationSettingsSnapshot.maximumWords || 0) !== (state.contentGenerationOptions?.maximumWords || 0)
    || (state.generationSettingsSnapshot.sectionWords || 0) !== (state.contentGenerationOptions?.sectionWords || 0)
  ));
  const pendingGlobalFacts = state.contentGenerationOptions?.missingFactPolicy === 'placeholder'
    ? state.globalFacts.filter((group) => group.content.includes('【待填写】'))
    : [];
  const globalFactsPolicyStale = Boolean(state.globalFactsTask?.stats?.globalFactsPolicy && state.globalFactsTask.stats.globalFactsPolicy !== (state.contentGenerationOptions?.missingFactPolicy || 'infer'));
  const globalFactsReady = state.globalFacts.length > 0 && state.globalFactsTask?.status === 'success' && pendingGlobalFacts.length === 0 && !globalFactsPolicyStale;
  const contentTaskStatus = state.contentGenerationTask?.status;
  const isContentGenerating = contentTaskStatus === 'running' || contentTaskStatus === 'pausing';
  const isContentPaused = contentTaskStatus === 'paused';
  const [includeToc, setIncludeToc] = useState(false);
  const figureCheck = useFigureCheck({workflowKind,projectId}, state.outlineData?.outline || [], isContentGenerating || isContentPaused, (item,content)=>saveChapterContent(item,content));
  const isExporting = checkingExport || exportProgress.running;
  const hasOriginalPlan = Boolean(state.originalPlanFile);
  const [originalPlanBusy, setOriginalPlanBusy] = useState(false);
  const outlineLeaves = useMemo(() => state.outlineData?.outline ? contentChapters(state.outlineData.outline) : [], [state.outlineData]);
  const writableChapters = useMemo(() => outlineLeaves.filter(item => !isBookProtected(item) && !skipsOverview(item, state.contentGenerationOptions?.overviewOverrides)),
    [outlineLeaves, state.contentGenerationOptions?.overviewOverrides]);
  const generatedLeaves = useMemo(
    () => writableChapters.filter((item) => getLeafContent(item, state.contentGenerationSections).trim()),
    [writableChapters, state.contentGenerationSections],
  );
  const generatedLeafIdSet = useMemo(() => new Set(generatedLeaves.map((item) => item.id)), [generatedLeaves]);
  const selectedExpandLeaves = useMemo(
    () => generatedLeaves.filter((item) => expandSelectedItemIds.has(item.id)),
    [expandSelectedItemIds, generatedLeaves],
  );
  const selectedExpandWords = useMemo(
    () => selectedExpandLeaves.reduce((sum, item) => sum + countReadableWords(getLeafContent(item, state.contentGenerationSections)), 0),
    [selectedExpandLeaves, state.contentGenerationSections],
  );
  const previewExpandItem = state.outlineData?.outline && previewExpandItemId ? findOutlineItem(state.outlineData.outline, previewExpandItemId) : null;
  const previewExpandContent = previewExpandItem
    ? getLeafContent(previewExpandItem, state.contentGenerationSections)
    : '';
  const expandTaskStatus = state.contentGenerationTask?.status || 'idle';
  const expandContentStats = state.contentGenerationTask?.stats?.content;
  const expandPhase = expandContentStats?.phase || state.contentGenerationRuntime?.phase || '';
  const expandRunning = expandTaskStatus === 'running' || expandTaskStatus === 'pausing' || expandTaskStatus === 'stopping';
  const expandStopping = expandTaskStatus === 'stopping';
  const expandPaused = expandTaskStatus === 'paused';
  const expandDone = expandTaskStatus === 'success';
  const expandFailed = expandTaskStatus === 'error';
  const expandTotal = expandContentStats?.expansion_total || selectedExpandLeaves.length || 0;
  const expandCompleted = expandContentStats?.expansion_completed || 0;
  const auditGroupTotal = expandContentStats?.audit_group_total || 0;
  const auditGroupCompleted = expandContentStats?.audit_group_completed || 0;
  const auditFixTotal = expandContentStats?.audit_fix_total || 0;
  const auditFixCompleted = expandContentStats?.audit_fix_completed || 0;
  const planningTotal = expandContentStats?.planning_total || 0;
  const planningCompleted = expandContentStats?.planning_completed || 0;
  const illustrationTotal = expandContentStats?.illustration_total || 0;
  const illustrationCompleted = expandContentStats?.illustration_completed || 0;
  const expandProgress = expandDone
    ? 100
    : expandPhase === 'planning'
      ? planningTotal ? Math.round((planningCompleted / planningTotal) * 100) : 0
      : expandPhase === 'illustrating'
        ? illustrationTotal ? Math.round((illustrationCompleted / illustrationTotal) * 100) : 0
        : expandPhase === 'auditing'
      ? auditFixTotal
        ? Math.round((auditFixCompleted / auditFixTotal) * 100)
        : auditGroupTotal
          ? Math.round((auditGroupCompleted / auditGroupTotal) * 100)
          : 0
      : expandTotal
        ? Math.round((expandCompleted / expandTotal) * 100)
        : 0;
  const expandProgressText = expandDone
    ? '正文任务已完成'
      : expandFailed
      ? state.contentGenerationTask?.error || '扩写失败'
      : expandTaskStatus === 'stopped'
        ? '扩写已停止'
      : expandPhase === 'planning'
        ? `配图编排 ${planningCompleted}/${planningTotal || 1}`
        : expandPhase === 'illustrating'
          ? `配图生成 ${illustrationCompleted}/${illustrationTotal || 1}`
          : expandPhase === 'auditing'
        ? auditFixTotal
          ? `一致性修复 ${auditFixCompleted}/${auditFixTotal}`
          : `一致性审计 ${auditGroupCompleted}/${auditGroupTotal || 1}`
        : expandRunning
          ? `扩写进度 ${expandCompleted}/${expandTotal || selectedExpandLeaves.length || 1}`
          : '尚未开始';
  const expandLatestLog = state.contentGenerationTask?.logs?.slice(-1)[0] || '';
  const expandStatusDescription = expandDone
    ? '可返回上一步查看扩写后的正文。'
    : expandLatestLog || (expandTaskStatus === 'stopped' ? '扩写已停止，已保留当前已完成内容，可重新开始。' : '选择小节并设置扩写参数后即可开始。');
  const expandStatusClass = ['running', 'pausing', 'stopping', 'stopped', 'paused', 'success', 'error'].includes(expandTaskStatus) ? expandTaskStatus : 'idle';
  useEffect(() => {
    if (state.step!=='generation-settings' || workflowKind!=='technical-plan' || !hydrated || !state.tenderFile || !projectId || checkingBlind) return;
    let active=true;
    void window.yibiao?.export.reviewBidDocument({projectId,action:'status'}).then(result => {
      if (active) setBlindStatus(result);
    }).catch(() => { if (active) setBlindStatus(undefined); });
    return () => { active=false; };
  }, [hydrated,projectId,workflowKind,state.step,state.tenderFile?.contentHash,state.tenderFile?.writing?.id,state.selectedBidSectionId,scope,checkingBlind]);
  const isNextDisabled = activeIndex >= steps.length - 1
    || (state.step === 'document-analysis' && !state.tenderFile)
    || (state.step === 'bid-analysis' && !bidAnalysisReady)
    || (state.step === 'outline-generation' && (!state.outlineData || generationSettingsStale))
    || (state.step === 'global-facts' && !globalFactsReady);
  const nextTooltip = state.step === 'document-analysis' && !state.tenderFile
    ? '上传完招标文件后才能进入下一步'
      : state.step === 'bid-analysis' && pendingBidReview ? '请先应用新解析或保留原稿'
      : state.step === 'bid-analysis' && !bidAnalysisReady
      ? '招标文件解析完成后才能进入目录生成'
      : state.step === 'outline-generation' && (!state.outlineData || generationSettingsStale)
        ? generationSettingsStale ? '生成设置已变更，请保存后继续' : '目录生成完成后才能进入全局事实设定'
        : state.step === 'global-facts' && !globalFactsReady
          ? pendingGlobalFacts.length ? `请先补齐 ${pendingGlobalFacts.length} 个事实大项中的【待填写】` : globalFactsPolicyStale ? '事实处理方式已变更，请重新解析全局事实' : '全局事实设定完成后才能进入正文生成'
          : activeIndex >= steps.length - 1
            ? '当前已经是最后一步'
            : `进入${stepLabels[steps[activeIndex + 1]]}`;

  useEffect(() => {
    let mounted = true;
    window.yibiao?.agent.getStatus().then((status) => {
      if (mounted) setAgentStatus(status);
    }).catch(() => {
      if (mounted) setAgentStatus(null);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setAgentRun(null);
  }, [state.tenderFile, state.bidAnalysisProgress, state.outlineData, state.globalFacts.length, state.contentGenerationSections]);

  useEffect(() => {
    agentContinuousPersistenceReadyRef.current = false;
    agentContinuousLaunchingRef.current = false;
    setAgentContinuousStatus('idle');
    setAgentContinuousMessage('一次确认后，自动衔接解析、目录、全局事实和正文生成。');
    const agentBridge = window.yibiao?.agent;
    if (!projectId || !agentStatus?.enabled || !agentBridge) return;
    let mounted = true;
    agentBridge.getContinuousRun({ workflowKind, projectId }).then((run) => {
      if (!mounted) return;
      if (run) {
        setAgentContinuousStatus(run.status);
        setAgentContinuousMessage(run.status === 'running' ? '正在恢复上次连续执行并检查项目进度…' : run.message);
      }
      agentContinuousPersistenceReadyRef.current = true;
    }).catch(() => {
      if (mounted) agentContinuousPersistenceReadyRef.current = true;
    });
    return () => { mounted = false; };
  }, [agentStatus?.enabled, projectId, workflowKind]);

  useEffect(() => {
    const agentBridge = window.yibiao?.agent;
    if (!projectId || !agentBridge || agentContinuousStatus === 'idle' || !agentContinuousPersistenceReadyRef.current) return;
    agentBridge.saveContinuousRun({
      workflowKind,
      projectId,
      status: agentContinuousStatus,
      message: agentContinuousMessage,
    }).catch(() => undefined);
  }, [agentContinuousMessage, agentContinuousStatus, projectId, workflowKind]);

  useEffect(() => {
    if (state.step !== 'expand') {
      return;
    }
    const savedOptions = state.contentGenerationOptions;
    setExpandConcurrency(Math.max(1, Math.round(Number(savedOptions?.contentConcurrency || 3))));
    setExpandConsistencyAudit(savedOptions?.enableConsistencyAudit ?? true);
    setExpandTableRequirement(savedOptions?.tableRequirement || 'none');
    setExpandFigures({visioMode:savedOptions?.visioMode,useVisioImages:savedOptions?.useVisioImages,visio:savedOptions?.visio,visioChapters:savedOptions?.visioChapters,vectorAppearance:savedOptions?.vectorAppearance,illustrateEverySection:savedOptions?.illustrateEverySection,maxFiguresPerSection:savedOptions?.maxFiguresPerSection,figureIndex:savedOptions?.figureIndex,useSvgImages:savedOptions?.useSvgImages ?? true, imageQuantity:savedOptions?.imageQuantity ?? (savedOptions ? 100 : 30),svgMode:savedOptions?.svgMode,figureTheme:savedOptions?.figureTheme,figureStyle:savedOptions?.figureStyle});
    setExpandUseMermaidImages(Boolean(savedOptions?.useMermaidImages ?? false));
    setExpandUseHtmlImages(Boolean(savedOptions?.useHtmlImages ?? false));
    setExpandMaxHtmlImages(Math.max(0, Math.min(30, Math.round(Number(savedOptions?.maxHtmlImages ?? 10) || 0))));
    setExpandUseTechnicalDiagrams(Boolean(savedOptions?.useTechnicalDiagrams ?? false));
    setExpandUseAiImages(Boolean(savedOptions?.useAiImages ?? false));
    setExpandMaxAiImages(Math.max(0, Math.round(Number(savedOptions?.maxAiImages || 2))));
  }, [state.contentGenerationOptions, state.step]);

  useEffect(() => {
    if (state.step !== 'expand') {
      return;
    }
    window.yibiao?.config.load()
      .then((config) => {
        const available = config?.image_model?.status === 'available';
        const technicalDiagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
        setExpandImageModelAvailable(available);
        setExpandTechnicalDiagramAvailable(technicalDiagramAvailable);
        if (!available) {
          setExpandUseAiImages(false);
        }
        if (!technicalDiagramAvailable) {
          setExpandUseTechnicalDiagrams(false);
        } else if (state.contentGenerationOptions?.useTechnicalDiagrams === true) {
          setExpandUseTechnicalDiagrams(true);
        }
      })
      .catch(() => {
        setExpandImageModelAvailable(false);
        setExpandTechnicalDiagramAvailable(false);
        setExpandUseAiImages(false);
        setExpandUseTechnicalDiagrams(false);
      });
  }, [state.contentGenerationOptions?.useTechnicalDiagrams, state.step]);

  useEffect(() => {
    if (state.step !== 'expand' || !state.outlineData?.outline?.length) {
      return;
    }
    setExpandSelectedItemIds((prev) => {
      const retained = new Set(Array.from(prev).filter((itemId) => generatedLeafIdSet.has(itemId)));
      if (retained.size) {
        return retained;
      }
      const selectedItem = contentEditSelectedItemId ? findOutlineItem(state.outlineData?.outline || [], contentEditSelectedItemId) : null;
      const selectedLeafIds = selectedItem
        ? contentChapters([selectedItem]).map((item) => item.id).filter((itemId) => generatedLeafIdSet.has(itemId))
        : [];
      return new Set(selectedLeafIds.length ? selectedLeafIds : generatedLeaves.slice(0, 1).map((item) => item.id));
    });
  }, [contentEditSelectedItemId, generatedLeafIdSet, generatedLeaves, state.outlineData, state.step]);

  const applyStep = (step: TechnicalPlanStep) => {
    setState((prev) => ({ ...prev, step }));
    window.yibiao?.technicalPlan.updateStep({ workflowKind, projectId, step }).catch((error) => {
      showToast(error instanceof Error ? error.message : '保存技术方案步骤失败', 'error');
    });
  };
  const switchStep = (step: TechnicalPlanStep) => {
    if (step === state.step || stepPromptPendingRef.current) return;
    if (state.step === 'generation-settings' && generationSettingsSaveRef.current) {
      if (originalPlanBusy) return;
      stepPromptPendingRef.current = true;
      void generationSettingsSaveRef.current().then((saved) => { if (saved) applyStep(step); })
        .finally(() => { stepPromptPendingRef.current = false; });
      return;
    }
    if (draftDirtyRef.current) {
      stepPromptPendingRef.current = true;
      void confirmDiscardDraft().then((accepted) => { if (accepted) applyStep(step); }).finally(() => { stepPromptPendingRef.current = false; });
      return;
    }
    applyStep(step);
  };
  const [openKnowledge, setOpenKnowledge] = useState(false);
  useEffect(() => { if (state.step === 'generation-settings') setOpenKnowledge(false); }, [state.step]);
  const startPlanTask: LaunchGeneration = (method, input) => launchGeneration(method, input, async description => {
    const accepted = await confirm({ title:'部分参考资料不可用', description, confirmLabel:'跳过并继续', cancelLabel:'重新选择' });
    if (!accepted) {
      setOpenKnowledge(true);
      setAgentContinuousStatus(current=>current==='running' ? 'blocked' : current);
      switchStep('generation-settings');
    }
    return accepted;
  });

  const returnToProjects = async () => {
    if (onBackToProjects && await confirmDiscardDraft()) onBackToProjects();
  };

  const goToOffset = (offset: number) => {
    const nextStep = steps[activeIndex + offset];
    if (nextStep) {
      switchStep(nextStep);
    }
  };

  const bidAgentActionLabels: Record<string, string> = {
    'document-analysis': '上传招标文件',
    'bid-analysis': '解析招标文件',
    'outline-generation': '生成技术方案目录',
    'global-facts': '生成全局事实',
    'content-generation': '配置并生成正文',
    'review-and-export': '复核并导出',
    'wait-active-task': '等待当前任务完成',
  };

  async function planBidNextStep() {
    if (!projectId || !window.yibiao?.agent) return;
    setAgentPlanning(true);
    setAgentRun(null);
    try {
      const result = await window.yibiao.agent.runShadow({
        goal: '检查当前招投标技术方案进度并推荐一个安全的下一步',
        context: { workflowKind, projectId },
      });
      setAgentRun(result);
      showToast('招投标 Agent 已完成下一步规划', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '招投标 Agent 规划失败', 'error');
    } finally {
      setAgentPlanning(false);
    }
  }

  async function executeBidAgentRecommendation() {
    const action = agentRun?.shadowEvaluation?.agentAction;
    if (!action || !projectId) return;
    if (action === 'wait-active-task') {
      showToast('当前已有技术方案任务运行，请等待完成', 'info');
      return;
    }
    const stepByAction: Partial<Record<string, TechnicalPlanStep>> = {
      'document-analysis': 'document-analysis',
      'content-generation': 'content-edit',
      'review-and-export': 'expand',
    };
    if (stepByAction[action]) {
      switchStep(stepByAction[action]!);
      showToast(action === 'content-generation' ? '请确认正文生成配置后启动任务' : action === 'review-and-export' ? '请复核正文后按需导出' : '请先上传招标文件', 'info');
      setAgentRun(null);
      return;
    }
    const confirmed = await confirm({
      title: '确认执行 Agent 建议',
      description: `将为“${projectName || state.projectName || '技术方案项目'}”执行“${bidAgentActionLabels[action] || action}”。该操作调用原有后台任务，可能产生模型费用并更新当前项目。`,
      confirmLabel: '确认执行',
      cancelLabel: '取消',
    });
    if (!confirmed) return;
    try {
      if (action === 'bid-analysis') {
        if (!state.contentGenerationOptions) { switchStep('generation-settings'); showToast('请先保存本次生成设置', 'info'); return; }
        await window.yibiao?.tasks.startBidAnalysis({ workflowKind, projectId, mode: state.bidAnalysisMode, force_rerun: false });
        switchStep('bid-analysis');
      } else if (action === 'outline-generation') {
        if (!state.contentGenerationOptions) { switchStep('generation-settings'); showToast('请先保存本次生成设置', 'info'); return; }
        if (!await startPlanTask('startOutlineGeneration',{
          workflowKind,
          projectId,
          mode: state.outlineMode,
          responseFileRequirements: state.responseFileRequirements,
          reference_knowledge_document_ids: state.referenceKnowledgeDocumentIds,
        })) return;
        switchStep('outline-generation');
      } else if (action === 'global-facts') {
        if (!await startPlanTask('startGlobalFactsGeneration',{ workflowKind, projectId })) return;
        switchStep('global-facts');
      }
      setAgentRun(null);
      showToast(`${bidAgentActionLabels[action] || '任务'}已在后台启动`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '执行 Agent 建议失败', 'error');
    }
  }

  const startBidAgentContinuousRun = async () => {
    if (!projectId) return;
    if (!state.tenderFile) {
      switchStep('document-analysis');
      showToast('请先上传招标文件', 'info');
      return;
    }
    if (!state.contentGenerationOptions || generationSettingsStale) {
      switchStep('generation-settings');
      showToast(generationSettingsStale ? '生成设置已变更，请保存后再继续' : '请先保存本次生成设置', 'info');
      return;
    }
    const confirmed = await confirm({
      title: '确认连续执行',
      description: `Agent 将为“${projectName || state.projectName || '技术方案项目'}”依次启动尚未完成的招标解析、目录、全局事实和正文生成。每一步都复用当前后台任务与配置，可能产生模型费用；失败或需要人工处理时会自动停下，最终导出仍由你确认。`,
      confirmLabel: '开始连续执行',
      cancelLabel: '取消',
    });
    if (!confirmed) return;
    setAgentRun(null);
    setAgentContinuousStatus('running');
    setAgentContinuousMessage('正在检查已有成果并安排下一项任务…');
  };

  const pauseBidAgentContinuousRun = () => {
    setAgentContinuousStatus('paused');
    setAgentContinuousMessage('连续执行已暂停；当前后台任务不受影响，完成后不会自动启动下一步。');
  };

  useEffect(() => {
    if (agentContinuousStatus !== 'running' || !projectId || agentContinuousLaunchingRef.current) return;

    if (state.consistencyTask && ['running','stopping'].includes(state.consistencyTask.status)) {
      setAgentContinuousMessage('正在核对正文一致性…');
      return;
    }
    if (state.scheduleTask && ['running', 'pausing', 'stopping'].includes(state.scheduleTask.status)) {
      setAgentContinuousMessage('正在生成专项附表…');
      return;
    }
    if (state.revisionTask && ['running', 'pausing', 'stopping'].includes(state.revisionTask.status)) {
      setAgentContinuousMessage('正在生成全文调整预览…');
      return;
    }
    if (state.outlineGenerationTask?.stats?.outlineQuestion?.book && state.outlineGenerationTask.status==='running') {
      setAgentContinuousMessage('请在目录生成页核对整册目录，确认后自动继续。');
      return;
    }
    const taskStates = [state.bidAnalysisTask, state.outlineGenerationTask, state.globalFactsTask, state.contentGenerationTask];
    const activeTask = taskStates.find((task) => task && ['running', 'pausing', 'stopping'].includes(task.status));
    if (activeTask) {
      setAgentContinuousMessage(`正在执行：${bidAgentActionLabels[
        activeTask === state.bidAnalysisTask ? 'bid-analysis'
          : activeTask === state.outlineGenerationTask ? 'outline-generation'
            : activeTask === state.globalFactsTask ? 'global-facts'
              : 'content-generation'
      ]}`);
      return;
    }

    let nextAction: 'bid-analysis' | 'outline-generation' | 'global-facts' | 'content-generation' | 'completed';
    if (pendingBidReview) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('请先应用新解析或保留原稿。');
      return;
    }
    if (!bidAnalysisReady) nextAction = 'bid-analysis';
    else if (!state.outlineData?.outline?.length) nextAction = 'outline-generation';
    else if (outlineLeaves.length && outlineLeaves.every(isBookProtected)) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('本册没有自动撰写项，请按目录逐项核对并手工填写。');
      switchStep('content-edit');
      return;
    }
    else if (!globalFactsReady) nextAction = 'global-facts';
    else if (generatedLeaves.length < writableChapters.length || state.contentGenerationTask?.status !== 'success') nextAction = 'content-generation';
    else nextAction = 'completed';

    const nextTask = nextAction === 'bid-analysis' ? state.bidAnalysisTask
      : nextAction === 'outline-generation' ? state.outlineGenerationTask
        : nextAction === 'global-facts' ? state.globalFactsTask
          : nextAction === 'content-generation' ? state.contentGenerationTask
            : undefined;
    if (nextTask && ['error', 'paused', 'stopped'].includes(nextTask.status)) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage(nextTask.error || `${bidAgentActionLabels[nextAction]}未正常完成。请在对应步骤处理或重置任务，再继续连续执行。`);
      return;
    }

    if (nextAction === 'completed') {
      setAgentContinuousStatus('completed');
      const manual = outlineLeaves.filter(item=>isBookProtected(item) && item.book?.mode!=='group' && !item.content?.trim());
      setAgentContinuousMessage(`已生成 ${generatedLeaves.length}/${writableChapters.length} 个正文小节。${manual.length ? '另有 '+manual.length+' 项待手工填写。' : ''}请复核内容后手动导出。`);
      switchStep('content-edit');
      showToast('技术方案连续执行已完成，请复核正文', 'success');
      return;
    }

    agentContinuousLaunchingRef.current = true;
    setAgentContinuousMessage(`正在启动：${bidAgentActionLabels[nextAction]}`);
    void (async () => {
      try {
        if (nextAction === 'bid-analysis') {
          await window.yibiao?.tasks.startBidAnalysis({ workflowKind, projectId, mode: state.bidAnalysisMode, force_rerun: false });
          switchStep('bid-analysis');
        } else if (nextAction === 'outline-generation') {
          if (!await startPlanTask('startOutlineGeneration',{
            workflowKind,
            projectId,
            mode: state.outlineMode,
            responseFileRequirements: state.responseFileRequirements,
            reference_knowledge_document_ids: state.referenceKnowledgeDocumentIds,
          })) return;
          switchStep('outline-generation');
        } else if (nextAction === 'global-facts') {
          if (!await startPlanTask('startGlobalFactsGeneration',{ workflowKind, projectId })) return;
          switchStep('global-facts');
        } else {
          const config = await window.yibiao?.config.load();
          const savedOptions = state.contentGenerationOptions;
          if (outlineLeaves.some(item => !isBookProtected(item) && skipsOverview(item, savedOptions?.overviewOverrides) && item.content?.trim())) {
            setAgentContinuousStatus('blocked');
            setAgentContinuousMessage('设为「为空」的章节仍有正文，请在正文生成配置中确认是否清空。');
            switchStep('content-edit');
            return;
          }
          const imageAvailable = config?.image_model?.status === 'available';
          const diagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
          const generationOptions: ContentGenerationOptions = {
            ...savedOptions,
            useAiImages: imageAvailable && Boolean(savedOptions?.useAiImages),
            aiImageStyle: savedOptions?.aiImageStyle ?? 'auto',
            maxAiImages: Math.max(0, Math.min(savedOptions?.maxAiImages ?? 0, outlineLeaves.length)),
            useMermaidImages: savedOptions?.useMermaidImages ?? false, useSvgImages:savedOptions?.useSvgImages ?? true, imageQuantity:savedOptions?.imageQuantity ?? (savedOptions ? 100 : 30),
            useHtmlImages: savedOptions?.useHtmlImages ?? false,
            maxHtmlImages: savedOptions?.maxHtmlImages ?? 10,
            useTechnicalDiagrams: diagramAvailable && (savedOptions?.useTechnicalDiagrams ?? false),
            tableRequirement: savedOptions?.tableRequirement ?? 'heavy',
            minimumWords: Math.max(0, savedOptions?.minimumWords ?? 0),
            maximumWords: Math.max(0, savedOptions?.maximumWords ?? 0),
            sectionWords: Math.max(0, savedOptions?.sectionWords ?? 0),
            contentConcurrency: Math.max(1, savedOptions?.contentConcurrency ?? 5),
            enableConsistencyAudit: savedOptions?.enableConsistencyAudit ?? true,
            enableOriginalPlanCoverageAudit: hasOriginalPlan && scope === 'technical' && Boolean(savedOptions?.enableOriginalPlanCoverageAudit),
            missingFactPolicy: savedOptions?.missingFactPolicy,
          };
          if (!await startPlanTask('startContentGeneration',{ workflowKind, projectId, generationOptions })) return;
          switchStep('content-edit');
        }
      } catch (error) {
        setAgentContinuousStatus('blocked');
        setAgentContinuousMessage(error instanceof Error ? error.message : `启动${bidAgentActionLabels[nextAction]}失败`);
        showToast(error instanceof Error ? error.message : '连续执行启动任务失败', 'error');
      } finally {
        agentContinuousLaunchingRef.current = false;
      }
    })();
  }, [agentContinuousStatus, bidAnalysisReady, generatedLeaves.length, writableChapters.length, globalFactsReady, outlineLeaves.length, projectId, hasOriginalPlan, scope, state.bidAnalysisMode, state.bidAnalysisTask, state.contentGenerationOptions, state.contentGenerationTask, state.revisionTask, state.consistencyTask, state.scheduleTask, state.globalFactsTask, state.outlineData, state.outlineGenerationTask, state.outlineMode, state.referenceKnowledgeDocumentIds, state.responseFileRequirements, workflowKind]);

  const startExpandOnly = async () => {
    if (!state.outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }
    if (!globalFactsReady) {
      showToast('请先完成全局事实设定', 'info');
      return;
    }
    if (!generatedLeaves.length) {
      showToast('请先生成正文，再继续扩写', 'info');
      return;
    }
    if (!selectedExpandLeaves.length) {
      showToast('请先选择要扩写的小节', 'info');
      return;
    }
    if (isContentGenerating) {
      showToast('正文任务正在运行，请等待完成或暂停后再继续扩写', 'info');
      return;
    }
    if (isContentPaused) {
      showToast('正文生成已暂停，请先继续或结束当前任务', 'info');
      return;
    }

    const normalizedTargetWords = Math.max(0, Math.round(Number(expandTargetWords) || 0));
    const normalizedConcurrency = Math.max(1, Math.round(Number(expandConcurrency) || 1));
    const savedOptions: ContentGenerationOptions = {
      overviewOverrides: state.contentGenerationOptions?.overviewOverrides,
      useAiImages: expandUseAiImages && expandImageModelAvailable,
      aiImageStyle: state.contentGenerationOptions?.aiImageStyle ?? 'auto',
      maxAiImages: expandUseAiImages ? Math.max(0, Math.min(Math.round(Number(expandMaxAiImages) || 0), selectedExpandLeaves.length)) : 0,
      ...expandFigures,useMermaidImages: expandUseMermaidImages,
      useHtmlImages: expandUseHtmlImages,
      maxHtmlImages: expandUseHtmlImages ? Math.max(0, Math.min(Math.round(Number(expandMaxHtmlImages) || 0), selectedExpandLeaves.length)) : 0,
      useTechnicalDiagrams: expandUseTechnicalDiagrams && expandTechnicalDiagramAvailable,
      tableRequirement: expandTableRequirement,
      minimumWords: normalizedTargetWords,
      contentConcurrency: normalizedConcurrency,
      enableConsistencyAudit: expandConsistencyAudit,
      enableOriginalPlanCoverageAudit: state.contentGenerationOptions?.enableOriginalPlanCoverageAudit || false,
      missingFactPolicy: state.contentGenerationOptions?.missingFactPolicy,
    };

    if (expandStartingRef.current) return;
    expandStartingRef.current = true;
    setExpandStarting(true);
    try {
      if (!await startPlanTask('startContentGeneration',{
        workflowKind,
        projectId,
        expandOnly: true,
        targetItemIds: selectedExpandLeaves.map((item) => item.id),
        generationOptions: savedOptions,
      })) return;
      showToast('继续扩写任务已在后台启动', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动继续扩写失败', 'error');
    } finally {
      expandStartingRef.current = false;
      setExpandStarting(false);
    }
  };

  const stopExpand = async () => {
    if (!expandRunning && !expandPaused) return;
    if (expandPaused && !await confirm({title:'结束扩写任务？',description:'已完成的正文将保留，本次断点将移除。',confirmLabel:'结束并保留正文'})) return;
    try {
      await window.yibiao?.tasks.stopContentGeneration({ workflowKind, projectId, taskId:state.contentGenerationTask?.task_id });
      showToast(expandPaused ? '已结束扩写并保留正文。' : '正在停止扩写，当前 AI 请求完成后会停止调度新任务', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '停止扩写失败', 'error');
    }
  };

  const pauseExpand = async () => {
    if (!expandRunning || expandStopping) return;
    try {
      await window.yibiao?.tasks.pauseContentGeneration({ workflowKind, projectId });
      showToast('正在暂停扩写，当前 AI 请求完成后会停止调度新任务', 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '暂停扩写失败', 'error');
    }
  };

  const resumeExpand = async () => {
    if (!expandPaused) return;
    try {
      if (!await startPlanTask('startContentGeneration',{ workflowKind, projectId, resume: true })) return;
      showToast('已继续扩写任务', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '继续扩写失败', 'error');
    }
  };

  useEffect(() => {
    if (!window.yibiao?.tasks) {
      return;
    }

    const unsubscribe = window.yibiao.tasks.onTaskEvent<typeof state>((event) => {
      const taskType = (event.task as { type?: string } | undefined)?.type;
      const latestTask = trimTaskLogs(event.task as BackgroundTaskState | undefined);
      const technicalPlan = event.technicalPlanPatch || event.technicalPlan;

      if (!technicalPlan) {
        return;
      }
      const eventWorkflowKind = (technicalPlan as Partial<TechnicalPlanState>).workflowKind
        || ((event.task as { workflow_kind?: TechnicalPlanWorkflowKind } | undefined)?.workflow_kind);
      if (eventWorkflowKind && eventWorkflowKind !== workflowKind) {
        return;
      }
      const eventProjectId = (technicalPlan as Partial<TechnicalPlanState>).projectId
        || ((event.task as { project_id?: string } | undefined)?.project_id);
      if (projectId && eventProjectId && eventProjectId !== projectId) {
        return;
      }

      setState((prev) => {
        if (taskType === 'consistency-review') return { ...prev, consistencyTask: latestTask || technicalPlan.consistencyTask };
        if (taskType === 'industry-schedule') return { ...prev, scheduleTask: latestTask || technicalPlan.scheduleTask };
        if (taskType === 'content-revision') return { ...prev, revisionTask: latestTask || technicalPlan.revisionTask };
        if (taskType === 'bid-section-extraction') {
          return {
            ...prev,
            ...technicalPlan,
            bidSectionExtractionTask: trimTaskLogs(technicalPlan.bidSectionExtractionTask) || latestTask,
          };
        }
        if (taskType === 'bid-analysis') {
          const outlineDataReset = hasOwnField(technicalPlan, 'outlineData') && technicalPlan.outlineData === null;
          const analysisApplied = outlineDataReset || hasOwnField(technicalPlan, 'globalFacts');
          return {
            ...prev,
            bidAnalysisTask: trimTaskLogs(technicalPlan.bidAnalysisTask) || latestTask,
            technicalVolume: outlineDataReset ? technicalPlan.technicalVolume : prev.technicalVolume,
            generationSettingsSnapshot: outlineDataReset ? undefined : prev.generationSettingsSnapshot,
            bidAnalysisTasks: {
              ...prev.bidAnalysisTasks,
              ...(technicalPlan.bidAnalysisTasks || {}),
              ...(event.bidItem ? { [event.bidItem.id]: event.bidItem } : {}),
            },
            bidAnalysisProgress: technicalPlan.bidAnalysisProgress ?? prev.bidAnalysisProgress,
            projectOverview: technicalPlan.projectOverview ?? prev.projectOverview,
            techRequirements: technicalPlan.techRequirements ?? prev.techRequirements,
            responseFileRequirements: technicalPlan.responseFileRequirements ?? prev.responseFileRequirements,
            outlineGenerationTask: analysisApplied ? technicalPlan.outlineGenerationTask : prev.outlineGenerationTask,
            globalFactsTask: analysisApplied ? technicalPlan.globalFactsTask : prev.globalFactsTask,
            globalFacts: analysisApplied ? technicalPlan.globalFacts || [] : prev.globalFacts,
            contentGenerationTask: analysisApplied ? technicalPlan.contentGenerationTask : prev.contentGenerationTask,
            contentGenerationSections: analysisApplied ? technicalPlan.contentGenerationSections || {} : prev.contentGenerationSections,
            contentGenerationPlans: analysisApplied ? technicalPlan.contentGenerationPlans || {} : prev.contentGenerationPlans,
            contentGenerationRuntime: analysisApplied ? technicalPlan.contentGenerationRuntime : prev.contentGenerationRuntime,
            outlineData: hasOwnField(technicalPlan, 'outlineData') ? (technicalPlan.outlineData || null) : prev.outlineData,
          };
        }

        if (taskType === 'outline-generation') {
          const hasOutlineData = hasOwnField(technicalPlan, 'outlineData');
          const nextOutlineData = technicalPlan.outlineGenerationTask?.status === 'success' && technicalPlan.outlineData
            ? resetGeneratedContent(technicalPlan.outlineData)
            : hasOutlineData
              ? (technicalPlan.outlineData || null)
              : prev.outlineData;
          const outlineDataChanged = nextOutlineData !== prev.outlineData;

          return {
            ...prev,
            outlineGenerationTask: trimTaskLogs(technicalPlan.outlineGenerationTask) || latestTask,
            outlineMode: technicalPlan.outlineMode ?? prev.outlineMode,
            referenceKnowledgeDocumentIds: Array.isArray(technicalPlan.referenceKnowledgeDocumentIds)
              ? technicalPlan.referenceKnowledgeDocumentIds
              : prev.referenceKnowledgeDocumentIds,
            outlineData: nextOutlineData,
            technicalVolume: technicalPlan.technicalVolume ?? prev.technicalVolume,
            generationSettingsSnapshot: hasOwnField(technicalPlan, 'generationSettingsSnapshot')
              ? technicalPlan.generationSettingsSnapshot
              : prev.generationSettingsSnapshot,
            globalFactsTask: outlineDataChanged ? undefined : prev.globalFactsTask,
            globalFacts: outlineDataChanged ? [] : prev.globalFacts,
            contentGenerationTask: outlineDataChanged ? undefined : prev.contentGenerationTask,
            contentGenerationSections: outlineDataChanged ? {} : prev.contentGenerationSections,
            contentGenerationPlans: outlineDataChanged ? {} : prev.contentGenerationPlans,
            contentGenerationRuntime: outlineDataChanged ? undefined : prev.contentGenerationRuntime,
          };
        }

        if (taskType === 'global-facts-generation') {
          // 进度事件也包含旧事实副本，只有 Main 成功提交后才切换正文。
          return {
            ...prev,
            ...technicalPlan,
            globalFactsTask: trimTaskLogs(technicalPlan.globalFactsTask) || latestTask,
          };
        }

        if (taskType === 'content-generation') {
          const hasPatchOutlineData = hasOwnField(technicalPlan, 'outlineData') || hasOwnField(event, 'outlineData');
          const patchOutlineData = hasOwnField(technicalPlan, 'outlineData') ? technicalPlan.outlineData : event.outlineData;
          const contentSection = event.contentSection;
          const nextSections = hasOwnField(technicalPlan, 'contentGenerationSections')
            ? (technicalPlan.contentGenerationSections || {})
            : contentSection
              ? { ...prev.contentGenerationSections, [contentSection.id]: contentSection }
              : prev.contentGenerationSections;
          const nextOutlineData = hasPatchOutlineData
            ? (patchOutlineData || null)
            : contentSection?.content !== undefined && prev.outlineData
              ? { ...prev.outlineData, outline: updateOutlineItemContent(prev.outlineData.outline, contentSection.id, contentSection.content) }
              : prev.outlineData;
          return {
            ...prev,
            contentGenerationTask: latestTask || trimTaskLogs(technicalPlan.contentGenerationTask),
            outlineMode: technicalPlan.outlineMode ?? prev.outlineMode,
            referenceKnowledgeDocumentIds: Array.isArray(technicalPlan.referenceKnowledgeDocumentIds)
              ? technicalPlan.referenceKnowledgeDocumentIds
              : prev.referenceKnowledgeDocumentIds,
            contentGenerationSections: nextSections,
            contentGenerationPlans: hasOwnField(technicalPlan, 'contentGenerationPlans') ? (technicalPlan.contentGenerationPlans || {}) : prev.contentGenerationPlans,
            contentGenerationRuntime: hasOwnField(technicalPlan, 'contentGenerationRuntime') ? technicalPlan.contentGenerationRuntime : prev.contentGenerationRuntime,
            outlineData: nextOutlineData,
            technicalVolume: technicalPlan.technicalVolume ?? prev.technicalVolume,
          };
        }

        return prev;
      });
    });
    window.yibiao.tasks.getActiveTasks().catch((error) => {
      console.warn('获取后台任务状态失败', error);
    });

    return unsubscribe;
  }, [setState, workflowKind]);

  useEffect(() => {
    if (state.step !== 'document-analysis') {
      return;
    }
    if (!state.tenderFile) {
      setTenderMarkdown('');
      return;
    }
    let mounted = true;
    window.yibiao?.technicalPlan.readTenderMarkdown({ workflowKind, projectId }).then((markdown) => {
      if (mounted) setTenderMarkdown(markdown || '');
    }).catch((error) => {
      if (mounted) showToast(error instanceof Error ? error.message : '读取招标文件 Markdown 失败', 'error');
    });
    return () => {
      mounted = false;
    };
  }, [projectId, showToast, state.step, state.tenderFile, workflowKind]);

  useEffect(() => {
    if (!state.originalPlanFile) {
      setOriginalPlanMarkdown('');
      return;
    }
    let mounted = true;
    window.yibiao?.technicalPlan.readOriginalPlanMarkdown({ workflowKind, projectId }).then((markdown) => {
      if (mounted) setOriginalPlanMarkdown(markdown || '');
    }).catch((error) => {
      if (mounted) showToast(error instanceof Error ? error.message : '读取原方案 Markdown 失败', 'error');
    });
    return () => {
      mounted = false;
    };
  }, [projectId, showToast, state.originalPlanFile, workflowKind]);

  const changeOriginalPlan = async (remove: boolean) => {
    const api = window.yibiao?.technicalPlan;
    if (!api || originalPlanBusy) return;
    setOriginalPlanBusy(true);
    try {
      if ((state.outlineData || state.globalFacts.length || generatedLeaves.length) && !await confirm({
        title: remove ? '移除原方案' : '更新原方案',
        description: '修改原方案会清空已生成的目录、全局事实和正文，需要重新生成。是否继续？',
        danger: true,
      })) return;
      const payload = { workflowKind, projectId };
      if (remove) {
        const next = await api.removeOriginalPlan(payload);
        setState((prev) => ({ ...prev, ...next }));
        setOriginalPlanMarkdown('');
      } else {
        const result = await api.importOriginalPlanDocument(payload);
        if (!result.success) {
          const message = result.message || '未导入原方案';
          if (isLibreOfficeRequiredMessage(message)) showDocumentParseNotice(message);
          else showToast(message, message === '已取消选择' ? 'info' : 'error');
          return;
        }
        setState((prev) => ({ ...prev, ...result.state }));
        setOriginalPlanMarkdown(result.markdown);
      }
      showToast(remove ? '已移除原方案' : '原方案已导入', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '修改原方案失败';
      if (isLibreOfficeRequiredMessage(message)) showDocumentParseNotice(message);
      else showToast(message, 'error');
    } finally {
      setOriginalPlanBusy(false);
    }
  };

  const openExportChoice = () => {
    if (draftDirtyRef.current) {
      showToast('请先保存当前编辑，再导出 Word。', 'info');
      return;
    }
    if (!state.outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }
    setExportChoiceOpen(true);
  };

  async function locateOutputIssue(target: ChapterPointer) {
    const current = findOutlineItem(state.outlineData?.outline || [],target.id);
    if (!current || current.chapterKey!==target.chapterKey || current.title!==target.title) {
      showToast('目录已变化，请重新检查后定位。','info');
      return;
    }
    if (!await confirmDiscardDraft()) return;
    setExportProgress(initialExportProgress);
    setJumpTo(target);
    if (state.step!=='content-edit') applyStep('content-edit');
  }

  const auditExportedWordLayout = async (filePath: string, chapters?:ChapterPointer[]) => {
    setExportProgress((prev) => prev.filePath === filePath
      ? { ...prev, layoutChecking: true, layoutError: undefined, layoutAudit: undefined }
      : prev);
    try {
      const layoutAudit = await window.yibiao?.export.checkWordLayout(filePath,chapters);
      setExportProgress((prev) => prev.filePath === filePath
        ? { ...prev, layoutChecking: false, layoutAudit }
        : prev);
    } catch (error) {
      setExportProgress((prev) => prev.filePath === filePath
        ? { ...prev, layoutChecking: false, layoutError: error instanceof Error ? error.message : '版式自检失败' }
        : prev);
    }
  };

  const exportWord = async (...args: Parameters<typeof prepareWordExport>) => {
    if (exportLock.current || isContentGenerating) return;
    exportLock.current = true;
    setCheckingExport(true);
    try {
      await prepareWordExport(...args);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导出检查失败', 'error');
    } finally {
      exportLock.current = false;
      setCheckingExport(false);
    }
  };

  const prepareWordExport = async (mode: BidWordExportMode = 'word-optimization', template?: BidExportTemplateRecord,
    outlineOverride?: OutlineItem[], includeScoringResponse = false, recheck?: LastBidExport) => {
    if (draftDirtyRef.current) {
      showToast('请先保存当前编辑，再导出 Word。', 'info');
      return;
    }
    if (mode === 'original-template' && (state.originalPlanFile?.sourceExt !== '.docx' || !state.originalPlanFile?.sourcePath)) {
      showToast('原格式导出需要原方案 DOCX，请重新导入或选择其他排版。', 'info');
      return;
    }
    const wholeBook = workflowKind === 'technical-plan' && !!projectId && !outlineOverride && !includeScoringResponse;
    if (!state.outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }

    const exportOutline = outlineOverride || state.outlineData.outline;
    if (!exportOutline.length) {
      showToast('技术卷尚未选择章节', 'info');
      return;
    }
    const leaves = contentChapters(exportOutline);
    const repeated = repeatedParagraphs(leaves);
    const config = mode === 'custom-template'
      ? (recheck?.page && recheck.image ? { page: recheck.page, image: recheck.image } : template?.config) : undefined;
    const area = config && contentArea(config.page,PAPER_DIMENSIONS[config.page.paper_size]);
    const printArea = {
      width: area && config ? Math.floor(area.width/15*config.image.max_width_percent/100)*25.4/96 : 156,
      height: Math.min(222, area ? area.height*25.4/1440-25 : Infinity),
    };
    const issues = [
      { label: '正文含待补充内容', rows: leaves.filter(item => /(?:待补充|待填写|未完待续|正在编写当中|暂未完成|【占位】)/.test(item.content || '')) },
      { label: '图题编号重复', rows: leaves.filter(item => {
        const numbers = [...(item.content || '').matchAll(/^\s*\*?图\s*(\d+(?:[-.]\d+)*)[：:\s]/gm)].map(m=>m[1]);
        return numbers.length !== new Set(numbers).size;
      }) },
      { label: '表单或手填材料待核对', rows: leaves.filter(item => !item.content?.trim() && item.book?.mode !== 'group' && isBookProtected(item)) },
      { label: '正文为空', rows: leaves.filter(item => !item.content?.trim() && !isBookProtected(item) && !skipsOverview(item, state.contentGenerationOptions?.overviewOverrides)) },
      { label: '正文输出被截断，请重试', rows: leaves.filter(item => state.contentGenerationSections[item.id]?.error?.includes('截断')) },
      { label: '生成异常', rows: leaves.filter(item => state.contentGenerationSections[item.id]?.status === 'error' && !state.contentGenerationSections[item.id]?.error?.includes('截断')) },
      { label: '存在跨节重复段落', rows: leaves.filter(item => repeated.has(item.id)) },
    ].filter(issue => issue.rows.length);
    const chapters = leaves.map(({id,chapterKey,title}) => ({id,chapterKey,title}));
    let check:BidOutputCheck = {pending:false,issues:[],stamp:''};
    if (projectId && workflowKind==='technical-plan' && window.yibiao) {
      try {
        check = await window.yibiao.export.reviewBidDocument({
          projectId, action: 'check', rootIds: exportOutline.map(item => item.id),
          volumeOnly: !!outlineOverride, original: mode === 'original-template', repeat: !!recheck,
        });
        if (!exportLock.current) return;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导出检查失败','error');
        return;
      }
    }
    const handledForms = new Set(check.handledFormIds);
    for (const {label,rows} of issues) {
      for (const {id,chapterKey,title} of rows) {
        if (handledForms.has(id) && (label === '表单或手填材料待核对' || label === '正文含待补充内容')) continue;
        check.issues.push({id,chapterKey,title,stage:'正文',detail:label,blocking:false});
      }
    }
    if (check.pending || check.issues.length) {
      const proceed = await new Promise<boolean>(resolve => setPreflight({report:check,resolve}));
      if (!proceed) return;
    }
    if (!await figureCheck.check(leaves.map(item => item.id),printArea,!recheck && config?.page.two_column)) return;
    if (!exportLock.current) return;
    if (draftDirtyRef.current) {
      showToast('预检期间有未保存的编辑，请保存后重新导出。', 'info');
      return;
    }
    const requestId = `export-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const mermaidCount = countOutlineMermaidDiagrams(exportOutline);
    let unsubscribe: (() => void) | undefined;

    try {
      setExportProgress({
        open: true,
        running: true,
        progress: 2,
        message: mermaidCount
            ? `检测到 ${mermaidCount} 张 Mermaid 图，导出时会转换为 Word 图片，可能需要稍等。`
            : '正在准备导出 Word。',
        warnings: [],
        mermaidCount,
        chapters,
      });

      unsubscribe = window.yibiao?.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId)) {
          return;
        }

        setExportProgress((prev) => ({
          ...prev,
          open: true,
          running: event.phase === 'running',
          progress: event.progress,
          message: event.message,
          issues: event.issues || prev.issues,
          warnings: event.warnings || prev.warnings,
          error: event.phase === 'error' ? event.message : undefined,
        }));
      });

      const result = await window.yibiao?.export.exportWord({
        requestId,
        documentScope: 'bid',
        exportMode: mode,
        wholeBook,
        volumeOnly: !!outlineOverride,
        recheckId: recheck?.id,
        originalTemplatePath: mode === 'original-template' ? state.originalPlanFile?.sourcePath : undefined,
        includeToc: mode !== 'original-template' && !outlineOverride && !includeScoringResponse && includeToc,
        figureIndex: mode !== 'original-template' && state.contentGenerationOptions?.figureIndex,
        exportFormat: template?.config,
        singleColumn: figureCheck.singleColumn.current,
        templateId: template?.templateId,
        workflowKind,
        projectId,
        project_name: `${state.outlineData.project_name || projectName || state.projectName || '技术方案'}${outlineOverride ? '-技术卷' : ''}`,
        outline: exportOutline,
        preflightStamp: check.stamp,
        ...(includeScoringResponse ? {
          scoringResponse: buildScoringResponse(state.techRequirements, exportOutline).map(({ title, details, candidates }) => ({
            title, details, chapterIds: candidates.map(({ id }) => id),
          })),
        } : {}),
      });
      if (result?.canceled) {
        setExportProgress(initialExportProgress);
        showToast(result.message || '已取消导出', 'info');
        return;
      }
      requireWordExportSuccess(result);
      setExportProgress((prev) => ({
        ...prev,
        open: true,
        running: false,
        progress: 100,
        message: result?.message || 'Word 已导出，请打开文档核对图片、表格和版式。',
        warnings: result?.warnings || prev.warnings,
        filePath: result?.path || result?.filePath,
        layoutAudit: result?.layoutAudit,
        layoutError: result?.layoutError,
        previousAudit: result?.previousAudit,
      }));
      const exportedPath = result?.path || result?.filePath;
      if (exportedPath && !result?.layoutAudit && !result?.layoutError) void auditExportedWordLayout(exportedPath,chapters);
      showToast(result?.message || 'Word 已导出', result?.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出 Word 失败';
      setExportProgress((prev) => ({
        ...prev,
        open: true,
        running: false,
        message,
        error: message,
      }));
      showToast(message, 'error');
    } finally {
      unsubscribe?.();
    }
  };

  const saveChapterContent = async (item: OutlineItem, content: string, discardFigureFailure = false, leaveOverviewBlank = false) => {
    if (!state.outlineData?.outline?.length) {
      throw new Error('当前没有可保存的目录');
    }

    const saved = await window.yibiao?.technicalPlan.saveChapterContent({ workflowKind, projectId, nodeId: item.id, content, expectedContent:item.content || '', expectedChapterKey:item.chapterKey, discardFigureFailure, leaveOverviewBlank });
    if (saved) setState((prev) => ({ ...prev, ...saved }));
  };

  const resetTechnicalPlan = async () => {
    const confirmed = await confirm({
      title: '重置技术方案',
      description: '重置会先停止本项目正在进行或已暂停的招标文件解析，然后清空招标文件、解析结果、目录和正文进度。重置前会自动保存，可在项目列表的「项目快照」中恢复。',
      confirmLabel: '确认重置',
      danger: true,
    });
    if (!confirmed) return;

    try {
      const result = await window.yibiao?.technicalPlan.clear({ workflowKind, projectId });
      setState(result?.state || { ...resetState, workflowKind, projectId, projectName });
      setAgentContinuousStatus('idle');
      setAgentContinuousMessage('一次确认后，自动衔接解析、目录、全局事实和正文生成。');
      setTenderMarkdown('');
      setOriginalPlanMarkdown('');
      showToast(result?.message || '技术方案已重置', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重置技术方案失败', 'error');
    }
  };

  const saveContentGenerationOptions = async (contentGenerationOptions: ContentGenerationOptions) => {
    const saved = await window.yibiao?.technicalPlan.saveContentGenerationOptions({ workflowKind, projectId, contentGenerationOptions });
    if (!saved) throw new Error('生成设置未能写入当前项目，请重试');
    setState((prev) => ({ ...prev, ...saved }));
  };

  const saveGlobalFacts = async (globalFacts: GlobalFactGroupState[]) => {
    const saved = await window.yibiao?.technicalPlan.saveGlobalFacts({ workflowKind, projectId, globalFacts });
    setState((prev) => ({ ...prev, ...(saved || {}), globalFacts }));
  };

  const selectAllExpandItems = () => {
    setExpandSelectedItemIds(new Set(generatedLeaves.map((item) => item.id)));
  };

  const clearExpandSelection = () => {
    setExpandSelectedItemIds(new Set());
  };

  const toggleExpandSelection = (item: OutlineItem) => {
    const itemLeafIds = contentChapters([item])
      .map((leaf) => leaf.id)
      .filter((itemId) => generatedLeafIdSet.has(itemId));
    if (!itemLeafIds.length) {
      showToast('该目录下暂无已生成正文，不能扩写', 'info');
      return;
    }

    setExpandSelectedItemIds((prev) => {
      const next = new Set(prev);
      const allSelected = itemLeafIds.every((itemId) => next.has(itemId));
      for (const itemId of itemLeafIds) {
        if (allSelected) {
          next.delete(itemId);
        } else {
          next.add(itemId);
        }
      }
      return next;
    });
  };

  const renderExpandTree = (items: OutlineItem[], level = 0): ReactNode => items.map((item) => {
    const leafItems = contentChapters([item]);
    const selectableLeafIds = leafItems.map((leaf) => leaf.id).filter((itemId) => generatedLeafIdSet.has(itemId));
    const selectedCount = selectableLeafIds.filter((itemId) => expandSelectedItemIds.has(itemId)).length;
    const isSelected = selectableLeafIds.length > 0 && selectedCount === selectableLeafIds.length;
    const isPartial = selectedCount > 0 && selectedCount < selectableLeafIds.length;
    const itemWords = leafItems.reduce((sum, leaf) => sum + countReadableWords(getLeafContent(leaf, state.contentGenerationSections)), 0);
    const canPreview = Boolean(getLeafContent(item, state.contentGenerationSections).trim());

    return (
      <div className="content-outline-node" key={item.id} style={{ '--content-level': level } as CSSProperties}>
        <div className={`content-outline-item content-expand-select-item${isSelected ? ' is-selected' : ''}${isPartial ? ' is-partial' : ''}`}>
          <button
            type="button"
            className="content-expand-select-main"
            onClick={() => toggleExpandSelection(item)}
            disabled={!selectableLeafIds.length || isContentGenerating || isContentPaused}
          >
            <span className="content-expand-select-box" aria-hidden="true" />
            <span className="content-outline-text">
              <strong title={item.id}>{item.title || item.id || '未命名小节'}</strong>
              <small>{item.children?.length ? `${selectedCount}/${selectableLeafIds.length} 已选 · ${itemWords} 字` : `${selectableLeafIds.length ? '可扩写' : '未生成'} · ${itemWords} 字`}</small>
            </span>
            <em>{selectableLeafIds.length ? `${selectedCount}/${selectableLeafIds.length}` : '不可选'}</em>
          </button>
          {canPreview && (
            <button
              type="button"
              className="content-expand-preview-action"
              onClick={() => setPreviewExpandItemId(item.id)}
            >
              预览
            </button>
          )}
        </div>
        {item.children?.length ? renderExpandTree(item.children, level + 1) : null}
      </div>
    );
  });

  function workflowStepStatus(step: TechnicalPlanStep): WorkflowStepStatus {
    const task = step === 'bid-analysis' ? state.bidAnalysisTask
      : step === 'outline-generation' ? state.outlineGenerationTask
      : step === 'global-facts' ? state.globalFactsTask
      : step === 'content-edit' ? state.contentGenerationTask : undefined;
    if (task?.status === 'error') return 'error';
    if (task?.stats?.outlineQuestion && task.status === 'running') return 'waiting';
    if (task && ['running', 'pausing', 'stopping'].includes(task.status)) return 'running';
    if (task?.status === 'paused') return 'paused';
    const leaves = contentChapters(state.outlineData?.outline || []);
    const complete = step === 'document-analysis' ? Boolean(state.tenderFile)
      : step === 'generation-settings' ? Boolean(state.generationSettingsSnapshot)
      : step === 'outline-generation' ? Boolean(state.outlineData?.outline?.length)
      : step === 'global-facts' ? Boolean(state.globalFacts.length) && task?.status === 'success'
      : step === 'content-edit' ? leaves.length > 0 && leaves.every(item=>item.book?.mode==='group' || item.content?.trim() || (!isBookProtected(item) && skipsOverview(item,state.contentGenerationOptions?.overviewOverrides))) && (leaves.every(isBookProtected) || task?.status === 'success')
      : task?.status === 'success';
    return complete ? 'success' : 'pending';
  }

  const generatedContentCount = state.outlineData?.outline
    ? contentChapters(state.outlineData.outline).filter((item) => item.content?.trim()).length
    : 0;

  const openTechnicalVolume = () => {
    const rootIds = (state.outlineData?.outline || []).map((item) => item.id);
    const savedIds = state.technicalVolume?.nodeIds;
    if (state.technicalVolume?.needsReview) showToast('目录已变化，原编排有章节无法匹配，请重新核对并保存技术卷。', 'info');
    setTechnicalVolumeDraftIds(Array.isArray(savedIds) ? savedIds.filter((id) => rootIds.includes(id)) : rootIds);
    setTechnicalVolumeOpen(true);
  };

  const saveTechnicalVolume = async () => {
    try {
      const saved = await window.yibiao?.technicalPlan.saveTechnicalVolume({ workflowKind, projectId, technicalVolume: { nodeIds: technicalVolumeDraftIds } });
      if (saved) setState((current) => ({ ...current, ...saved }));
      setTechnicalVolumeOpen(false);
      showToast('技术卷编排已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存技术卷编排失败', 'error');
    }
  };

  const toggleTechnicalVolumeNode = (nodeId: string) => {
    setTechnicalVolumeDraftIds((current) => current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId]);
  };

  const moveTechnicalVolumeNode = (nodeId: string, offset: number) => {
    setTechnicalVolumeDraftIds((current) => {
      const index = current.indexOf(nodeId);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const exportTechnicalVolume = async () => {
    const selectedOutline = technicalVolumeDraftIds
      .map((id) => state.outlineData?.outline?.find((item) => item.id === id))
      .filter((item): item is OutlineItem => Boolean(item));
    if (!selectedOutline.length) {
      showToast('请至少选择一个技术卷章节', 'info');
      return;
    }
    try {
      const configuredMode = state.contentGenerationOptions?.wordExportMode || (state.initialExportTemplateId ? 'custom-template' : undefined);
      const config = configuredMode ? null : await window.yibiao?.config.load();
      const mode = configuredMode || (config?.skill_settings?.skills?.['word-optimization']?.enabled ? 'word-optimization' : 'basic');
      let template: BidExportTemplateRecord | undefined;
      if (mode === 'custom-template') {
        const templateId = state.contentGenerationOptions?.wordExportTemplateId || state.initialExportTemplateId;
        template = templateId ? await window.yibiao?.bidTemplates.get(templateId) || undefined : undefined;
        if (!template) {
          showToast('已选的 Word 模板不存在，请到生成设置重新选择', 'info');
          return;
        }
      }
      setTechnicalVolumeOpen(false);
      await exportWord(mode, template, selectedOutline);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取 Word 导出设置失败', 'error');
    }
  };

  const settingsActions: WorkflowAction[] = [
    {
      id: 'previous-step',
      label: settingsNavigation?.previous ? `上一项：${settingsNavigation.previous.label}` : '上一步',
      icon: <ToolbarArrowLeftIcon />,
      disabled: !settingsNavigation || settingsNavigation.busy,
      onClick: settingsNavigation?.previous?.open || (() => goToOffset(-1)),
    },
  ];
  if (settingsNavigation?.next) {
    settingsActions.push({
      id: 'skip-settings',
      label: '跳过设置',
      disabled: settingsNavigation.busy,
      tooltip: '保存当前设置，直接进入招标文件解析',
      onClick: () => goToOffset(1),
    });
  }
  settingsActions.push({
    id: 'next-step',
    label: settingsNavigation?.next ? `下一项：${settingsNavigation.next.label}` : '完成设置',
    icon: <ToolbarArrowRightIcon />,
    variant: 'primary',
    disabled: !settingsNavigation || settingsNavigation.busy,
    onClick: settingsNavigation?.next?.open || (() => goToOffset(1)),
  });

  const navigationActions = state.step === 'generation-settings' ? settingsActions : state.step === 'content-edit'
    ? [
      {
        id: 'previous-step',
        label: '上一步',
        icon: <ToolbarArrowLeftIcon />,
        disabled: activeIndex <= 0,
        tooltip: activeIndex <= 0 ? '当前已经是第一步' : `返回${stepLabels[steps[activeIndex - 1]]}`,
        onClick: () => goToOffset(-1),
      },
      {
        id: 'export-word',
        label: isExporting ? '导出中...' : '导出 Word',
        icon: <ToolbarDocumentIcon />,
        variant: 'primary' as const,
        disabled: isContentGenerating || isExporting || !state.outlineData,
        tooltip: isContentGenerating ? '正文生成或暂停处理中，完成暂停后再导出' : isExporting ? 'Word 正在导出，请稍候' : isContentPaused ? '正文生成已暂停，可导出当前已完成内容' : generatedContentCount ? '导出当前技术方案正文' : '可导出空目录文档，建议先生成正文',
        onClick: openExportChoice,
      },
      {
        id: 'continue-expand',
        label: '继续扩写',
        icon: <ToolbarArrowRightIcon />,
        disabled: !state.outlineData,
        tooltip: '进入扩写改写步骤',
        onClick: () => switchStep('expand'),
      },
    ]
    : [
      {
        id: 'previous-step',
        label: '上一步',
        icon: <ToolbarArrowLeftIcon />,
        disabled: activeIndex <= 0,
        tooltip: activeIndex <= 0 ? '当前已经是第一步' : `返回${stepLabels[steps[activeIndex - 1]]}`,
        onClick: () => goToOffset(-1),
      },
      {
        id: 'next-step',
        label: '下一步',
        icon: <ToolbarArrowRightIcon />,
        variant: 'primary' as const,
        disabled: isNextDisabled,
        tooltip: nextTooltip,
        onClick: () => goToOffset(1),
      },
    ];

  const toolbarGroups = [
    {
      id: 'technical-plan-reset',
      actions: [
        {
          id: 'reset',
          label: '重置',
          variant: 'danger' as const,
          tooltip: '清空当前方案生成流程',
          onClick: resetTechnicalPlan,
        },
        {
          id: 'home',
          label: '首页',
          variant: state.step === 'document-analysis' ? 'primary' as const : 'secondary' as const,
          tooltip: '回到上传招标文件',
          onClick: () => switchStep('document-analysis'),
        },
      ],
    },
    {
      id: 'technical-plan-navigation',
      actions: navigationActions,
    },
    {
      id: 'technical-volume',
      actions: [{
        id: 'technical-volume-compose',
        label: '技术卷编排',
        icon: <ToolbarDocumentIcon />,
        disabled: !state.outlineData?.outline?.length,
        tooltip: state.outlineData?.outline?.length ? '选择并调整纳入技术卷的一级章节' : '请先生成目录',
        onClick: openTechnicalVolume,
      }],
    },
  ];
  const modernAppearance = getStoredUiAppearance() === 'modern';
  const workflowActions: WorkflowAction[] = [];
  for (const group of toolbarGroups) workflowActions.push(...group.actions);

  return (
    <div className={`page-stack technical-workbench${modernAppearance ? ' modern-technical-workbench' : ' plan-classic'}`}>
      {!modernAppearance && projectId && state.step !== 'generation-settings' && (
        <section className="technical-project-context">
          <div>
            <span className="section-kicker">当前项目</span>
            <strong>{projectName || state.projectName || '技术方案项目'}</strong>
          </div>
          {onBackToProjects && (
            <button type="button" className="secondary-action" onClick={() => void returnToProjects()}>
              返回项目列表
            </button>
          )}
        </section>
      )}
      {projectId && agentStatus?.enabled && agentStatus.agents.some((agent) => agent.id === 'bid-agent') && (
        <AgentFloatingPanel label="招投标 Agent" className="technical-agent-panel">
          <div>
            <span className="section-kicker">招投标 Agent</span>
            <strong>{agentContinuousStatus !== 'idle'
              ? `连续执行：${agentContinuousStatus === 'running' ? '进行中' : agentContinuousStatus === 'paused' ? '已暂停' : agentContinuousStatus === 'blocked' ? '需要处理' : '已完成'}`
              : agentRun?.shadowEvaluation?.agentAction
              ? `建议：${bidAgentActionLabels[agentRun.shadowEvaluation.agentAction] || agentRun.shadowEvaluation.agentAction}`
              : '检查当前项目并安排下一步'}</strong>
            <p>{agentContinuousStatus !== 'idle' ? agentContinuousMessage : agentRun?.recommendation || 'Agent 读取项目摘要进行规划，也可以一次确认后连续推进已有任务。'}</p>
          </div>
          <div className="technical-agent-actions">
            {agentContinuousStatus === 'running' ? (
              <button type="button" className="secondary-action" onClick={pauseBidAgentContinuousRun}>暂停连续执行</button>
            ) : (
              <button type="button" className="primary-action" onClick={() => void startBidAgentContinuousRun()}>
                {agentContinuousStatus === 'paused' || agentContinuousStatus === 'blocked' ? '继续连续执行' : agentContinuousStatus === 'completed' ? '检查未完成项' : '连续执行'}
              </button>
            )}
            <button type="button" className="secondary-action" onClick={() => void planBidNextStep()} disabled={agentPlanning}>
              {agentPlanning ? '规划中...' : agentRun ? '重新规划' : '规划下一步'}
            </button>
            {agentRun?.shadowEvaluation?.agentAction && (
              <button type="button" className="primary-action" onClick={() => void executeBidAgentRecommendation()}>执行建议</button>
            )}
          </div>
        </AgentFloatingPanel>
      )}
      <ModernTechnicalWorkflow modern={modernAppearance} projectName={projectName || state.projectName || '技术方案项目'}
        activeStep={state.step} steps={steps.map((step) => ({ id: step, label: stepLabels[step], status: workflowStepStatus(step) }))}
        nextDisabled={isNextDisabled} nextHint={nextTooltip} onStepChange={switchStep}
        onBackToProjects={() => void returnToProjects()} actions={workflowActions}>
      {state.step === 'document-analysis' && (
        <DocumentAnalysisPage
          projectId={projectId}
          workflowKind={workflowKind}
          tenderFile={state.tenderFile}
          tenderMarkdown={tenderMarkdown}
          bidSections={state.bidSections}
          selectedBidSectionId={state.selectedBidSectionId}
          bidSectionSource={state.bidSectionSource}
          bidSectionExtractionTask={state.bidSectionExtractionTask}
          hasDownstreamResults={Boolean(Object.keys(state.bidAnalysisTasks).length || state.outlineData || state.globalFacts.length || Object.keys(state.contentGenerationSections).length)}
          onFileImported={(nextState, markdown) => {
            setState((prev) => ({ ...prev, ...nextState }));
            setTenderMarkdown(markdown);
          }}
          onOriginalPlanImported={(nextState, markdown) => {
            setState((prev) => ({ ...prev, ...nextState }));
            setOriginalPlanMarkdown(markdown);
          }}
          onSectionSelected={(nextState) => setState((prev) => ({ ...prev, ...nextState }))}
        />
      )}

      {state.step === 'generation-settings' && (
        <GenerationSettingsPage chapters={outlineLeaves}
          blindStatus={blindStatus}
          onOpenReview={projectId && state.tenderFile && workflowKind === 'technical-plan' ? setReviewTool : undefined}
          openKnowledge={openKnowledge}
          options={state.contentGenerationOptions}
          initialTemplateId={state.initialExportTemplateId}
          projectName={projectName || state.projectName}
          onBackToProjects={onBackToProjects ? () => void returnToProjects() : undefined}
          originalPlanFile={state.originalPlanFile}
          originalPlanMarkdown={originalPlanMarkdown}
          originalPlanBusy={originalPlanBusy}
          onChangeOriginalPlan={changeOriginalPlan}
          selectedBidSectionTitle={state.bidSections?.find((section) => section.id === state.selectedBidSectionId)?.title}
          referenceKnowledgeDocumentIds={state.referenceKnowledgeDocumentIds}
          stale={generationSettingsStale}
          generationRunning={isContentGenerating || isContentPaused}
          onOpenDocuments={() => switchStep('document-analysis')}
          onOpenExportTemplates={onSectionChange ? () => onSectionChange('bid-template-management') : undefined}
          onSave={async (options, referenceKnowledgeDocumentIds) => {
            const knowledgeChanged = JSON.stringify([...referenceKnowledgeDocumentIds].sort()) !== JSON.stringify([...state.referenceKnowledgeDocumentIds].sort());
            if (knowledgeChanged && state.outlineData && !await confirm({ title: '更改参考知识库', description: '更改参考文档会清空已生成目录、全局事实和正文，需要重新生成。是否继续？', danger: true })) return false;
            if ((options.bidGenerationScope ?? 'technical') !== scope && state.outlineData && !await confirm({ title: '更改生成范围', description: '切换范围会清空现有目录、全局事实及正文，需要按新范围重新生成。', danger: true })) return false;
            const bidderChanged = (options.bidderCompanyId || '') !== (state.contentGenerationOptions?.bidderCompanyId || '')
              || JSON.stringify(options.bidderMaterials || []) !== JSON.stringify(state.contentGenerationOptions?.bidderMaterials || []);
            if (bidderChanged && (state.globalFacts.length || generatedContentCount) && !await confirm({ title: '更改投标企业或资信资料', description: '保存后会清空全局事实、正文及生成进度，保留原有目录。是否继续？', danger: true })) return false;
            const policyChanged = (options.missingFactPolicy || 'infer') !== (state.contentGenerationOptions?.missingFactPolicy || 'infer');
            if (policyChanged && generatedContentCount && !await confirm({ title: '更改资料缺失处理方式',
              description: `将清空已有正文的 ${generatedContentCount} 个小节及生成进度，需重新解析全局事实。可从项目列表的“项目快照”恢复。`,
              confirmLabel: '确认更改', danger: true })) return false;
            await saveContentGenerationOptions(options);
            if (knowledgeChanged) {
              const saved = await window.yibiao?.technicalPlan.saveOutlineConfig({ workflowKind, projectId, outlineMode: state.outlineMode, referenceKnowledgeDocumentIds });
              if (!saved) throw new Error('参考知识库未能写入当前项目，请重试');
              setState((prev) => ({ ...prev, ...saved }));
            }
            showToast('生成设置已保存', 'success');
            return true;
          }}
          onDraftDirtyChange={reportDraftDirty}
          onNavigationChange={setSettingsNavigation}
          onRegisterAutoSave={(save) => { generationSettingsSaveRef.current = save; }}
        />
      )}

      {state.step === 'bid-analysis' && (
        <BidAnalysisPage
          keepText={!!state.tenderFile?.writing || state.generationSettingsSnapshot?.preserveReviewedText}
          generationScope={scope}
          projectId={projectId}
          workflowKind={workflowKind}
          hasTenderFile={Boolean(state.tenderFile)}
          mode={state.bidAnalysisMode}
          tasks={state.bidAnalysisTasks}
          task={state.bidAnalysisTask}
          progress={state.bidAnalysisProgress}
          onModeChange={(mode) => setState((prev) => ({ ...prev, bidAnalysisMode: mode }))}
          onTasksChange={(updater) => setState((prev) => ({ ...prev, bidAnalysisTasks: updater(prev.bidAnalysisTasks) }))}
          onProgressChange={(progress) => setState((prev) => ({ ...prev, bidAnalysisProgress: progress }))}
          onRequiredResultChange={(projectOverview, techRequirements) => setState((prev) => ({
            ...prev,
            projectOverview,
            techRequirements,
          }))}
        />
      )}
      {state.step === 'outline-generation' && (
        <OutlineEditPage
          hasDependentResults={Boolean(state.globalFacts.length || state.globalFactsTask || generatedContentCount ||
            state.contentGenerationTask || Object.keys(state.contentGenerationSections).length)}
          startPlanTask={startPlanTask}
          generationScope={scope}
          projectId={projectId}
          workflowKind={workflowKind}
          projectOverview={state.projectOverview}
          techRequirements={state.techRequirements}
          responseFileRequirements={state.responseFileRequirements}
          outlineMode={state.outlineMode}
          referenceKnowledgeDocumentIds={state.referenceKnowledgeDocumentIds}
          outlineData={state.outlineData}
          mutationLocked={[state.bidAnalysisTask, state.contentGenerationTask, state.globalFactsTask, state.revisionTask, state.consistencyTask, state.scheduleTask].some(task => ['running', 'pausing', 'paused', 'stopping'].includes(task?.status || ''))}
          task={state.outlineGenerationTask}
          onDraftDirtyChange={reportDraftDirty}
          openGenerationConfigRequestId={navigationTarget?.panelId === 'outline-generation-config' ? navigationTarget.requestId : undefined}
          onOutlineConfigChange={async (outlineMode, referenceKnowledgeDocumentIds) => {
            const saved = await window.yibiao?.technicalPlan.saveOutlineConfig({ workflowKind, projectId, outlineMode, referenceKnowledgeDocumentIds });
            if (!saved) throw new Error('目录生成配置未能写入当前项目，请重试');
            setState((prev) => ({ ...prev, ...saved }));
          }}
          onOutlineGenerated={async (outlineData, removedKey) => {
            const nextOutlineData = resetGeneratedContent(outlineData);
            const result = await window.yibiao?.technicalPlan.saveOutline({ workflowKind, projectId, outlineData: nextOutlineData, removedKey });
            if (!result) throw new Error('目录未能保存，请重试');
            const { undoDeletionToken, ...saved } = result;
            setState((prev) => ({ ...prev, ...saved }));
            return undoDeletionToken;
          }}
          onUndoDeletion={async undoDeletionToken => {
            const saved = await window.yibiao?.technicalPlan.saveOutline({ workflowKind, projectId, undoDeletionToken });
            if (!saved) throw new Error('目录未能恢复，请重试');
            setState((prev) => ({ ...prev, ...saved }));
          }}
        />
      )}
      {state.step === 'global-facts' && (
        <GlobalFactsPage
          hasOriginalPlan={!!state.originalPlanFile && scope === 'technical'}
          keepText={!!state.tenderFile?.writing || state.generationSettingsSnapshot?.preserveReviewedText}
          startPlanTask={startPlanTask}
          projectId={projectId}
          workflowKind={workflowKind}
          outlineData={state.outlineData}
          globalFacts={state.globalFacts}
          task={state.globalFactsTask}
          missingFactPolicy={state.contentGenerationOptions?.missingFactPolicy}
          policyStale={globalFactsPolicyStale}
          generatedCount={generatedContentCount}
          onGlobalFactsSaved={saveGlobalFacts}
          onDraftDirtyChange={reportDraftDirty}
        />
      )}
      {state.step === 'content-edit' && (
        <ContentEditPage
          jumpTo={jumpTo}
          onJumpHandled={() => setJumpTo(undefined)}
          consistencyTask={state.consistencyTask}
          scheduleTask={state.scheduleTask}
          revisionTask={state.revisionTask}
          onRevisionSaved={saved => setState(prev => ({ ...prev, ...saved, revisionTask: saved.revisionTask }))}
          startPlanTask={startPlanTask}
          hasOriginalPlan={hasOriginalPlan && scope === 'technical'}
          projectId={projectId}
          workflowKind={workflowKind}
          originalPlanMarkdown={originalPlanMarkdown}
          outlineData={state.outlineData}
          task={state.contentGenerationTask}
          contentGenerationOptions={state.contentGenerationOptions}
          previousFigureId={state.contentGenerationRuntime?.target_item_id}
          previousFigure={state.contentGenerationRuntime?.generation_options?.singleFigure}
          sections={state.contentGenerationSections}
          onDraftDirtyChange={reportDraftDirty}
          onSelectedItemChange={setContentEditSelectedItemId}
          onContentGenerationOptionsChange={saveContentGenerationOptions}
          techRequirements={state.techRequirements}
          onFillEmptyChapters={async (fillEmptyChapters) => {
            const store = window.yibiao?.technicalPlan;
            if (!store) throw new Error('请在桌面客户端中回填正文');
            const saved = await store.saveChapterContent({ workflowKind, projectId, fillEmptyChapters });
            setState((prev) => ({ ...prev, ...saved }));
          }}
          originalPlanMapping={state.bidAnalysisTasks.originalPlanMapping}
          onSuggestOriginalMapping={async () => {
            const tasks = window.yibiao?.tasks;
            if (!tasks) throw new Error('请在桌面客户端中获取章节建议');
            await tasks.startBidAnalysis({ workflowKind, projectId, mode: state.bidAnalysisMode, task_ids: ['originalPlanMapping'] });
          }}
          scoringCoverage={state.bidAnalysisTasks.scoringCoverage}
          reviewProgress={state.bidAnalysisTask?.logs?.at(-1)}
          reviewPercent={state.bidAnalysisTask?.progress}
          deviationReview={state.bidAnalysisTasks.deviationReview}
          onQualityNavigate={switchStep}
          onCheckScoringCoverage={async (kind) => {
            const tasks = window.yibiao?.tasks;
            if (!tasks) throw new Error('请在桌面客户端中运行检查');
            await tasks.startBidAnalysis({ workflowKind, projectId, mode: state.bidAnalysisMode, task_ids: [kind === 'deviation' ? 'deviationReview' : 'scoringCoverage'] });
          }}
          onExportScoringResponse={() => exportWord('basic', undefined, undefined, true)}
          onContentSaved={saveChapterContent}
        />
      )}
      {state.step === 'expand' && modernAppearance && (
        <section className="plan-step-body modern-expand-page">
          <header className="modern-expand-header">
            <div><h2>扩写改写</h2><p>{hasOriginalPlan ? '保留原方案事实与表达重点，为关键小节补充论证深度。' : '保留章节结构，为关键小节补充步骤、风险与交付内容。'}</p></div>
            <div className="modern-expand-controls">
              {expandRunning && !expandStopping && <><button type="button" onClick={pauseExpand}>暂停</button><button type="button" className="is-danger" onClick={stopExpand}>停止</button></>}
              {expandPaused && <><button type="button" onClick={stopExpand}>结束任务</button><button type="button" className="is-primary" onClick={resumeExpand}>继续扩写</button></>}
              {!expandRunning && !expandPaused && <button type="button" className="is-primary" onClick={startExpandOnly} disabled={expandStarting || expandStopping || !selectedExpandLeaves.length || !globalFactsReady}>{expandStarting ? '正在启动…' : expandStopping ? '停止中…' : '开始扩写'}</button>}
              {expandStopping && <button type="button" disabled>停止中...</button>}
            </div>
          </header>
          {(expandRunning || expandPaused || expandDone || expandFailed || expandTaskStatus === 'stopped') && <section className="modern-expand-progress" aria-label="正文任务状态">
            <div className="modern-expand-status-copy"><span className={`is-${expandStatusClass}`}>{taskStatusLabels[expandTaskStatus] || '未开始'}</span><strong>{expandProgressText}</strong><p role={expandFailed ? 'alert' : 'status'}>{expandStatusDescription}</p></div>
            {(expandRunning || expandPaused || expandFailed) && <div className="modern-expand-stage-progress"><TaskProgressSummary label={expandPhase === 'planning' ? '配图编排' : expandPhase === 'illustrating' ? '配图生成' : expandPhase === 'auditing' ? '一致性检查' : '正文扩写'} percent={expandProgress} status={expandFailed ? 'exception' : expandRunning ? 'active' : 'normal'} /></div>}
            {expandDone && <button type="button" onClick={() => switchStep('content-edit')}>查看最新正文</button>}
          </section>}
          {!selectedExpandLeaves.length && <p className="modern-expand-guidance" role="status">{generatedLeaves.length ? '先勾选需要扩写的小节，再调整参数并开始扩写。' : '请先生成正文，再选择需要扩写的小节。'}</p>}
          {!globalFactsReady && generatedLeaves.length > 0 && <p className="modern-expand-guidance">请先完成全局事实设定，才能开始扩写。</p>}
          <div className="modern-expand-workspace">
            <section className="modern-expand-choices">
              <div className="modern-expand-panel-head"><div><h3>选择小节</h3><p>从已有正文中选择需要加深的内容。</p></div><strong aria-label={`已选 ${selectedExpandLeaves.length} 个，共 ${generatedLeaves.length} 个可扩写小节`}>{selectedExpandLeaves.length} / {generatedLeaves.length}</strong></div>
              <div className="modern-expand-select-tools"><button type="button" onClick={selectAllExpandItems} disabled={expandStarting || isContentGenerating || isContentPaused || !generatedLeaves.length}>全部选择</button><button type="button" onClick={clearExpandSelection} disabled={expandStarting || isContentGenerating || isContentPaused || !expandSelectedItemIds.size}>清空选择</button></div>
              <div className="modern-expand-list"><ExpandChapterPicker items={state.outlineData?.outline || []} generatedIds={generatedLeafIdSet} selectedIds={expandSelectedItemIds} disabled={expandStarting || isContentGenerating || isContentPaused} onChange={setExpandSelectedItemIds} onPreview={setPreviewExpandItemId} onOpenContent={() => void switchStep('content-edit')} /></div>
              <div className="modern-expand-selection-footer"><span>所选正文</span><strong>{selectedExpandWords.toLocaleString('zh-CN')} 字</strong></div>
            </section>
            <section className="modern-expand-settings">
              <div className="modern-expand-panel-head"><div><h3>扩写参数</h3><p>按目标控制篇幅，按内容需要添加图示。</p></div></div>
              <div className="modern-expand-setting-scroll">
                <ExpansionSettings chapters={selectedExpandLeaves} options={{...expandFigures,minimumWords:expandTargetWords,tableRequirement:expandTableRequirement,contentConcurrency:expandConcurrency,useMermaidImages:expandUseMermaidImages,useHtmlImages:expandUseHtmlImages,maxHtmlImages:expandMaxHtmlImages,useTechnicalDiagrams:expandUseTechnicalDiagrams,useAiImages:expandUseAiImages,maxAiImages:expandMaxAiImages,enableConsistencyAudit:expandConsistencyAudit}} disabled={expandStarting || isContentGenerating || isContentPaused} selectedCount={selectedExpandLeaves.length} technicalDiagramAvailable={expandTechnicalDiagramAvailable} imageModelAvailable={expandImageModelAvailable} onChange={options=>{setExpandFigures({useVisioImages:options.useVisioImages,visio:options.visio,visioChapters:options.visioChapters,vectorAppearance:options.vectorAppearance,illustrateEverySection:options.illustrateEverySection,maxFiguresPerSection:options.maxFiguresPerSection,figureIndex:options.figureIndex,useSvgImages:options.useSvgImages,imageQuantity:options.imageQuantity,svgMode:options.svgMode,figureTheme:options.figureTheme,figureStyle:options.figureStyle});setExpandTargetWords(options.minimumWords||0);setExpandTableRequirement(options.tableRequirement||'moderate');setExpandConcurrency(options.contentConcurrency||3);setExpandUseMermaidImages(Boolean(options.useMermaidImages));setExpandUseHtmlImages(Boolean(options.useHtmlImages));setExpandMaxHtmlImages(options.maxHtmlImages||0);setExpandUseTechnicalDiagrams(Boolean(options.useTechnicalDiagrams));setExpandUseAiImages(Boolean(options.useAiImages));setExpandMaxAiImages(options.maxAiImages||0);setExpandConsistencyAudit(Boolean(options.enableConsistencyAudit));}}/>
              </div>
            </section>
          </div>
        </section>
      )}
      {state.step === 'expand' && !modernAppearance && (
        <section className="plan-step-body content-expand-page">
          <div className="content-generation-command-bar">
            <div>
              <span className="section-kicker">STEP 07</span>
              <strong>扩写改写</strong>
              <p>对已生成正文做段落级加厚，优先补充机理、步骤、风险、验收和交付物。</p>
            </div>
            <div className="content-generation-stats" aria-label="继续扩写统计">
              <span><strong>{outlineLeaves.length}</strong> 个小节</span>
              <span><strong>{selectedExpandLeaves.length}</strong> 已选</span>
              <span><strong>{selectedExpandWords}</strong> 字</span>
            </div>
          </div>

          <div className="content-expand-workspace">
            <article className="analysis-result-card content-expand-main">
              <div className="analysis-result-head">
                <div className="content-expand-title-block">
                  <strong>继续扩写</strong>
                  <span>{hasOriginalPlan ? '保留原方案事实和表达重点，只补深度。' : '保留当前章节结构，只补正文论证厚度。'}</span>
                </div>
                <div className="content-expand-task-actions">
                  {expandRunning && !expandStopping && (
                    <>
                      <button type="button" className="secondary-action" onClick={pauseExpand}>暂停</button>
                      <button type="button" className="secondary-action is-danger" onClick={stopExpand}>停止</button>
                    </>
                  )}
                  {expandPaused && <><button type="button" className="secondary-action" onClick={stopExpand}>结束任务</button><button type="button" className="primary-action" onClick={resumeExpand}>继续</button></>}
                  {!expandRunning && !expandPaused && (
                    <button type="button" className="primary-action" onClick={startExpandOnly} disabled={!selectedExpandLeaves.length}>
                      {expandStopping ? '停止中...' : '开始继续扩写'}
                    </button>
                  )}
                  {expandStopping && <button type="button" className="secondary-action" disabled>停止中...</button>}
                </div>
              </div>

              <div className="content-expand-status-strip">
                  <span className={`content-expand-status-badge is-${expandStatusClass}`}>
                    {taskStatusLabels[expandTaskStatus] || '未开始'}
                  </span>
                  <div className="content-expand-progress-summary">
                    <strong>{expandProgressText}</strong>
                    <span>{expandStatusDescription}</span>
                  </div>
                  <div className={`content-generation-progress-track is-expanding${expandRunning ? ' is-active' : ''}`} aria-label={`扩写进度 ${expandProgress}%`}>
                    <span style={{ width: `${Math.max(0, Math.min(100, expandProgress))}%` }} />
                  </div>
                  {expandDone && (
                    <button type="button" className="secondary-action" onClick={() => switchStep('content-edit')}>
                      返回上一步查看
                    </button>
                  )}
              </div>

              <div className="content-expand-body">
                <section className="content-expand-selection-panel" aria-label="选择扩写小节">
                  <div className="content-expand-section-head">
                    <div className="content-expand-title-block">
                      <strong>选择扩写范围</strong>
                      <span>可从 STEP 06 当前小节进入，也可以在这里多选、全选目录小节。</span>
                    </div>
                    <div className="content-expand-selection-actions">
                      <button type="button" className="secondary-action" onClick={selectAllExpandItems} disabled={isContentGenerating || isContentPaused || !generatedLeaves.length}>全选</button>
                      <button type="button" className="secondary-action" onClick={clearExpandSelection} disabled={isContentGenerating || isContentPaused || !expandSelectedItemIds.size}>清空</button>
                    </div>
                  </div>
                  <div className="content-expand-tree">
                    {state.outlineData?.outline?.length ? renderExpandTree(state.outlineData.outline) : (
                      <p className="content-generation-config-note">暂无目录，请先完成目录生成。</p>
                    )}
                  </div>
                </section>

                <div className="content-generation-config-list content-expand-options">
                  <label className="content-generation-config-row">
                    <span>
                      <strong>所选小节目标字数</strong>
                      <small>默认 0：对所选小节各扩写一轮；填写数字时按所选小节的合计字数计算。</small>
                    </span>
                    <BufferedNumberInput
                      type="number"
                      min="0"
                      step="500"
                      value={expandTargetWords}
                      disabled={isContentGenerating || isContentPaused}
                      onChange={(event) => setExpandTargetWords(Math.max(0, Math.round(Number(event.target.value) || 0)))}
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>补充表格</strong>
                      <small>{expandTableOptions.find((option) => option.value === expandTableRequirement)?.description}</small>
                    </span>
                    <select
                      value={expandTableRequirement}
                      disabled={isContentGenerating || isContentPaused}
                      onChange={(event) => setExpandTableRequirement(event.target.value as ContentTableRequirement)}
                    >
                      {expandTableOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>扩写并发速度</strong>
                      <small>接口限流较严格时建议设为 1-3。</small>
                    </span>
                    <BufferedNumberInput
                      type="number"
                      min="1"
                      step="1"
                      value={expandConcurrency}
                      disabled={isContentGenerating || isContentPaused}
                      onChange={(event) => setExpandConcurrency(Math.max(1, Math.round(Number(event.target.value) || 1)))}
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>生成 Mermaid 图</strong>
                      <small>扩写完成后，为适合流程、结构、关系表达的小节补充 Mermaid 图。</small>
                    </span>
                    <AppSwitch
                      checked={expandUseMermaidImages}
                      disabled={isContentGenerating || isContentPaused}
                      onCheckedChange={setExpandUseMermaidImages}
                      aria-label="是否在扩写后生成 Mermaid 图"
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>生成 HTML 配图</strong>
                      <small>扩写完成后，在所选小节中择优生成甘特图、WBS、拓扑图或组织架构图。</small>
                    </span>
                    <AppSwitch
                      checked={expandUseHtmlImages}
                      disabled={isContentGenerating || isContentPaused}
                      onCheckedChange={setExpandUseHtmlImages}
                      aria-label="是否在扩写后生成 HTML 配图"
                    />
                  </label>
                  {expandUseHtmlImages && <label className="content-generation-config-row">
                    <span><strong>HTML 配图上限</strong><small>只在本次所选小节中分配。</small></span>
                    <BufferedNumberInput type="number" min="0" max={Math.max(1, selectedExpandLeaves.length)} value={expandMaxHtmlImages} disabled={isContentGenerating || isContentPaused} onChange={(event) => setExpandMaxHtmlImages(Math.max(0, Math.min(Math.round(Number(event.target.value) || 0), Math.max(1, selectedExpandLeaves.length))))} />
                  </label>}
                  <label className="content-generation-config-row">
                    <span>
                      <strong>生成技术图谱</strong>
                      <small>{expandTechnicalDiagramAvailable ? '扩写完成后，为适合架构、拓扑、数据流和复杂流程的小节补充技术图谱。' : '请先到 设置 > 技能管理 启用 technical-diagram。'}</small>
                    </span>
                    <AppSwitch
                      checked={expandUseTechnicalDiagrams && expandTechnicalDiagramAvailable}
                      disabled={isContentGenerating || isContentPaused || !expandTechnicalDiagramAvailable}
                      onCheckedChange={setExpandUseTechnicalDiagrams}
                      aria-label="是否在扩写后生成技术图谱"
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>使用 AI 生图</strong>
                      <small>{expandImageModelAvailable ? '扩写完成后择优生成少量图示。' : '生图模型不可用，请先到设置页配置。'}</small>
                    </span>
                    <AppSwitch
                      checked={expandUseAiImages && expandImageModelAvailable}
                      disabled={isContentGenerating || isContentPaused || !expandImageModelAvailable}
                      onCheckedChange={setExpandUseAiImages}
                      aria-label="是否在扩写后使用 AI 生图"
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>AI 图最大数量</strong>
                      <small>只在开启 AI 生图时生效，按所选章节择优分配。</small>
                    </span>
                    <BufferedNumberInput
                      type="number"
                      min="0"
                      max={Math.max(1, selectedExpandLeaves.length)}
                      value={expandMaxAiImages}
                      disabled={isContentGenerating || isContentPaused || !expandUseAiImages || !expandImageModelAvailable}
                      onChange={(event) => setExpandMaxAiImages(Math.max(0, Math.min(Math.round(Number(event.target.value) || 0), Math.max(1, selectedExpandLeaves.length))))}
                    />
                  </label>
                  <label className="content-generation-config-row">
                    <span>
                      <strong>扩写后一致性审计</strong>
                      <small>检查新增内容是否与全局事实冲突。</small>
                    </span>
                    <AppSwitch
                      checked={expandConsistencyAudit}
                      disabled={isContentGenerating || isContentPaused}
                      onCheckedChange={setExpandConsistencyAudit}
                      aria-label="是否启用扩写后一致性审计"
                    />
                  </label>
                </div>
              </div>
            </article>
          </div>
        </section>
      )}
      </ModernTechnicalWorkflow>

      <Dialog.Root
        open={Boolean(previewExpandItem)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewExpandItemId('');
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-expand-preview-overlay" />
          <Dialog.Content className="content-expand-preview-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">章节内容预览</span>
              <Dialog.Title>{previewExpandItem?.title || '未命名小节'}</Dialog.Title>
              <Dialog.Description>
                当前预览的是扩写前/扩写后的最新正文内容。
              </Dialog.Description>
            </div>
            <div className="markdown-viewer content-expand-preview-body">
              {previewExpandContent.trim() ? (
                <MarkdownRenderer enableMermaid>{previewExpandContent}</MarkdownRenderer>
              ) : (
                <p className="content-editor-empty">当前小节暂无正文内容。</p>
              )}
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="primary-action" type="button">关闭</Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {reviewTool && projectId && <BidDocumentTools projectId={projectId} tool={reviewTool} onClose={() => setReviewTool(null)} />}
      {preflight && <BidOutputDialog report={preflight.report} locate={locateOutputIssue}
        close={ok => { setPreflight(undefined); preflight.resolve(ok); }} review={() => setReviewTool('blind')} />}
      {figureCheck.dialog}
      <BidWordExportDialog toc={{enabled:includeToc,change:setIncludeToc}}
        open={exportChoiceOpen}
        onOpenChange={setExportChoiceOpen}
        allowOriginal={hasOriginalPlan && scope === 'technical'}
        originalAvailable={state.originalPlanFile?.sourceExt === '.docx' && Boolean(state.originalPlanFile?.sourcePath)}
        preferredMode={state.contentGenerationOptions?.wordExportMode || (state.initialExportTemplateId ? 'custom-template' : undefined)}
        preferredTemplateId={state.contentGenerationOptions?.wordExportTemplateId || state.initialExportTemplateId}
        disabled={isExporting}
        onConfirm={exportWord}
        previousExport={workflowKind === 'technical-plan' && projectId && exportChoiceOpen &&
          <LastWordExport key={projectId} projectId={projectId} disabled={isExporting || isContentGenerating || draftDirty}
            repeat={record => {
              setExportChoiceOpen(false);
              return exportWord(record.mode, undefined, undefined, false, record);
            }} />}
        onOriginal={() => exportWord('original-template')}
      />

      <Dialog.Root
        open={exportProgress.open}
        onOpenChange={(open) => {
          if (!open && !exportProgress.running) {
            setExportProgress(initialExportProgress);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="export-progress-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">Word 导出</span>
              <Dialog.Title>{exportProgress.running ? '正在导出 Word' : exportProgress.error ? '导出失败' : '导出完成'}</Dialog.Title>
              <Dialog.Description>
                {exportProgress.mermaidCount > 0
                  ? `本次包含 ${exportProgress.mermaidCount} 张 Mermaid 图，导出时会在本地转换成 Word 图片，无需联网，图较多时可能需要稍等。`
                  : exportProgress.running ? '正在将正文、表格和图片写入 Word 文档。' : '请核对导出结果和版式提示。'}
              </Dialog.Description>
            </div>
            <div className="export-progress-body">
              <TaskProgressSummary label="Word 导出" percent={exportProgress.progress}
                status={exportProgress.error ? 'exception' : exportProgress.running ? 'active' : 'success'} showInterruptedProgress />
              <p>{exportProgress.message || '正在处理导出任务，请稍候。'}</p>
              {!!exportProgress.issues?.length && <IssueRows issues={exportProgress.issues} locate={locateOutputIssue} />}
              {!exportProgress.running && exportProgress.filePath && (
                <div className="export-file-path technical-plan-export-path">
                  <span>生成路径</span>
                  <button
                    type="button"
                    title="点击打开文件所在文件夹"
                    onClick={async () => {
                      try {
                        await window.yibiao?.export.showExportFile(exportProgress.filePath!);
                      } catch (error) {
                        showToast(error instanceof Error ? error.message : '打开生成路径失败', 'error');
                      }
                    }}
                  >
                    {exportProgress.filePath}
                  </button>
                </div>
              )}
              {!exportProgress.running && exportProgress.filePath && exportProgress.combinedBusiness && (
                <p role="status">请在 Word 或 WPS 中打开并另存合并文件，再全选正文并更新域，核对目录、评分页码、表格和图片。</p>
              )}
              {!exportProgress.running && exportProgress.filePath && !exportProgress.combinedBusiness && (
                <div className="word-layout-audit">
                  <div className="word-layout-audit-toolbar">
                    <small>自动预检导出文档的分页和结构</small>
                    <button type="button" className="word-layout-audit-action" aria-label="重新检查 Word 文档" disabled={exportProgress.layoutChecking} onClick={() => exportProgress.filePath && void auditExportedWordLayout(exportProgress.filePath,exportProgress.chapters)}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 11a8 8 0 1 0-2.3 6.1" />
                        <path d="M20 4v7h-7" />
                      </svg>
                      <span>{exportProgress.layoutChecking ? '检查中…' : '重新检查'}</span>
                    </button>
                  </div>
                  {exportProgress.layoutError && <p role="alert">{exportProgress.layoutError}</p>}
                  {exportProgress.layoutAudit && exportProgress.previousAudit &&
                    <LayoutComparison previous={exportProgress.previousAudit} current={exportProgress.layoutAudit} />}
                  {exportProgress.layoutAudit && <div className="word-layout-audit-result" role="status">
                    <div className="word-layout-audit-summary">
                      <strong>{exportProgress.layoutAudit.issues.length > 0
                        ? `发现 ${exportProgress.layoutAudit.issueCount} 处需要复核`
                        : '检查完成'}</strong>
                      <span>{exportProgress.layoutAudit.renderer === '内置分页预检'
                        ? `已预检 ${exportProgress.layoutAudit.checkedPages}/${exportProgress.layoutAudit.pageCount} 页`
                        : '已检查文档结构'}</span>
                    </div>
                    {exportProgress.layoutAudit.note && <p className="word-layout-audit-note">{exportProgress.layoutAudit.note}</p>}
                    {!!exportProgress.layoutAudit.ranges?.length && <details className="bid-page-ranges">
                      <summary>章节页码（内置预检，共 {exportProgress.layoutAudit.ranges.length} 节）</summary>
                      {exportProgress.layoutAudit.ranges.map(row => <button key={row.id} className="detail-help-link" type="button" onClick={() => void locateOutputIssue(row)}>
                        第 {row.first}{row.first===row.last ? '' : '–'+row.last} 页　{row.id}　{row.title}
                      </button>)}
                    </details>}
                    {exportProgress.layoutAudit.issues.length === 0 && <p className="word-layout-audit-empty">{exportProgress.layoutAudit.renderer === '内置分页预检'
                      ? '未发现明显空白页或大块留白。请仍在 Word/WPS 中核对表格跨页和图片位置。'
                      : '未发现明显的结构问题。实际分页和页面留白请在 Word/WPS 中核对。'}</p>}
                    {exportProgress.layoutAudit.issues.length > 0 && <ol className="word-layout-audit-issues">
                      {exportProgress.layoutAudit.issues.map((issue, index) => <li key={`${issue.page}-${issue.code}-${index}`}>
                        {issue.page && <span className="word-layout-audit-page">第 {issue.page} 页</span>}
                        <span>{issue.message}</span>
                      </li>)}
                    </ol>}
                    {exportProgress.layoutAudit.truncated && <p className="word-layout-audit-truncated">仅展示前 {exportProgress.layoutAudit.issues.length} 条提示，请继续核对其他页面。</p>}
                  </div>}
                </div>
              )}
              {exportProgress.warnings.length > 0 && (
                <div className="export-warning-list">
                  <strong>需要核对</strong>
                  {exportProgress.warnings.map((warning, index) => <small key={`${index}-${warning}`}>{warning}</small>)}
                </div>
              )}
            </div>
            {!exportProgress.running && (
              <div className="content-regenerate-actions">
                <Dialog.Close className="primary-action" type="button">知道了</Dialog.Close>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={technicalVolumeOpen} onOpenChange={setTechnicalVolumeOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="detail-help-modal" />
          <Dialog.Content className="detail-help-card technical-volume-dialog">
            <header className="detail-help-head">
              <div><Dialog.Title>技术卷编排</Dialog.Title><Dialog.Description>选择需要纳入技术卷的一级章节，并调整输出顺序。正文内容不会被修改。</Dialog.Description></div>
              <Dialog.Close type="button" className="detail-help-close" aria-label="关闭">×</Dialog.Close>
            </header>
            <div className="technical-volume-layout">
              <section className="technical-volume-list">
                <div className="technical-volume-list-head"><div><strong>一级章节</strong><small>{state.technicalVolume?.needsReview ? '目录已变化，请重新核对选章' : '勾选并调整顺序'}</small></div><span>已选 {technicalVolumeDraftIds.length}/{state.outlineData?.outline?.length || 0}</span></div>
                {[...(state.outlineData?.outline || [])].sort((left, right) => {
                  const leftIndex = technicalVolumeDraftIds.indexOf(left.id);
                  const rightIndex = technicalVolumeDraftIds.indexOf(right.id);
                  if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
                  if (leftIndex >= 0) return -1;
                  if (rightIndex >= 0) return 1;
                  return 0;
                }).map((item) => {
                  const selectedIndex = technicalVolumeDraftIds.indexOf(item.id);
                  return <div className={`technical-volume-row${selectedIndex >= 0 ? ' is-selected' : ''}`} key={item.id}>
                    <label><input type="checkbox" checked={selectedIndex >= 0} onChange={() => toggleTechnicalVolumeNode(item.id)} /><span className="technical-volume-order">{selectedIndex >= 0 ? selectedIndex + 1 : '—'}</span><span className="technical-volume-row-copy"><strong title={item.title}>{item.title}</strong><small>{contentChapters([item]).length} 个正文小节</small></span></label>
                    {selectedIndex >= 0 && <div className="technical-volume-move-actions"><button type="button" disabled={selectedIndex === 0} onClick={() => moveTechnicalVolumeNode(item.id, -1)}>↑<span>上移</span></button><button type="button" disabled={selectedIndex === technicalVolumeDraftIds.length - 1} onClick={() => moveTechnicalVolumeNode(item.id, 1)}>↓<span>下移</span></button></div>}
                  </div>;
                })}
              </section>
              <section className="technical-volume-preview"><header><strong>目录预览</strong><small>导出时将按此顺序排列</small></header>{technicalVolumeDraftIds.length ? <ol>{technicalVolumeDraftIds.map((id) => { const item = state.outlineData?.outline?.find((node) => node.id === id); return item ? <li key={id}><b>{item.title}</b>{item.children?.length ? <ul>{item.children.map((child) => <li key={child.id}>{child.title}</li>)}</ul> : null}</li> : null; })}</ol> : <p>尚未选择任何章节。</p>}</section>
            </div>
            <div className="content-regenerate-actions technical-volume-actions"><button type="button" className="secondary-action" onClick={() => setTechnicalVolumeDraftIds((state.outlineData?.outline || []).map((item) => item.id))}>恢复全部</button><span className="technical-volume-actions-spacer" /><Dialog.Close type="button" className="secondary-action">取消</Dialog.Close><button type="button" className="secondary-action" disabled={!technicalVolumeDraftIds.length} onClick={() => void exportTechnicalVolume()}>导出技术卷</button><button type="button" className="primary-action" onClick={() => void saveTechnicalVolume()}>保存编排</button></div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {!modernAppearance && <FloatingToolbar groups={toolbarGroups} label="技术方案工具条" />}
    </div>
  );
}

function TechnicalPlanHome({ workflowKind = 'technical-plan', navigationTarget, onSectionChange }: TechnicalPlanHomeProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [projectAction, setProjectAction] = useState('');
  const projectActionRef = useRef(false);
  const [projectsError, setProjectsError] = useState('');
  const [projectList, setProjectList] = useState<TechnicalPlanProjectList | null>(null);
  const [snapshotProject, setSnapshotProject] = useState<TechnicalPlanProject | null>(null);
  const [activeProject, setActiveProject] = useState<TechnicalPlanProject | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [editingProjectId, setEditingProjectId] = useState('');
  const [editingProjectName, setEditingProjectName] = useState('');
  const [projectKeyword, setProjectKeyword] = useState('');
  const [loadingProjects, setLoadingProjects] = useState(true);
  const workflowTitle = workflowKind === 'existing-plan-expansion' ? '方案扩写' : '方案生成';
  const projects = projectList?.projects.filter(project => project.workflowKind === workflowKind) || [];
  const normalizedProjectKeyword = projectKeyword.trim().toLowerCase();
  const filteredProjects = useMemo(() => {
    if (!normalizedProjectKeyword) return projects;
    return projects.filter((project) => {
      const searchText = [
        project.name,
        project.id,
        project.id === 'default' ? '历史项目 旧数据' : '',
        project.created_at ? new Date(project.created_at).toLocaleString('zh-CN', { hour12: false }) : '',
      ].join(' ').toLowerCase();
      return searchText.includes(normalizedProjectKeyword);
    });
  }, [normalizedProjectKeyword, projects]);
  const showProjectGuide = !loadingProjects;

  const loadProjects = async () => {
    try {
      setLoadingProjects(true);
      setProjectsError('');
      const nextList = await window.yibiao?.technicalPlan.listProjects(workflowKind);
      setProjectList(nextList || null);
      return nextList || null;
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取技术方案项目失败';
      setProjectsError(message);
      showToast(message, 'error');
      return null;
    } finally {
      setLoadingProjects(false);
    }
  };

  useEffect(() => {
    setActiveProject(null);
    void loadProjects().then(async (nextList) => {
      if (!navigationTarget?.projectId) return;
      const targetProject = nextList?.projects.find((project) => project.id === navigationTarget.projectId && project.workflowKind === (navigationTarget.workflowKind || 'technical-plan'));
      if (!targetProject) return;
      try {
        await window.yibiao?.technicalPlan.switchProject({ workflowKind: targetProject.workflowKind, projectId: targetProject.id });
        setActiveProject(targetProject);
      } catch (error) {
        showToast(error instanceof Error ? error.message : '进入项目失败', 'error');
      }
    });
  }, [navigationTarget?.requestId, workflowKind]);

  const createProject = async () => {
    const projectName = newProjectName.trim();
    if (!projectName) {
      showToast('请先填写项目名称', 'info');
      return;
    }
    if (projectActionRef.current) return;
    projectActionRef.current = true;
    setProjectAction('create');
    try {
      const result = await window.yibiao?.technicalPlan.createProject({ workflowKind, projectName });
      if (result?.projects) void loadProjects();
      if (result?.project) setActiveProject(result.project);
      setNewProjectName('');
      setCreateDialogOpen(false);
      showToast('项目已创建', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '创建项目失败', 'error');
    } finally {
      projectActionRef.current = false;
      setProjectAction('');
    }
  };

  const enterProject = async (project: TechnicalPlanProject) => {
    if (projectActionRef.current) return;
    projectActionRef.current = true;
    setProjectAction('enter');
    try {
      await window.yibiao?.technicalPlan.switchProject({ workflowKind: project.workflowKind, projectId: project.id });
      setActiveProject(project);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '进入项目失败', 'error');
    } finally {
      projectActionRef.current = false;
      setProjectAction('');
    }
  };

  const startRenameProject = (project: TechnicalPlanProject) => {
    setEditingProjectId(technicalProjectKey(project));
    setEditingProjectName(project.name);
  };

  const renameProject = async (project: TechnicalPlanProject) => {
    const name = editingProjectName.trim();
    if (!name || name === project.name) {
      setEditingProjectId('');
      setEditingProjectName('');
      return;
    }
    if (projectActionRef.current) return;
    projectActionRef.current = true;
    setProjectAction('rename');
    try {
      const nextList = await window.yibiao?.technicalPlan.renameProject({ workflowKind: project.workflowKind, projectId: project.id, name: name.trim() });
      if (nextList) await loadProjects();
      if (activeProject?.id === project.id) setActiveProject({ ...project, name: name.trim() });
      setEditingProjectId('');
      setEditingProjectName('');
      showToast('项目名称已更新', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '重命名项目失败', 'error');
    } finally {
      projectActionRef.current = false;
      setProjectAction('');
    }
  };

  const deleteProject = async (project: TechnicalPlanProject) => {
    if (projectActionRef.current) return;
    projectActionRef.current = true;
    setProjectAction('delete');
    try {
      const accepted = await confirm({
        title: '删除项目？',
        description: `将永久删除${project.id === 'default' ? '历史项目' : '项目'}“${project.name}”及其导入文件、解析结果、目录、正文和全部快照。此操作无法撤销。`,
        confirmLabel: '确认删除',
        danger: true,
      });
      if (!accepted) return;
      const nextList = await window.yibiao?.technicalPlan.deleteProject({ workflowKind: project.workflowKind, projectId: project.id });
      if (nextList) await loadProjects();
      if (activeProject?.id === project.id) setActiveProject(null);
      showToast('项目已删除', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除项目失败', 'error');
    } finally {
      projectActionRef.current = false;
      setProjectAction('');
    }
  };
  if (activeProject && activeProject.workflowKind === 'existing-plan-expansion') return <PlanExpansionPage projectId={activeProject.id} projectName={activeProject.name} onBack={() => { setActiveProject(null); void loadProjects(); }} />;
  if (activeProject) {
    return (
      <TechnicalPlanWorkbench
        key={technicalProjectKey(activeProject)}
        workflowKind={activeProject.workflowKind}
        projectId={activeProject.id}
        projectName={activeProject.name}
        navigationTarget={navigationTarget}
        onBackToProjects={() => {
          setActiveProject(null);
          void loadProjects();
        }}
        onSectionChange={onSectionChange}
      />
    );
  }

  const snapshots = snapshotProject && <BidSnapshotDialog project={snapshotProject} close={() => setSnapshotProject(null)} onRestore={() => void loadProjects()} />;
  if (getStoredUiAppearance() === 'modern') {
    return <>{snapshots}<ModernTechnicalProjects onSnapshots={setSnapshotProject} workflowTitle={workflowTitle} projects={projects} filteredProjects={filteredProjects}
      loading={loadingProjects} error={projectsError} onRetry={() => void loadProjects()} busy={Boolean(projectAction)} action={projectAction} keyword={projectKeyword} onKeywordChange={setProjectKeyword}
      createOpen={createDialogOpen} onCreateOpenChange={setCreateDialogOpen}
      newProjectName={newProjectName} onNewProjectNameChange={setNewProjectName} onCreate={() => void createProject()}
      editingProjectId={editingProjectId} editingProjectName={editingProjectName}
      onEditingProjectNameChange={setEditingProjectName} onStartRename={startRenameProject}
      onCancelRename={() => setEditingProjectId('')} onRename={(project) => void renameProject(project)}
      onDelete={(project) => void deleteProject(project)}
      onEnter={(project) => void enterProject(project)} /></>;
  }

  return (
    <div className="page-stack technical-project-page">
      {snapshots}
      <section className="technical-project-hero">
        <div>
          <span className="section-kicker">{workflowTitle}</span>
          <strong>项目管理</strong>
          <p>为不同招投标项目分别保存上传文件、解析结果、目录、事实设定和正文内容。</p>
        </div>
      </section>

      {showProjectGuide && (
        <section className="technical-project-guide">
          <div className="technical-project-guide-main">
            <span className="section-kicker">项目工作区</span>
            <strong>{projects.length ? `当前已有 ${projects.length} 个项目` : '还没有可用项目'}</strong>
            <p>
              {projects.length
                ? '每个项目独立保存，旧版数据已作为历史项目保留。'
                : '创建项目后进入独立的技术方案工作区。'}
            </p>
          </div>
          <button type="button" className="primary-action create-action" onClick={() => setCreateDialogOpen(true)}>创建新项目</button>
        </section>
      )}

      {!loadingProjects && projects.length > 0 && (
        <section className="technical-project-toolbar" aria-label="项目检索">
          <input
            className="technical-project-search"
            value={projectKeyword}
            onChange={(event) => setProjectKeyword(event.target.value)}
            placeholder="搜索项目名称、历史项目或创建时间"
            aria-label="搜索项目"
          />
          <span>
            共 {projects.length} 个项目
            {normalizedProjectKeyword ? `，匹配 ${filteredProjects.length} 个` : ''}
          </span>
        </section>
      )}

      <section className="technical-project-list">
        {loadingProjects && <div className="markdown-empty-state">正在读取项目...</div>}
        {!loadingProjects && !projects.length && <div className="markdown-empty-state">暂无项目，先创建一个项目。</div>}
        {!loadingProjects && projects.length > 0 && !filteredProjects.length && <div className="markdown-empty-state">没有匹配的项目，换个关键词试试。</div>}
        {filteredProjects.map((project) => (
          <article className="technical-project-card" key={technicalProjectKey(project)}>
            <div>
              {editingProjectId === technicalProjectKey(project) ? (
                <input
                  className="technical-project-name-input"
                  value={editingProjectName}
                  onChange={(event) => setEditingProjectName(event.target.value)}
                  aria-label="编辑项目名称"
                />
              ) : (
                <button type="button" className="project-open-name" disabled={Boolean(projectAction)} onClick={() => void enterProject(project)}>{project.name}</button>
              )}
              <p>{project.workflowKind === 'existing-plan-expansion' && '方案扩写 · '}{project.id === 'default' ? '历史项目，承接旧版单项目数据' : `创建时间：${new Date(project.created_at).toLocaleString('zh-CN', { hour12: false })}`}</p>
            </div>
            <div className="technical-project-actions">
              {editingProjectId === technicalProjectKey(project) ? (
                <>
                  <button type="button" className="secondary-action" onClick={() => renameProject(project)}>
                    保存
                  </button>
                  <button type="button" className="secondary-action" onClick={() => setEditingProjectId('')}>
                    取消
                  </button>
                </>
              ) : (
                <button type="button" className="secondary-action" onClick={() => startRenameProject(project)}>
                  重命名
                </button>
              )}
              <button type="button" className="secondary-action" disabled={Boolean(projectAction)} onClick={() => setSnapshotProject(project)}>项目快照</button>
              <button type="button" className="secondary-action danger-action" disabled={Boolean(projectAction)} onClick={() => deleteProject(project)}>
                删除
              </button>
              <button type="button" className="primary-action" onClick={() => enterProject(project)}>
                进入项目
              </button>
            </div>
          </article>
        ))}
      </section>

      <Dialog.Root open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="technical-project-create-card">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void createProject();
              }}
            >
              <div className="content-regenerate-card-head">
                <span className="section-kicker">{workflowTitle}</span>
                <Dialog.Title>创建项目</Dialog.Title>
                <Dialog.Description>
                  填写项目名称后进入方案生成工作流，后续上传文件、解析结果、目录和正文都会保存在该项目中。
                </Dialog.Description>
              </div>
              <label className="technical-project-create-field">
                <span>项目名称</span>
                <input
                  value={newProjectName}
                  onChange={(event) => setNewProjectName(event.target.value)}
                  placeholder="例如：某某系统建设项目"
                  autoFocus
                />
              </label>
              <div className="content-regenerate-actions">
                <Dialog.Close className="secondary-action" type="button" onClick={() => setNewProjectName('')}>
                  取消
                </Dialog.Close>
              <button type="submit" className="primary-action create-action">
                  确认创建
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

export default TechnicalPlanHome;
