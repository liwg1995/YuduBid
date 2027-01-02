import type { TaskMeterSnapshot } from './taskMeter';
import type { OutlineData, OutlineMode } from '../outline';

export type TechnicalPlanStep = 'document-analysis' | 'generation-settings' | 'bid-analysis' | 'outline-generation' | 'global-facts' | 'content-edit' | 'expand';
export type TechnicalPlanWorkflowKind = 'technical-plan' | 'existing-plan-expansion';
export type BidAnalysisMode = 'key' | 'full';
export type BidAnalysisTaskStatus = 'idle' | 'running' | 'success' | 'error';
export type BackgroundTaskType = 'bid-section-extraction' | 'bid-analysis' | 'outline-generation' | 'global-facts-generation' | 'content-generation' | 'content-revision' | 'industry-schedule' | 'consistency-review';
export type BackgroundTaskStatus = 'running' | 'pausing' | 'stopping' | 'stopped' | 'paused' | 'success' | 'error';
export type ContentGenerationSectionStatus = 'idle' | 'running' | 'success' | 'error';
export type ContentTableRequirement = 'none' | 'light' | 'moderate' | 'heavy';
export type MissingFactPolicy = 'infer' | 'placeholder' | 'generic';
export type ContentAiImageStyle = 'auto' | 'engineering_diagram' | 'realistic_photo' | 'product_shot' | 'architectural_render' | '3d_render' | 'isometric_illustration' | 'cutaway_illustration' | 'exploded_view' | 'line_drawing' | 'flat_illustration';

export interface ContentGenerationOptions {
  parentMode?: 'auto' | 'leaves' | 'all';
  parentOverrides?: Record<string, 'write' | 'skip'>;
  overviewIds?: string[];
  overviewOverrides?: Record<string, {skip?:boolean; regular?:boolean; words?:number; figure?:boolean; table?:boolean}>;
  rebuildAutoSubchapters?: boolean;
  bidGenerationScope?: 'technical' | 'complete' | 'business';
  bidderCompanyId?: string;
  bidderMaterials?: import('../../utils/bidderMaterials.mjs').BidderMaterial[];
  useSvgImages?: boolean;
  useVisioImages?: boolean;
  singleFigure?: { format:'none' } | { format:'visio'; kind:NonNullable<ContentGenerationOptions['visioMode']> }
    | { format:'svg'; kind:NonNullable<ContentGenerationOptions['svgMode']> };
  visioMode?: import('../../utils/visioCatalog.mjs').VisioType | 'auto';
  visioChapters?: Record<string,string>;
  visio?: import('../../utils/visioCatalog.mjs').VisioSettings;
  imageQuantity?: number;
  maxFiguresPerSection?: number;
  figureIndex?: boolean;
  svgMode?: import('../../utils/softwareFigures.mjs').SoftwareKind|'branch'|'exchange'|'integration'|'zones'|'hierarchy'|'matrix'|'roadmap'|'disaster'|'bars'|'trend'|'share'|'mesh'|'cluster'|'exploded'|'sequence'|'swimlane'|'rack'|'fishbone'|'funnel'|'wbs'|'mindmap'|'modules'|'pyramid'|'ring'|'cards'|'auto'|'info'|'diagram'|'iso'|'architecture'|'network'|'flow'|'gantt'|'org'|'timeline'|'cycle'|'dataflow';
  figureTheme?: import('../figure').FigureTheme;
  figureStyle?: import('../figure').FigureStyle;
  vectorAppearance?: { figureTheme: import('../figure').FigureTheme; figureStyle: import('../figure').FigureStyle };
  useAiImages: boolean;
  aiImageStyle?: ContentAiImageStyle;
  maxAiImages: number;
  useMermaidImages: boolean;
  illustrateEverySection?: boolean;
  useHtmlImages?: boolean;
  maxHtmlImages?: number;
  useTechnicalDiagrams: boolean;
  tableRequirement: ContentTableRequirement;
  minimumWords: number;
  allocation?: 'smart' | 'equal' | 'manual';
  planFirst?: boolean;
  autoSubchapters?: boolean;
  subchapterCount?: number;
  maximumWords?: number;
  sectionWords?: number;
  wordCountRepair?: boolean;
  layoutCheck?: boolean;
  contentConcurrency: number;
  enableConsistencyAudit: boolean;
  enableOriginalPlanCoverageAudit?: boolean;
  missingFactPolicy?: MissingFactPolicy;
  wordExportMode?: 'basic' | 'word-optimization' | 'custom-template';
  wordExportTemplateId?: string;
}

