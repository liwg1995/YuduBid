import ConsistencyReview from '../components/ConsistencyReview';
import { contentChapters, contentFailureKind, isOverviewChapter, skipsOverview, isBookProtected, bookModeLabels } from '../../../shared/utils/planChapters.mjs';
import OriginalMaterials from '../components/OriginalMaterials';
import OverviewSettings from '../components/OverviewSettings';
import { wordTolerance } from '../../../shared/utils/wordTolerance.mjs';
import { ReviewActivity, ReviewResult } from '../components/ReviewStatus';
import useChapterScroll from '../hooks/useChapterScroll';
import TaskMeter from '../components/TaskMeter';
import ContentTools, { ContentToolAction } from '../components/ContentTools';
import BidQuality from '../components/BidQuality';
import { locateQualityPlace } from '../hooks/locateQualityPlace';
import type { QualityPlace } from '../../../shared/types/contracts/bidQuality';
import IndustrySchedules from '../components/IndustrySchedules';
import ContentRevision from '../components/ContentRevision';
import TenderResponseTables from '../components/TenderResponseTables';
import BatchFigures from '../components/BatchFigures';
import FigureTools from '../components/FigureTools';
import ContentRetryDialog, { fullGenerationWarning, retryLabel, type RetryMode, type RetryRow, type RetryItem } from '../components/ContentRetryDialog';
import FigureOptions from '../components/FigureOptions';
import { VisioKindPicker } from '../components/VisioSettingsFields';
import FigureSettings from '../components/FigureSettings';
import DeferredDetails from '../../../shared/ui/DeferredDetails';
import { buildScoringResponse } from '../services/scoringResponse';
import { findOriginalPlanSection, getOriginalPlanSections, mappingFingerprint } from '../services/originalPlanSections';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { Splitter } from 'antd';
import EnterpriseUiProvider from '../../../shared/ui/EnterpriseUiProvider';
import { chapterAncestors } from '../services/outlineOrdering';
import ContentChapterNavigator from '../components/ContentChapterNavigator';
import WordPreviewDialog from '../components/WordPreviewDialog';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import { AppSwitch, DetailHelpLink, MarkdownEditor, MarkdownRenderer, useAppDialog, useToast } from '../../../shared/ui';
import type { ClientConfig, ImageModelStatus, OutlineData, OutlineItem } from '../../../shared/types';
import { countReadableWords } from '../../../shared/utils/wordCount';
import type { BackgroundTaskState, ContentGenerationOptions, ContentGenerationSectionStatus, ContentGenerationSections, ContentImageStats, ContentTableRequirement, TechnicalPlanWorkflowKind } from '../types';
import KnowledgeImagePicker from '../../knowledge-base/components/KnowledgeImagePicker';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import '../../knowledge-base/imageKnowledgeBase.css';
import './modernContentEdit.css';

const ContentWordPreview = lazy(() => import('../components/ContentWordPreview'));

interface ContentEditPageProps {
  consistencyTask?: BackgroundTaskState;
  scheduleTask?: BackgroundTaskState;
  revisionTask?: BackgroundTaskState;
  onRevisionSaved: (state: import('../types').TechnicalPlanState) => void;
  startPlanTask: import('../services/generationLaunch').LaunchGeneration;
  hasOriginalPlan?: boolean;
  projectId?: string;
  workflowKind?: TechnicalPlanWorkflowKind;
  originalPlanMarkdown?: string;
  techRequirements: string;
  originalPlanMapping?: { status: string; content: string; error?: string };
  onSuggestOriginalMapping: () => Promise<void>;
  scoringCoverage?: { status: string; content: string; error?: string };
  reviewProgress?: string;
  reviewPercent?: number;
  deviationReview?: { status: string; content: string; error?: string };
  onQualityNavigate: (step: 'global-facts' | 'generation-settings') => void;
  onCheckScoringCoverage: (kind: 'scoring'|'deviation') => Promise<void>;
  onExportScoringResponse: () => Promise<void>;
  onFillEmptyChapters: (chapters: Array<{ nodeId: string; content: string }>) => Promise<void>;
  outlineData: OutlineData | null;
  task?: BackgroundTaskState;
  contentGenerationOptions?: ContentGenerationOptions;
  previousFigureId?: string;
  previousFigure?: ContentGenerationOptions['singleFigure'];
  sections: ContentGenerationSections;
  onDraftDirtyChange?: (dirty: boolean) => void;
  jumpTo?: {id:string};
  onJumpHandled?: () => void;
  onSelectedItemChange?: (itemId: string) => void;
  onContentGenerationOptionsChange: (options: ContentGenerationOptions) => Promise<void> | void;
  onContentSaved: (item: OutlineItem, content: string, discardFigureFailure?:boolean, leaveOverviewBlank?:boolean) => Promise<void> | void;
}

type TreeStatus = ContentGenerationSectionStatus | 'skipped' | 'partial' | 'planning';

interface OutlineNodeMeta {
  status: TreeStatus;
  words: number;
}

type ContentGenerationAction = 'start' | 'continue' | 'retry_minimum_words' | 'finish' | 'regenerate';

interface PendingMinimumWordsChoice {
  options: ContentGenerationOptions;
  imageModelAvailable: boolean;
  technicalDiagramAvailable: boolean;
  config: ClientConfig | null;
  currentWords: number;
  minimumWords: number;
}

const statusLabels: Record<TreeStatus, string> = {
  idle: '待生成',
  skipped: '为空',
  running: '生成中',
  success: '已生成',
  error: '失败',
  partial: '部分生成',
  planning: '编排中',
};

function ContentWritingWaiting({ phase, progress }: { phase: 'planning' | 'running' | 'queued'; progress: number }) {
  const visibleProgress = Math.max(0, Math.min(100, Math.round(progress)));
  const title = phase === 'planning' ? '正在编排正文结构' : phase === 'running' ? '正在生成此小节' : '等待生成此小节';
  const description = phase === 'planning'
    ? '正在确定各章节的写作安排。'
    : phase === 'running'
      ? '正在撰写本节内容，完成后会自动显示。'
      : '任务正在处理其他小节，轮到本节后会自动开始。';
  return (
    <div className={`modern-content-writing-wait is-${phase}`} role="status" aria-live="polite">
      {phase === 'running' ? (
        <div className="modern-content-writing-live" aria-hidden="true">
          <div className="modern-content-writing-live-head"><i /><span>正在撰写</span><small>AI</small></div>
          <div className="modern-content-writing-live-lines"><span /><span /><span /><span /></div>
          <div className="modern-content-writing-live-foot"><i /><i /><i /></div>
        </div>
      ) : phase === 'planning' ? (
        <div className="modern-content-planning" aria-hidden="true">
          <div className="modern-content-planning-head"><span className="modern-content-planning-beacon" />章节脉络</div>
          <div className="modern-content-planning-branches">
            <div className="modern-content-planning-branch"><span>01</span><i /><b /><em /></div>
            <div className="modern-content-planning-branch"><span>02</span><i /><b /><em /></div>
            <div className="modern-content-planning-branch"><span>03</span><i /><b /><em /></div>
          </div>
          <div className="modern-content-planning-foot"><span /><span /><span /></div>
        </div>
      ) : (
        <div className="modern-content-writing-sheet" aria-hidden="true">
          <span className="modern-content-writing-sheet-heading" />
          <span className="modern-content-writing-sheet-line" />
          <span className="modern-content-writing-sheet-line" />
          <span className="modern-content-writing-sheet-line" />
          <span className="modern-content-writing-caret" />
        </div>
      )}
      <strong>{title}</strong>
      <p>{description}</p>
      <div className="modern-content-wait-summary"><TaskProgressSummary label="任务总体进度" percent={visibleProgress} status="active" /></div>
    </div>
  );
}



const tableRequirementOptions: Array<{ value: ContentTableRequirement; label: string; description: string }> = [
  { value: 'none', label: '不要', description: '不编排表格' },
  { value: 'light', label: '少量', description: '不超过小节总数的 20%' },
  { value: 'moderate', label: '适中', description: '不超过小节总数的 40%' },
  { value: 'heavy', label: '大量', description: '保持现有编排逻辑' },
];

const defaultContentGenerationOptions: ContentGenerationOptions = {
  useAiImages: false,
  aiImageStyle: 'auto',
  maxAiImages: 6,
  useMermaidImages: false, useSvgImages:true, useVisioImages:false, imageQuantity:30,
  illustrateEverySection: false,
  useHtmlImages: false,
  maxHtmlImages: 10,
  useTechnicalDiagrams: false,
  tableRequirement: 'heavy',
  minimumWords: 0,
  maximumWords: 0,
  sectionWords: 0,
  wordCountRepair: false,
  layoutCheck: false,
  contentConcurrency: 5,
  enableConsistencyAudit: true,
  enableOriginalPlanCoverageAudit: false,
};

function isContentTableRequirement(value: unknown): value is ContentTableRequirement {
  return tableRequirementOptions.some((option) => option.value === value);
}

function buildDefaultGenerationOptions(leafCount: number): ContentGenerationOptions {
  return {
    ...defaultContentGenerationOptions,
    maxAiImages: Math.min(defaultContentGenerationOptions.maxAiImages, Math.max(1, leafCount)),
  };
}

function normalizeGenerationOptions(options: ContentGenerationOptions | undefined, imageModelAvailable: boolean, leafCount: number, isExpansionWorkflow = false, technicalDiagramAvailable = false): ContentGenerationOptions {
  const fallback = buildDefaultGenerationOptions(leafCount);
  const maxAiImagesLimit = Math.max(1, leafCount);
  const requestedMaxAiImages = Number(options?.maxAiImages ?? fallback.maxAiImages);
  const requestedMinimumWords = Number(options?.minimumWords ?? fallback.minimumWords);
  const requestedMaximumWords = Number(options?.maximumWords ?? fallback.maximumWords ?? 0);
  const requestedSectionWords = Number(options?.sectionWords ?? fallback.sectionWords ?? 0);
  const requestedContentConcurrency = Number(options?.contentConcurrency ?? fallback.contentConcurrency);
  const tableRequirement = options?.tableRequirement;

  return {
    bidGenerationScope: options?.bidGenerationScope,
    bidderCompanyId: options?.bidderCompanyId,
    bidderMaterials: options?.bidderMaterials,
    useAiImages: Boolean(options?.useAiImages ?? fallback.useAiImages) && imageModelAvailable,
    aiImageStyle: options?.aiImageStyle ?? 'auto',
    maxAiImages: Math.max(0, Math.min(Number.isFinite(requestedMaxAiImages) ? Math.round(requestedMaxAiImages) : fallback.maxAiImages, maxAiImagesLimit)),
    vectorAppearance: options?.vectorAppearance,
    visioChapters: options?.visioChapters,
    useVisioImages: options?.useVisioImages === true, visio: options?.visio,
    useSvgImages:options?.useSvgImages ?? true, imageQuantity:options?.imageQuantity ?? (options ? 100 : 30),
    figureIndex:options?.figureIndex,svgMode:options?.svgMode,figureTheme:options?.figureTheme,figureStyle:options?.figureStyle,
    useMermaidImages: Boolean(options?.useMermaidImages ?? fallback.useMermaidImages),
    illustrateEverySection: Boolean(options?.illustrateEverySection ?? false),
    useHtmlImages: Boolean(options?.useHtmlImages ?? fallback.useHtmlImages),
    maxHtmlImages: Math.max(0, Math.min(30, Math.round(Number(options?.maxHtmlImages ?? fallback.maxHtmlImages) || 0))),
    useTechnicalDiagrams: Boolean(options?.useTechnicalDiagrams ?? fallback.useTechnicalDiagrams) && technicalDiagramAvailable,
    tableRequirement: isContentTableRequirement(tableRequirement) ? tableRequirement : fallback.tableRequirement,
    minimumWords: Math.max(0, Number.isFinite(requestedMinimumWords) ? Math.round(requestedMinimumWords) : fallback.minimumWords),
    maximumWords: Math.max(0, Number.isFinite(requestedMaximumWords) ? Math.round(requestedMaximumWords) : fallback.maximumWords ?? 0),
    overviewOverrides: options?.overviewOverrides,
    sectionWords: Math.max(0, Number.isFinite(requestedSectionWords) ? Math.round(requestedSectionWords) : fallback.sectionWords ?? 0),
    wordCountRepair: Boolean(options?.wordCountRepair ?? fallback.wordCountRepair),
    layoutCheck: Boolean(options?.layoutCheck ?? fallback.layoutCheck),
    contentConcurrency: Math.max(1, Number.isFinite(requestedContentConcurrency) ? Math.round(requestedContentConcurrency) : fallback.contentConcurrency),
    enableConsistencyAudit: Boolean(options?.enableConsistencyAudit ?? fallback.enableConsistencyAudit),
    enableOriginalPlanCoverageAudit: isExpansionWorkflow ? Boolean(options?.enableOriginalPlanCoverageAudit ?? fallback.enableOriginalPlanCoverageAudit) : false,
    missingFactPolicy: options?.missingFactPolicy ?? fallback.missingFactPolicy,
    wordExportMode: options?.wordExportMode,
    wordExportTemplateId: options?.wordExportTemplateId,
  };
}

