import DeferredDetails from '../../../shared/ui/DeferredDetails';
import { buildScoringResponse } from '../services/scoringResponse';
import { findOriginalPlanSection, getOriginalPlanSections, mappingFingerprint } from '../services/originalPlanSections';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { Splitter } from 'antd';
import EnterpriseUiProvider from '../../../shared/ui/EnterpriseUiProvider';
import ContentChapterNavigator from '../components/ContentChapterNavigator';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import * as Switch from '@radix-ui/react-switch';
import { Children, isValidElement, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Components } from 'react-markdown';
import { DetailHelpLink, MarkdownEditor, MarkdownRenderer, useAppDialog, useToast } from '../../../shared/ui';
import type { ClientConfig, ImageModelStatus, OutlineData, OutlineItem } from '../../../shared/types';
import { countReadableWords } from '../../../shared/utils/wordCount';
import type { BackgroundTaskState, ContentGenerationOptions, ContentGenerationSectionStatus, ContentGenerationSections, ContentImageStats, ContentTableRequirement, TechnicalPlanWorkflowKind } from '../types';
import KnowledgeImagePicker from '../../knowledge-base/components/KnowledgeImagePicker';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import '../../knowledge-base/imageKnowledgeBase.css';
import './modernContentEdit.css';

const ContentWordPreview = lazy(() => import('../components/ContentWordPreview'));

interface ContentEditPageProps {
  hasOriginalPlan?: boolean;
  projectId?: string;
  workflowKind?: TechnicalPlanWorkflowKind;
  originalPlanMarkdown?: string;
  techRequirements: string;
  originalPlanMapping?: { status: string; content: string; error?: string };
  onSuggestOriginalMapping: () => Promise<void>;
  scoringCoverage?: { status: string; content: string; error?: string };
  onCheckScoringCoverage: () => Promise<void>;
  onExportScoringResponse: () => Promise<void>;
  onFillEmptyChapters: (chapters: Array<{ nodeId: string; content: string }>) => Promise<void>;
  outlineData: OutlineData | null;
  task?: BackgroundTaskState;
  contentGenerationOptions?: ContentGenerationOptions;
  sections: ContentGenerationSections;
  onDraftDirtyChange?: (dirty: boolean) => void;
  onSelectedItemChange?: (itemId: string) => void;
  onContentGenerationOptionsChange: (options: ContentGenerationOptions) => Promise<void> | void;
  onContentSaved: (item: OutlineItem, content: string) => Promise<void> | void;
}

type TreeStatus = ContentGenerationSectionStatus | 'partial' | 'planning';