export interface ContentImageStats {
  planned: number;
  attempted: number;
  success: number;
  failed: number;
  skipped: number;
}

export interface BackgroundTaskState {
  task_id: string;
  type: BackgroundTaskType;
  project_id?: string;
  status: BackgroundTaskStatus;
  progress: number;
  logs: string[];
  started_at: string;
  updated_at: string;
  last_ai_request_at?: string;
  last_ai_response_at?: string;
  last_ai_retry_at?: string;
  ai_retry_count?: number;
  error?: string;
  pause_requested?: boolean;
  stop_requested?: boolean;
  stats?: {
    meter?: TaskMeterSnapshot;
    scheduleId?: string;
    lastFactFailure?: string;
    bidReview?: { mode: BidAnalysisMode; scope: string; items: BidAnalysisTasks };
    outlineReport?: {
      points: { id:string; title:string; source?:string; chapters:string[]; wrongRoot?:string; excludedRoot?:string }[];
      chapters: { title:string; target?:number; actual:number; overviewWords:number }[];
    };
    outlineQuestion?: {
      revisionItems?: {id:string; title:string; reason:string; recommended:boolean}[];
      retryBranches?: boolean;
      budget?: { minimumWords:number; maximumWords:number; sectionWords:number };
      editable?: boolean;
      allowRevise?: boolean;
      book?: import('../outline').BidBookQuestion;
      documentStage?: 'preview' | 'review';
      unmatched?: string[];
      indicators?: {id:string;title:string;standard:string}[];
      id: string;
      message: string;
      items?: { id: string; title: string; weight?: number; description?: string; source_requirement_title?: string; indicatorIds?: string[] }[];
    };
    globalFactsPolicy?: MissingFactPolicy;
    content?: {
      phase: 'planning' | 'generating' | 'outline-expanding' | 'expanding' | 'auditing' | 'illustrating' | 'layout-checking' | 'validating-images' | 'done';
      planning_total: number;
      planning_completed: number;
      retry_mode?: 'figure' | 'text';
      retry_total?: number;
      retry_completed?: number;
      retry_success?: number;
      scope?: 'full' | 'single' | 'retry' | 'expand';
      document?: { total: number; succeeded: number; failed: number; pending: number };
      generation_total: number;
      generation_completed: number;
      outline_expansion_total?: number;
      outline_expansion_completed?: number;
      outline_expansion_step_total?: number;
      outline_expansion_step_completed?: number;
      outline_expansion_round?: number;
      outline_expansion_round_total?: number;
      outline_expansion_step_label?: string;
      minimum_words?: number;
      current_words?: number;
      word_repair_mode?: 'maximum';
      word_repair_total?: number;
      word_repair_completed?: number;
      word_limit_warning?: string;
      audit_reused?: number;
      audit_submitted?: number;
      audit_extracted?: number;
      audit_cross_chapter?: number;
      audit_group_total?: number;
      audit_group_completed?: number;
      audit_conflict_total?: number;
      audit_fix_total?: number;
      audit_fix_completed?: number;
      audit_fix_failed?: number;
      illustration_total?: number;
      illustration_completed?: number;
      expansion_total?: number;
      expansion_completed?: number;
      expansion_active_item_ids?: string[];
      expansion_failed?: number;
    };
    images?: Partial<ContentImageStats> & {
      total?: ContentImageStats;
      ai?: ContentImageStats;
      svg?: ContentImageStats;
      visio?: ContentImageStats;
      mermaid?: ContentImageStats;
      html?: ContentImageStats;
      diagram?: ContentImageStats;
    };
  };
}