const emptyImageStats: ContentImageStats = { planned: 0, attempted: 0, success: 0, failed: 0, skipped: 0 };

function normalizeImageStats(stats?: Partial<ContentImageStats>): ContentImageStats {
  return { ...emptyImageStats, ...(stats || {}) };
}

function collectLeafItems(items: OutlineItem[]): OutlineItem[] {
  return items.flatMap((item) => item.children?.length ? collectLeafItems(item.children) : [item]);
}

function findItem(items: OutlineItem[], id: string): OutlineItem | null {
  for (const item of items) {
    if (item.id === id) {
      return item;
    }

    if (item.children?.length) {
      const found = findItem(item.children, id);
      if (found) {
        return found;
      }
    }
  }

  return null;
}

function countWords(content: string) {
  return countReadableWords(content);
}

function getLeafContent(item: OutlineItem, sections: ContentGenerationSections) {
  return sections[item.id]?.content || item.content || '';
}

function getLeafStatus(item: OutlineItem, sections: ContentGenerationSections): ContentGenerationSectionStatus {
  const section = sections[item.id];
  if (section?.status) {
    return section.status;
  }

  return getLeafContent(item, sections).trim() ? 'success' : 'idle';
}

function displayOutlineTitle(item: OutlineItem | null | undefined) {
  return String(item?.title || item?.id || '未命名小节').trim() || '未命名小节';
}

function buildOutlineMeta(items: OutlineItem[], sections: ContentGenerationSections, planning: boolean, overrides: ContentGenerationOptions['overviewOverrides']) {
  const meta = new Map<string, OutlineNodeMeta>();
  for (const item of items) {
    const baseStatus = getLeafStatus(item, sections);
    const status = isBookProtected(item) || skipsOverview(item, overrides) ? 'skipped' : planning && baseStatus === 'idle' ? 'planning' : baseStatus;
    meta.set(item.id, { status, words:countWords(getLeafContent(item, sections)) });
  }
  return meta;
}

const MarkdownContent = memo(function MarkdownContent({ content, onPreviewImage }: { content: string; onPreviewImage: (src: string, alt: string) => void }) {
  const markdownComponents = useMemo<Components>(() => ({
    img({ node: _node, src, alt, ...props }) {
      const imageSrc = String(src || '');
      const imageAlt = String(alt || '正文图片');
      return (
        <img
          {...props}
          src={imageSrc}
          alt={imageAlt}
          className="markdown-clickable-image"
          role={imageSrc ? 'button' : undefined}
          tabIndex={imageSrc ? 0 : undefined}
          onClick={() => imageSrc && onPreviewImage(imageSrc, imageAlt)}
          onKeyDown={(event) => {
            if (imageSrc && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              onPreviewImage(imageSrc, imageAlt);
            }
          }}
        />
      );
    },
  }), [onPreviewImage]);

  return (
    <MarkdownRenderer components={markdownComponents}>
      {content}
    </MarkdownRenderer>
  );
});