interface OutlineNodeMeta {
  status: TreeStatus;
  leafCount: number;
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

const imageModelStatusLabels: Record<ImageModelStatus, string> = {
  untested: '未测试',
  available: '可用',
  unavailable: '不可用',
};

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
  useMermaidImages: true,
  illustrateEverySection: false,
  useHtmlImages: true,
  maxHtmlImages: 10,
  useTechnicalDiagrams: true,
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

function buildDefaultGenerationOptions(imageModelAvailable: boolean, leafCount: number, technicalDiagramAvailable = false): ContentGenerationOptions {
  return {
    ...defaultContentGenerationOptions,
    useAiImages: imageModelAvailable,
    useTechnicalDiagrams: technicalDiagramAvailable,
    maxAiImages: Math.min(defaultContentGenerationOptions.maxAiImages, Math.max(1, leafCount)),
  };
}

function normalizeGenerationOptions(options: ContentGenerationOptions | undefined, imageModelAvailable: boolean, leafCount: number, isExpansionWorkflow = false, technicalDiagramAvailable = false): ContentGenerationOptions {
  const fallback = buildDefaultGenerationOptions(imageModelAvailable, leafCount, technicalDiagramAvailable);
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
    useAiImages: Boolean(options?.useAiImages ?? fallback.useAiImages) && imageModelAvailable,
    aiImageStyle: options?.aiImageStyle ?? 'auto',
    maxAiImages: Math.max(0, Math.min(Number.isFinite(requestedMaxAiImages) ? Math.round(requestedMaxAiImages) : fallback.maxAiImages, maxAiImagesLimit)),
    useMermaidImages: Boolean(options?.useMermaidImages ?? fallback.useMermaidImages),
    illustrateEverySection: Boolean(options?.illustrateEverySection ?? (options ? true : fallback.illustrateEverySection)),
    useHtmlImages: Boolean(options?.useHtmlImages ?? fallback.useHtmlImages),
    maxHtmlImages: Math.max(0, Math.min(30, Math.round(Number(options?.maxHtmlImages ?? fallback.maxHtmlImages) || 0))),
    useTechnicalDiagrams: Boolean(options?.useTechnicalDiagrams ?? fallback.useTechnicalDiagrams) && technicalDiagramAvailable,
    tableRequirement: isContentTableRequirement(tableRequirement) ? tableRequirement : fallback.tableRequirement,
    minimumWords: Math.max(0, Number.isFinite(requestedMinimumWords) ? Math.round(requestedMinimumWords) : fallback.minimumWords),
    maximumWords: Math.max(0, Number.isFinite(requestedMaximumWords) ? Math.round(requestedMaximumWords) : fallback.maximumWords ?? 0),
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

function getTreeStatus(item: OutlineItem, sections: ContentGenerationSections): TreeStatus {
  if (!item.children?.length) {
    return getLeafStatus(item, sections);
  }

  const childStatuses = item.children.map((child) => getTreeStatus(child, sections));
  if (childStatuses.some((status) => status === 'running')) {
    return 'running';
  }
  if (childStatuses.every((status) => status === 'success')) {
    return 'success';
  }
  if (childStatuses.some((status) => status === 'error')) {
    return 'error';
  }
  if (childStatuses.some((status) => status === 'success' || status === 'partial')) {
    return 'partial';
  }

  return 'idle';
}

function getParentStatus(childStatuses: TreeStatus[]): TreeStatus {
  if (childStatuses.some((status) => status === 'running')) return 'running';
  if (childStatuses.every((status) => status === 'success')) return 'success';
  if (childStatuses.some((status) => status === 'error')) return 'error';
  if (childStatuses.some((status) => status === 'success' || status === 'partial')) return 'partial';
  if (childStatuses.some((status) => status === 'planning')) return 'planning';
  return 'idle';
}

function buildOutlineMeta(items: OutlineItem[], sections: ContentGenerationSections, planning: boolean) {
  const meta = new Map<string, OutlineNodeMeta>();

  function visit(item: OutlineItem): OutlineNodeMeta {
    if (!item.children?.length) {
      const baseStatus = getLeafStatus(item, sections);
      const status: TreeStatus = planning && baseStatus === 'idle' ? 'planning' : baseStatus;
      const nodeMeta: OutlineNodeMeta = { status, leafCount: 1, words: countWords(getLeafContent(item, sections)) };
      meta.set(item.id, nodeMeta);
      return nodeMeta;
    }

    const children = item.children.map(visit);
    const nodeMeta = {
      status: getParentStatus(children.map((child) => child.status)),
      leafCount: children.reduce((sum, child) => sum + child.leafCount, 0),
      words: children.reduce((sum, child) => sum + child.words, 0),
    };
    meta.set(item.id, nodeMeta);
    return nodeMeta;
  }

  items.forEach(visit);
  return meta;
}

function MermaidBlock({ code }: { code: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    const trimmedCode = String(code || '').trim();

    if (!trimmedCode) {
      setStatus('error');
      setErrorMessage('Mermaid 图代码为空');
      if (container) {
        container.innerHTML = '';
      }
      return undefined;
    }

    setStatus('loading');
    setErrorMessage('');
    if (container) {
      container.innerHTML = '';
    }

    import('mermaid')
      .then((module) => {
        const mermaid = module.default;
        mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict' });
        return mermaid.render(`mermaid-${Date.now()}-${Math.random().toString(36).slice(2)}`, trimmedCode);
      })
      .then(({ svg }) => {
        if (cancelled || !containerRef.current) {
          return;
        }
        containerRef.current.innerHTML = svg;
        setStatus('success');
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setStatus('error');
        setErrorMessage(error instanceof Error ? error.message : 'Mermaid 图渲染失败');
      });

    return () => {
      cancelled = true;
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [code]);

  return (
    <figure className={`mermaid-preview-card is-${status}`}>
      {status === 'loading' && <span>正在渲染 Mermaid 图...</span>}
      {status === 'error' && (
        <div className="mermaid-preview-error">
          <strong>Mermaid 图渲染失败</strong>
          <small>{errorMessage}</small>
          <pre>{code}</pre>
        </div>
      )}
      <div ref={containerRef} className="mermaid-preview-canvas" aria-hidden={status !== 'success'} />
    </figure>
  );
}

const MarkdownContent = memo(function MarkdownContent({ content, onPreviewImage }: { content: string; onPreviewImage: (src: string, alt: string) => void }) {
  const markdownComponents = useMemo<Components>(() => ({
    pre({ children, ...props }) {
      const child = Children.count(children) === 1 ? Children.only(children) : null;
      if (isValidElement(child)) {
        const childProps = child.props as { className?: string; children?: ReactNode };
        const className = childProps.className || '';
        if (/\blanguage-mermaid\b/i.test(className)) {
          return <MermaidBlock code={String(childProps.children || '').replace(/\n$/, '')} />;
        }
      }

      return <pre {...props}>{children}</pre>;
    },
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
  hasOriginalPlan,
  projectId,
  workflowKind = 'technical-plan',
  originalPlanMarkdown = '',
  techRequirements,
  originalPlanMapping,
  onSuggestOriginalMapping,
  scoringCoverage,
  onCheckScoringCoverage,
  onExportScoringResponse,
  onFillEmptyChapters,
  outlineData,
  task,
  contentGenerationOptions,
  sections,
  onDraftDirtyChange,
  onSelectedItemChange,
  onContentGenerationOptionsChange,
  onContentSaved,
}: ContentEditPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const isExpansionWorkflow = Boolean(hasOriginalPlan);
  const leaves = useMemo(() => outlineData?.outline ? collectLeafItems(outlineData.outline) : [], [outlineData]);
  const [selectedItemId, setSelectedItemId] = useState('');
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
  const [requirementItem, setRequirementItem] = useState<OutlineItem | null>(null);
  const [regenerateRequirement, setRegenerateRequirement] = useState('');
  const [statsCollapsed, setStatsCollapsed] = useState(false);
  const [developerMode, setDeveloperMode] = useState(false);
  const [imageModelStatus, setImageModelStatus] = useState<ImageModelStatus>('untested');
  const [technicalDiagramAvailable, setTechnicalDiagramAvailable] = useState(false);
  const [generationDialogOpen, setGenerationDialogOpen] = useState(false);
  const [draftGenerationOptions, setDraftGenerationOptions] = useState<ContentGenerationOptions>(defaultContentGenerationOptions);
  const [pendingMinimumWordsChoice, setPendingMinimumWordsChoice] = useState<PendingMinimumWordsChoice | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; alt: string } | null>(null);
  const [wordPreview, setWordPreview] = useState<{ sectionId: string; title: string; content: string; projectName: string } | null>(null);
  const [pausePending, setPausePending] = useState(false);
  const firstLeafId = leaves[0]?.id || '';
  const selectedItem = outlineData?.outline && selectedItemId ? findItem(outlineData.outline, selectedItemId) : null;
  const selectedIsLeaf = Boolean(selectedItem && !selectedItem.children?.length);
  const selectedContent = selectedItem && selectedIsLeaf ? getLeafContent(selectedItem, sections) : '';
  const running = task?.status === 'running';
  const pausing = task?.status === 'pausing' || pausePending;
  const paused = task?.status === 'paused';
  const taskFailed = task?.status === 'error';
  const taskInFlight = running || pausing;
  const phaseVisible = taskInFlight || paused || taskFailed;
  const taskBlocksGeneration = taskInFlight || paused;
  const generationStrategyLocked = paused;
  const contentStats = task?.stats?.content;
  const planning = phaseVisible && contentStats?.phase === 'planning';
  const outlineExpanding = phaseVisible && contentStats?.phase === 'outline-expanding';
  const expanding = phaseVisible && contentStats?.phase === 'expanding';
  const auditing = phaseVisible && contentStats?.phase === 'auditing';
  const illustrating = phaseVisible && contentStats?.phase === 'illustrating';
  const layoutChecking = phaseVisible && contentStats?.phase === 'layout-checking';
  const outlineMeta = useMemo(() => outlineData?.outline ? buildOutlineMeta(outlineData.outline, sections, planning) : new Map<string, OutlineNodeMeta>(), [outlineData, planning, sections]);
  const contentSummary = useMemo(() => leaves.reduce((summary, item) => {
    const status = getLeafStatus(item, sections);
    return {
      completedCount: summary.completedCount + (status === 'success' ? 1 : 0),
      failedCount: summary.failedCount + (status === 'error' ? 1 : 0),
      totalWords: summary.totalWords + (outlineMeta.get(item.id)?.words || 0),
    };
  }, { completedCount: 0, failedCount: 0, totalWords: 0 }), [leaves, outlineMeta, sections]);
  const { completedCount, failedCount, totalWords } = contentSummary;
  const progress = leaves.length ? Math.round((completedCount / leaves.length) * 100) : 0;
  const planningTotal = contentStats?.planning_total || leaves.length;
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
  const minimumWordsUnmet = minimumWords > 0 && currentWords < minimumWords;
  const canRetryMinimumWords = taskFailed && contentGenerationOptions?.wordCountRepair === true && minimumWordsUnmet && completedCount === leaves.length;
  const canFinishGeneration = taskFailed && completedCount === leaves.length && leaves.length > 0 && !canRetryMinimumWords;
  const latestTaskLog = task?.logs?.[task.logs.length - 1] || '';
  const taskErrorMessage = task?.error || latestTaskLog || '正文生成任务失败';
  const wordExpansionProgress = minimumWords ? Math.min(100, Math.round((currentWords / minimumWords) * 100)) : 0;
  const maximumRepairing = expanding && contentStats?.word_repair_mode === 'maximum';
  const wordRepairProgress = contentStats?.word_repair_total
    ? Math.min(100, Math.round(((contentStats.word_repair_completed || 0) / contentStats.word_repair_total) * 100))
    : 0;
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
  const displayProgress = planning ? planningProgress : outlineExpanding ? outlineExpansionProgress : expanding ? maximumRepairing ? wordRepairProgress : wordExpansionProgress : auditing ? auditProgress : illustrating ? illustrationProgress : progress;
  const displayProgressLabel = planning ? '编排统计' : outlineExpanding ? '补目录' : expanding ? maximumRepairing ? '精简进度' : '扩写进度' : auditing ? '一致性审计' : illustrating ? '配图统计' : '生成统计';
  const displayProgressCount = planning
    ? `${planningCompleted}/${planningTotal}`
    : outlineExpanding
      ? `${outlineExpansionStepCompleted}/${outlineExpansionStepTotal}`
      : expanding
        ? maximumRepairing ? `${contentStats?.word_repair_completed || 0}/${contentStats?.word_repair_total || 0}` : `${wordExpansionProgress}%`
        : auditing
          ? auditFixTotal ? `${auditFixCompleted}/${auditFixTotal}` : `${auditGroupCompleted}/${auditGroupTotal}`
          : illustrating
            ? `${illustrationCompleted}/${illustrationTotal}`
            : `${completedCount}/${leaves.length}`;
  const progressPhaseLabel = planning ? '正文编排' : outlineExpanding ? '正文补目录' : expanding ? '字数修复' : auditing ? '全文一致性审计' : illustrating ? '正文配图' : layoutChecking ? '格式自检' : '正文生成';
  const progressTrackClass = `content-generation-progress-track${planning ? ' is-planning' : ''}${outlineExpanding ? ' is-outline-expanding' : ''}${auditing ? ' is-auditing' : ''}${illustrating ? ' is-illustrating' : ''}${taskInFlight && (planning || outlineExpanding || expanding || auditing || illustrating || layoutChecking) ? ' is-active' : ''}`;
  const progressDescription = taskFailed
    ? contentGenerationOptions?.wordCountRepair === true && minimumWordsUnmet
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
              : `正在审计全文一致性，已完成 ${auditGroupCompleted}/${auditGroupTotal} 组${auditConflictTotal ? `，发现 ${auditConflictTotal} 个冲突小节` : ''}。`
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
  const selectedStatus = selectedItem ? outlineMeta.get(selectedItem.id)?.status || 'idle' : 'idle';
  const selectedWaitingInQueue = taskInFlight && selectedIsLeaf && selectedStatus === 'idle' && !selectedContent.trim();
  const generationButtonLabel = pausing
    ? '正在暂停中...'
    : running
      ? '暂停'
      : paused
        ? '继续'
        : canRetryMinimumWords
          ? '继续补足字数'
          : canFinishGeneration
            ? '继续配图和收尾'
            : completedCount === leaves.length && leaves.length
              ? '重新生成正文'
              : completedCount > 0
                ? '继续生成正文'
                : '生成正文';
  const editing = Boolean(selectedItem && selectedIsLeaf && editingItemId === selectedItem.id);
  const contentDirty = editing && draftContent !== selectedContent;
  useEffect(() => { onDraftDirtyChange?.(contentDirty); }, [contentDirty, onDraftDirtyChange]);
  useEffect(() => () => onDraftDirtyChange?.(false), [onDraftDirtyChange]);
  const imageStats = task?.stats?.images;
  const aiImageStats = normalizeImageStats(imageStats?.ai);
  const mermaidImageStats = normalizeImageStats(imageStats?.mermaid);
  const htmlImageStats = normalizeImageStats(imageStats?.html);
  const technicalDiagramStats = normalizeImageStats(imageStats?.diagram);
  const imageModelAvailable = imageModelStatus === 'available';
  const technicalDiagramStatusLabel = technicalDiagramAvailable ? '已启用' : '未启用';

  const handlePreviewImage = useCallback((src: string, alt: string) => setPreviewImage({ src, alt }), []);
  const selectItem = useCallback((itemId: string) => {
    setSelectedItemId(itemId);
    onSelectedItemChange?.(itemId);
  }, [onSelectedItemChange]);

  useEffect(() => {
    if (!outlineData?.outline?.length) {
      selectItem('');
      return;
    }

    if (!selectedItemId || !findItem(outlineData.outline, selectedItemId)) {
      selectItem(firstLeafId || outlineData.outline[0].id);
    }
  }, [firstLeafId, outlineData, selectItem, selectedItemId]);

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
      setDraftGenerationOptions(normalizeGenerationOptions(contentGenerationOptions, available, leaves.length, isExpansionWorkflow, nextTechnicalDiagramAvailable));
      setGenerationDialogOpen(true);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取生成配置失败', 'error');
    }
  };

  const saveDraftGenerationOptions = async (showSuccess: boolean, imageAvailable = imageModelAvailable, diagramAvailable = technicalDiagramAvailable) => {
    const normalizedDraftOptions = normalizeGenerationOptions(draftGenerationOptions, imageAvailable, leaves.length, isExpansionWorkflow, diagramAvailable);
    if (normalizedDraftOptions.maximumWords && normalizedDraftOptions.minimumWords > normalizedDraftOptions.maximumWords) {
      throw new Error('全文参考上限不能低于最低字数');
    }
    const currentOptions = contentGenerationOptions
      ? { ...defaultContentGenerationOptions, ...contentGenerationOptions }
      : normalizeGenerationOptions(undefined, imageAvailable, leaves.length, isExpansionWorkflow, diagramAvailable);
    const nextOptions = paused
      ? { ...currentOptions, contentConcurrency: normalizedDraftOptions.contentConcurrency }
      : normalizedDraftOptions;
    await onContentGenerationOptionsChange(nextOptions);
    setDraftGenerationOptions(normalizeGenerationOptions(nextOptions, imageAvailable, leaves.length, isExpansionWorkflow, diagramAvailable));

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

  const shouldAskMinimumWordsChoice = (options: ContentGenerationOptions) => leaves.length > 0
    && completedCount === leaves.length
    && !canRetryMinimumWords
    && options.wordCountRepair === true
    && options.minimumWords > 0
    && totalWords < options.minimumWords;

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
      await window.yibiao?.tasks.startContentGeneration({ workflowKind, projectId, resume: true });
      showToast('已继续正文生成任务', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '继续正文生成失败', 'error');
    }
  };

  const handleGenerationButtonClick = async () => {
    if (running) {
      await pauseGeneration();
      return;
    }
    if (paused) {
      await resumeGeneration();
      return;
    }
    if (completedCount === leaves.length && leaves.length && !canRetryMinimumWords && !canFinishGeneration) {
      const confirmed = await confirm({ title: '重新生成正文', description: '将清空已生成的全文正文、章节状态和任务进度，并按已保存的生成设置从头生成。是否继续？', danger: true });
      if (!confirmed) return;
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

    await window.yibiao?.tasks.startContentGeneration({
      workflowKind,
      projectId,
      regenerate,
      generationOptions: {
        ...savedGenerationOptions,
        useAiImages: nextImageModelAvailable && savedGenerationOptions.useAiImages,
        useTechnicalDiagrams: nextTechnicalDiagramAvailable && savedGenerationOptions.useTechnicalDiagrams,
        enableOriginalPlanCoverageAudit: isExpansionWorkflow && savedGenerationOptions.enableOriginalPlanCoverageAudit,
      },
    });
    setGenerationDialogOpen(false);
    setPendingMinimumWordsChoice(null);
    showToast(contentGenerationAction === 'retry_minimum_words' ? '正文补足字数任务已在后台启动' : regenerate ? '正文重新生成任务已在后台启动' : '正文生成任务已在后台启动', 'success');
  };

  const startGeneration = async (useSavedSettings = false) => {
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
        ? normalizeGenerationOptions(contentGenerationOptions, nextImageModelAvailable, leaves.length, isExpansionWorkflow, nextTechnicalDiagramAvailable)
        : await saveDraftGenerationOptions(false, nextImageModelAvailable, nextTechnicalDiagramAvailable);
      if (shouldAskMinimumWordsChoice(savedGenerationOptions)) {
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

      const regenerate = leaves.length > 0 && completedCount === leaves.length && !canRetryMinimumWords && !canFinishGeneration;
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

  const startSectionRegeneration = async () => {
    if (!outlineData?.outline?.length || !requirementItem) {
      return;
    }

    try {
      const config = await window.yibiao?.config.load();
      const nextImageModelStatus = config?.image_model?.status || 'untested';
      const nextImageModelAvailable = nextImageModelStatus === 'available';
      const nextTechnicalDiagramAvailable = Boolean(config?.skill_settings?.skills?.['technical-diagram']?.enabled);
      const savedGenerationOptions = normalizeGenerationOptions(contentGenerationOptions, nextImageModelAvailable, leaves.length, isExpansionWorkflow, nextTechnicalDiagramAvailable);
      setImageModelStatus(nextImageModelStatus);
      setTechnicalDiagramAvailable(nextTechnicalDiagramAvailable);
      await window.yibiao?.tasks.startContentGeneration({
        workflowKind,
        projectId,
        regenerate: true,
        targetItemId: requirementItem.id,
        requirement: regenerateRequirement,
        generationOptions: {
          ...savedGenerationOptions,
          useAiImages: nextImageModelAvailable && savedGenerationOptions.useAiImages,
          useTechnicalDiagrams: nextTechnicalDiagramAvailable && savedGenerationOptions.useTechnicalDiagrams,
          enableOriginalPlanCoverageAudit: isExpansionWorkflow && savedGenerationOptions.enableOriginalPlanCoverageAudit,
        },
      });
      selectItem(requirementItem.id);
      setRequirementItem(null);
      setRegenerateRequirement('');
      showToast('小节重新生成任务已在后台启动', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动小节重新生成失败', 'error');
    }
  };

  const startEditingContent = () => {
    if (!selectedItem || !selectedIsLeaf) {
      showToast('请选择一个叶子小节后再编辑正文', 'info');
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

  const suggestedOriginalSection = selectedItem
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

  const cancelEditingContent = () => {
    setEditingItemId(null);
    setIsPreviewing(false);
    setDraftContent('');
  };

  const saveEditingContent = async () => {
    if (!selectedItem || !selectedIsLeaf || !outlineData?.outline?.length) {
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
    const meta = outlineMeta.get(item.id);
    const status = meta?.status || 'idle';
    const isLeaf = !item.children?.length;
    const leafCount = meta?.leafCount || 0;
    const words = meta?.words || 0;

    return (
      <div className="content-outline-node" key={item.id} style={{ '--content-level': level } as CSSProperties}>
        <button
          type="button"
          className={`content-outline-item is-${status}${selectedItemId === item.id ? ' is-active' : ''}`}
          onClick={() => selectItem(item.id)}
        >
          <span className="content-outline-dot" aria-hidden="true" />
          <span className="content-outline-text">
            <strong title={item.id}>{displayOutlineTitle(item)}</strong>
            <small>{isLeaf ? `${statusLabels[status]} · ${words} 字` : `${statusLabels[status]} · ${leafCount} 个小节 · ${words} 字`}</small>
          </span>
          {isLeaf && (status === 'success' || status === 'error') ? (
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
                        setRequirementItem(item);
                        setRegenerateRequirement('');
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
            <em>{statusLabels[status]}</em>
          )}
        </button>
        {item.children?.length ? renderTree(item.children, level + 1) : null}
      </div>
    );
  });

  const [reviewDialog, setReviewDialog] = useState<'restore' | 'scoring' | null>(null);
  const [coverageReport, setCoverageReport] = useState<{ status: string; content: string; outline: OutlineData | null; requirements: string; raw: string } | null>(null);
  const [coverageReportError, setCoverageReportError] = useState('');
  useEffect(() => {
    let active = true;
    setCoverageReportError('');
    if (scoringCoverage?.status !== 'success') { setCoverageReport(null); return; }
    void window.yibiao?.export.getScoringCoverageReport({ workflowKind, projectId }).then((report) => {
      if (active) setCoverageReport({ ...report, outline: outlineData, requirements: techRequirements, raw: scoringCoverage.content });
    }).catch(() => { if (active) setCoverageReportError('无法核对评分报告版本，请重新打开清单后重试'); });
    return () => { active = false; };
  }, [scoringCoverage?.status, scoringCoverage?.content, outlineData, techRequirements, workflowKind, projectId, reviewDialog]);
  const [restoring, setRestoring] = useState(false);
  const [restoreSources, setRestoreSources] = useState<Record<string, number[]>>({});
  const [restoreEdits, setRestoreEdits] = useState<Record<string, string>>({});
  const mappingSuggestions = useMemo(() => {
    if (originalPlanMapping?.status !== 'success') return null;
    try {
      const result = JSON.parse(originalPlanMapping.content) as { fingerprint: string; suggestions: Array<{ nodeId: string; index: number; quote: string; reason: string }> };
      if (result.fingerprint !== mappingFingerprint(originalPlanMarkdown, leaves) || !Array.isArray(result.suggestions)) return null;
      return result.suggestions.filter((entry) => originalSections[entry.index]?.content.includes(entry.quote));
    } catch { return null; }
  }, [originalPlanMapping, originalPlanMarkdown, leaves, originalSections]);
  const restoreRows = useMemo(() => {
    if (!originalSections.length) return [];
    const matches = leaves.map((item) => ({ item, index: findOriginalPlanSection(originalSections, item.title) }));
    const usage = new Map<number, number>();
    for (const { index } of matches) usage.set(index, (usage.get(index) ?? 0) + 1);
    return matches.map(({ item, index }) => ({
      item,
      indices: restoreSources[item.id] ?? (index >= 0 && usage.get(index) === 1 ? [index] : []),
      filled: Boolean(item.content?.trim()),
    }));
  }, [leaves, originalSections, restoreSources]);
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
  const scoringRows = useMemo(() => buildScoringResponse(techRequirements, outlineData?.outline ?? []), [techRequirements, outlineData]);
  const restoreDisabled = taskInFlight || paused || editing || restoring;
  const reviewActions = (
    <>
      {restoreRows.length > 0 && <button type="button" className="secondary-action" disabled={restoreDisabled}
        onClick={() => { setRestoreSources({}); setRestoreEdits({}); setReviewDialog('restore'); }}>批量回填预览</button>}
      {techRequirements.trim() && <button type="button" className="secondary-action"
        onClick={() => setReviewDialog('scoring')}>评分应答清单</button>}
    </>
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
      <Dialog.Root open={reviewDialog !== null} onOpenChange={(open) => { if (!open && !restoring) setReviewDialog(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="content-generation-config-card">
            <div className="content-regenerate-card-head">
              <Dialog.Title>{reviewDialog === 'restore' ? '批量回填预览' : '评分应答清单'}</Dialog.Title>
              <Dialog.Description>{reviewDialog === 'restore'
                ? '默认匹配唯一同名章节。改名章节可手动选择来源；合并可选多个来源，拆分可重复选择来源并裁剪内容。仅回填空白小节。'
                : '按评分项名称查找候选章节。请逐项核对正文和评分规则。'}</Dialog.Description>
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
              {reviewDialog === 'scoring' && <section>
                <button type="button" className="secondary-action" disabled={taskInFlight || editing || scoringCoverage?.status === 'running'}
                  onClick={() => void onCheckScoringCoverage().catch((error) => showToast(error instanceof Error ? error.message : '启动检查失败', 'error'))}>
                  {scoringCoverage?.status === 'running' ? '正在检查正文证据…' : '检查正文语义覆盖'}
                </button>
                <p>检查已保存正文，按评分含义查找证据。修改正文后请重新检查。</p>
                {scoringCoverage?.error && <p role="alert">{scoringCoverage.error}</p>}
                {coverageReportError && <p role="alert">{coverageReportError}</p>}
                {scoringCoverage?.status === 'success' && coverageReport?.outline === outlineData && coverageReport.requirements === techRequirements && coverageReport.raw === scoringCoverage.content && (
                  coverageReport.status === 'current'
                    ? <MarkdownRenderer allowRawHtml={false}>{coverageReport.content}</MarkdownRenderer>
                    : <p role="status">正文、目录或评分要求已变化，历史报告已停用，请重新检查。</p>
                )}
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
              ) : scoringRows.length ? (
                <ul>{scoringRows.map(({ title, details, candidates }, index) => <li key={index}>
                  <strong>{title}</strong>
                  <MarkdownRenderer allowRawHtml={false}>{details}</MarkdownRenderer>
                  {candidates.length ? <p>候选章节：{candidates.map(displayOutlineTitle).join('、')}</p> : <p>未找到同名候选章节，待人工核对覆盖情况。</p>}
                  {candidates.map((chapter) => <button key={chapter.id} type="button" className="secondary-action"
                    onClick={() => { setReviewDialog(null); void requestSelectItem(chapter.id); }}>{displayOutlineTitle(chapter)}</button>)}
                </li>)}</ul>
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
                    : completedCount === leaves.length && leaves.length
                      ? '重新生成会先清空全文正文、章节状态和任务进度，再从头生成。'
                      : '配置正文生成方式；最低字数为 0 时按模型默认长度生成。'}
              </Dialog.Description>
            </div>
            <div className="content-generation-config-list">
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
                  <small>低于最低字数时会自动补充目录或扩写正文。</small>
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
                <span><strong>每节参考字数</strong><small>0 表示按全文目标和目录数量分配。</small></span>
                <BufferedNumberInput type="number" min="0" step="100" value={draftGenerationOptions.sectionWords || 0} disabled={generationStrategyLocked} onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, sectionWords: Math.max(0, Math.round(Number(event.target.value) || 0)) }))} />
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>全文一致性审计</strong>
                  <small>正文扩写完成后，先检查并修复与全局事实冲突的内容，再进入配图。</small>
                </span>
                <Switch.Root
                  className="content-generation-switch"
                  checked={draftGenerationOptions.enableConsistencyAudit}
                  disabled={generationStrategyLocked}
                  onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, enableConsistencyAudit: checked }))}
                  aria-label="是否启用全文一致性审计"
                >
                  <Switch.Thumb className="content-generation-switch-thumb" />
                </Switch.Root>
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
              <label className="content-generation-config-row">
                <span><strong>每小节至少配一张图</strong><small>关闭后由模型判断；开启时需启用 Mermaid、技术图谱或 AI 生图。</small></span>
                <Switch.Root className="content-generation-switch" checked={Boolean(draftGenerationOptions.illustrateEverySection)} disabled={generationStrategyLocked} onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, illustrateEverySection: checked }))} aria-label="每小节至少配一张图"><Switch.Thumb className="content-generation-switch-thumb" /></Switch.Root>
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>使用 AI 生图</strong>
                  <small>当前生图模型状态：{imageModelStatusLabels[imageModelStatus]}{!imageModelAvailable ? '，请到设置页面配置生图模型' : ''}</small>
                </span>
                <div className="content-generation-config-control">
                  <em className={`content-image-status is-${imageModelStatus}`}>{imageModelStatusLabels[imageModelStatus]}</em>
                  <Switch.Root
                    className="content-generation-switch"
                    checked={draftGenerationOptions.useAiImages && imageModelAvailable}
                    disabled={generationStrategyLocked || !imageModelAvailable}
                    onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, useAiImages: checked }))}
                    aria-label="是否使用 AI 生图"
                  >
                    <Switch.Thumb className="content-generation-switch-thumb" />
                  </Switch.Root>
                </div>
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>全文图片最大数量</strong>
                  <small>AI 生图会在整体决策后择优分布，不再按先后顺序抢占名额。</small>
                </span>
                <BufferedNumberInput
                  type="number"
                  min="0"
                  max={Math.max(1, leaves.length)}
                  value={draftGenerationOptions.maxAiImages}
                  disabled={generationStrategyLocked || !draftGenerationOptions.useAiImages || !imageModelAvailable}
                  onChange={(event) => setDraftGenerationOptions((prev) => ({
                    ...prev,
                    maxAiImages: Math.max(0, Math.min(Number(event.target.value) || 0, Math.max(1, leaves.length))),
                  }))}
                />
              </label>
              <label className="content-generation-config-row">
                <span><strong>AI 配图风格</strong><small>自动选择会按小节内容匹配画面；指定风格会应用于本轮所有 AI 配图。</small></span>
                <select value={draftGenerationOptions.aiImageStyle || 'auto'} disabled={generationStrategyLocked || !draftGenerationOptions.useAiImages || !imageModelAvailable} onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, aiImageStyle: event.target.value as ContentGenerationOptions['aiImageStyle'] }))}>
                  <option value="auto">自动选择</option>
                  <option value="engineering_diagram">工程示意图</option>
                  <option value="realistic_photo">写实摄影</option>
                  <option value="product_shot">设备特写</option>
                  <option value="architectural_render">建筑场地效果图</option>
                  <option value="3d_render">三维模型</option>
                  <option value="isometric_illustration">轴测插画</option>
                  <option value="cutaway_illustration">剖视插画</option>
                  <option value="exploded_view">爆炸分解图</option>
                  <option value="line_drawing">技术线稿</option>
                  <option value="flat_illustration">扁平插画</option>
                </select>
              </label>
              <label className="content-generation-config-row">
                <span><strong>生成 HTML 配图</strong><small>应用于本次全文配图；适合甘特图、WBS、拓扑图和组织架构图。</small></span>
                <Switch.Root className="content-generation-switch" checked={Boolean(draftGenerationOptions.useHtmlImages)} disabled={generationStrategyLocked} onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, useHtmlImages: checked }))} aria-label="是否生成 HTML 图片"><Switch.Thumb className="content-generation-switch-thumb" /></Switch.Root>
              </label>
              {draftGenerationOptions.useHtmlImages && <label className="content-generation-config-row"><span><strong>全文 HTML 配图上限</strong><small>从适合的小节中选择，不代表每节都配一张。</small></span><BufferedNumberInput type="number" min="0" max="30" value={draftGenerationOptions.maxHtmlImages ?? 10} disabled={generationStrategyLocked} onChange={(event) => setDraftGenerationOptions((prev) => ({ ...prev, maxHtmlImages: Math.max(0, Math.min(30, Math.round(Number(event.target.value) || 0))) }))} /></label>}
              <label className="content-generation-config-row">
                <span>
                  <strong>生成技术图谱</strong>
                  <small>{technicalDiagramAvailable ? '适合架构、拓扑、数据流、复杂流程和模块关系图；与 AI 生图、Mermaid 择优。' : '请先到 设置 > 技能管理 启用 technical-diagram。'}</small>
                </span>
                <div className="content-generation-config-control">
                  <em className={`content-image-status ${technicalDiagramAvailable ? 'is-available' : 'is-unavailable'}`}>{technicalDiagramStatusLabel}</em>
                  <Switch.Root
                    className="content-generation-switch"
                    checked={draftGenerationOptions.useTechnicalDiagrams && technicalDiagramAvailable}
                    disabled={generationStrategyLocked || !technicalDiagramAvailable}
                    onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, useTechnicalDiagrams: checked }))}
                    aria-label="是否生成技术图谱"
                  >
                    <Switch.Thumb className="content-generation-switch-thumb" />
                  </Switch.Root>
                </div>
              </label>
              <label className="content-generation-config-row">
                <span>
                  <strong>生成 Mermaid 图片</strong>
                  <small>适合简单流程、层级、时间线或关系图；预览在前端渲染，与 AI 生图、技术图谱择优。</small>
                </span>
                <Switch.Root
                  className="content-generation-switch"
                  checked={draftGenerationOptions.useMermaidImages}
                  disabled={generationStrategyLocked}
                  onCheckedChange={(checked) => setDraftGenerationOptions((prev) => ({ ...prev, useMermaidImages: checked }))}
                  aria-label="是否生成 Mermaid 图片"
                >
                  <Switch.Thumb className="content-generation-switch-thumb" />
                </Switch.Root>
              </label>
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="secondary-action" onClick={saveGenerationOptions} disabled={taskInFlight}>
                {paused ? '保存并发速度' : '保存配置'}
              </button>
              {!paused && <button type="button" className="primary-action" onClick={() => void startGeneration()} disabled={taskBlocksGeneration}>{canRetryMinimumWords ? '继续补足字数' : canFinishGeneration ? '继续配图和收尾' : '开始生成'}</button>}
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
                当前约 {pendingMinimumWordsChoice?.currentWords ?? totalWords} 字，新的最低字数为 {pendingMinimumWordsChoice?.minimumWords ?? 0} 字。可以保留现有正文继续补齐，也可以清空后重新生成。
              </Dialog.Description>
            </div>
            <div className="content-generation-config-note">
              选择“继续补齐字数”会保留已生成正文，仅执行补目录和正文扩写；选择“清空重新生成”会覆盖当前全部正文。
            </div>
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="secondary-action" onClick={regenerateAfterMinimumWordsChoice} disabled={taskBlocksGeneration}>清空重新生成</button>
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
          <Dialog.Content className="content-regenerate-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">重新生成</span>
              <Dialog.Title>{requirementItem?.id} {requirementItem?.title}</Dialog.Title>
              <Dialog.Description>输入本次重新生成的具体要求，AI 会只覆盖当前小节正文。</Dialog.Description>
            </div>
            <textarea
              value={regenerateRequirement}
              onChange={(event) => setRegenerateRequirement(event.target.value)}
              placeholder="例如：强化实施步骤，减少背景描述，突出设备配置与运维响应。"
            />
            <div className="content-regenerate-actions">
              <Dialog.Close className="secondary-action" type="button">取消</Dialog.Close>
              <button type="button" className="primary-action" onClick={startSectionRegeneration} disabled={taskBlocksGeneration}>开始重新生成</button>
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
      <Dialog.Root open={Boolean(wordPreview)} onOpenChange={(open) => !open && setWordPreview(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="content-word-overlay" />
          <Dialog.Content className="content-word-dialog" aria-describedby="content-word-preview-description">
            <div className="content-word-dialog-head">
              <div><Dialog.Title>{wordPreview?.title || 'Word 预览'}</Dialog.Title><Dialog.Description id="content-word-preview-description">从本地生成的 Word 提取正文进行阅读预览；分页和模板样式以实际导出文件为准。</Dialog.Description></div>
              <Dialog.Close type="button" className="secondary-action">关闭</Dialog.Close>
            </div>
            {wordPreview && <Suspense fallback={<div className="content-word-status">正在加载预览组件…</div>}><ContentWordPreview {...wordPreview} /></Suspense>}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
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
  if (getStoredUiAppearance() === 'modern') {
    return (
      <EnterpriseUiProvider><div ref={studioRef} className={`plan-step-body modern-content-page${focused ? ' is-focused' : ''}`}>
        <header className="modern-content-top">
          <div>
            <h2>正文工作台</h2>

          </div>
          <div className="modern-content-top-actions">
            {reviewActions}
            <button type="button" className="modern-content-quiet" aria-pressed={focused} onClick={() => setFocused((value) => !value)}>{focused ? '退出专注' : '专注阅读'}</button>
            <button type="button" className="modern-content-quiet" onClick={openGenerationDialog} disabled={taskInFlight || !leaves.length}>生成配置</button>
            <button type="button" className="modern-content-primary" onClick={() => void handleGenerationButtonClick()} disabled={pausing || !leaves.length || editing} title={editing ? '请先保存或取消当前编辑' : undefined}>{generationButtonLabel}</button>
          </div>
        </header>

        {outlineData?.outline?.length ? (
          <>
            <section className="modern-content-overview" aria-label="正文生成概况">
              <div><span>已生成小节</span><strong>{completedCount.toLocaleString('zh-CN')}<small> / {leaves.length.toLocaleString('zh-CN')}</small></strong></div>
              <div><span>当前字数</span><strong>{totalWords.toLocaleString('zh-CN')}</strong></div>
              <div><span>生成状态</span><strong className={`is-${taskFailed ? 'error' : taskInFlight ? 'running' : paused ? 'partial' : 'idle'}`}>{taskFailed ? '任务失败' : taskInFlight ? '进行中' : paused ? '已暂停' : completedCount === leaves.length && leaves.length > 0 ? '已完成' : completedCount ? '部分完成' : '待开始'}</strong></div>
              {phaseVisible && <div className="modern-content-stage-progress"><TaskProgressSummary label={progressPhaseLabel} detail={progressPhaseLabel === '正文生成' ? undefined : displayProgressCount} percent={displayProgress} showInterruptedProgress status={taskFailed ? 'exception' : taskInFlight ? 'active' : 'normal'} /></div>}
            </section>
            <Splitter className="modern-content-workspace" orientation={compactStudio ? 'vertical' : 'horizontal'}>
              <Splitter.Panel defaultSize={compactStudio ? 220 : 320} min={compactStudio ? 120 : 280} max="45%">
                <ContentChapterNavigator outline={outlineData.outline} selectedId={selectedItemId} statusForItem={(id) => outlineMeta.get(id)?.status || 'idle'} statusLabels={statusLabels} onSelect={(id) => void requestSelectItem(id)} running={taskInFlight} progressLabel={`${progressPhaseLabel} · ${displayProgressCount}`} />
              </Splitter.Panel>
              <Splitter.Panel min={compactStudio ? 200 : 340}>

              <main className="modern-content-editor">
                <header className="modern-content-editor-heading">
                  <div><span>{selectedItem?.id || '选择章节'}</span><h3>{selectedItem ? displayOutlineTitle(selectedItem) : '请选择一个小节'}</h3><p>{selectedItem?.description || '从左侧目录选择章节，查看正文内容与生成状态。'}</p></div>
                  {selectedItem && <span className={`modern-content-status is-${selectedWaitingInQueue ? 'queued' : selectedStatus}`}>{selectedWaitingInQueue ? '排队中' : statusLabels[selectedStatus]}</span>}
                </header>
                  {selectedItem && selectedIsLeaf && <div className="modern-content-editor-actions">
                    {editing ? <><button type="button" className="modern-content-primary" disabled={savingContent || !contentDirty} onClick={saveEditingContent}>{savingContent ? '保存中…' : '保存修改'}</button><button type="button" onClick={togglePreview}>{isPreviewing ? '返回编辑' : '预览修改'}</button><button type="button" disabled={savingContent} onClick={() => void (async () => { if (!contentDirty || await confirm({ title: '放弃正文修改？', description: '本次修改不会保存。', confirmLabel: '放弃修改' })) cancelEditingContent(); })()}>取消编辑</button></> : <>
                      <button type="button" className="modern-content-primary" onClick={startEditingContent} disabled={taskInFlight}>编辑正文</button>
                      {!!selectedContent.trim() && <button type="button" onClick={() => setWordPreview({ sectionId: selectedItem.id, title: selectedItem.title, content: selectedContent, projectName: outlineData.project_name || '技术方案' })}>Word 预览</button>}
                      <button type="button" disabled={taskBlocksGeneration} onClick={() => { setRequirementItem(selectedItem); setRegenerateRequirement(''); }}>重新生成此小节</button>
                    </>}
<button type="button" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((value) => !value)}>{detailsOpen ? '收起详情' : '章节详情'}</button>
                  </div>}
                {editing && <p className="modern-content-draft-state" role="status">{savingContent ? '正在保存…' : contentDirty ? '有未保存的正文修改' : '编辑模式 · 尚无修改'}</p>}
                {editing && renderOriginalSectionPicker()}
                {detailsOpen && <section className="chapter-inline-details"><strong>当前小节</strong><span>{selectedWaitingInQueue ? '排队中' : statusLabels[selectedStatus]} · {countReadableWords(editing ? draftContent : selectedContent).toLocaleString('zh-CN')} 字</span><p>{selectedItem?.description || '此小节暂无补充说明'}</p></section>}
                <div className="modern-content-editor-body">
                  {selectedItem && selectedIsLeaf && editing && !isPreviewing ? (
                    <div className="modern-content-writing">
                      <MarkdownEditor value={draftContent} onChange={setDraftContent} placeholder="输入 Markdown 正文..." onRequestImage={(insert) => { imageInsertRef.current = insert; setImagePickerOpen(true); }} />
                      {isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}
                    </div>
                  ) : selectedItem && selectedIsLeaf && editing && isPreviewing ? (
                    <div className="modern-content-reading"><div className="markdown-viewer modern-content-document">{draftContent.trim() ? <MarkdownContent content={draftContent} onPreviewImage={handlePreviewImage} /> : <p>暂无预览内容</p>}</div>{isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}</div>
                  ) : selectedItem && selectedIsLeaf && selectedContent.trim() ? (
                    <div className="modern-content-reading">
                      <div className="markdown-viewer modern-content-document"><MarkdownContent content={selectedContent} onPreviewImage={handlePreviewImage} /></div>
                      {isExpansionWorkflow && originalPlanMarkdown.trim() && <section className="modern-content-reference"><strong>原方案参考</strong><div className="markdown-viewer"><MarkdownRenderer>{originalPlanMarkdown}</MarkdownRenderer></div></section>}
                    </div>
                  ) : selectedItem && selectedIsLeaf && taskInFlight && (selectedStatus === 'running' || selectedStatus === 'planning' || selectedStatus === 'idle') ? (
                    <ContentWritingWaiting phase={selectedStatus === 'planning' ? 'planning' : selectedStatus === 'running' ? 'running' : 'queued'} progress={displayProgress} />
                  ) : <div className="modern-content-blank"><span aria-hidden="true">✦</span><strong>{selectedItem && !selectedIsLeaf ? '这里是章节分组' : selectedItem ? getLeafStatus(selectedItem, sections) === 'error' ? sections[selectedItem.id]?.error || '正文生成失败' : '正文待生成' : '从目录开始阅读'}</strong><p>{selectedItem && !selectedIsLeaf ? `此分组包含 ${selectedItem.children ? collectLeafItems(selectedItem.children).length : 0} 个小节，请选择具体小节。` : taskInFlight ? '生成完成后，内容会出现在这里。' : paused ? '任务已暂停，可以继续生成或查看已有内容。' : '选择左侧小节，开始生成或编辑正文。'}</p></div>}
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
          <p>按目录叶子小节并发生成技术方案正文，页面切换不会中断后台任务。</p>
        </div>
        <div className="content-generation-stats" aria-label="正文生成统计">
          <span><strong>{leaves.length}</strong> 个小节</span>
          <span><strong>{completedCount}</strong> 已生成</span>
          <span><strong>{totalWords}</strong> 字</span>
        </div>
        <div className="content-generation-actions">
          {reviewActions}
          <button
            type="button"
            className="outline-config-action"
            onClick={openGenerationDialog}
            disabled={taskInFlight || !leaves.length}
            aria-label="打开正文生成配置"
            title="正文生成配置"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 15.5A3.5 3.5 0 1 0 12 8a3.5 3.5 0 0 0 0 7.5Z" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.05.05a2 2 0 0 1-2.83 2.83l-.05-.05a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.04 1.56V21a2 2 0 0 1-4 0v-.08a1.7 1.7 0 0 0-1.04-1.56 1.7 1.7 0 0 0-1.87.34l-.05.05a2 2 0 0 1-2.83-2.83l.05-.05A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.04H3a2 2 0 0 1 0-4h.08A1.7 1.7 0 0 0 4.6 8.93a1.7 1.7 0 0 0-.34-1.87l-.05-.05a2 2 0 0 1 2.83-2.83l.05.05a1.7 1.7 0 0 0 1.87.34A1.7 1.7 0 0 0 10 3.01V3a2 2 0 0 1 4 0v.08a1.7 1.7 0 0 0 1.04 1.56 1.7 1.7 0 0 0 1.87-.34l.05-.05a2 2 0 0 1 2.83 2.83l-.05.05a1.7 1.7 0 0 0-.34 1.87 1.7 1.7 0 0 0 1.56 1.04H21a2 2 0 0 1 0 4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
            </svg>
          </button>
          <button type="button" className="primary-action" onClick={() => void handleGenerationButtonClick()} disabled={pausing || !leaves.length}>
            {generationButtonLabel}
          </button>
        </div>
      </section>

      {developerMode && imageStats && taskInFlight && (
        <aside className="content-dev-stats-panel" aria-label="开发者生成统计">
          <strong>配图统计</strong>
          <span>AI 生图 计划 {aiImageStats.planned} / 尝试 {aiImageStats.attempted} / 成功 {aiImageStats.success} / 失败 {aiImageStats.failed} / 跳过 {aiImageStats.skipped}</span>
          <span>技术图谱 计划 {technicalDiagramStats.planned} / 尝试 {technicalDiagramStats.attempted} / 成功 {technicalDiagramStats.success} / 失败 {technicalDiagramStats.failed} / 跳过 {technicalDiagramStats.skipped}</span>
          <span>Mermaid 计划 {mermaidImageStats.planned} / 尝试 {mermaidImageStats.attempted} / 成功 {mermaidImageStats.success} / 失败 {mermaidImageStats.failed}</span>
          <span>HTML 图 计划 {htmlImageStats.planned} / 尝试 {htmlImageStats.attempted} / 成功 {htmlImageStats.success} / 失败 {htmlImageStats.failed}</span>
        </aside>
      )}

      <section className="content-generation-workspace">
        <aside className="content-outline-panel">
          <div className="analysis-result-head">
            <strong>标书目录</strong>
            <span>{leaves.length} 个小节</span>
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

        <article className={`content-reader-panel${isExpansionWorkflow && originalPlanMarkdown.trim() ? ' has-original-reference' : ''}`}>
          <div className="content-reader-head">
            <div>
              <span className="section-kicker">正文内容</span>
              <strong title={selectedItem?.id}>{selectedItem ? displayOutlineTitle(selectedItem) : '选择小节'}</strong>
              <p>{selectedItem?.description || '选择左侧目录项查看生成正文。'}</p>
            </div>
            <div className="content-reader-actions">
              <span className={`content-status-badge is-${selectedStatus}`}>{statusLabels[selectedStatus]}</span>
              {!editing && selectedItem && selectedIsLeaf && selectedContent.trim() && (
                <button type="button" className="secondary-action" onClick={() => setWordPreview({ sectionId: selectedItem.id, title: selectedItem.title, content: selectedContent, projectName: outlineData?.project_name || '技术方案' })}>Word 预览</button>
              )}
              {editing ? (
                <>
                  <button type="button" className={isPreviewing ? 'secondary-action' : 'primary-action'} onClick={togglePreview}>
                    {isPreviewing ? '编辑' : '预览'}
                  </button>
                  <button type="button" className="primary-action" onClick={saveEditingContent}>保存</button>
                  <button type="button" className="secondary-action" onClick={cancelEditingContent}>取消</button>
                </>
              ) : (
                <button type="button" className="secondary-action" onClick={startEditingContent} disabled={!selectedItem || !selectedIsLeaf || taskInFlight}>编辑</button>
              )}
            </div>
          </div>

          {editing && renderOriginalSectionPicker()}
          {isExpansionWorkflow && originalPlanMarkdown.trim() && !(editing && !isPreviewing) && (
            <section className="content-original-reference" aria-label="原方案参考">
              <div className="content-original-reference-head">
                <span className="section-kicker">原方案参考</span>
                <strong>已有方案原文</strong>
              </div>
              <div className="markdown-viewer content-original-reference-body">
                <MarkdownRenderer>
                  {originalPlanMarkdown}
                </MarkdownRenderer>
              </div>
            </section>
          )}

          {selectedItem && selectedIsLeaf && editing && !isPreviewing ? (
            <div className={`content-editing-layout${isExpansionWorkflow && originalPlanMarkdown.trim() ? ' has-original-reference' : ''}`}>
              <MarkdownEditor
                value={draftContent}
                onChange={setDraftContent}
                placeholder="输入 Markdown 正文..."
                onRequestImage={(insert) => { imageInsertRef.current = insert; setImagePickerOpen(true); }}
              />
              {isExpansionWorkflow && originalPlanMarkdown.trim() && (
                <section className="content-original-reference" aria-label="原方案参考">
                  <div className="content-original-reference-head">
                    <span className="section-kicker">原方案参考</span>
                    <strong>已有方案原文</strong>
                  </div>
                  <div className="markdown-viewer content-original-reference-body">
                    <MarkdownRenderer>
                      {originalPlanMarkdown}
                    </MarkdownRenderer>
                  </div>
                </section>
              )}
            </div>
          ) : selectedItem && selectedIsLeaf && editing && isPreviewing ? (
            <div className="markdown-viewer content-generation-output">
              {draftContent.trim() ? (
                <MarkdownContent content={draftContent} onPreviewImage={handlePreviewImage} />
              ) : (
                <p className="content-editor-empty">暂无预览内容</p>
              )}
            </div>
          ) : selectedItem && selectedIsLeaf && selectedContent.trim() ? (
            <div className="markdown-viewer content-generation-output">
              <MarkdownContent content={selectedContent} onPreviewImage={handlePreviewImage} />
            </div>
          ) : selectedItem && selectedIsLeaf ? (
            <div className="markdown-empty-state content-generation-empty">
              <strong>{getLeafStatus(selectedItem, sections) === 'error' ? sections[selectedItem.id]?.error || '正文生成失败' : '正文待生成'}</strong>
              <p>{taskInFlight ? '如果该小节正在生成，模型返回内容后会实时显示在这里。' : paused ? '任务已暂停，可先导出当前内容或点击继续。' : '点击生成正文后，后台会按目录小节生成内容。'}</p>
            </div>
          ) : (
            <div className="markdown-empty-state content-generation-empty">
              <strong>当前是目录分组</strong>
              <p>该目录下包含 {selectedItem?.children ? collectLeafItems(selectedItem.children).length : 0} 个小节，请选择叶子小节查看具体正文。</p>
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