export interface BidAnalysisTaskState {
  id: string;
  label: string;
  status: BidAnalysisTaskStatus;
  content: string;
  error?: string;
}

export type BidAnalysisTasks = Record<string, BidAnalysisTaskState>;

export interface GlobalFactGroupState {
  id: string;
  title: string;
  content: string;
  updated_at?: string;
}

export interface ContentGenerationSectionState {
  knowledgeRefs?: { id: string; title: string; document: string }[];
  id: string;
  title: string;
  status: ContentGenerationSectionStatus;
  content: string;
  error?: string;
  updated_at?: string;
}

export type ContentGenerationSections = Record<string, ContentGenerationSectionState>;

export type ContentIllustrationType = 'ai' | 'mermaid' | 'none';

export interface ContentGenerationPlanData {
  knowledge: {
    item_ids: string[];
  };
  facts: {
    titles: string[];
  };
  table: {
    needed: boolean;
    purpose: string;
  };
  mermaid: {
    needed: boolean;
    title: string;
    code: string;
    priority: number;
    reason: string;
  };
  image: {
    needed: boolean;
    style: Exclude<ContentAiImageStyle, 'auto'> | '';
    title: string;
    prompt: string;
    priority: number;
    reason: string;
  };
}

export interface ContentGenerationPlanState {
  plan: ContentGenerationPlanData;
  illustration_type: ContentIllustrationType;
  updated_at?: string;
}

export type ContentGenerationPlans = Record<string, ContentGenerationPlanState>;

export interface ExpansionDraft {
  existingMode?: 'auto'|'append'|'skip'|'replace';
  selected: string[];
  settings: ContentGenerationOptions;
  requirement: string;
  sectionOptions: Record<string, {words:number; direction:string}>;
}
export interface ExpansionPlanRow {
  id: string;
  title: string;
  mode: string;
  summary: boolean;
  rebuild?: {titles:string[]; count:number};
  replaceBody?: boolean;
  ordinary?: {retained:number; replaceBody?:boolean; mode:string; removedFigures:number};
  proseReady: boolean;
  removedFigures?: number;
  retained: number;
  words: number;
  direction: string;
  figure: 'none' | 'auto' | 'flow' | 'svg' | 'visio';
  visioMode?: ContentGenerationOptions['visioMode'];
  figureAtLimit?: boolean;
  svgMode?: ContentGenerationOptions['svgMode'];
  table: ContentTableRequirement;
}
export interface UnavailableReferences {
  unavailableReferences: { id:string; name:string; reason:string }[];
}
export interface ExpansionConfirmation {
  signature: string;
  rows: ExpansionPlanRow[];
  fixedWords: number;
  skippedWords: number;
}
export type ExpansionAction = {action:'figure';id:string;content:string;expected:string} | { action:'draft'; draft:ExpansionDraft } | {
  action:'delete'|'merge'|'join'|'up'|'down'|'restore'|'accept'|'dismissFigures'; id:string; key?:string; includeChildren?:boolean;
};
interface ExpansionReference { document:string; title:string; start:number; end:number }
export interface ExpansionVersion {
  references?: ExpansionReference[];
  summarySourceWords?: number;
  summaryOnly?: boolean;
  sourceReplaced?: boolean;
  key:string; date:string; content:string; children:OutlineData['outline']; model?:string; direction?:string;
}
export interface ContentGenerationRuntimeState {
  expansionTaskId?: string;
  retryFiguresOnly?: boolean;
  draft?: ExpansionDraft;
  review?: {
    figureFailures?: Record<string,string[]>;
    figureFailureReasons?: Record<string,Record<string,string>>;
    failedVisioModes?: Record<string, NonNullable<ContentGenerationOptions['visioMode']>>;
    failedSvgModes?: Record<string,NonNullable<ContentGenerationOptions['svgMode']>>;
    failedSvgDirections?: Record<string,string>;
    figureDirections?: Record<string,string>;
    flowTableFailures?: Record<string,boolean>;
    owners:Record<string,string>;
    versions: Record<string, ExpansionVersion[]>;
    records:Record<string,{model?:string;direction?:string;summarySourceWords?:number;summaryOnly?:boolean;sourceReplaced?:boolean;references?:ExpansionReference[]}>;
  };
  rebuildScopes?: Record<string,{ids:string[];count:number}>;
  section_phases?: Record<string,{ childIds?:string[]; warning?:string }>;
  summaryIds?: string[];
  replaceExisting?: boolean;
  rewriteScope?: 'current'|'tree'|'keep';
  phase?: string;
  touched_item_ids?: string[];
  outline_expansion_completed?: number;
  expansion_cycle_item_ids?: string[];
  expansion_attempted_item_ids?: string[];
  expansion_cycle_start_words?: number;
  target_item_id?: string;
  regenerate_requirement?: string;
  expand_only?: boolean;
  expand_target_item_ids?: string[];
  completed_item_ids?: string[];
  requirement?: string;
  rewriteDirection?: string;
  sectionOptions?: Record<string, { words: number; direction: string }>;
  generation_options?: ContentGenerationOptions;
  format_preserving?: boolean;
  updated_at?: string;
}