function ContentEditPage({
  startPlanTask,
  consistencyTask,
  scheduleTask,
  revisionTask,
  onRevisionSaved,
  hasOriginalPlan,
  projectId,
  workflowKind = 'technical-plan',
  originalPlanMarkdown = '',
  techRequirements,
  originalPlanMapping,
  onSuggestOriginalMapping,
  reviewProgress,
  reviewPercent,
  scoringCoverage: scoringTask,
  deviationReview,
  onCheckScoringCoverage,
  onQualityNavigate,
  onExportScoringResponse,
  onFillEmptyChapters,
  outlineData,
  task,
  contentGenerationOptions, previousFigureId, previousFigure,
  sections,
  onDraftDirtyChange,
  onSelectedItemChange,
  jumpTo,
  onJumpHandled,
  onContentGenerationOptionsChange,
  onContentSaved,
}: ContentEditPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const isExpansionWorkflow = Boolean(hasOriginalPlan);
  const chapters = useMemo(() => contentChapters(outlineData?.outline), [outlineData]);
  const overviews = useMemo(() => chapters.filter(item=>!isBookProtected(item) && isOverviewChapter(item)), [chapters]);
  const leaves = useMemo(() => outlineData?.outline ? collectLeafItems(outlineData.outline) : [], [outlineData]);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [collapsedChapters, setCollapsedChapters] = useState<string[]>([]);
  const [focused, setFocused] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [compactStudio, setCompactStudio] = useState(false);
  const studioRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = studioRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCompactStudio(width < 720);
      if (import.meta.env.DEV) console.debug('[ContentStudio] 工作区布局', { width: Math.round(width), height: Math.round(height), layout: width < 720 ? 'stacked' : 'columns' });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [savingContent, setSavingContent] = useState(false);
  const selectionPendingRef = useRef(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const imageInsertRef = useRef<((markdown: string) => void) | null>(null);
  const [confirmRegenerateItem, setConfirmRegenerateItem] = useState<OutlineItem | null>(null);
  const [singleOverrides, setSingleOverrides] = useState<ContentGenerationOptions['overviewOverrides']>();
  const [requirementItem, setRequirementItem] = useState<OutlineItem | null>(null);
  const [singleFigure,setSingleFigure] = useState<ContentGenerationOptions['singleFigure']>();
  const [regenerateRequirement, setRegenerateRequirement] = useState('');
  const [statsCollapsed, setStatsCollapsed] = useState(false);
  const [developerMode, setDeveloperMode] = useState(false);
  const [imageModelStatus, setImageModelStatus] = useState<ImageModelStatus>('untested');
  const [technicalDiagramAvailable, setTechnicalDiagramAvailable] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const [generationDialogOpen, setGenerationDialogOpen] = useState(false);
  const [draftGenerationOptions, setDraftGenerationOptions] = useState<ContentGenerationOptions>(defaultContentGenerationOptions);
  const [pendingMinimumWordsChoice, setPendingMinimumWordsChoice] = useState<PendingMinimumWordsChoice | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const [wordPreview, setWordPreview] = useState<{ sectionId: string; title: string; content: string; projectName: string } | null>(null);
  const [pausePending, setPausePending] = useState(false);
  const firstChapterId = chapters[0]?.id || '';
  const selectedItem = outlineData?.outline && selectedItemId ? findItem(outlineData.outline, selectedItemId) : null;
  const selectedContent = selectedItem ? getLeafContent(selectedItem, sections) : '';
  const running = task?.status === 'running';
  const stopping = task?.status === 'stopping';
  const pausing = task?.status === 'pausing' || pausePending;
  const paused = task?.status === 'paused';
  const taskFailed = task?.status === 'error';
  const taskInFlight = running || pausing || stopping;
  const phaseVisible = taskInFlight || paused || taskFailed;
  const reviewing = ['running','stopping'].includes(consistencyTask?.status || '');
  const taskBlocksGeneration = taskInFlight || paused || reviewing;
  const generationStrategyLocked = paused;
  const contentStats = task?.stats?.content;
  const planning = phaseVisible && contentStats?.phase === 'planning';
  const outlineExpanding = phaseVisible && contentStats?.phase === 'outline-expanding';
  const expanding = phaseVisible && contentStats?.phase === 'expanding';
  const auditing = phaseVisible && contentStats?.phase === 'auditing';
  const illustrating = phaseVisible && contentStats?.phase === 'illustrating';
  const layoutChecking = phaseVisible && contentStats?.phase === 'layout-checking';
  const outlineMeta = useMemo(() => buildOutlineMeta(chapters, sections, planning, contentGenerationOptions?.overviewOverrides), [chapters, planning, sections, contentGenerationOptions?.overviewOverrides]);
  const statusForItem = useCallback((id: string) => outlineMeta.get(id)?.status || 'idle', [outlineMeta]);
  const contentSummary = useMemo(() => chapters.reduce((summary, item) => {
    const status = outlineMeta.get(item.id)?.status;
    return {
      writableCount: summary.writableCount + (status === 'skipped' ? 0 : 1),
      completedCount: summary.completedCount + (status === 'success' ? 1 : 0),
      failedCount: summary.failedCount + (status === 'error' ? 1 : 0),
      totalWords: summary.totalWords + (outlineMeta.get(item.id)?.words || 0),
    };
  }, { writableCount: 0, completedCount: 0, failedCount: 0, totalWords: 0 }), [chapters, outlineMeta, sections]);
  const { writableCount, completedCount, failedCount, totalWords } = contentSummary;
  const retryRows = useMemo<RetryRow[]>(() => workflowKind === 'technical-plan' && failedCount ? chapters.flatMap(item => {
    if (isBookProtected(item) || skipsOverview(item, contentGenerationOptions?.overviewOverrides)) return [];
    const section = sections[item.id];
    const kind = contentFailureKind(section, item.content ?? section?.content);
    return kind ? [{ id:item.id, title:displayOutlineTitle(item), kind, updatedAt:section.updated_at,
      previousFigure:previousFigureId===item.id ? previousFigure : undefined, reason:section.error || '正文生成失败' }] : [];
  }) : [], [workflowKind, failedCount, chapters, sections, previousFigureId, previousFigure, contentGenerationOptions?.overviewOverrides]);
  const showRetry = retryRows.length > 0 && !taskBlocksGeneration;
  useEffect(() => { setRetryOpen(false); }, [projectId, task?.task_id]);
  const retryMode = (taskInFlight || paused) && contentStats?.retry_mode;
  const retryCount = contentStats?.retry_completed || 0;
  const retryTotal = contentStats?.retry_total || 0;
  const retryProgress = retryTotal ? Math.round(100 * retryCount / retryTotal) : 0;
  const retryResult = contentStats?.phase === 'done' && contentStats.retry_mode && contentStats.retry_success !== undefined
    ? `重试成功 ${contentStats.retry_success}/${retryTotal}` : '';
  const manualBook = chapters.length > 0 && chapters.every(isBookProtected);
  const pendingBook = chapters.filter(item=>isBookProtected(item) && item.book?.mode!=='group' && !item.content?.trim()).length;
  const generationStatus = retryResult || (taskFailed ? '任务失败' : taskInFlight ? '进行中' : paused ? '已暂停'
    : pendingBook && completedCount === writableCount ? `待手填 ${pendingBook} 项` : completedCount === writableCount && chapters.length > 0 ? '已完成' : completedCount ? '部分完成' : '待开始');
  const statusTone = taskFailed ? (retryResult && contentStats?.retry_success ? 'partial' : 'error')
    : taskInFlight ? 'running' : paused ? 'partial' : 'idle';
  const progress = writableCount ? Math.round((completedCount / writableCount) * 100) : 0;
  const planningTotal = contentStats?.planning_total || writableCount;
  const planningCompleted = contentStats?.planning_completed || 0;
  const planningProgress = planningTotal ? Math.round((planningCompleted / planningTotal) * 100) : 0;
  const outlineExpansionTotal = contentStats?.outline_expansion_total || 3;
  const outlineExpansionCompleted = contentStats?.outline_expansion_completed || 0;
  const outlineExpansionStepTotal = contentStats?.outline_expansion_step_total || outlineExpansionTotal;
  const outlineExpansionStepCompleted = contentStats?.outline_expansion_step_total
    ? contentStats?.outline_expansion_step_completed || 0
    : outlineExpansionCompleted;
  const outlineExpansionRound = contentStats?.outline_expansion_round || Math.min(outlineExpansionCompleted + 1, outlineExpansionTotal);
  const outlineExpansionRoundTotal = contentStats?.outline_expansion_round_total || outlineExpansionTotal;
  const outlineExpansionStepLabel = contentStats?.outline_expansion_step_label || '';
  const outlineExpansionProgress = outlineExpansionStepTotal ? Math.round((outlineExpansionStepCompleted / outlineExpansionStepTotal) * 100) : 0;
  const minimumWords = contentStats?.minimum_words ?? contentGenerationOptions?.minimumWords ?? 0;
  const currentWords = contentStats?.current_words ?? totalWords;
  const minimumWordsUnmet = minimumWords > 0 && currentWords < wordTolerance(minimumWords).lower;
  const canRetryMinimumWords = taskFailed && contentGenerationOptions?.wordCountRepair === true && minimumWordsUnmet && completedCount === writableCount;
  const canFinishGeneration = taskFailed && completedCount === writableCount && chapters.length > 0 && !canRetryMinimumWords;
  const latestTaskLog = task?.logs?.[task.logs.length - 1] || '';
  const taskErrorMessage = task?.error || latestTaskLog || '正文生成任务失败';
  const wordExpansionProgress = minimumWords ? Math.min(100, Math.round((currentWords / minimumWords) * 100)) : 0;
  const maximumRepairing = expanding && contentStats?.word_repair_mode === 'maximum';
  const wordRepairProgress = contentStats?.word_repair_total
    ? Math.min(100, Math.round(((contentStats.word_repair_completed || 0) / contentStats.word_repair_total) * 100))
    : 0;
  const auditRange = contentStats?.audit_submitted === undefined ? '正在审计全文一致性'
    : `一致性审计复用 ${contentStats.audit_reused || 0} 节，本次送审 ${contentStats.audit_submitted} 节`;
  const auditGroupTotal = contentStats?.audit_group_total || 0;
  const auditGroupCompleted = contentStats?.audit_group_completed || 0;
  const auditConflictTotal = contentStats?.audit_conflict_total || 0;
  const auditFixTotal = contentStats?.audit_fix_total || 0;
  const auditFixCompleted = contentStats?.audit_fix_completed || 0;
  const auditFixFailed = contentStats?.audit_fix_failed || 0;
  const auditProgress = auditFixTotal
    ? Math.round((auditFixCompleted / auditFixTotal) * 100)
    : auditGroupTotal
      ? Math.round((auditGroupCompleted / auditGroupTotal) * 100)
      : 0;
  const illustrationTotal = contentStats?.illustration_total || 0;
  const illustrationCompleted = contentStats?.illustration_completed || 0;
  const illustrationProgress = illustrationTotal ? Math.round((illustrationCompleted / illustrationTotal) * 100) : 0;
  const displayProgress = retryMode ? retryProgress : planning ? planningProgress : outlineExpanding ? outlineExpansionProgress : expanding ? maximumRepairing ? wordRepairProgress : wordExpansionProgress : auditing ? auditProgress : illustrating ? illustrationProgress : progress;
  const retryStage = retryMode === 'figure' ? '重试失败配图' : '重试失败正文';
  const displayProgressLabel = retryMode ? retryStage : planning ? '编排统计' : outlineExpanding ? '补目录' : expanding ? maximumRepairing ? '精简进度' : '扩写进度' : auditing ? '一致性审计' : illustrating ? '配图统计' : '生成统计';
  const displayProgressCount = retryMode ? `${retryCount}/${retryTotal}` : planning
    ? `${planningCompleted}/${planningTotal}`
    : outlineExpanding
      ? `${outlineExpansionStepCompleted}/${outlineExpansionStepTotal}`
      : expanding
        ? maximumRepairing ? `${contentStats?.word_repair_completed || 0}/${contentStats?.word_repair_total || 0}` : `${wordExpansionProgress}%`
        : auditing
          ? auditFixTotal ? `${auditFixCompleted}/${auditFixTotal}` : `${auditGroupCompleted}/${auditGroupTotal}`
          : illustrating
            ? `${illustrationCompleted}/${illustrationTotal}`
            : `${completedCount}/${writableCount}`;
  const progressPhaseLabel = retryMode ? retryStage : planning ? '正文编排' : outlineExpanding ? '正文补目录' : expanding ? '字数修复' : auditing ? '全文一致性审计' : illustrating ? '正文配图' : layoutChecking ? '格式自检' : '正文生成';
  const progressTrackClass = `content-generation-progress-track${planning ? ' is-planning' : ''}${outlineExpanding ? ' is-outline-expanding' : ''}${auditing ? ' is-auditing' : ''}${illustrating ? ' is-illustrating' : ''}${taskInFlight && (planning || outlineExpanding || expanding || auditing || illustrating || layoutChecking) ? ' is-active' : ''}`;
  const progressDescription = manualBook ? '本册没有自动撰写项。请按目录逐项填写、应答并核对附件。' : retryMode ? `${retryStage}${paused ? '已暂停' : ''}，已处理 ${retryCount}/${retryTotal} 节。${latestTaskLog}` : taskFailed
    ? canRetryMinimumWords
      ? `正文扩写失败：当前 ${currentWords}/${minimumWords} 字。${taskErrorMessage}`
      : taskErrorMessage
    : contentStats?.word_limit_warning && !taskInFlight && !paused
      ? `${contentStats.word_limit_warning} 正文及已配置的配图流程已完成。`
    : planning
    ? paused ? `正文生成已暂停在编排阶段，已完成 ${planningCompleted}/${planningTotal} 个小节。` : `正在编排正文结构，已完成 ${planningCompleted}/${planningTotal} 个小节。`
    : outlineExpanding
      ? paused
        ? `正文生成已暂停在补目录阶段，第 ${outlineExpansionRound}/${outlineExpansionRoundTotal} 轮，已完成 ${outlineExpansionStepCompleted}/${outlineExpansionStepTotal} 步。${outlineExpansionStepLabel}`
        : `正在补目录，第 ${outlineExpansionRound}/${outlineExpansionRoundTotal} 轮：${outlineExpansionStepLabel || `已完成 ${outlineExpansionCompleted}/${outlineExpansionTotal} 轮`}`
      : expanding
        ? minimumWordsUnmet
          ? paused ? `正文已暂停在字数补写阶段，最低字数达成 ${wordExpansionProgress}%。` : `正在补写正文，最低字数达成 ${wordExpansionProgress}%。`
          : paused ? '正文已暂停在字数修复阶段。' : latestTaskLog || '正在精简超出上限的正文。'
        : auditing
          ? paused
            ? `正文生成已暂停在一致性审计阶段，审计 ${auditGroupCompleted}/${auditGroupTotal} 组，修复 ${auditFixCompleted}/${auditFixTotal} 个小节。`
            : auditFixTotal
              ? `正在修复一致性冲突，已完成 ${auditFixCompleted}/${auditFixTotal} 个小节${auditFixFailed ? `，${auditFixFailed} 个需人工核对` : ''}。`
              : `${auditRange}${auditGroupTotal ? `，已完成 ${auditGroupCompleted}/${auditGroupTotal} 组` : ''}${auditConflictTotal ? `，发现 ${auditConflictTotal} 个冲突小节` : ''}。`
          : illustrating
            ? paused ? `正文生成已暂停在配图阶段，已完成 ${illustrationCompleted}/${illustrationTotal} 张。` : `正在生成配图，已完成 ${illustrationCompleted}/${illustrationTotal} 张。`
            : layoutChecking
              ? paused ? '正文已暂停在格式自检阶段。' : latestTaskLog || '正在检查 Word 分页和留白。'
            : pausing
              ? '正在暂停正文生成，已发出的 AI 请求完成后会停止调度新任务。'
              : running
                ? latestTaskLog || '正文生成任务正在运行。'
                : paused
                  ? '正文生成已暂停，可导出当前已完成内容或点击继续。'
                  : completedCount
                    ? `已生成 ${completedCount} 个小节，共 ${totalWords} 字。`
                    : '点击生成正文后，目录会实时显示每个小节状态。';
  const [qualityPlace, setQualityPlace] = useState<QualityPlace>();
  const locate = useMemo(() => qualityPlace && qualityPlace.id === selectedItemId
    ? (reader: HTMLDivElement) => locateQualityPlace(reader, qualityPlace,
        () => showToast('已打开对应章节，未能唯一定位原文，请在本节核对。', 'info'))
    : undefined, [qualityPlace, selectedItemId, showToast]);
  const readingScroll = useChapterScroll(selectedContent && !editingItemId ? JSON.stringify([projectId, selectedItemId]) : '', locate);
  useEffect(() => { if (editingItemId || taskInFlight) setQualityPlace(undefined); }, [editingItemId, taskInFlight]);
  const selectedStatus = selectedItem ? outlineMeta.get(selectedItem.id)?.status || 'idle' : 'idle';
  const selectedLabel = selectedItem?.book && isBookProtected(selectedItem) ? bookModeLabels[selectedItem.book.mode] : statusLabels[selectedStatus];
  const selectedWaitingInQueue = taskInFlight && selectedItem && selectedStatus === 'idle' && !selectedContent.trim();
  const generationButtonLabel = manualBook ? '本册手工填写' : stopping ? '正在停止…' : showRetry ? `${retryLabel(retryRows)}（${retryRows.length}）` : pausing
    ? '正在暂停中...'
    : running
      ? '暂停'
      : paused
        ? '继续'
        : canRetryMinimumWords
          ? '继续补足字数'
          : canFinishGeneration
            ? '继续配图和收尾'
            : completedCount === writableCount && chapters.length
              ? '重新生成正文'
              : completedCount > 0
                ? '继续生成正文'
                : '生成正文';
  const editing = Boolean(selectedItem && editingItemId === selectedItem.id);
  const contentDirty = editing && draftContent !== selectedContent;
  useEffect(() => { onDraftDirtyChange?.(contentDirty); }, [contentDirty, onDraftDirtyChange]);
  useEffect(() => () => onDraftDirtyChange?.(false), [onDraftDirtyChange]);
  const imageStats = task?.stats?.images;
  const aiImageStats = normalizeImageStats(imageStats?.ai);
  const visioImageStats = normalizeImageStats(imageStats?.visio);
  const svgImageStats = normalizeImageStats(imageStats?.svg);
  const mermaidImageStats = normalizeImageStats(imageStats?.mermaid);
  const htmlImageStats = normalizeImageStats(imageStats?.html);
  const technicalDiagramStats = normalizeImageStats(imageStats?.diagram);
  const imageModelAvailable = imageModelStatus === 'available';


  const handlePreviewImage = useCallback((src: string, alt: string) => setPreviewImage({ src, alt }), []);
  useEffect(() => {
    if (!outlineData || !selectedItemId) return;
    setCollapsedChapters(current => {
      if (!current.length) return current;
      const ancestors = chapterAncestors(outlineData.outline, selectedItemId);
      const next = current.filter(id => !ancestors.includes(id));
      return next.length === current.length ? current : next;
    });
  }, [selectedItemId, outlineData]);

  const selectItem = useCallback((itemId: string) => {
    setQualityPlace(undefined);
    setSelectedItemId(itemId);
    onSelectedItemChange?.(itemId);
  }, [onSelectedItemChange]);

  useEffect(() => {
    if (!outlineData?.outline?.length) {
      selectItem('');
      return;
    }

    if (!selectedItemId || !findItem(outlineData.outline, selectedItemId)) {
      selectItem(firstChapterId || outlineData.outline[0].id);
    }
  }, [firstChapterId, outlineData, selectItem, selectedItemId]);

  useEffect(() => {
    if (!jumpTo || !outlineData) return;
    if (findItem(outlineData.outline,jumpTo.id)) selectItem(jumpTo.id);
    onJumpHandled?.();
  }, [jumpTo, outlineData, onJumpHandled, selectItem]);

  useEffect(() => {
    window.yibiao?.config.load()
      .then((config) => {
        setDeveloperMode(Boolean(config.developer_mode));
        setImageModelStatus(config.image_model?.status || 'untested');
        setTechnicalDiagramAvailable(Boolean(config.skill_settings?.skills?.['technical-diagram']?.enabled));
      })
      .catch((error) => console.warn('读取开发者模式失败', error));
  }, []);

  useEffect(() => {
    if (task?.status !== 'running') {
      setPausePending(false);
    }
  }, [task?.status]);

  useEffect(() => {
    if (!selectedItem || selectedItem.id === editingItemId) {
      return;
    }
    setEditingItemId(null);
    setIsPreviewing(false);
    setDraftContent('');
  }, [editingItemId, selectedItem]);

  const openGenerationDialog = async () => {
    if (!outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }
    if (taskInFlight) {
      showToast('正文生成任务进行中，请暂停后再修改配置', 'info');
      return;
    }

    try {
      const config = await window.yibiao?.config.load();
      const nextStatus = config?.image_model?.status || 'untested';
      const available = nextStatus === 'available';
      const nextTechnicalDiagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
      setImageModelStatus(nextStatus);
      setTechnicalDiagramAvailable(nextTechnicalDiagramAvailable);
      setDraftGenerationOptions(normalizeGenerationOptions(contentGenerationOptions, available, chapters.length, isExpansionWorkflow, nextTechnicalDiagramAvailable));
      setGenerationDialogOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取生成配置失败', 'error');
    }
  };

  function checkOverviewWords(items: OutlineItem[], overrides:ContentGenerationOptions['overviewOverrides']) {
    for (const item of items) {
      const rule = overrides?.[item.chapterKey || item.id];
      if (!rule?.skip && !rule?.regular && rule?.words != null && (!Number.isInteger(rule.words) || rule.words<1 || rule.words>5000))
        throw Error('请将「'+item.title+'」的概述字数设为 1–5000 的整数，或留空使用默认值。');
    }
  }

  const saveDraftGenerationOptions = async (showSuccess: boolean, imageAvailable = imageModelAvailable, diagramAvailable = technicalDiagramAvailable) => {
    if (!paused) checkOverviewWords(overviews, draftGenerationOptions.overviewOverrides);
    const normalizedDraftOptions = normalizeGenerationOptions(draftGenerationOptions, imageAvailable, chapters.length, isExpansionWorkflow, diagramAvailable);
    if (normalizedDraftOptions.maximumWords && normalizedDraftOptions.minimumWords > normalizedDraftOptions.maximumWords) {
      throw new Error('全文参考上限不能低于最低字数');
    }
    const currentOptions = contentGenerationOptions
      ? { ...defaultContentGenerationOptions, ...contentGenerationOptions }
      : normalizeGenerationOptions(undefined, imageAvailable, chapters.length, isExpansionWorkflow, diagramAvailable);
    const nextOptions = paused
      ? { ...currentOptions, contentConcurrency: normalizedDraftOptions.contentConcurrency }
      : normalizedDraftOptions;
    await onContentGenerationOptionsChange(nextOptions);
    setDraftGenerationOptions(normalizeGenerationOptions(nextOptions, imageAvailable, chapters.length, isExpansionWorkflow, diagramAvailable));

    if (showSuccess) {
      setGenerationDialogOpen(false);
      showToast(paused ? '正文生成并发速度已保存，继续后生效' : '正文生成配置已保存', 'success');
    }

    return nextOptions;
  };

  const saveGenerationOptions = async () => {
    try {
      await saveDraftGenerationOptions(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '正文生成配置保存失败', 'error');
    }
  };

  const shouldAskMinimumWordsChoice = (options: ContentGenerationOptions) => chapters.length > 0
    && completedCount === writableCount
    && !canRetryMinimumWords
    && options.wordCountRepair === true
    && options.minimumWords > 0
    && totalWords < wordTolerance(options.minimumWords).lower;

  const pauseGeneration = async () => {
    if (!running) {
      return;
    }

    setPausePending(true);
    try {
      await window.yibiao?.tasks.pauseContentGeneration({ workflowKind, projectId });
      showToast('正在暂停正文生成，当前 AI 请求完成后会停止调度新任务', 'info');
    } catch (error) {
      setPausePending(false);
      showToast(error instanceof Error ? error.message : '暂停正文生成失败', 'error');
    }
  };

  const resumeGeneration = async () => {
    if (!paused) {
      return;
    }

    try {
      if (!await startPlanTask('startContentGeneration',{ workflowKind, projectId, resume: true })) return;
      showToast('已继续正文生成任务', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '继续正文生成失败', 'error');
    }
  };

  const endPausedGeneration = async () => {
    if (!paused || !await confirm({ title: '结束已暂停的任务？',
      description:'保留已完成的正文和配图，结束后可以启动新任务。本次断点将移除。',
      confirmLabel:'结束并保留正文' })) return;
    try {
      await window.yibiao!.tasks.stopContentGeneration({ workflowKind, projectId, taskId:task?.task_id });
      showToast('任务已结束，已完成的正文已保留。','success');
    } catch (error) { showToast(error instanceof Error ? error.message : '结束任务失败','error'); }
  };
  const endButton = paused && <button type="button" className="secondary-action" disabled={editing} onClick={endPausedGeneration}>结束任务</button>;

  const handleGenerationButtonClick = async () => {
    if (running) {
      await pauseGeneration();
      return;
    }
    if (paused) {
      await resumeGeneration();
      return;
    }
    if (showRetry) {
      setRetryOpen(true);
      return;
    }
    await startGeneration(true);
  };

  const launchContentGeneration = async ({
    savedGenerationOptions,
    nextImageModelAvailable,
    nextTechnicalDiagramAvailable,
    config,
    regenerate,
    contentGenerationAction,
  }: {
    savedGenerationOptions: ContentGenerationOptions;
    nextImageModelAvailable: boolean;
    nextTechnicalDiagramAvailable: boolean;
    config?: ClientConfig | null;
    regenerate: boolean;
    contentGenerationAction: ContentGenerationAction;
  }) => {
    if (!outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }

    if (regenerate) {
      setEditingItemId(null);
      setIsPreviewing(false);
      setDraftContent('');
    }

    if (!await startPlanTask('startContentGeneration',{
      workflowKind,
      projectId,
      regenerate,
      generationOptions: {
        ...savedGenerationOptions,
        useAiImages: nextImageModelAvailable && savedGenerationOptions.useAiImages,
        useTechnicalDiagrams: nextTechnicalDiagramAvailable && savedGenerationOptions.useTechnicalDiagrams,
        enableOriginalPlanCoverageAudit: isExpansionWorkflow && savedGenerationOptions.enableOriginalPlanCoverageAudit,
      },
    })) return;
    setGenerationDialogOpen(false);
    setPendingMinimumWordsChoice(null);
    showToast(contentGenerationAction === 'retry_minimum_words' ? '正文补足字数任务已在后台启动' : regenerate ? '正文重新生成任务已在后台启动' : '正文生成任务已在后台启动', 'success');
  };

  const confirmRetry = async (mode: RetryMode, items: RetryItem[]) => {
    if (retryBusy || taskBlocksGeneration || editing) return;
    setRetryBusy(true);
    try {
      if (mode === 'full') {
        setRetryOpen(false);
        await startGeneration(true);
        return;
      }
      if (!await startPlanTask('retryContentGeneration', { workflowKind, projectId, sourceTaskId:task?.task_id, mode, items })) return;
      setRetryOpen(false);
      showToast(`已提交 ${items.length} 节${mode === 'figure' ? '配图' : '正文'}重试任务`, 'info');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动重试失败', 'error');
    } finally {
      setRetryBusy(false);
    }
  };

  const startGeneration = async (useSavedSettings = false) => {
    const overrides = (useSavedSettings ? contentGenerationOptions : draftGenerationOptions)?.overviewOverrides;
    const restoringOverview = overviews.some(item => skipsOverview(item, contentGenerationOptions?.overviewOverrides)
      && !skipsOverview(item, overrides) && !getLeafContent(item, sections).trim());
    const regenerate = !restoringOverview && chapters.length > 0 && completedCount === writableCount && !canRetryMinimumWords && !canFinishGeneration;
    const clearing = overviews.filter(item => skipsOverview(item, overrides) && getLeafContent(item, sections).trim());
    if (clearing.length) {
      const titles = clearing.slice(0, 3).map(item => item.id + ' ' + item.title).join('、');
      if (!await confirm({
        title:'清空所选章节的正文？',
        description:titles + (clearing.length > 3 ? '等' : '') + '，共 ' + clearing.length + ' 节已有内容。将清空这些章节的正文及图表，仅保留标题。'
          + (regenerate ? '其他章节按当前设置重新生成。' : '其他章节按当前设置继续生成。'),
        confirmLabel:'清空并生成', danger:true,
      })) return;
    } else if (regenerate && writableCount && !await confirm({
      title:'重新生成正文？', description:chapters.some(isBookProtected)
        ? '只重写整册目录中已确认的技术正文。表单、逐条应答和手工填写内容保留，失败或未完成的小节也保留原文。'
        : '将按当前配置逐节重写，成功后替换该节原文。失败或未完成的小节保留原文。', danger:true,
    })) return;
    if (showRetry && !useSavedSettings && !await confirm({
      title:'继续完整生成？', description:fullGenerationWarning, confirmLabel:'继续完整生成',
    })) return;
    if (!outlineData?.outline?.length) {
      showToast('请先生成目录', 'info');
      return;
    }
    if (useSavedSettings && !contentGenerationOptions) {
      showToast('请先到生成设置保存本次配置', 'info');
      return;
    }

    try {
      const config = await window.yibiao?.config.load();
      const nextImageModelStatus = config?.image_model?.status || 'untested';
      const nextImageModelAvailable = nextImageModelStatus === 'available';
      const nextTechnicalDiagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
      setImageModelStatus(nextImageModelStatus);
      setTechnicalDiagramAvailable(nextTechnicalDiagramAvailable);
      const savedGenerationOptions = useSavedSettings
        ? normalizeGenerationOptions(contentGenerationOptions, nextImageModelAvailable, chapters.length, isExpansionWorkflow, nextTechnicalDiagramAvailable)
        : await saveDraftGenerationOptions(false, nextImageModelAvailable, nextTechnicalDiagramAvailable);
      if (!restoringOverview && writableCount && shouldAskMinimumWordsChoice(savedGenerationOptions)) {
        setPendingMinimumWordsChoice({
          options: savedGenerationOptions,
          imageModelAvailable: nextImageModelAvailable,
          technicalDiagramAvailable: nextTechnicalDiagramAvailable,
          config: config || null,
          currentWords: totalWords,
          minimumWords: savedGenerationOptions.minimumWords,
        });
        setGenerationDialogOpen(false);
        return;
      }

      const contentGenerationAction: ContentGenerationAction = canRetryMinimumWords
        ? 'retry_minimum_words'
        : canFinishGeneration
          ? 'finish'
          : regenerate
            ? 'regenerate'
            : completedCount > 0
              ? 'continue'
              : 'start';
      await launchContentGeneration({ savedGenerationOptions, nextImageModelAvailable, nextTechnicalDiagramAvailable, config, regenerate, contentGenerationAction });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动正文生成任务失败', 'error');
    }
  };

  const continueMinimumWordsExpansion = async () => {
    if (!pendingMinimumWordsChoice) {
      return;
    }

    try {
      await launchContentGeneration({
        savedGenerationOptions: pendingMinimumWordsChoice.options,
        nextImageModelAvailable: pendingMinimumWordsChoice.imageModelAvailable,
        nextTechnicalDiagramAvailable: pendingMinimumWordsChoice.technicalDiagramAvailable,
        config: pendingMinimumWordsChoice.config,
        regenerate: false,
        contentGenerationAction: 'retry_minimum_words',
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动正文补足字数任务失败', 'error');
    }
  };

  const regenerateAfterMinimumWordsChoice = async () => {
    if (!pendingMinimumWordsChoice) {
      return;
    }

    try {
      await launchContentGeneration({
        savedGenerationOptions: pendingMinimumWordsChoice.options,
        nextImageModelAvailable: pendingMinimumWordsChoice.imageModelAvailable,
        nextTechnicalDiagramAvailable: pendingMinimumWordsChoice.technicalDiagramAvailable,
        config: pendingMinimumWordsChoice.config,
        regenerate: true,
        contentGenerationAction: 'regenerate',
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动正文重新生成任务失败', 'error');
    }
  };

  function openChapterSettings(item: OutlineItem) {
    setSingleOverrides(contentGenerationOptions?.overviewOverrides);
    setSingleFigure(undefined);
    setRequirementItem(item);
    setRegenerateRequirement('');
  }

  const skipSingle = requirementItem && skipsOverview(requirementItem, singleOverrides);
  const startSectionRegeneration = async () => {
    if (!outlineData?.outline?.length || !requirementItem) {
      return;
    }

    try {
      checkOverviewWords([requirementItem], singleOverrides);
      if (skipSingle && getLeafContent(requirementItem, sections).trim() && !await confirm({
        title:'清空本节正文？', description:'只保留本节标题，下级章节不变。', confirmLabel:'确认清空', danger:true,
      })) return;
      if (skipSingle) {
        await onContentSaved(requirementItem, '', false, true);
        setRequirementItem(null);
        showToast('本节已设为空，仅保留标题', 'success');
        return;
      }
      const config = await window.yibiao?.config.load();
      const nextImageModelStatus = config?.image_model?.status || 'untested';
      const nextImageModelAvailable = nextImageModelStatus === 'available';
      const nextTechnicalDiagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
      const savedGenerationOptions = normalizeGenerationOptions(contentGenerationOptions, nextImageModelAvailable, chapters.length, isExpansionWorkflow, nextTechnicalDiagramAvailable);
      setImageModelStatus(nextImageModelStatus);
      setTechnicalDiagramAvailable(nextTechnicalDiagramAvailable);
      if (!await startPlanTask('startContentGeneration',{
        workflowKind,
        projectId,
        regenerate: true,
        targetItemId: requirementItem.id,
        requirement: regenerateRequirement,
        generationOptions: {
          ...savedGenerationOptions,
          overviewOverrides: singleOverrides, singleFigure,
          useAiImages: nextImageModelAvailable && savedGenerationOptions.useAiImages,
          useTechnicalDiagrams: nextTechnicalDiagramAvailable && savedGenerationOptions.useTechnicalDiagrams,
          enableOriginalPlanCoverageAudit: isExpansionWorkflow && savedGenerationOptions.enableOriginalPlanCoverageAudit,
        },
      })) return;
      selectItem(requirementItem.id);
      setRequirementItem(null);
      setRegenerateRequirement('');
      showToast('小节重新生成任务已在后台启动', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动小节重新生成失败', 'error');
    }
  };

  const startEditingContent = () => {
    if (!selectedItem) {
      showToast('请选择一个章节后再编辑正文', 'info');
      return;
    }

    setEditingItemId(selectedItem.id);
    setIsPreviewing(false);
    setDraftContent(selectedContent);
  };

  const originalSections = useMemo(
    () => isExpansionWorkflow ? getOriginalPlanSections(originalPlanMarkdown) : [],
    [isExpansionWorkflow, originalPlanMarkdown],
  );

  const suggestedOriginalSection = editing && selectedItem
    ? findOriginalPlanSection(originalSections, selectedItem.title)
    : -1;

  const renderOriginalSectionPicker = () => originalSections.length > 0 && (
    <label className="generation-settings-row">
      <span>从原方案回填到当前草稿</span>
      <select disabled={taskInFlight || savingContent} value="" onChange={(event) => {
        if (!event.target.value) return;
        const section = originalSections[Number(event.target.value)];
        if (!section) return;
        setDraftContent((draft) => [draft, section.content].filter((part) => part.trim()).join('\n\n'));
        setIsPreviewing(false);
        showToast('已追加原方案内容，请复核后保存', 'info');
      }}>
        <option value="">选择原方案小节</option>
        {originalSections.map((section, index) => (
          <option key={index} value={index}>{index === suggestedOriginalSection ? '建议 · ' : ''}{index + 1}. {section.title}</option>
        ))}
      </select>
    </label>
  );

  const togglePreview = () => {
    setIsPreviewing((prev) => !prev);
  };

  const cancelEditingContent = async () => {
    if (savingContent || (contentDirty && !await confirm({ title: '放弃正文修改？', description: '本次修改不会保存。', confirmLabel: '放弃修改' }))) return;
    setEditingItemId(null);
    setIsPreviewing(false);
    setDraftContent('');
  };

  const saveEditingContent = async () => {
    if (!selectedItem || !outlineData?.outline?.length) {
      return;
    }

    if (savingContent) return;
    setSavingContent(true);
    try {
      await onContentSaved(selectedItem, draftContent);
      setEditingItemId(null);
      setIsPreviewing(false);
      showToast('正文已保存', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '正文保存失败', 'error');
    } finally { setSavingContent(false); }
  };

  const renderTree = (items: OutlineItem[], level = 0): ReactNode => items.map((item) => {
    const branch = Boolean(item.children?.length);
    const collapsed = collapsedChapters.includes(item.id);
    const toggle = () => setCollapsedChapters(current => current.includes(item.id)
      ? current.filter(id => id !== item.id) : [...current, item.id]);
    const meta = outlineMeta.get(item.id);
    const status = meta?.status || 'idle';
    const words = meta?.words || 0;

    return (
      <div className="content-outline-node" key={item.id} style={{ '--content-level': level } as CSSProperties}>
        <button
          type="button"
          className={`content-outline-item is-${status}${selectedItemId === item.id ? ' is-active' : ''}`}
          aria-expanded={branch ? !collapsed : undefined}
          title={branch ? '双击展开或收起' : undefined}
          onDoubleClick={branch ? event => {
            if (event.currentTarget.contains(event.target as Node) && !(event.target as Element).closest('em')) toggle();
          } : undefined}
          onKeyDown={branch ? event => {
            if (event.target === event.currentTarget && event.key === (collapsed ? 'ArrowRight' : 'ArrowLeft')) {
              event.preventDefault();
              toggle();
            }
          } : undefined}
          onClick={() => void requestSelectItem(item.id)}
        >
          <span className="content-outline-dot" aria-hidden="true" />
          <span className="content-outline-text">
            <strong title={branch ? item.id + ' · 双击展开或收起' : item.id}>
              {branch && <span aria-hidden="true">{collapsed ? '▸ ' : '▾ '}</span>}{displayOutlineTitle(item)}
            </strong>
            <small>{item.book && isBookProtected(item) ? bookModeLabels[item.book.mode] : statusLabels[status]} · {words} 字</small>
          </span>
          {!isBookProtected(item) && (status === 'success' || status === 'error' || isOverviewChapter(item)) ? (
            <Popover.Root
              open={confirmRegenerateItem?.id === item.id}
              onOpenChange={(open) => setConfirmRegenerateItem(open ? item : null)}
            >
              <Popover.Trigger asChild>
                <em
                  className="is-clickable"
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                >{statusLabels[status]}</em>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content className="content-regenerate-popover" side="top" align="end" sideOffset={8}>
                  <strong>重新生成此小节？</strong>
                  <span>{status === 'error' ? '将重新尝试生成失败的小节。' : '将覆盖当前正文内容。'}</span>
                  <div>
                    <button
                      type="button"
                      className="primary-action"
                      disabled={taskBlocksGeneration}
                      onClick={() => {
                        openChapterSettings(item);
                        setConfirmRegenerateItem(null);
                      }}
                    >是</button>
                    <Popover.Close className="secondary-action" type="button">否</Popover.Close>
                  </div>
                  <Popover.Arrow className="content-regenerate-popover-arrow" />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          ) : (
            <em>{isBookProtected(item) ? item.book?.mode==='group' ? '标题' : words ? '已填' : '待填' : statusLabels[status]}</em>
          )}
        </button>
        {!collapsed && item.children?.length ? renderTree(item.children, level + 1) : null}
      </div>
    );
  });

  const [reviewDialog, setReviewDialog] = useState<'restore' | 'scoring' | 'deviation' | null>(null);
  const deviation = reviewDialog === 'deviation';
  const scoringCoverage = deviation ? deviationReview : scoringTask;
  type Coverage = Awaited<ReturnType<NonNullable<typeof window.yibiao>['export']['getScoringCoverageReport']>>;
  const [coverageReport, setCoverageReport] = useState<Coverage & { outline: OutlineData | null; requirements: string; raw: string } | null>(null);
  const [coverageReportError, setCoverageReportError] = useState('');
  useEffect(() => {
    let active = true;
    setCoverageReportError('');
    if (!scoringCoverage?.content || scoringCoverage.status === 'running' || (!deviation && reviewDialog !== 'scoring')) { setCoverageReport(null); return; }
    void window.yibiao?.export.getScoringCoverageReport({ workflowKind, projectId, kind: deviation?'deviation':'scoring' }).then((report) => {
      if (active) setCoverageReport({ ...report, outline: outlineData, requirements: techRequirements, raw: scoringCoverage.content });
    }).catch(() => { if (active) setCoverageReportError('无法核对报告版本，请重新打开清单后重试'); });
    return () => { active = false; };
  }, [scoringCoverage?.status, scoringCoverage?.content, outlineData, techRequirements, workflowKind, projectId, reviewDialog]);
  const [restoring, setRestoring] = useState(false);
  const [restoreSources, setRestoreSources] = useState<Record<string, number[]>>({});
  const [restoreEdits, setRestoreEdits] = useState<Record<string, string>>({});
  const restoringChapters = reviewDialog === 'restore';
  const mappingSuggestions = useMemo(() => {
    if (!restoringChapters || originalPlanMapping?.status !== 'success') return null;
    try {
      const result = JSON.parse(originalPlanMapping.content) as { fingerprint: string; suggestions: Array<{ nodeId: string; index: number; quote: string; reason: string }> };
      if (result.fingerprint !== mappingFingerprint(originalPlanMarkdown, leaves) || !Array.isArray(result.suggestions)) return null;
      return result.suggestions.filter((entry) => originalSections[entry.index]?.content.includes(entry.quote));
    } catch { return null; }
  }, [restoringChapters, originalPlanMapping, originalPlanMarkdown, leaves, originalSections]);
  const restoreRows = useMemo(() => {
    if (!restoringChapters || !originalSections.length) return [];
    const matches = leaves.map((item) => ({ item, index: findOriginalPlanSection(originalSections, item.title) }));
    const usage = new Map<number, number>();
    for (const { index } of matches) usage.set(index, (usage.get(index) ?? 0) + 1);
    return matches.filter(({ item }) => !isBookProtected(item) && !skipsOverview(item, contentGenerationOptions?.overviewOverrides)).map(({ item, index }) => ({
      item,
      indices: restoreSources[item.id] ?? (index >= 0 && usage.get(index) === 1 ? [index] : []),
      filled: Boolean(item.content?.trim()),
    }));
  }, [restoringChapters, leaves, originalSections, restoreSources, contentGenerationOptions?.overviewOverrides]);
  function restoreContent(id: string, indices: number[]) {
    return restoreEdits[id] ?? indices.map((index) => originalSections[index])
      .filter(Boolean).map((section) => indices.length > 1 ? `### ${section.title}\n\n${section.content}` : section.content).join('\n\n');
  }
  const fillableRows = restoreRows.flatMap(({ item, indices, filled }) => {
    const content = restoreContent(item.id, indices);
    return indices.length && content.trim() && !filled ? [{ nodeId: item.id, content }] : [];
  });
  function changeRestoreSources(id: string, indices: number[]) {
    setRestoreSources((current) => ({ ...current, [id]: indices }));
    setRestoreEdits((current) => { const next = { ...current }; delete next[id]; return next; });
  }
  const scoringRows = useMemo(() => reviewDialog === 'scoring' ? buildScoringResponse(techRequirements, outlineData?.outline ?? []) : [], [reviewDialog, techRequirements, outlineData]);
  const report = coverageReport && coverageReport.outline === outlineData && coverageReport.requirements === techRequirements && coverageReport.raw === scoringCoverage?.content ? coverageReport : null;
  const restoreDisabled = taskBlocksGeneration || editing || restoring;
  const currentSection = sections[selectedItemId];
  const refs = currentSection?.knowledgeRefs;
  const canDropFigure = /^(AI 配图|Mermaid 配图|技术图谱|SVG 配图|Visio 配图|HTML 配图)失败/.test(currentSection?.error || '');
  const dismissFigureFailure = async () => {
    if (!selectedItem || !canDropFigure || !await confirm({
      title:'放弃本节失败的配图？', description:'保留当前正文，清除本次配图失败记录。', confirmLabel:'放弃配图',
    })) return;
    try {
      await onContentSaved(selectedItem, selectedContent, true);
      showToast('已保留正文并清除配图失败记录。','success');
    } catch(error) { showToast(error instanceof Error ? error.message : '保存失败','error'); }
  };
  const sectionNotice = selectedItem && currentSection?.error && selectedContent && !editing && (
    <div className="chapter-generation-notice" role="status">
      <span>{currentSection.error}</span>
      {canDropFigure && <button type="button" className="secondary-action" disabled={restoreDisabled} onClick={dismissFigureFailure}>放弃本次配图</button>}
    </div>
  );
  const sourceList = refs && <div className="chapter-reference-list">
    <strong>上次生成参考资料</strong>
    {refs.length ? <ul>{refs.map(ref=><li key={ref.id}>{ref.document} · {ref.title}</li>)}</ul> : <span>未使用知识库条目</span>}
  </div>;
  const toolActivity = [revisionTask, scheduleTask, consistencyTask].find(item => item && ['running', 'pausing', 'stopping'].includes(item.status));
  const reviewActions = (
    <ContentTools activity={toolActivity ? (toolActivity === revisionTask ? '全文调整 ' : toolActivity === consistencyTask ? '一致性复核 ' : '附表生成 ') + toolActivity.progress + '%' : undefined}>
      {workflowKind === 'technical-plan' && <ContentRevision key={projectId} projectId={projectId || 'default'}
        chapters={chapters} disabled={restoreDisabled || savingContent} task={revisionTask} onSaved={onRevisionSaved}>
        {(openPreview, clearNotice) => <BidQuality projectId={projectId || 'default'} chapters={chapters} onPreview={openPreview} onOpen={clearNotice}
          disabled={restoreDisabled || savingContent} hasScoring={!!techRequirements.trim()}
          onNavigate={onQualityNavigate} onReview={setReviewDialog} onJump={place => {
            selectItem(place.id);
            setQualityPlace(place);
          }} />}
      </ContentRevision>}
      {workflowKind === 'technical-plan' && <ConsistencyReview key={'consistency-' + projectId} projectId={projectId || 'default'}
        disabled={restoreDisabled || savingContent || !chapters.length || !!toolActivity} task={consistencyTask} />}
      {workflowKind === 'technical-plan' && originalPlanMarkdown && contentGenerationOptions?.bidGenerationScope !== 'business' &&
        <OriginalMaterials key={'materials-' + projectId} projectId={projectId || 'default'} disabled={!chapters.length || restoreDisabled || savingContent || paused} />}
      {workflowKind === 'technical-plan' && <IndustrySchedules key={'schedules-' + projectId} projectId={projectId || 'default'}
        disabled={restoreDisabled || savingContent} task={scheduleTask} />}
      <BatchFigures defaults={contentGenerationOptions} items={chapters} projectId={projectId} workflowKind={workflowKind} disabled={restoreDisabled} save={onContentSaved} />
      {originalSections.length > 0 && leaves.length > 0 && <ContentToolAction tool="restore" disabled={restoreDisabled || savingContent}
        onClick={() => { setRestoreSources({}); setRestoreEdits({}); setReviewDialog('restore'); }}>批量回填预览</ContentToolAction>}
      <ContentToolAction tool="deviation" disabled={false} onClick={() => setReviewDialog('deviation')}>招标要求偏离检查</ContentToolAction>
      {workflowKind === 'technical-plan' && <TenderResponseTables key={'response-' + projectId} projectId={projectId} disabled={restoreDisabled || savingContent} />}
      {techRequirements.trim() && <ContentToolAction tool="scoring" disabled={false}
        onClick={() => setReviewDialog('scoring')}>评分应答清单</ContentToolAction>}
    </ContentTools>
  );

  async function fillMatchedChapters() {
    if (restoreDisabled || !fillableRows.length) return;
    setRestoring(true);
    try {
      await onFillEmptyChapters(fillableRows);
      setReviewDialog(null);
      showToast(`已回填 ${fillableRows.length} 个空白小节`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '批量回填失败', 'error');
    } finally {
      setRestoring(false);
    }
  }

  const dialogs = (
    <>
      {retryOpen && showRetry && <ContentRetryDialog rows={retryRows} defaultMode="auto"
        busy={retryBusy} onCancel={() => setRetryOpen(false)} onConfirm={confirmRetry}
        onLocate={id => { setRetryOpen(false); void requestSelectItem(id); }} />}
      <Dialog.Root open={reviewDialog !== null} onOpenChange={(open) => { if (!open && !restoring) setReviewDialog(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-generation-config-card">
            <div className="content-regenerate-card-head">
              <Dialog.Title>{reviewDialog === 'restore' ? '批量回填预览' : deviation ? '招标要求偏离检查' : '评分应答清单'}</Dialog.Title>
              <Dialog.Description>{reviewDialog === 'restore'
                ? '默认匹配唯一同名章节。改名章节可手动选择来源；合并可选多个来源，拆分可重复选择来源并裁剪内容。仅回填空白小节。'
                : deviation ? '对照招标原文和已保存的正文，检查工期、质保期与技术参数。模型可能漏提要求，结果须人工复核。' : '同名章节仅供定位。运行检查后，可逐项查看评分原文、响应缺口和正文证据。'}</Dialog.Description>
            </div>
            <div className="content-review-list">
              {reviewDialog === 'restore' && <section>
                <button type="button" className="secondary-action" disabled={restoreDisabled || originalPlanMapping?.status === 'running'}
                  onClick={() => void onSuggestOriginalMapping().catch((error) => showToast(error instanceof Error ? error.message : '启动章节映射失败', 'error'))}>
                  {originalPlanMapping?.status === 'running' ? '正在分析章节来源…' : '获取章节语义匹配建议'}
                </button>
                <p>建议根据来源正文片段生成。请核对范围后逐项采用；原方案按整章分段分析，重复来源会合并；拆分章节仍需裁剪。</p>
                {originalPlanMapping?.error && <p role="alert">{originalPlanMapping.error}</p>}
                {originalPlanMapping?.status === 'success' && !mappingSuggestions && <p>原方案或目标目录已变化，请重新获取建议。</p>}
                {mappingSuggestions?.length === 0 && <p>未找到可核对的来源建议，请手动指定。</p>}
              </section>}
              {(deviation || reviewDialog === 'scoring') && <section>
                {scoringCoverage?.status === 'running' ? (
                  <ReviewActivity message={reviewProgress || (deviation ? '正在检查招标要求…' : '正在检查评分覆盖…')} percent={reviewPercent} />
                ) : (
                  <button type="button" className="secondary-action" disabled={taskInFlight || paused || editing || (!deviation && !scoringRows.length)}
                    onClick={() => void onCheckScoringCoverage(deviation?'deviation':'scoring').catch((error) => showToast(error instanceof Error ? error.message : '启动检查失败', 'error'))}>
                    {report?.status === 'partial' ? '继续检查未完成项' : deviation ? '检查招标要求偏离' : '检查正文语义覆盖'}
                  </button>
                )}
                <p>检查会调用文本模型，结果供人工复核。修改正文或招标要求后请重新检查。</p>
                {!deviation && !scoringRows.length && <p role="alert">未识别到结构化评分项，请在招标文件解析中重新提取技术评分要求。</p>}
                {paused && <p>请先继续或结束已暂停的正文任务，再运行检查。</p>}
                {scoringCoverage?.error && <div className="bid-review-notice" role="alert">{scoringCoverage.error}</div>}
                {coverageReportError && <div className="bid-review-notice" role="alert">{coverageReportError}</div>}
                {report?.status === 'stale' && <p role="status">历史报告已失效，请重新检查。</p>}
                {report?.status === 'partial' && <p role="status">仅检查了 {report.rows?.length || 0} / {report.total ?? scoringRows.length} 项，未完成报告不会导出。</p>}
                {deviation && report?.status === 'current' && report.total === 0 && (
                  <div className="bid-review-notice" role="status">
                    <strong>未提取到可核对的要求，尚未比对正文</strong>
                    <div>请检查所选标段和招标原文中是否包含工期、质保期或技术参数。此结果不能说明方案没有偏离。</div>
                  </div>
                )}
                {!!report?.rows?.length && <div className="bid-review-summary" role="status">
                  {['疑似遗漏', deviation ? '疑似偏离' : '响应不足', '待核验', '已找到响应'].map(label =>
                    <ReviewResult key={label} label={label} count={report.rows!.filter(row => row.label === label).length} />)}
                </div>}
              </section>}
              {reviewDialog === 'restore' ? (
                <ul>{restoreRows.map(({ item, indices, filled }) => <li key={item.id}>
                  <strong>{displayOutlineTitle(item)}</strong>
                  <p>{filled ? '已有正文，跳过' : indices.length ? `已选 ${indices.length} 个来源章节` : '未选择来源，跳过'}</p>
                  {!filled && <>
                    {mappingSuggestions?.filter((entry) => entry.nodeId === item.id).map((entry) => <details key={entry.index}>
                      <summary>建议来源：{originalSections[entry.index].title}</summary>
                      <blockquote>{entry.quote}</blockquote><p>{entry.reason}</p>
                      <button type="button" className="secondary-action" disabled={restoring || indices.includes(entry.index) || restoreEdits[item.id] !== undefined}
                        onClick={() => changeRestoreSources(item.id, [...indices, entry.index])}>{indices.includes(entry.index) ? '已选来源' : '采用此来源'}</button>
                      {restoreEdits[item.id] !== undefined && <p>本小节已有裁剪内容，请通过来源选择器手动调整。</p>}
                    </details>)}
                    <label className="content-restore-source-picker">添加来源章节
                      <select value="" disabled={restoring} onChange={(event) => {
                        if (event.target.value === '') return;
                        const index = Number(event.target.value);
                        if (!indices.includes(index)) changeRestoreSources(item.id, [...indices, index]);
                      }}>
                        <option value="">请选择原方案章节</option>
                        {originalSections.map((section, index) => <option key={index} value={index} disabled={indices.includes(index)}>{index + 1}. {section.title}</option>)}
                      </select>
                    </label>
                    {indices.map((index) => <div className="content-restore-source" key={index}>
                      <span>{originalSections[index]?.title}</span>
                      <button type="button" className="secondary-action" disabled={restoring} onClick={() => changeRestoreSources(item.id, indices.filter((value) => value !== index))}>移除来源</button>
                    </div>)}
                    {indices.length > 0 && <DeferredDetails summary="核对和裁剪回填内容">
                      <p>拆分章节时，请为各目标小节保留对应段落。更换来源会重新组装本小节的回填内容。</p>
                      <textarea className="content-restore-editor" aria-label={`${item.title}的回填内容`} disabled={restoring}
                        value={restoreContent(item.id, indices)} onChange={(event) => setRestoreEdits((current) => ({ ...current, [item.id]: event.target.value }))} />
                      <DeferredDetails summary="查看渲染预览"><MarkdownRenderer allowRawHtml={false}>{restoreContent(item.id, indices)}</MarkdownRenderer></DeferredDetails>
                    </DeferredDetails>}
                  </>}
                </li>)}</ul>
              ) : deviation ? (
                <ul>{report?.rows?.map((row,index)=><li key={index}>
                  <div className="bid-review-heading"><strong>{index+1}. {row.title}</strong><ReviewResult label={row.label} /></div>
                  <blockquote>招标原文：{row.source}</blockquote>
                  {row.notes.map((note,i)=><p key={i}>{note}</p>)}
                  {row.evidence.map((entry,i)=><div key={i}>
                    <button type="button" className="secondary-action" onClick={()=>{setReviewDialog(null); void requestSelectItem(entry.id);}}>
                      证据 {i+1} · {entry.title}
                    </button>
                    <blockquote>{entry.quote}</blockquote>
                  </div>)}
                </li>)}</ul>
              ) : scoringRows.length ? (
                <ul>{scoringRows.map(({ title, details, candidates }, index) => {
                  const row = report?.rows?.[index];
                  return <li key={index}>
                  <div className="bid-review-heading"><strong>{index+1}. {title}</strong><ReviewResult label={row?.label || '未检查'} /></div>
                  {row?.source && <blockquote>评分原文：{row.source}</blockquote>}
                  {row?.notes.map((note,i)=><p key={i}>{note}</p>)}
                  {row?.evidence.map((entry,i)=><div key={i}>
                    <button type="button" className="secondary-action" onClick={()=>{setReviewDialog(null); void requestSelectItem(entry.id);}}>
                      证据 {i+1} · {entry.title}
                    </button>
                    <blockquote>{entry.quote}</blockquote>
                  </div>)}
                  <MarkdownRenderer allowRawHtml={false}>{details}</MarkdownRenderer>
                  {candidates.length ? <p>按标题或评分细项关联的候选章节，需核对正文证据</p> : !row?.evidence.length && <p>尚无关联章节。</p>}
                  {candidates.map((chapter) => <button key={chapter.id} type="button" className="secondary-action"
                    onClick={() => { setReviewDialog(null); void requestSelectItem(chapter.id); }}>{displayOutlineTitle(chapter)}</button>)}
                </li>;})}</ul>
              ) : <MarkdownRenderer allowRawHtml={false}>{techRequirements}</MarkdownRenderer>}
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close asChild><button type="button" className="secondary-action" disabled={restoring}>关闭</button></Dialog.Close>
              {reviewDialog === 'scoring' && scoringRows.length > 0 && (
                <button type="button" className="primary-action" disabled={taskInFlight || editing}
                  onClick={() => { setReviewDialog(null); void onExportScoringResponse(); }}>
                  导出技术方案、评分表与证据报告
                </button>
              )}
              {reviewDialog === 'restore' && <button type="button" className="primary-action"
                disabled={restoreDisabled || !fillableRows.length} onClick={() => void fillMatchedChapters()}>
                {restoring ? '回填中…' : `回填 ${fillableRows.length} 个空白小节`}
              </button>}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root
        open={generationDialogOpen}
        onOpenChange={setGenerationDialogOpen}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-generation-config-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">生成配置</span>
              <Dialog.Title>正文生成配置</Dialog.Title>
              <Dialog.Description>
                {paused
                  ? '任务已暂停，仅可修改正文生成并发速度，继续后生效。'
                  : canRetryMinimumWords
                    ? '将保留已生成正文，继续扩写未达标的最低字数。'
                    : completedCount === writableCount && chapters.length
                      ? '重新生成将逐节替换正文，失败时保留该节原文。'
                      : '配置正文生成方式；最低字数为 0 时按模型默认长度生成。'}
              </Dialog.Description>
            </div>
            <div className="content-generation-config-list">
              <OverviewSettings items={overviews} initialId={selectedItemId} disabled={generationStrategyLocked}
                value={draftGenerationOptions.overviewOverrides}
                onChange={overviewOverrides=>setDraftGenerationOptions(prev=>({...prev,overviewOverrides}))}/>
              <label className="content-generation-config-row">
                <span>
                  <strong>表格需求</strong>
                  <small>{tableRequirementOptions.find((option) => option.value === draftGenerationOptions.tableRequirement)?.description}</small>
                </span>
                <select
                  value={draftGenerationOptions.tableRequirement}
                  disabled={generationStrategyLocked}
                  onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, tableRequirement: event.target.value as ContentTableRequirement }))}
                >
                  {tableRequirementOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>最低字数</strong>
                  <small>启用字数修复后，低于目标下限超过 10% 时补写。</small>
                </span>
                <BufferedNumberInput
                  type="number"
                  min="0"
                  step="1000"
                  value={draftGenerationOptions.minimumWords}
                  disabled={generationStrategyLocked}
                  onChange={(event) => setDraftGenerationOptions((prev) => ({
                    ...prev,
                    minimumWords: Math.max(0, Math.round(Number(event.target.value) || 0)),
                  }))}
                />
              </label>
              <label className="content-generation-config-row">
                <span><strong>全文参考上限</strong><small>0 表示不限制；超出时提示复核，不自动删减已生成内容。</small></span>
                <BufferedNumberInput type="number" min="0" step="1000" value={draftGenerationOptions.maximumWords || 0} disabled={generationStrategyLocked} onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, maximumWords: Math.max(0, Math.round(Number(event.target.value) || 0)) }))} />
              </label>
              <label className="content-generation-config-row">
                <span><strong>每节参考字数</strong><small>适用于普通章节。填 0 按全文目标和目录数量分配。</small></span>
                <BufferedNumberInput type="number" min="0" step="100" value={draftGenerationOptions.sectionWords || 0} disabled={generationStrategyLocked} onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, sectionWords: Math.max(0, Math.round(Number(event.target.value) || 0)) }))} />
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>全文一致性审计</strong>
                  <small>配图前复用已通过的章节，核对变更内容与全局事实。跨章差异可在综合质量报告查看。</small>
                </span>
                <AppSwitch
                  checked={draftGenerationOptions.enableConsistencyAudit}
                  disabled={generationStrategyLocked}
                  onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, enableConsistencyAudit: checked }))}
                  aria-label="是否启用全文一致性审计"
                />
              </label>
              <div className="content-generation-config-row">
                <span>
                  <strong>正文生成并发速度</strong>
                  <small>
                    AI接口请求的并发速率
                    <DetailHelpLink title="正文生成并发速度说明">
                      同时发起的正文编排、正文生成、字数扩写和一致性审计请求数，不影响配图。<br/>
                      具体并发上限取决于配置的API接口限制，设置过高会报429错误。
                    </DetailHelpLink>
                  </small>
                </span>
                <BufferedNumberInput
                  aria-label="正文生成并发速度"
                  type="number"
                  min="1"
                  step="1"
                  value={draftGenerationOptions.contentConcurrency}
                  onChange={(event) => setDraftGenerationOptions((prev) => ({
                    ...prev,
                    contentConcurrency: Math.max(1, Math.round(Number(event.target.value) || 1)),
                  }))}
                />
              </div>
            <FigureSettings chapters={chapters} layout="dialog" value={draftGenerationOptions} disabled={generationStrategyLocked}
              imageModelAvailable={imageModelAvailable} technicalDiagramAvailable={technicalDiagramAvailable} maxImages={chapters.length}
              change={patch => setDraftGenerationOptions(current => ({ ...current, ...patch }))} />
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="secondary-action" onClick={saveGenerationOptions} disabled={taskInFlight}>
                {paused ? '保存并发速度' : '保存配置'}
              </button>
              {!paused && <button type="button" className="primary-action" onClick={() => void startGeneration()} disabled={taskBlocksGeneration || editing}>{showRetry ? '继续完整生成' : canRetryMinimumWords ? '继续补足字数' : canFinishGeneration ? '继续配图和收尾' : '开始生成'}</button>}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root
        open={Boolean(pendingMinimumWordsChoice)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingMinimumWordsChoice(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-generation-config-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">补齐字数</span>
              <Dialog.Title>正文已生成，是否继续补齐字数？</Dialog.Title>
              <Dialog.Description>
                当前约 {pendingMinimumWordsChoice?.currentWords ?? totalWords} 字，新的最低字数为 {pendingMinimumWordsChoice?.minimumWords ?? 0} 字。可以保留现有正文继续补齐，也可以逐节重新生成。
              </Dialog.Description>
            </div>
            <div className="content-generation-config-note">
              继续补齐字数会保留已生成正文，只补充目录和扩写。重新生成将逐节替换正文，失败时保留该节原文。
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="secondary-action" onClick={regenerateAfterMinimumWordsChoice} disabled={taskBlocksGeneration}>重新生成正文</button>
              <button type="button" className="primary-action" onClick={continueMinimumWordsExpansion} disabled={taskBlocksGeneration}>继续补齐字数</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root
        open={Boolean(requirementItem)}
        onOpenChange={(open) => {
          if (!open) {
            setRequirementItem(null);
            setRegenerateRequirement('');
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-regenerate-card content-section-rewrite">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">重新生成</span>
              <Dialog.Title>{requirementItem?.id} {requirementItem?.title}</Dialog.Title>
              <Dialog.Description>{skipSingle ? '仅保留本节标题，下级章节不变。本次不调用模型。' : '输入本次重新生成的具体要求，AI 会只覆盖当前小节正文。'}</Dialog.Description>
            </div>
            {requirementItem && isOverviewChapter(requirementItem) && <OverviewSettings single items={[requirementItem]}
              value={singleOverrides} onChange={setSingleOverrides} disabled={taskBlocksGeneration}/>}
            {!skipSingle && <div className="overview-fields"><div className="overview-fields-row">
              <label>本节配图
                <select aria-label="本节配图" disabled={taskBlocksGeneration} value={singleFigure?.format ?? 'auto'}
                  onChange={e=>{
                    const format=e.target.value;
                    setSingleFigure(format==='visio' || format==='svg' ? {format,kind:'auto'} : format==='none' ? {format} : undefined);
                  }}>
                  <option value="auto">沿用生成配置</option><option value="none">不配图</option>
                  <option value="svg">仅 SVG</option><option value="visio">仅 Visio</option>
                </select>
              </label>
              {singleFigure?.format==='visio' && <label>Visio 图型
                <VisioKindPicker label="本节 Visio 图型" settings={contentGenerationOptions?.visio} value={singleFigure.kind}
                  disabled={taskBlocksGeneration} onChange={kind=>setSingleFigure({format:'visio',kind})}/>
              </label>}
              {singleFigure?.format==='svg' && <label>SVG 图型
                <FigureOptions label="本节 SVG 图型" value={singleFigure.kind}
                  disabled={taskBlocksGeneration} onChange={kind=>setSingleFigure({format:'svg',kind})}/>
              </label>}
            </div></div>}
            {!skipSingle && <textarea
              value={regenerateRequirement}
              onChange={(event) => setRegenerateRequirement(event.target.value)}
              placeholder={requirementItem && isOverviewChapter(requirementItem) && !singleOverrides?.[requirementItem.chapterKey || requirementItem.id]?.regular ? '概括本节的整体思路和主要联系，具体细节留给下文。' : '例如：强化实施步骤，减少背景描述，突出设备配置与运维响应。'}
            />}
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="primary-action" onClick={startSectionRegeneration} disabled={taskBlocksGeneration}>{skipSingle ? '设为空' : '开始重新生成'}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={Boolean(previewImage)} onOpenChange={(open) => !open && setPreviewImage(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="image-preview-modal" />
          <Dialog.Content className="image-preview-card">
            <Dialog.Close className="image-preview-close" type="button" aria-label="关闭图片预览">×</Dialog.Close>
            <Dialog.Title>{previewImage?.alt || '图片预览'}</Dialog.Title>
            {previewImage && <img src={previewImage.src} alt={previewImage.alt} />}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <WordPreviewDialog open={Boolean(wordPreview)} onOpenChange={open => { if (!open) setWordPreview(null); }}
        title={wordPreview?.title || 'Word 预览'} description="从本地生成的 Word 提取正文进行阅读预览，实际分页和模板样式以导出文件为准。">
        {wordPreview && <Suspense fallback={<div className="content-word-status">正在加载预览组件…</div>}><ContentWordPreview {...wordPreview} /></Suspense>}
      </WordPreviewDialog>
    </>
  );

  const requestSelectItem = async (itemId: string) => {
    if (itemId === selectedItemId || savingContent || selectionPendingRef.current) return;
    selectionPendingRef.current = true;
    try {
      if (contentDirty && !await confirm({ title: '正文修改尚未保存', description: '切换章节会丢失本次修改。可取消切换，先保存正文。', confirmLabel: '放弃修改并切换' })) return;
      selectItem(itemId);
    } finally { selectionPendingRef.current = false; }
  };
  const wordCount = <strong><b className="meter-words">{totalWords.toLocaleString('zh-CN')}</b></strong>;
  if (getStoredUiAppearance() === 'modern') {
    return (
      <EnterpriseUiProvider><div ref={studioRef} className={`plan-step-body modern-content-page${focused ? ' is-focused' : ''}`}>
        <header className="modern-content-top">
          <div>
            <h2>正文工作台</h2><TaskMeter task={task} showFirstText={workflowKind === 'technical-plan'}/>

          </div>
          <div className="modern-content-top-actions">
            {reviewActions}
            <button type="button" className="modern-content-quiet" aria-pressed={focused} onClick={() => setFocused((value) => !value)}>{focused ? '退出专注' : '专注阅读'}</button>
            <button type="button" className="modern-content-quiet" onClick={openGenerationDialog} disabled={taskInFlight || manualBook || !chapters.length}>生成配置</button>
            {endButton}
            <button type="button" className="modern-content-primary" onClick={() => void handleGenerationButtonClick()} disabled={manualBook || reviewing || pausing || stopping || !chapters.length || editing || retryBusy} title={editing ? '请先保存或取消当前编辑' : undefined}>{generationButtonLabel}</button>
          </div>
        </header>

        {outlineData?.outline?.length ? (
          <>
            <section className="modern-content-overview" aria-label="正文生成概况">
              <div>
                <span>已生成小节</span>
                <strong>
                  <b className="meter-completed">{completedCount.toLocaleString('zh-CN')}</b>
                  <small> / <b className="meter-total">{writableCount.toLocaleString('zh-CN')}</b></small>
                </strong>
              </div>
              <div><span>当前字数</span>{wordCount}</div>
              <div><span>生成状态</span><strong title={taskFailed ? taskErrorMessage : undefined} className={`is-${statusTone}`}>{generationStatus}</strong></div>
              {phaseVisible && <div className="modern-content-stage-progress"><TaskProgressSummary label={progressPhaseLabel} detail={progressPhaseLabel === '正文生成' ? undefined : displayProgressCount} percent={displayProgress} showInterruptedProgress status={taskFailed ? 'exception' : taskInFlight ? 'active' : 'normal'} /></div>}
            </section>
            <Splitter className="modern-content-workspace" orientation={compactStudio ? 'vertical' : 'horizontal'}>
              <Splitter.Panel defaultSize={compactStudio ? 220 : 320} min={compactStudio ? 120 : 280} max="45%">
                <ContentChapterNavigator outline={outlineData.outline} selectedId={selectedItemId} statusForItem={statusForItem} statusLabels={statusLabels} onSelect={(id) => void requestSelectItem(id)} running={taskInFlight} progressLabel={`${progressPhaseLabel} · ${displayProgressCount}`} />
              </Splitter.Panel>
              <Splitter.Panel min={compactStudio ? 200 : 340}>

              <main className="modern-content-editor">
                <header className="modern-content-editor-heading">
                  <div><span>{selectedItem?.id || '选择章节'}</span><h3>{selectedItem ? displayOutlineTitle(selectedItem) : '请选择一个小节'}</h3><p>{selectedItem?.description || '从左侧目录选择章节，查看正文内容与生成状态。'}</p></div>
                  {selectedItem && <span className={`modern-content-status is-${selectedWaitingInQueue ? 'queued' : selectedStatus}`}>{selectedWaitingInQueue ? '排队中' : selectedLabel}</span>}
                </header>
                  {selectedItem && <div className="modern-content-editor-actions">
                    {editing ? <><button type="button" className="modern-content-primary" disabled={savingContent || !contentDirty} onClick={saveEditingContent}>{savingContent ? '保存中…' : '保存修改'}</button><button type="button" onClick={togglePreview}>{isPreviewing ? '返回编辑' : '预览修改'}</button><button type="button" disabled={savingContent} onClick={cancelEditingContent}>取消编辑</button></> : <>
                      <FigureTools key={selectedItem.id} projectId={projectId} workflowKind={workflowKind} nodeId={selectedItem.id} content={selectedContent} chapterTitle={selectedItem.title} defaults={contentGenerationOptions} disabled={taskInFlight || paused} save={next=>onContentSaved(selectedItem,next)}/>
                      <button type="button" className="modern-content-primary" onClick={startEditingContent} disabled={taskInFlight}>编辑正文</button>
                      {!!selectedContent.trim() && <button type="button" onClick={() => setWordPreview({ sectionId: selectedItem.id, title: selectedItem.title, content: selectedContent, projectName: outlineData.project_name || '技术方案' })}>Word 预览</button>}
                      <button type="button" disabled={taskBlocksGeneration || isBookProtected(selectedItem)} onClick={() => openChapterSettings(selectedItem)}>重新生成此小节</button>
                    </>}
                      <button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen(value => !value)}>{detailsOpen ? '收起详情' : '章节详情'}{refs?.length ? ` · 参考 ${refs.length} 条` : ''}</button>
                  </div>}
                {editing && <p className="modern-content-draft-state" role="status">{savingContent ? '正在保存…' : contentDirty ? '有未保存的正文修改' : '编辑模式 · 尚无修改'}</p>}
                {editing && renderOriginalSectionPicker()}
                {detailsOpen && <section className="chapter-inline-details"><strong>当前小节</strong><span>{selectedWaitingInQueue ? '排队中' : selectedLabel} · {countReadableWords(editing ? draftContent : selectedContent).toLocaleString('zh-CN')} 字</span><p>{selectedItem?.description || '此小节暂无补充说明'}</p>{sourceList}</section>}
                {sectionNotice}
                <div ref={readingScroll} className="modern-content-editor-body">
                  {selectedItem && editing && !isPreviewing ? (
                    <div className="modern-content-writing">
                      <MarkdownEditor value={draftContent} onChange={setDraftContent} placeholder="输入 Markdown 正文..." onRequestImage={(insert) => { imageInsertRef.current = insert; setImagePickerOpen(true); }} />
                      {isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}
                    </div>
                  ) : selectedItem && editing && isPreviewing ? (
                    <div className="modern-content-reading"><div className="markdown-viewer modern-content-document">{draftContent.trim() ? <MarkdownContent content={draftContent} onPreviewImage={handlePreviewImage} /> : <p>暂无预览内容</p>}</div>{isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}</div>
                  ) : selectedItem && selectedContent.trim() ? (
                    <div className="modern-content-reading">
                      <div className="markdown-viewer modern-content-document"><MarkdownContent content={selectedContent} onPreviewImage={handlePreviewImage} /></div>
                      {isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}
                    </div>
                  ) : selectedItem && taskInFlight && (selectedStatus === 'running' || selectedStatus === 'planning' || selectedStatus === 'idle') ? (
                    <ContentWritingWaiting phase={selectedStatus === 'planning' ? 'planning' : selectedStatus === 'running' ? 'running' : 'queued'} progress={displayProgress} />
                  ) : <div className="modern-content-blank"><span aria-hidden="true">✦</span><strong>{selectedItem ? isBookProtected(selectedItem) ? selectedLabel : selectedStatus === 'skipped' ? '本节仅保留标题' : selectedStatus === 'error' ? sections[selectedItem.id]?.error || '正文生成失败' : '正文待生成' : '从目录开始阅读'}</strong><p>{isBookProtected(selectedItem) ? selectedItem?.description : selectedStatus === 'skipped' ? '可在生成配置中更改本节写法。' : taskInFlight ? '生成完成后，内容会出现在这里。' : paused ? '任务已暂停，可以继续生成或查看已有内容。' : '选择左侧小节，开始生成或编辑正文。'}</p></div>}
                </div>
                <KnowledgeImagePicker open={imagePickerOpen} onOpenChange={setImagePickerOpen} onSelect={(image) => { imageInsertRef.current?.(`![${image.name}](${image.asset_url})`); setImagePickerOpen(false); }} />
              </main>

              </Splitter.Panel>
            </Splitter>
          </>
        ) : <section className="modern-content-blank modern-content-no-outline"><span aria-hidden="true">✦</span><strong>还没有可生成的目录</strong><p>请先完成目录生成，再返回正文工作台。</p></section>}
        {dialogs}
      </div></EnterpriseUiProvider>
    );
  }

  if (!outlineData?.outline?.length) {
    return (
      <div className="plan-step-body content-generation-page">
        <section className="markdown-empty-state content-generation-empty">
          <strong>暂无目录</strong>
          <p>请先在目录生成步骤完成技术方案目录，再进入正文生成。</p>
        </section>
      </div>
    );
  }

  return (
    <div className="plan-step-body content-generation-page">
      <section className="content-generation-command-bar">
        <div>
          <span className="section-kicker">STEP 06</span>
          <strong>正文生成</strong>
          {task?.stats?.meter?<TaskMeter task={task} showFirstText={workflowKind === 'technical-plan'}/>:<p>按目录章节并发生成技术方案正文，页面切换不会中断后台任务。</p>}
        </div>
        <div className="content-generation-stats" aria-label="正文生成统计">
          <span>已生成 <strong><b className="meter-completed">{completedCount}</b> / <b className="meter-total">{writableCount}</b></strong> 节</span>
          <span>正文 {wordCount} 字</span>
        </div>
        <div className="content-generation-actions">
          {reviewActions}
          <button
            type="button"
            className="outline-config-action"
            onClick={openGenerationDialog}
            disabled={taskInFlight || manualBook || !chapters.length}
            aria-label="打开正文生成配置"
            title="正文生成配置"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.05.05a2 2 0 0 1-2.83 2.83l-.05-.05a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.04 1.56V21a2 2 0 0 1-4 0v-.08a1.7 1.7 0 0 0-1.04-1.56 1.7 1.7 0 0 0-1.87.34l-.05.05a2 2 0 0 1-2.83-2.83l.05-.05A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.04H3a2 2 0 0 1 0-4h.08A1.7 1.7 0 0 0 4.6 8.93a1.7 1.7 0 0 0-.34-1.87l-.05-.05a2 2 0 0 1 2.83-2.83l.05.05a1.7 1.7 0 0 0 1.87.34A1.7 1.7 0 0 0 10 3.01V3a2 2 0 0 1 4 0v.08a1.7 1.7 0 0 0 1.04 1.56 1.7 1.7 0 0 0 1.87-.34l.05-.05a2 2 0 0 1 2.83 2.83l-.05.05a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.56 1.04H21a2 2 0 0 1 0 4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
            </svg>
          </button>
          {endButton}
          <button type="button" className="primary-action" onClick={() => void handleGenerationButtonClick()} disabled={manualBook || reviewing || pausing || stopping || !chapters.length || editing || retryBusy}>
            {generationButtonLabel}
          </button>
        </div>
      </section>

      {developerMode && imageStats && taskInFlight && (
        <aside className="content-dev-stats-panel" aria-label="开发者生成统计">
          <strong>配图统计</strong>
          <span>AI 生图 计划 {aiImageStats.planned} / 尝试 {aiImageStats.attempted} / 成功 {aiImageStats.success} / 失败 {aiImageStats.failed} / 跳过 {aiImageStats.skipped}</span>
          <span>技术图谱 计划 {technicalDiagramStats.planned} / 尝试 {technicalDiagramStats.attempted} / 成功 {technicalDiagramStats.success} / 失败 {technicalDiagramStats.failed} / 跳过 {technicalDiagramStats.skipped}</span>
          <span>Visio 计划 {visioImageStats.planned} / 尝试 {visioImageStats.attempted} / 成功 {visioImageStats.success} / 失败 {visioImageStats.failed}</span>
          <span>SVG 计划 {svgImageStats.planned} / 尝试 {svgImageStats.attempted} / 成功 {svgImageStats.success} / 失败 {svgImageStats.failed}</span>
          <span>Mermaid 计划 {mermaidImageStats.planned} / 尝试 {mermaidImageStats.attempted} / 成功 {mermaidImageStats.success} / 失败 {mermaidImageStats.failed}</span>
          <span>HTML 图 计划 {htmlImageStats.planned} / 尝试 {htmlImageStats.attempted} / 成功 {htmlImageStats.success} / 失败 {htmlImageStats.failed}</span>
        </aside>
      )}

      <section className="content-generation-workspace">
        <aside className="content-outline-panel">
          <div className="analysis-result-head">
            <strong>标书目录</strong>
            <span>{chapters.length} 个小节</span>
          </div>
          <div className={`content-outline-stats${statsCollapsed ? ' is-collapsed' : ''}`}>
            <button type="button" onClick={() => setStatsCollapsed((prev) => !prev)} aria-expanded={!statsCollapsed}>
              <span>{displayProgressLabel}</span>
              <strong>{displayProgressCount}</strong>
              <em>{statsCollapsed ? '展开' : '折叠'}</em>
            </button>
            {!statsCollapsed && (
              <div className="content-outline-stats-body">
                <div className={progressTrackClass} aria-label={`${progressPhaseLabel}进度 ${displayProgress}%`}>
                  <span style={{ width: `${displayProgress}%` }} />
                </div>
                <p>{progressDescription}</p>
                {failedCount > 0 && <small>失败 {failedCount} 个小节</small>}
              </div>
            )}
          </div>
          <div className="content-outline-list">
            {renderTree(outlineData.outline)}
          </div>
        </aside>

        <article className="content-reader-panel">
          <div className="content-reader-head">
            <div>
              <span className="section-kicker">正文内容</span>
              <strong title={selectedItem?.id}>{selectedItem ? displayOutlineTitle(selectedItem) : '选择小节'}</strong>
              {selectedItem?.description && <button type="button" className="reader-details-toggle" aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen(value => !value)}>{detailsOpen ? '收起详情' : '章节详情'}</button>}
            </div>
            <div className="content-reader-actions">
              <span className={`content-status-badge is-${selectedStatus}`}>{selectedLabel}</span>
              {!editing && selectedItem && <FigureTools key={selectedItem.id} projectId={projectId} workflowKind={workflowKind} nodeId={selectedItem.id} content={selectedContent} chapterTitle={selectedItem.title} defaults={contentGenerationOptions} disabled={taskInFlight || paused} save={next=>onContentSaved(selectedItem,next)}/>}
              {!editing && selectedItem && selectedContent.trim() && (
                <button type="button" className="secondary-action" onClick={() => setWordPreview({ sectionId: selectedItem.id, title: selectedItem.title, content: selectedContent, projectName: outlineData?.project_name || '技术方案' })}>Word 预览</button>
              )}
              {editing ? (
                <>
                  <button type="button" className={isPreviewing ? 'secondary-action' : 'primary-action'} onClick={togglePreview}>
                    {isPreviewing ? '编辑' : '预览'}
                  </button>
                  <button type="button" className="primary-action" onClick={saveEditingContent}>保存</button>
                  <button type="button" className="secondary-action" disabled={savingContent} onClick={cancelEditingContent}>取消</button>
                </>
              ) : (
                <button type="button" className="secondary-action" onClick={startEditingContent} disabled={!selectedItem || taskInFlight}>编辑</button>
              )}
            </div>
          </div>

          {sectionNotice}
          {detailsOpen && selectedItem?.description && <section className="chapter-inline-details"><p>{selectedItem.description}</p></section>}
          {refs && !editing && <details className="chapter-inline-details"><summary>参考资料（{refs.length}）</summary>{sourceList}</details>}
          {editing && renderOriginalSectionPicker()}
          {isExpansionWorkflow && originalPlanMarkdown.trim() && (
            <details className="chapter-inline-details">
              <summary>原方案参考</summary>
              <div className="markdown-viewer content-original-reference-body">
                <MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer>
              </div>
            </details>
          )}

          {selectedItem && editing && !isPreviewing ? (
            <div className="content-editing-layout">
              <MarkdownEditor
                value={draftContent}
                onChange={setDraftContent}
                placeholder="输入 Markdown 正文..."
                onRequestImage={(insert) => { imageInsertRef.current = insert; setImagePickerOpen(true); }}
              />
            </div>
          ) : selectedItem && editing && isPreviewing ? (
            <div className="markdown-viewer content-generation-output">
              {draftContent.trim() ? (
                <MarkdownContent content={draftContent} onPreviewImage={handlePreviewImage} />
              ) : (
                <p className="content-editor-empty">暂无预览内容</p>
              )}
            </div>
          ) : selectedItem && selectedContent.trim() ? (
            <div ref={readingScroll} className="markdown-viewer content-generation-output">
              <MarkdownContent content={selectedContent} onPreviewImage={handlePreviewImage} />
            </div>
          ) : selectedItem ? (
            <div className="markdown-empty-state content-generation-empty">
              <strong>{isBookProtected(selectedItem) ? selectedLabel : selectedStatus === 'skipped' ? '本节仅保留标题' : selectedStatus === 'error' ? sections[selectedItem.id]?.error || '正文生成失败' : '正文待生成'}</strong>
              <p>{isBookProtected(selectedItem) ? selectedItem?.description : selectedStatus === 'skipped' ? '可在生成配置中更改本节写法。' : taskInFlight ? '如果该小节正在生成，模型返回内容后会实时显示在这里。' : paused ? '任务已暂停，可先导出当前内容或点击继续。' : '点击生成正文后，后台会按目录小节生成内容。'}</p>
            </div>
          ) : (
            <div className="markdown-empty-state content-generation-empty">
              <strong>请选择章节</strong>
              <p>选择左侧标题查看正文。</p>
            </div>
          )}
          <KnowledgeImagePicker open={imagePickerOpen} onOpenChange={setImagePickerOpen} onSelect={(image) => { imageInsertRef.current?.(`![${image.name}](${image.asset_url})`); setImagePickerOpen(false); }} />
        </article>
      </section>

      {dialogs}
    </div>
  );
}

export default ContentEditPage;