export interface TechnicalPlanTenderFile {
  writing?: { id:string; title:string; lot:string; count:number; pending?:boolean };
  fileCount?: number;
  fileName: string;
  markdownPath: string;
  markdownChars: number;
  contentHash: string;
  parserLabel?: string;
  importedAt?: string;
  updatedAt: string;
}

export interface TechnicalPlanOriginalPlanFile {
  fileName: string;
  markdownPath: string;
  markdownChars: number;
  contentHash: string;
  sourcePath?: string;
  sourceExt?: string;
  parserLabel?: string;
  importedAt?: string;
  updatedAt: string;
}

export interface TechnicalPlanState {
  initialExportTemplateId?: string;
  projectId?: string;
  projectName?: string;
  workflowKind: TechnicalPlanWorkflowKind;
  step: TechnicalPlanStep;
  tenderFile: TechnicalPlanTenderFile | null;
  bidSections?: Array<{ id: string; title: string; startLine: number; endLine: number; includeRanges?: Array<{ startLine: number; endLine: number; reason?: string }>; evidence?: string[] }>;
  selectedBidSectionId?: string;
  bidSectionSource?: 'heading' | 'evidence';
  bidSectionExtractionTask?: BackgroundTaskState;
  originalPlanFile: TechnicalPlanOriginalPlanFile | null;
  projectOverview: string;
  techRequirements: string;
  responseFileRequirements: string;
  bidAnalysisMode: BidAnalysisMode;
  bidAnalysisTasks: BidAnalysisTasks;
  bidAnalysisProgress: number;
  outlineMode: OutlineMode;
  referenceKnowledgeDocumentIds: string[];
  bidAnalysisTask?: BackgroundTaskState;
  outlineGenerationTask?: BackgroundTaskState;
  globalFactsTask?: BackgroundTaskState;
  globalFacts: GlobalFactGroupState[];
  contentGenerationTask?: BackgroundTaskState;
  revisionTask?: BackgroundTaskState;
  scheduleTask?: BackgroundTaskState;
  consistencyTask?: BackgroundTaskState;
  contentGenerationOptions?: ContentGenerationOptions;
  generationSettingsSnapshot?: { bidGenerationScope?: 'technical' | 'business' | 'complete'; minimumWords: number; maximumWords?: number; sectionWords?: number; preserveReviewedText?: boolean };
  contentGenerationSections: ContentGenerationSections;
  contentGenerationPlans: ContentGenerationPlans;
  contentGenerationRuntime?: ContentGenerationRuntimeState;
  outlineData: OutlineData | null;
  technicalVolume?: TechnicalVolumeConfig;
}

export interface TechnicalVolumeConfig {
  needsReview?: boolean;
  nodeIds: string[];
  updatedAt?: string;
}

export interface TechnicalPlanProject {
  id: string;
  workflowKind: TechnicalPlanWorkflowKind;
  name: string;
  created_at: string;
  updated_at: string;
  isActive?: boolean;
}

export function technicalProjectKey(project: TechnicalPlanProject) {
  return `${project.workflowKind}:${project.id}`;
}

export interface TechnicalPlanProjectList {
  activeProjectId: string;
  projects: TechnicalPlanProject[];
}

export interface TechnicalPlanProjectPayload {
  workflowKind?: TechnicalPlanWorkflowKind;
  projectId?: string;
  project_id?: string;
}

export interface TenderDocument {
  id: string;
  version: number;
  fileName: string;
  category: string;
  scope: string;
  contentHash: string;
  sourceHash: string | null;
  markdownChars: number;
  parserLabel?: string;
  importedAt?: string;
}
export interface TenderDraft {
  token: string;
  files: TenderDocument[];
  original: TenderDocument[];
  categories: string[];
  selectedId?: string;
  removed: string[];
  primaryChanged: boolean;
  hasReview: boolean;
  usingBasis: boolean;
  /** 当前写作版本对应清单开头的文件数。后续附件须另行核对启用。 */
  basisFileCount: number;
  message?: string;
}
export type TenderEdit = { action:'begin' } | { action:'add'; token:string; id?:string; droppedFiles?:File[] }
  | { action:'replace'|'remove'|'primary'; token:string; id:string };
type TenderFileChange = TechnicalPlanProjectPayload & {
  token: string;
  attributes: Pick<TenderDocument, 'id' | 'version' | 'category' | 'scope'>[];
};
export interface TenderFilesApi {
  (payload:TechnicalPlanProjectPayload & TenderEdit):Promise<TenderDraft>;
  (payload:TechnicalPlanProjectPayload & {action:'preview'; token:string; id:string}):Promise<{markdown:string}>;
  (payload:TechnicalPlanProjectPayload & {action:'cancel'; token:string}):Promise<void>;
  (payload:TenderFileChange & {action:'removal-impact'}):Promise<{
    impact: import('./tenderRequirements').TenderRemovalImpact;
  }>;
  (payload:TenderFileChange & {action:'review-removal'; impactToken:string; confirmReview:true; scope:import('./tenderRequirements').TenderReviewScope}):Promise<
    {cancelled:true} | {impact:import('./tenderRequirements').TenderRemovalImpact}
  >;
  (payload:TechnicalPlanProjectPayload & {action:'removal-review-progress'; token:string}):Promise<{batch:number; completed:number}>;
  (payload:TechnicalPlanProjectPayload & {action:'stop-removal-review'; token:string}):Promise<void>;
  (payload:TenderFileChange & {action:'apply'; confirmPrimary:boolean; confirmReset?:boolean;
    impactToken?:string; indices?:number[]}):Promise<{state:TechnicalPlanState; markdown:string; message:string;
      checks?: import('./tenderRequirements').TenderConsistencyCheck[]}>;
}

export type PlanExpansionPreviewBlock =
  | { type: 'paragraph'; sourceProse?: boolean; parts: Array<{ type: 'text'; text: string; bold?: boolean; italic?: boolean } | { type: 'image'; src: string; alt: string; imageKey?: string }> }
  | { type: 'table'; rows: Array<{ cells: Array<{ colSpan: number; rowSpan: number; blocks: PlanExpansionPreviewBlock[] }> }> };
export interface PlanExpansionPreview {
  sections: Array<{ id: string; title: string; level: number; synthetic?: boolean; autoNumbered?:boolean }>;
  sectionId?: string;
  blocks?: PlanExpansionPreviewBlock[];
}

export type PlanExpansionChapterPosition = 'root' | 'sibling' | 'child';
export type PlanExpansionChapterInput = { title: string; prompt: string } & (
  | { id: string }
  | { position: PlanExpansionChapterPosition; anchorId?: string }
);
