import type { LayoutSummary } from './contracts/bidOutput';
import type { FactoryTaskDraft, FactoryTaskDraftData } from './factory';
import type { FactoryDraftRecord, FactoryDraftTarget, FactorySaveDraft } from './factory';
import type {
  FactoryBundleVerification, FactoryCaseTarget, FactoryCopyTemplate, FactoryCreateInput, FactoryPublishTemplate, FactoryReportDetail, FactoryReportTarget, FactoryReview,
  FactorySaveCaseResult, FactoryTask, FactoryTaskSummary, FactoryTemplate,
} from './factory';
import type { StorageUsage, StorageCleanGroupId, StorageCleanResult, BidStoragePreview } from './storage';
import type { BidQualityReport } from './contracts/bidQuality';
import type { ResponseSubmit, ResponseWorkspace } from './contracts/tenderResponse';
import type * as Blind from './contracts/blindCheckUpstream';
import type { ChatCompletionRequest, JsonCompletionRequest } from './ai';
import type { DuplicateCheckWorkspaceState, FileSelectionResult } from './bid';
import type { AiConfig, ClientConfig, ConfigSaveResult, ImageModelTestResult, ModelCapabilityInfo, ModelConnectionResultUpdate, ModelInfoResult, ModelListResult, SavedModelConnectionResult } from './config';
import type { BidExportTemplateConfig, BidExportTemplateRecord } from './exportFormat';
import type { CodeGenerationSelectResult, CodeGenerationState } from './contracts/codeGeneration';
import type { GrantApplicationPanel, GrantApplicationProfile, GrantApplicationProject, GrantApplicationProjectList, GrantApplicationState, GrantFormFieldMapping, GrantProposalModuleKey, GrantProposalTemplateMapping, GrantProposalVisualSettings, GrantTemplateFillReport } from './contracts/grantApplication';
import type { FeasibilityBackgroundTaskState, FeasibilityContentGenerationOptions, FeasibilityOutlineTemplate, FeasibilityProjectInfo, FeasibilityProjectList, FeasibilityProjectPayload, FeasibilityProjectRecord, FeasibilityReportState, FeasibilityReportStep, FeasibilityTaskEvent } from './contracts/feasibilityReport';
import type { KnowledgeAnalysisSnapshot, KnowledgeBaseEvent, KnowledgeBaseIndex, KnowledgeBaseMigrationResult, KnowledgeBaseMigrationStatus, KnowledgeBaseMutationResult, KnowledgeBaseStartMatchingResult, KnowledgeBaseUploadResult, KnowledgeDocument, KnowledgeFolder, KnowledgeImage, KnowledgeImageDeleteResult, KnowledgeImageFolder, KnowledgeImageReferenceResult, KnowledgeImageUploadResult, KnowledgeItem } from './contracts/knowledgeBase';
import type { BusinessTable, BusinessTableBatch, BusinessAttachmentSlots, BusinessCredentialSelection, CredentialCertificate, CredentialCompany, CredentialEmployee, CredentialImageFieldKey, CredentialLibraryImportResult, CredentialLibraryMutationResult, CredentialLibraryProfile, CredentialLibrarySnapshot, CredentialOtherMaterial, CredentialProject, CredentialRecordSavePayload } from './contracts/credentialLibrary';
import type { OfficialDocumentPromptInput } from '../prompts/officialDocument';
import type { OfficialDocumentImportResult, OfficialDocumentState } from './contracts/officialDocument';
import type { PatentCaseInfo, PatentDisclosureDraftFile, PatentGenerationSelectProjectResult, PatentGenerationState, PatentPoint, PatentRevisionResult, PatentWorkspaceProjectList } from './contracts/patentGeneration';
import type { PresalesAnalysisInput, PresalesArchitectureInput, PresalesDiagramInput, PresalesExportRecord, PresalesManualMaterialInput, PresalesMaterialItem, PresalesPresentationInput, PresalesProjectList, PresalesProjectProfile, PresalesProjectState, PresalesResearchInput } from './contracts/presalesWorkbench';
import type { BidOpportunity, OpportunityDecisionOutcome, OpportunityDraft, OpportunityEnterpriseProfile, OpportunityMonitor, OpportunityMonitorDraft, OpportunityScanBatch, OpportunityScanRun, OpportunitySnapshot, OpportunitySource, OpportunityStatus, OpportunityWorkflowStage } from './contracts/bidOpportunity';
import type { ProjectDraft, ProjectModuleId, ProjectManagementCommercialInput, ProjectManagementComplianceInput, ProjectManagementDeliveryInput, ProjectManagementDictionaries, ProjectManagementDiscoveryInput, ProjectManagementExecutionInput, ProjectManagementPlanningInput, ProjectManagementProfile, ProjectManagementProjectList, ProjectManagementReportingInput, ProjectManagementRetrospectiveInput, ProjectManagementRiskInput, ProjectManagementStakeholderInput, ProjectManagementState } from './contracts/projectManagement';
import type { RejectionCheckWorkspaceState, RejectionDocumentRole } from './contracts/rejectionCheck';
import type { SoftwareCopyrightAiIllustration, SoftwareCopyrightCase, SoftwareCopyrightCaseList, SoftwareCopyrightCaseMutationResult, SoftwareCopyrightCodeManifest, SoftwareCopyrightCodeMaterialReviewChecks, SoftwareCopyrightDraftFile, SoftwareCopyrightDraftSaveResult, SoftwareCopyrightDraftValidationResult, SoftwareCopyrightDraftVersion, SoftwareCopyrightDraftVersionComparison, SoftwareCopyrightExportBatch, SoftwareCopyrightFields, SoftwareCopyrightManualAssetReviewChecks, SoftwareCopyrightManualReviewChecks, SoftwareCopyrightManualReviewState, SoftwareCopyrightOptions, SoftwareCopyrightSelectResult, SoftwareCopyrightState, SoftwareCopyrightSubmissionReview } from './contracts/softwareCopyright';
import type { BidAnalysisTaskState, ContentGenerationOptions, ContentGenerationPlanState, ContentGenerationRuntimeState, ContentGenerationSectionState, GlobalFactGroupState, TechnicalPlanProject, TechnicalPlanProjectList, TechnicalPlanProjectPayload, TechnicalPlanState, TechnicalPlanStep, TechnicalPlanWorkflowKind, TechnicalVolumeConfig } from './contracts/technicalPlan';
import type { ThesisTutorBibliographyCandidate, ThesisTutorBibliographyPreview, ThesisTutorEdit, ThesisTutorGeneratePayload, ThesisTutorHistoryItem, ThesisTutorImportSourceResult, ThesisTutorProfile, ThesisTutorReference, ThesisTutorState, ThesisTutorWorkspaceTransferResult } from './contracts/thesisTutor';
import type { OutlineData, OutlineItem, OutlineMode } from './outline';
import type { InstalledPluginRecord, PluginEvent, PluginMutationResult } from './plugin';

export interface TaskEvent<TState = unknown, TRejectionCheckState = unknown, TDuplicateCheckState = unknown> {
  task: unknown;
  blindCheck?: Blind.BlindCheckWorkspaceState;
  blindCheckPatch?: Blind.BlindCheckWorkspacePatch;
  technicalPlan?: TState;
  technicalPlanPatch?: Partial<TechnicalPlanState>;
  bidItem?: BidAnalysisTaskState;
  outlineData?: OutlineData | null;
  contentSection?: ContentGenerationSectionState;
  contentPlan?: { nodeId: string; value: ContentGenerationPlanState | null };
  contentRuntime?: ContentGenerationRuntimeState;
  rejectionCheck?: TRejectionCheckState;
  rejectionCheckPatch?: Partial<TRejectionCheckState>;
  duplicateCheck?: TDuplicateCheckState;
}

export interface WordExportProgressEvent {
  issues?: import('./contracts/bidOutput').BidOutputIssue[];
  requestId?: string;
  phase: 'running' | 'success' | 'error' | 'canceled';
  progress: number;
  message: string;
  warnings?: string[];
}

export interface WordExportResult {
  layoutAudit?: WordLayoutAuditResult;
  layoutError?: string;
  previousAudit?: LayoutSummary;
  success: boolean;
  canceled?: boolean;
  path?: string;
  filePath?: string;
  message?: string;
  warnings?: string[];
}

export interface WordLayoutAuditResult extends LayoutSummary {
  ranges?: Array<import('./contracts/bidOutput').ChapterPointer & {first:number; last:number}>;
  truncated: boolean;
  note?: string;
  issues: Array<{ page: number | null; severity: 'warning' | 'review'; code: string; message: string }>;
}

export type UpdateSource = 'auto' | 'github' | 'gitcode';
export type AppIconName = 'main' | 'qixiang' | 'shouju' | 'shouju-classic' | 'shouju-aurora' | 'shouju-dark';

export interface LatestReleaseInfo {
  version: string;
  name: string;
  body: string;
  published_at: string;
  html_url: string;
  manifest?: boolean;
  history?: Array<Pick<LatestReleaseInfo, 'version' | 'name' | 'body' | 'published_at'>>;
  download_url?: string;
  download_name?: string;
  platform?: string;
  arch?: string;
  source?: Exclude<UpdateSource, 'auto'>;
  syncPending?: boolean;
  syncMessage?: string;
  retryAt?: number;
  assets?: Array<{
    name: string;
    browser_download_url: string;
    size: number;
    digest?: string;
  }>;
}

export interface ReleaseInstallerDownloadResult {
  success: boolean;
  retryAt?: number;
  source?: Exclude<UpdateSource, 'auto'>;
  downloaded?: boolean;
  canceled?: boolean;
  version?: string;
  path?: string;
  fileName?: string;
  message?: string;
}

export interface UpdateProgressEvent {
  percent: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  fileName?: string;
  version?: string;
}

export type UsageTrendRange = '1h' | '6h' | '1d' | '7d' | '14d';

export interface UsageStatsSummary {
  version: number;
  updated_at?: string | null;
  totals: { requests: number; prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; cached_tokens: number; cache_reported_requests?: number; total_tokens: number };
  daily: Array<{ date: string; requests: number; prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; total_tokens: number }>;
  trend: Array<{ date: string; requests: number; prompt_tokens: number; completion_tokens: number; reasoning_tokens: number; total_tokens: number }>;
  by_model: Array<{ provider: string; model: string; requests: number; total_tokens: number }>;
}

export interface AgentHostStatus {
  enabled: boolean;
  experimentalWritesEnabled: boolean;
  pilot: { id: string; phase: 'frozen-read-only'; businessExecutionEnabled: false; approvalEnabled: false };
  agents: Array<{ id: string; name: string; version: string; description?: string; enabledByDefault?: boolean; allowedTools?: string[] }>;
  tools: Array<{ id: string; name: string; version: string; description?: string; permission: string; risk: 'read' | 'low' | 'medium' | 'high'; approval: 'never' | 'policy' | 'always' }>;
}

export interface AgentDryRunInput {
  goal: string;
  context?: { workflowKind?: 'technical-plan' | 'existing-plan-expansion' | 'presales' | 'official-document' | 'grant-application' | 'project-management' | 'thesis-tutor' | 'software-copyright' | 'patent-generation'; projectId?: string };
}

export interface AgentRunResult {
  runId: string;
  mode: 'dry-run' | 'shadow';
  agentId: string;
  agentVersion: string;
  goal: string;
  status: 'success';
  plan?: string;
  recommendation?: string;
  shadowEvaluation?: {
    currentStep: string;
    legacyAction: string;
    agentAction: string;
    aligned: boolean;
    reasonCode: 'ALIGNED' | 'ACTIVE_TASK_CONFLICT' | 'WORKBENCH_STEP_BEHIND' | 'WORKBENCH_STEP_AHEAD' | 'STATE_INCONSISTENT';
    reasonLabel: string;
    activeTaskCount: number;
    executed: false;
    note: string;
  };
  startedAt: string;
  finishedAt?: string;
  steps: Array<{ id: string; toolId: string; status: string; startedAt?: string; finishedAt?: string; result?: unknown }>;
}

export interface AgentShadowReport {
  total: number;
  evaluated: number;
  aligned: number;
  mismatched: number;
  failed: number;
  alignmentRate: number | null;
  mismatchReasons: Array<{ code: string; label: string; count: number }>;
  admission: {
    status: 'eligible' | 'blocked' | 'insufficient-data';
    eligibleForHumanApprovalPilot: boolean;
    alignmentRate: number | null;
    failureRate: number;
    highRiskMismatches: number;
    policy: { minEvaluatedRuns: number; minAlignmentRate: number; maxFailureRate: number; maxHighRiskMismatches: number };
    checks: Array<{ id: string; label: string; passed: boolean; actual: number | null; required: string; unit?: string }>;
    note: string;
  };
  recent: Array<{
    runId: string;
    status: 'success' | 'error';
    startedAt: string;
    workflowKind: string;
    projectId: string;
    currentStep: string;
    legacyAction: string;
    agentAction: string;
    aligned: boolean | null;
    reasonCode: string;
    reasonLabel: string;
    activeTaskCount: number;
    note: string;
  }>;
}

export interface AgentActionPreview {
  previewOnly: true;
  approvalCreated: false;
  executionStarted: false;
  readyForHumanApprovalPilot: boolean;
  tool: { id: string; name: string; version: string; risk: 'high'; approval: 'always' };
  summary: string;
  parameters: { workflowKind: string; projectId: string; mode: string; referenceKnowledgeDocumentCount: number };
  impact: { startsBackgroundTask: boolean; replacesOutline: boolean; clearsGlobalFacts: boolean; clearsGeneratedContent: boolean; authoritativeStore: string };
  blockers: Array<{ code: string; message: string }>;
  admission: AgentShadowReport['admission'];
  draftDrift?: { staleCount: number; contextFingerprint: string };
}

export interface AgentApprovalDraft {
  draftId: string;
  status: 'active' | 'blocked' | 'expired' | 'revoked' | 'stale';
  executable: false;
  approvable: false;
  tool: AgentActionPreview['tool'];
  summary: string;
  parameters: AgentActionPreview['parameters'];
  impact: AgentActionPreview['impact'];
  blockers: AgentActionPreview['blockers'];
  argsHash: string;
  policySnapshot?: {
    version: string;
    capturedAt: string;
    status: AgentShadowReport['admission']['status'];
    eligibleForHumanApprovalPilot: boolean;
    policy: AgentShadowReport['admission']['policy'];
    checks: AgentShadowReport['admission']['checks'];
    toolContract: { id: string; version: string; risk: string; approval: string };
    snapshotHash: string;
  };
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
  integrityVersion: number;
  integrityHash: string;
  contextFingerprint?: string;
  staleAt?: string;
  staleReason?: 'CONTEXT_DRIFT' | 'MISSING_CONTEXT_FINGERPRINT';
}

export interface AgentApprovalDraftIntegrity {
  integrityVersion: number;
  quarantinedCount: number;
  recent: Array<{ draftId: string; detectedAt: string; reason: 'INTEGRITY_CHECK_FAILED' }>;
}

export interface AgentApprovalDraftAuditLog {
  chainValid: boolean;
  total: number;
  recent: Array<{ eventId: string; draftId: string; type: string; fromStatus: string; toStatus: string; reason: string; occurredAt: string }>;
}

export interface AgentApprovalPackagePreview {
  version: string;
  generatedAt: string;
  inMemoryOnly: true;
  fileCreated: false;
  submitted: false;
  approvable: false;
  executable: false;
  draft: {
    draftId: string;
    status: AgentApprovalDraft['status'];
    summary: string;
    tool: AgentApprovalDraft['tool'];
    parameters: AgentApprovalDraft['parameters'];
    impact: AgentApprovalDraft['impact'];
    blockers: AgentApprovalDraft['blockers'];
    argsHash: string;
    contextFingerprint: string;
    staleReason: string;
    createdAt: string;
    expiresAt: string;
  };
  policySnapshot: AgentApprovalDraft['policySnapshot'] | null;
  integrity: { version: number; verified: true; hash: string };
  audit: { chainValid: boolean; totalEvents: number; latestEvent: AgentApprovalDraftAuditLog['recent'][number] | null };
  packageHash: string;
}

export interface AgentApprovalPackageValidation {
  valid: boolean;
  checkedAt: string;
  persisted: false;
  submitted: false;
  executed: false;
  checks: {
    packageHashValid: boolean;
    policySnapshotValid: boolean;
    draftAvailable: boolean;
    draftIntegrityValid: boolean;
    contextFingerprintValid: boolean;
    auditChainValid: boolean;
    auditSnapshotCurrent: boolean;
    safeFlagsValid: boolean;
  };
  calculatedPackageHash: string;
}

export interface AgentContinuousRun {
  workflowKind: 'technical-plan' | 'existing-plan-expansion' | 'presales' | 'official-document' | 'grant-application' | 'project-management' | 'thesis-tutor' | 'software-copyright' | 'patent-generation';
  projectId: string;
  status: 'running' | 'paused' | 'blocked' | 'completed';
  message: string;
  updatedAt: string;
}

export type AgentContinuousRunInput = Omit<AgentContinuousRun, 'updatedAt'>;

interface TechnicalPlanUpdateStep {
  (payload: TechnicalPlanProjectPayload & { step: TechnicalPlanStep; returnState: false }): Promise<void>;
  (payload: TechnicalPlanStep | (TechnicalPlanProjectPayload & { step: TechnicalPlanStep })): Promise<TechnicalPlanState>;
}

export interface YuDuBidBridge {
  factory: {
    formalStatus(id: string): Promise<import('./factoryFormal').FactoryFormalState>;
    formalSelect(id: string): Promise<import('./factoryFormal').FactoryFormalState>;
    formalPrepare(id: string): Promise<import('./factoryFormal').FactoryFormalState>;
    formalStart(input: import('./factoryFormal').FactoryFormalRequest): Promise<import('./factoryFormal').FactoryFormalState>;
    formalReview(input: import('./factoryFormal').FactoryFormalReviewRequest): Promise<import('./factoryFormal').FactoryFormalState>;
    formalCancel(id: string): Promise<import('./factoryFormal').FactoryFormalState>;
    formalOpen(input: { id: string; code?: string }): Promise<void>;
    conversationCliStatus(executor: string, options?: { runtime?: 'native' | 'docker'; dockerImage?: string }): Promise<import('./factoryConversations').FactoryConversationCliStatus>;
    onConversationUpdate(callback:(event:{id:string;workspace?:import('./factoryProjects').FactoryProject;workspaceDelta?:boolean;state?:import('./factoryConversations').FactoryConversation;live?:import('./factoryConversations').FactoryConversation['live']})=>void):()=>void;
    deliverablesList(source:import('./factoryDeliverables').FactoryDeliverableSource):Promise<import('./factoryDeliverables').FactoryDeliverable[]>;
    deliverablesRead(input:{source:import('./factoryDeliverables').FactoryDeliverableSource;documentId:string;expectedHash?:string}):Promise<import('./factoryDeliverables').FactoryDeliverableDocument>;
    deliverablesExport(input:import('./factoryDeliverables').FactoryDeliverableExportInput):Promise<import('./factoryDeliverables').FactoryDeliverableExportResult>;
    onDeliverableExportProgress(callback:(value:import('./factoryDeliverables').FactoryDeliverableExportProgress)=>void):()=>void;
    conversationDeliveriesList():Promise<import('./factoryConversationDeliveries').ConversationDeliverySummary[]>;
    conversationDeliveriesGet(id:string):Promise<import('./factoryConversationDeliveries').ConversationDelivery>;
    conversationDeliveriesSubmit(input:{id:string;expectedRevision:number;note:string}):Promise<import('./factoryConversationDeliveries').ConversationDelivery>;
    conversationDeliveriesReview(input:{id:string;submissionId:string;expectedRevision:number;decision:'accept'|'reject';note:string;acceptUnverified:boolean}):Promise<import('./factoryConversationDeliveries').ConversationDelivery>;
    conversationDeliveriesFiles(input:{id:string;submissionId:string}):Promise<{path:string;size:number}[]>;
    conversationDeliveriesReadFile(input:{id:string;submissionId:string;file:string}):Promise<import('./factoryProjects').FactoryProjectFile>;
    conversationProjectsList():Promise<import('./factoryConversations').FactoryChatProject[]>;
    conversationProjectsSave(input:{id?:string;expectedRevision?:number;context:import('./factoryConversations').FactoryProjectContext;sourceProjectId?:string|null}):Promise<import('./factoryConversations').FactoryChatProject>;
    conversationProjectsRemove(input:{id:string;expectedRevision:number}):Promise<void>;
    conversationProjectsMove(input:{id:string;chatProjectId?:string}):Promise<import('./factoryConversations').FactoryConversation>;
    conversationList(): Promise<import('./factoryConversations').FactoryConversationSummary[]>;
    conversationGet(id: string): Promise<import('./factoryConversations').FactoryConversation>;
    conversationAttachmentArchiveList(payload:{id:string}):Promise<import('./factoryConversations').FactoryAttachmentArchive>;
    conversationAttachmentArchiveRead(payload:{id:string;file:string;offset?:number}):Promise<import('./factoryConversations').FactoryAttachmentFile>;
    conversationAttachmentImport(payload:{name:string;base64:string;imagePreview?:string;modelResourceId?:string}):Promise<import('./factoryConversations').FactoryConversationReference>;
    conversationAttachmentClipboard(payload:{modelResourceId?:string}):Promise<{references:import('./factoryConversations').FactoryConversationReference[];errors:string[]}>;
    conversationCreate(payload?: { chatProjectId?:string; sourceProjectId?: string; modelResourceId?:string; executor?: 'model' | 'codex' | 'claude' | 'gemini' | 'qwen' | 'opencode'; model?: string; runtime?: 'native' | 'docker'; dockerImage?: string }): Promise<string>;
    conversationReferenceCatalog(): Promise<import('./factoryConversations').FactoryConversationReference[]>;
    conversationReferencePreview(ref:import('./factoryConversations').FactoryConversationReference): Promise<import('./factoryConversations').FactoryConversationReference>;
    conversationPlanSave(input:{id:string;taskId:string;expectedRevision:number;items:{id?:string;kind:import('./factoryConversations').FactoryTaskPlanItem['kind'];title:string}[]}):Promise<import('./factoryConversations').FactoryConversation>;
    conversationAnswer(payload:{id:string;questionId:string;answers?:{id:string;value:string}[];cancel?:boolean}):Promise<{id:string;status:string}>;
    conversationSend(payload: { id: string; text: string; references?:import('./factoryConversations').FactoryConversationReference[]; allowDevelopment?:boolean; mode?:'send'|'queue'|'steer'; requestId?:string; expectedMessageId?:string }): Promise<{id:string;status:'started'|'queued'|'cancelled'}>;
    factoryUsageList():Promise<{requests:number;knownRequests:number;totalTokens:number;costKnown:number;records:{durationMs?:number|null;ttftMs?:number|null;id:string;at:string;executor:string;model?:string;provider?:string;status:string;label?:string;context:{projectId?:string;runId?:string;conversationId?:string};tokens:{input:number|null;output:number|null;total:number|null;cached:number|null;reasoning:number|null};cost:{amount:number;currency:string}|null}[]}>;
    factoryUsageClear():Promise<void>;
    schedulesList():Promise<import('./factoryConversations').FactorySchedule[]>;
    schedulesSave(input:import('./factoryConversations').FactoryScheduleInput):Promise<import('./factoryConversations').FactorySchedule>;
    schedulesToggle(input:{id:string;expectedRevision:number;enabled:boolean}):Promise<import('./factoryConversations').FactorySchedule>;
    schedulesRun(input:{id:string}):Promise<string>;
    schedulesStop(input:{id:string;runId?:string}):Promise<void>;
    schedulesRemove(input:{id:string;expectedRevision:number}):Promise<void>;
    conversationRequirementCreate(payload:{id:string;title:string;description:string;workflowId:string;expectedWorkflowVersion?:number;expectedMessageId:string;requestId:string}):Promise<string>;
    conversationRemove(payload:{id:string;mode?:'keep'|'all';expectedUpdatedAt?:string;expectedScope?:string}):Promise<{
      retained:boolean; retainedId?:string; workspacePath?:string; workspaceOnly?:boolean;
    }>;
    conversationRemovalPreview(payload:{id:string}):Promise<{
      id:string; title:string; updatedAt:string; workspacePath?:string; canDeleteAll:boolean; reason?:string;
      scope:string; workspaceCount:number; workflows:Array<{id:string;title:string;takeover:boolean}>;
    }>;
    deliverablesLocation(input:{source:import('./factoryDeliverables').FactoryDeliverableSource;documentId?:string}):Promise<{path?:string;kind:'workspace'|'snapshot'|'text'}>;
    deliverablesOpenFolder(input:{source:import('./factoryDeliverables').FactoryDeliverableSource;documentId?:string}):Promise<{path?:string;kind:'workspace'|'snapshot'|'text'}>;
    conversationTakeover(payload:{requirementId:string}):Promise<string>;
    conversationCheckpoint(payload:{id:string}):Promise<import('./factoryConversations').FactoryCheckpoint>;
    conversationCheckpointList(id:string):Promise<import('./factoryConversations').FactoryCheckpoint[]>;
    conversationCheckpointRestore(payload:{id:string;checkpointId:string}):Promise<string>;
    requirementPause(payload:{id:string}):Promise<import('./factoryConversations').FactoryCheckpoint>;
    requirementCheckpoint(payload:{id:string}):Promise<import('./factoryConversations').FactoryCheckpoint>;
    requirementCheckpointList(id:string):Promise<import('./factoryConversations').FactoryCheckpoint[]>;
    requirementCheckpointRestore(payload:{id:string;checkpointId:string}):Promise<string>;
    conversationStop(payload: { id: string }): Promise<void>;
    conversationQueueAction(payload:{id:string;action:'resume'|'cancel'|'edit'|'steer';itemId?:string;expectedRevision?:number;text?:string;expectedMessageId?:string}):Promise<void>;
    conversationWorkflowControl(input:{id:string;messageId:string}):Promise<import('./factoryConversations').FactoryWorkflowControlReceipt>;
    conversationModels(id?:string):Promise<import('./factoryConversations').FactoryConversationModels>;
    conversationMemoryForget(payload:{id:string;factId:string}):Promise<import('./factoryConversations').FactoryProjectMemory>;
    conversationDraft(payload: { permissions?:import('./factoryConversations').FactoryPermissionMode; modelResourceId?:string; projectContext?:import('./factoryConversations').FactoryProjectContext;projectRevision?:number; id: string; text?: string; references?:import('./factoryConversations').FactoryConversationReference[] }): Promise<void>;
    executionResources():Promise<import('./factoryRequirements').FactoryExecutionResource[]>;
    executionResourceRemove(input:{id:string;expectedRevision:number}):Promise<void>;
    executionCliSave(input:{id?:string;expectedRevision?:number;name:string;executor:import('./factoryProjects').FactoryCodingExecutor;model?:string;runtime?:'native'|'docker';dockerImage?:string}):Promise<import('./factoryRequirements').FactoryExecutionResource>;
    executionCliTest(id:string):Promise<import('./factoryRequirements').FactoryExecutionResource>;
    executionDefaults():Promise<import('./factoryRequirements').FactoryExecutionDefaults>;
    executionDefaultsSave(input:import('./factoryRequirements').FactoryExecutionDefaults):Promise<import('./factoryRequirements').FactoryExecutionDefaults>;
    onMcpReviewsChanged(callback: () => void): () => void;
    mcpReviews(pendingOnly?: boolean):Promise<{id:string;status:string;createdAt:string;serverName:string;serverRevision:number;tool:string;argumentsText:string;projectId:string;runId:string;error?:string;projectName?:string;requestLabel?:string}[]>;
    mcpReviewDecide(input:{id:string;decision:'approve'|'deny'}):Promise<void>;
    roleAssetsList():Promise<import('./factoryRoleAssets').FactoryRoleAssets>;
    roleAssetGet(input:{kind:'skill';id:string;revision?:number}):Promise<import('./factoryRoleAssets').FactorySkillSnapshot>;
    roleAssetGet(input:{kind:'mcp';id:string;revision?:number}):Promise<import('./factoryRoleAssets').FactoryMcpServer>;
    roleSkillFile(input:{id:string;revision:number;file:string}):Promise<{file:string;format:string;bytes?:number;content:string}>;
    roleSkillCheck(input:{id:string;revision:number}):Promise<import('./factoryRoleAssets').FactorySkillEnvironment>;
    roleSkillState(input:{id:string;expectedRevision:number;enabled?:boolean;pinned?:boolean}):Promise<import('./factoryRoleAssets').FactoryRoleAssets>;
    roleSkillRestore(input:{key:string}):Promise<import('./factoryRoleAssets').FactoryRoleAssets>;
    roleSkillSave(input:{id?:string;expectedRevision?:number;name:string;description:string;content:string;files?:import('./factoryRoleAssets').FactorySkillFile[]}):Promise<import('./factoryRoleAssets').FactorySkillSnapshot>;
    roleSkillFolderImport():Promise<import('./factoryRoleAssets').FactorySkillSnapshot|null>;
    roleSkillImport():Promise<import('./factoryRoleAssets').FactorySkillSnapshot|null>;
    roleMcpSave(input:import('./factoryRoleAssets').FactoryMcpInput):Promise<import('./factoryRoleAssets').FactoryMcpServer>;
    roleMcpTest(input:{id:string;expectedRevision:number}):Promise<import('./factoryRoleAssets').FactoryMcpServer>;
    roleMcpTestStop(input:{id:string}):Promise<void>;
    roleAssetRemove(input:{kind:'skill'|'mcp';id:string;expectedRevision:number}):Promise<void>;
    rolesList():Promise<import('./factoryRequirements').FactoryRole[]>;
    rolesSave(payload: Omit<import('./factoryRequirements').FactoryRole,'id'|'revision'> & {id?:string;expectedRevision?:number}):Promise<import('./factoryRequirements').FactoryRole>;
    rolesRemove(payload:{id:string;expectedRevision:number}):Promise<void>;
    sopGet(id: string): Promise<import('./factoryRequirements').FactorySopTemplate>;
    sopCopy(payload: { id: string }): Promise<string>;
    sopDelete(payload: { id: string }): Promise<void>;
    sopSave(payload: { id: string; expectedRevision: number; draft: import('./factoryRequirements').FactorySopDraft }): Promise<import('./factoryRequirements').FactorySopTemplate>;
    sopPublish(payload: { id: string; expectedRevision: number }): Promise<import('./factoryRequirements').FactorySopTemplate>;
    repositoryConfigure(payload: { targetId?: string; id: string; provider: import('./factoryRequirements').FactoryScmProvider; webUrl?: string; repository?: string; token?: string }): Promise<import('./factoryRequirements').FactoryRepositoryDelivery>;
    repositoryTargetsPrepare(payload: {id:string;projectIds:string[]}): Promise<import('./factoryRequirements').FactoryRepositoryTarget[]>;
    gitRemove(payload: {connectionId:string}): Promise<void>;
    githubStatus(): Promise<{connected:boolean;login?:string;message?:string}>;
    githubConnect(): Promise<import('./factoryRequirements').FactoryGithubFlow>;
    githubFlow(): Promise<import('./factoryRequirements').FactoryGithubFlow>;
    githubCancel(input:{id:string}): Promise<import('./factoryRequirements').FactoryGithubFlow>;
    githubRepositories(input:{page:number}): Promise<{repositories:{name:string;private:boolean;url:string}[];hasMore:boolean}>;
    gitConnections(): Promise<import('./factoryRequirements').FactoryScmSavedConnection[]>;
    gitSave(payload: { useGithubAccount?: boolean; connectionId?: string; projectId?: string; remote?: string; provider: import('./factoryRequirements').FactoryScmProvider; webUrl?: string; repository?: string; token?: string }): Promise<import('./factoryRequirements').FactoryScmSavedConnection>;
    gitTest(payload: { connectionId: string }): Promise<{ available: boolean; message: string }>;
    repositoryConnections(payload: { targetId?: string; id: string }): Promise<import('./factoryRequirements').FactoryScmSavedConnection[]>;
    repositoryUseConnection(payload: { targetId?: string; id: string; connectionId: string }): Promise<import('./factoryRequirements').FactoryRepositoryDelivery>;
    repositoryRefresh(payload: { targetId?: string; id: string }): Promise<import('./factoryRequirements').FactoryRepositoryDelivery>;
    repositoryTestConnection(payload: { targetId?: string; id: string }): Promise<{ available: boolean; message: string }>;
    repositoryInspect(payload: { targetId?: string; id: string; projectId: string }): Promise<import('./factoryRequirements').FactoryRepositoryBinding>;
    repositoryPrepare(payload: { targetId?: string; id: string; projectId: string }): Promise<void>;
    repositoryPublish(payload: { targetId?: string; id: string; previewId: string; createPullRequest?: boolean }): Promise<void>;
    repositoryStop(payload: { targetId?: string; id: string }): Promise<void>;
    requirementAcceptance(input:import('./factoryRequirements').FactoryAcceptanceInput):Promise<import('./factoryRequirements').FactoryAcceptanceResult>;
    requirementList(): Promise<import('./factoryRequirements').FactoryRequirementSummary[]>;
    developmentPreviewStart(input:{id:string;previewId:string}): Promise<unknown>;
    developmentPreviewStop(input:{id:string;previewId:string}): Promise<unknown>;
    requirementPreviewRemove(input: {id:string;previewId:string}): Promise<void>;
    requirementModulePreviewOpen(input: {id:string;moduleId:string}): Promise<{mode:'application'|'static'}>;
    requirementPreviewOpen(input: {id:string;previewId:string}): Promise<void>;
    requirementProgress(id: string): Promise<import('./factoryRequirements').FactoryRequirement>;
    requirementRunDetails(input:{id:string;runId:string}): Promise<{run:import('./factoryProjects').FactoryCommandRun;related:import('./factoryProjects').FactoryCommandRun[]}>;
    requirementArchiveChanges(input: {id: string; batchId: string}): Promise<import('./factoryRequirements').FactoryArchivedChanges>;
    requirementArchiveFile(input: {id: string; batchId: string; file: string; source: 'version' | 'record'; side?: 'before' | 'after'}): Promise<import('./factoryProjects').FactoryProjectFile>;
    requirementGet(id: string): Promise<import('./factoryRequirements').FactoryRequirement>;
    requirementWorkflows(): Promise<import('./factoryRequirements').FactoryRequirementWorkflow[]>;
    requirementCreate(payload: import('./factoryRequirements').FactoryRequirementInput): Promise<string>;
    requirementDevelopmentUpdate(payload: import('./factoryRequirements').FactoryDevelopmentUpdate): Promise<import('./factoryRequirements').FactoryRequirement>;
    requirementStart(payload: { id: string; tokenBudget?:number; target?: string; questionId?:string; answers?:{id:string;value:string}[] }): Promise<void>;
    requirementStop(payload: { id: string }): Promise<void>;
    requirementReview(payload: { id: string; decision: 'approve' | 'return'; note?: string; expectedReviewId?:string }): Promise<void>;
    codingModelList(payload: { scope?: string; provider: 'custom' | 'ollama'; baseUrl: string; apiKey?: string; clearApiKey?: boolean }): Promise<ModelListResult>;
    codingModelGet(scope?: string): Promise<import('./factoryProjects').FactoryCodingModelConfig>;
    codingModelSave(payload: import('./factoryProjects').FactoryCodingModelInput): Promise<import('./factoryProjects').FactoryCodingModelConfig>;
    codingModelTest(scope?: string): Promise<{ success: boolean; message: string; revision: number }>;
    projectStartDelivery(payload: { id: string; request: string; model?: string; executor?: import('./factoryProjects').FactoryCodingExecutor; script: string; packageHash: string }): Promise<string>;
    projectStopDelivery(payload: { id: string; deliveryId: string }): Promise<void>;
    projectReviewDelivery(payload: { id: string; deliveryId: string; decision: 'approve' | 'return'; note?: string }): Promise<void>;
    projectExecutors(): Promise<import('./factoryProjects').FactoryCliExecutor[]>;
    projectCodingStatus(executor?: Exclude<import('./factoryProjects').FactoryCodingExecutor, 'model'>): Promise<import('./factoryProjects').FactoryCliDetection>;
    projectStartCoding(payload: { id: string; request: string; model?: string; executor?: import('./factoryProjects').FactoryCodingExecutor }): Promise<string>;
    projectList(): Promise<import('./factoryProjects').FactoryProjectSummary[]>;
    projectGet(id: string): Promise<import('./factoryProjects').FactoryProject>;
    projectOpen(): Promise<import('./factoryProjects').FactoryProject | null>;
    projectFiles(payload: { id: string; directory?: string }): Promise<import('./factoryProjects').FactoryProjectFiles>;
    projectReadFile(payload: { id: string; file: string }): Promise<import('./factoryProjects').FactoryProjectFile>;
    projectWriteFile(payload: { id: string; file: string; content: string; expectedHash: string }): Promise<import('./factoryProjects').FactoryProjectFile>;
    projectTurnFile(input:{id:string;runId:string;file:string;side?:'before'|'after'}):Promise<import('./factoryProjects').FactoryProjectFile&{commit:string;side:'before'|'after';runId:string}>;
    projectWorkbench(payload: { id: string;runId?:string;scope?:'review' }): Promise<import('./factoryProjects').FactoryWorkbench>;
    projectPreview(payload: { id: string; entry: string; external?: boolean }): Promise<{url:string;sourceHash:string;createdAt:string;entry:string}>;
    projectApplicationPreviewOpen(payload: { id: string; route?: string; fallbackEntry?: string }): Promise<false | { mode: 'application' | 'static' }>;
    projectApplicationPreviewSave(payload: { id: string; address: string }): Promise<string | undefined>;
    applicationPreviewPrepare(payload: { id: string; mode?: 'application' | 'static'; entry?: string; rebuild?: boolean }): Promise<import('./factoryProjects').FactoryApplicationPreviewState>;
    applicationPreviewState(payload: { id: string }): Promise<import('./factoryProjects').FactoryApplicationPreviewState>;
    applicationPreviewStop(payload: { id: string }): Promise<import('./factoryProjects').FactoryApplicationPreviewState>;
    applicationPreviewView(payload: { id: string; route?: string }): Promise<{ mode: 'application' | 'static' | 'external' }>;
    onApplicationPreviewProgress(callback: (state: import('./factoryProjects').FactoryApplicationPreviewState) => void): () => void;
    projectGit(payload: { id: string; baselineRunId?: string; runId?: string }): Promise<import('./factoryProjects').FactoryProjectGit>;
    projectStart(payload: { id: string; script: string; packageHash: string }): Promise<string>;
    projectStop(payload: { id: string; runId: string }): Promise<void>;
    loadTemplateDraft(target: FactoryDraftTarget): Promise<FactoryDraftRecord>;
    saveTemplateDraft(payload: FactorySaveDraft): Promise<FactoryDraftRecord>;
    discardTemplateDraft(payload: { target: FactoryDraftTarget; expectedRevision: number }): Promise<FactoryDraftRecord>;
    listTemplateDrafts(): Promise<Omit<FactoryDraftRecord, 'data'>[]>;
    list(): Promise<FactoryTaskSummary[]>;
    get(id: string): Promise<FactoryTask>;
    listTemplates(): Promise<FactoryTemplate[]>;
    listTemplateVersions(id: string): Promise<FactoryTemplate[]>;
    copyTemplate(payload: FactoryCopyTemplate): Promise<FactoryTemplate>;
    publishTemplate(payload: FactoryPublishTemplate): Promise<FactoryTemplate>;
    create(payload: FactoryCreateInput): Promise<string>;
    listTaskDrafts(): Promise<FactoryTaskDraft[]>;
    loadTaskDraft(id: string): Promise<FactoryTaskDraft>;
    saveTaskDraft(payload: { id: string; expectedRevision: number; data: FactoryTaskDraftData }): Promise<FactoryTaskDraft>;
    discardTaskDraft(payload: { id: string; expectedRevision: number }): Promise<FactoryTaskDraft>;
    updateTask(payload: { id: string; title: string; brief: string }): Promise<void>;
    copyTask(id: string): Promise<string>;
    getMaterial(payload: { taskId: string; ref: string }): Promise<{ name: string; content: string }>;
    removeMaterial(payload: { taskId: string; ref: string }): Promise<void>;
    importMaterial(id: string): Promise<boolean>;
    start(id: string): Promise<void>;
    pause(id: string): Promise<void>;
    saveReviewDraft(payload: { id: string; reviewId: string; expectedRevision: number; note: string; target: string }): Promise<import('./factory').FactoryReviewDraft>;
    review(payload: FactoryReview): Promise<void>;
    startTrace(id: string): Promise<void>;
    saveCaseResult(payload: FactorySaveCaseResult): Promise<number>;
    attachCaseEvidence(payload: FactoryCaseTarget): Promise<boolean>;
    revealCaseEvidence(payload: FactoryCaseTarget & { attachmentId: string }): Promise<void>;
    createExecutionReport(id: string): Promise<string>;
    getExecutionReport(payload: FactoryReportTarget): Promise<FactoryReportDetail>;
    exportExecutionReport(payload: FactoryReportTarget): Promise<boolean>;
    verifyBundle(expected?: string): Promise<FactoryBundleVerification | null>;
    exportBundle(payload: FactoryReportTarget): Promise<boolean>;
    exportTrace(payload: { taskId: string; draftId: string }): Promise<boolean>;
    exportWord(id: string): Promise<boolean>;
  };
  blindCheck: {
    selectCredentialCompany: (id: string) => Promise<Blind.BlindCheckWorkspaceState>;
    openFixedDocument: (path: string) => Promise<void>;
    loadState: () => Promise<Blind.BlindCheckWorkspaceState>;
    importFile: (path: string) => Promise<Blind.BlindCheckWorkspaceState>;
    removeFile: () => Promise<Blind.BlindCheckWorkspaceState>;
    saveUiState: (value: Partial<Blind.BlindCheckWorkspaceState>) => Promise<unknown>;
    listPresets: () => Promise<Blind.BlindCheckPreset[]>;
    createPreset: (value: { name?: string; basePresetId?: string }) => Promise<Blind.BlindCheckPreset>;
    updatePreset: (id: string, value: { name?: string; profile?: Blind.BlindCheckProfile }) => Promise<Blind.BlindCheckPreset>;
    deletePreset: (id: string) => Promise<Blind.BlindCheckPreset[]>;
    selectPreset: (id: string) => Promise<Blind.BlindCheckWorkspaceState>;
    setUseCredentialWords: (enabled: boolean) => Promise<Blind.BlindCheckWorkspaceState>;
    getCredentialWords: () => Promise<Blind.BlindCheckCredentialWord[]>;
    getInputSignature: () => Promise<string | null>;
    saveFixRules: (rules: string[]) => Promise<Blind.BlindCheckWorkspaceState>;
    saveFixedDocument: () => Promise<{ success: boolean; canceled?: boolean; filePath?: string; path?: string; message?: string }>;
    getTenderSources: () => Promise<Blind.BlindCheckTenderSources>;
    clear: () => Promise<Blind.BlindCheckWorkspaceState>;

  };
  appName: string;
  platform: string;
  getVersion: () => Promise<string>;
  previewMermaid: (code: string, dark: boolean) => Promise<string>;
  setAppIcon: (name: AppIconName) => Promise<boolean>;
  setWindowTheme: (source: 'dark' | 'light' | 'system') => Promise<boolean>;
  getLatestVersion: (source?: UpdateSource) => Promise<LatestReleaseInfo>;
  getReleaseHistory: (source: Exclude<UpdateSource, 'auto'>) => Promise<Array<Pick<LatestReleaseInfo, 'version' | 'name' | 'body' | 'published_at'>>>;
  openLogDirectory: () => Promise<{ success: boolean; message?: string }>;
  openExternal: (url: string) => Promise<{ success: boolean; message?: string }>;
  downloadReleaseInstaller: (source?: UpdateSource, expectedVersion?: string) => Promise<ReleaseInstallerDownloadResult>;
  cancelReleaseInstallerDownload: () => Promise<{ success: boolean; canceled?: boolean; message?: string }>;
  installDownloadedRelease: () => Promise<{ success: boolean; message?: string; redownload?: boolean }>;
  showDownloadedRelease: () => Promise<{ success: boolean; path?: string; fileName?: string; version?: string; message?: string }>;
  onUpdateProgress: (callback: (event: UpdateProgressEvent) => void) => () => void;
  storage: {
    getUsage: () => Promise<StorageUsage>;
    previewBidFiles: () => Promise<BidStoragePreview>;
    trashBidFiles: (request: { token: string; ids: string[] }) => Promise<{ files: number; bytes: number }>;
    clean: (groupId: StorageCleanGroupId) => Promise<StorageCleanResult>;
  };
  config: {
    load: () => Promise<ClientConfig>;
    save: (config: ClientConfig) => Promise<ConfigSaveResult>;
    testTextModel: (config: AiConfig, request: ChatCompletionRequest) => Promise<string>;
    recordModelConnectionResult: (input: ModelConnectionResultUpdate) => Promise<SavedModelConnectionResult | null>;
    onModelConnectionResult: (callback: (result: SavedModelConnectionResult) => void) => () => void;
    listModels: (config?: Pick<AiConfig, 'api_key' | 'base_url'> & { text_model_provider: string; model_name?: string }) => Promise<ModelListResult>;
    getModelCapabilities: (config?: ClientConfig) => Promise<ModelCapabilityInfo>;
    getModelInfo: (modelName: string) => Promise<ModelInfoResult>;
    openConfigFolder: () => Promise<{ success: boolean; path: string }>;
  };
  agent: {
    getStatus: () => Promise<AgentHostStatus>;
    runDry: (input: AgentDryRunInput) => Promise<AgentRunResult>;
    runShadow: (input: AgentDryRunInput) => Promise<AgentRunResult>;
    getShadowReport: (options?: { limit?: number; workflowKind?: 'technical-plan' | 'existing-plan-expansion' | 'presales' | 'official-document' | 'grant-application' | 'project-management' | 'thesis-tutor' | 'software-copyright' | 'patent-generation' }) => Promise<AgentShadowReport>;
    previewOutlineGeneration: (input: { workflowKind?: 'technical-plan' | 'existing-plan-expansion'; projectId: string; mode?: 'free' | 'aligned' | 'response-file'; referenceKnowledgeDocumentIds?: string[] }) => Promise<AgentActionPreview>;
    createOutlineApprovalDraft: (input: { args: { workflowKind?: 'technical-plan' | 'existing-plan-expansion'; projectId: string; mode?: 'free' | 'aligned' | 'response-file'; referenceKnowledgeDocumentIds?: string[] }; ttlMs?: number }) => Promise<AgentApprovalDraft>;
    listApprovalDrafts: (options?: { limit?: number }) => Promise<AgentApprovalDraft[]>;
    revokeApprovalDraft: (draftId: string) => Promise<AgentApprovalDraft>;
    getApprovalDraftIntegrity: (options?: { limit?: number }) => Promise<AgentApprovalDraftIntegrity>;
    getApprovalDraftAuditLog: (options?: { limit?: number }) => Promise<AgentApprovalDraftAuditLog>;
    previewApprovalPackage: (draftId: string) => Promise<AgentApprovalPackagePreview>;
    validateApprovalPackage: (approvalPackage: AgentApprovalPackagePreview) => Promise<AgentApprovalPackageValidation>;
    getContinuousRun: (input: { workflowKind: AgentContinuousRun['workflowKind']; projectId: string }) => Promise<AgentContinuousRun | null>;
    saveContinuousRun: (input: AgentContinuousRunInput) => Promise<AgentContinuousRun>;
  };
  ai: {
    chat: (request: ChatCompletionRequest) => Promise<string>;
    requestJson: <TResult = unknown>(request: JsonCompletionRequest) => Promise<TResult>;
    testImageModel: (config: Pick<ClientConfig, 'image_model'>) => Promise<ImageModelTestResult>;
  };
  usageStats: {
    getSummary: (range?: UsageTrendRange) => Promise<UsageStatsSummary>;
    clear: () => Promise<{ success: boolean }>;
  };
  file: {
    selectBlindCheckFile: (options?: { filePaths?: string[] }) => Promise<{ success: boolean; message?: string; files: Array<{ file_path: string; file_name: string; size: number; modified_at: string }> }>;
    selectBlindCheckTenderFile: () => Promise<{ success: boolean; message?: string; files: Array<{ file_path: string; file_name: string; size: number; modified_at: string }> }>;
    selectDuplicateCheckFiles: (options?: { multiple?: boolean; role?: 'tender' | 'bid'; droppedFiles?: File[] }) => Promise<FileSelectionResult>;
    getPathForFile: (file: File) => string;
  };
  codeGeneration: {
    loadState: () => Promise<CodeGenerationState>;
    selectProject: () => Promise<CodeGenerationSelectResult>;
    updateSelection: (payload: { selectedPaths: string[]; sortMode?: CodeGenerationState['sortMode'] }) => Promise<CodeGenerationState>;
    rescan: () => Promise<CodeGenerationState>;
    confirmSelection: () => Promise<CodeGenerationState>;
    clear: () => Promise<{ success: boolean; state: CodeGenerationState }>;
  };
  officialDocument: {
    loadState: () => Promise<OfficialDocumentState>;
    saveInput: (input: OfficialDocumentPromptInput) => Promise<OfficialDocumentState>;
    saveDraft: (draft: string) => Promise<OfficialDocumentState>;
    saveRevision: (payload: { input: OfficialDocumentPromptInput; content: string }) => Promise<OfficialDocumentState>;
    importDraft: () => Promise<OfficialDocumentImportResult>;
    extractInput: (payload: { input: OfficialDocumentPromptInput; draft: string }) => Promise<OfficialDocumentState>;
    generateDraft: (payload: { input: OfficialDocumentPromptInput }) => Promise<OfficialDocumentState>;
    checkDraft: (payload: { input: OfficialDocumentPromptInput; draft: string }) => Promise<OfficialDocumentState>;
    polishDraft: (payload: { input: OfficialDocumentPromptInput; draft: string }) => Promise<OfficialDocumentState>;
    rewriteDraft: (payload: { input: OfficialDocumentPromptInput; draft: string; instruction: string }) => Promise<OfficialDocumentState>;
    clear: () => Promise<{ success: boolean; state: OfficialDocumentState }>;
    onEvent: (callback: (event: OfficialDocumentState) => void) => () => void;
  };
  grantApplication: {
    loadState: () => Promise<GrantApplicationState>;
    listProjects: () => Promise<GrantApplicationProjectList>;
    createProject: (payload?: { projectName?: string; name?: string; profile?: Partial<GrantApplicationProfile> }) => Promise<{ project: GrantApplicationProject; projects: GrantApplicationProjectList; state: GrantApplicationState }>;
    switchProject: (projectId: string) => Promise<GrantApplicationState>;
    renameProject: (payload: { projectId?: string; projectName?: string; name?: string }) => Promise<{ projects: GrantApplicationProjectList; state: GrantApplicationState }>;
    deleteProject: (projectId: string) => Promise<{ success: boolean; projects: GrantApplicationProjectList; state: GrantApplicationState }>;
    saveWorkspace: (payload: { projectId?: string; extractMissingChapters?: boolean; panel: GrantApplicationPanel; profile: GrantApplicationProfile; input: { taskText: string; materialText: string }; output?: string }) => Promise<GrantApplicationState>;
    saveOutput: (payload: { projectId?: string; panel: GrantApplicationPanel; output: string }) => Promise<GrantApplicationState>;
    importMaterial: (payload: { projectId?: string; panel: GrantApplicationPanel }) => Promise<{ success: boolean; message?: string; fileName?: string; parserProvider?: string; state: GrantApplicationState }>;
    exportWorkspaceJson: () => Promise<{ success: boolean; canceled?: boolean; message?: string; filePath?: string; state: GrantApplicationState }>;
    exportFormFields: () => Promise<{ success: boolean; canceled?: boolean; message?: string; filePath?: string; state: GrantApplicationState }>;
    getFormFields: () => Promise<{ success: boolean; mapping: GrantFormFieldMapping; state: GrantApplicationState }>;
    importProposalTemplate: () => Promise<{ success: boolean; message?: string; fileName?: string; parserProvider?: string; mapping?: GrantProposalTemplateMapping; state: GrantApplicationState }>;
    exportFilledProposalTemplate: () => Promise<{ success: boolean; canceled?: boolean; message?: string; filePath?: string; report?: GrantTemplateFillReport; state: GrantApplicationState }>;
    generate: (payload: { projectId?: string; panel: GrantApplicationPanel; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    generateProposalModule: (payload: { projectId?: string; moduleKey: GrantProposalModuleKey; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    saveProposalModule: (payload: { projectId?: string; moduleKey: GrantProposalModuleKey; content: string }) => Promise<GrantApplicationState>;
    saveProposalVisualSettings: (payload: { projectId?: string; settings: GrantProposalVisualSettings }) => Promise<GrantApplicationState>;
    polishProposalModule: (payload: { projectId?: string; moduleKey: GrantProposalModuleKey; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    combineProposalModules: () => Promise<GrantApplicationState>;
    generateProposalModuleQualityCheck: (payload: { projectId?: string; moduleKey: GrantProposalModuleKey; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    generateProposalFinalReview: (payload: { projectId?: string; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    generateQualityReview: (payload: { projectId?: string; profile: GrantApplicationProfile; input: { taskText: string; materialText: string } }) => Promise<GrantApplicationState>;
    clear: () => Promise<{ success: boolean; state: GrantApplicationState }>;
    onEvent: (callback: (event: GrantApplicationState) => void) => () => void;
  };
  projectManagement: {
    loadState: (projectId?: string) => Promise<ProjectManagementState>;
    listProjects: () => Promise<ProjectManagementProjectList>;
    saveDraft: (payload: { projectId: string; changes: ProjectDraft }) => Promise<Pick<ProjectManagementState, 'projectId' | 'updated_at' | 'profile'>>;
    generateStage: (payload: { projectId: string; moduleId: ProjectModuleId }) => Promise<ProjectManagementState>;
    readStageResult: (payload: { projectId: string; moduleId: ProjectModuleId }) => Promise<string>;
    readDictionaries: () => Promise<ProjectManagementDictionaries>;
    saveDictionary: (payload: { kind: keyof ProjectManagementDictionaries; items: string[] }) => Promise<ProjectManagementDictionaries>;
    createProject: (payload?: { projectName?: string; profile?: Partial<ProjectManagementProfile> }) => Promise<{ state: ProjectManagementState; projects: ProjectManagementProjectList }>;
    switchProject: (projectId: string) => Promise<ProjectManagementState>;
    deleteProject: (projectId: string) => Promise<{ success: boolean; state: ProjectManagementState; projects: ProjectManagementProjectList }>;
    deleteProjects: (projectIds: string[]) => Promise<{ success: boolean; state: ProjectManagementState; projects: ProjectManagementProjectList }>;
    saveProfile: (profile: ProjectManagementProfile) => Promise<ProjectManagementState>;
    savePlanningInput: (payload: ProjectManagementPlanningInput) => Promise<ProjectManagementState>;
    generatePlanning: (payload: { profile: ProjectManagementProfile; planningInput: ProjectManagementPlanningInput }) => Promise<ProjectManagementState>;
    savePlanningResult: (payload: { planningResult: string }) => Promise<ProjectManagementState>;
    saveDiscoveryInput: (payload: ProjectManagementDiscoveryInput) => Promise<ProjectManagementState>;
    generateDiscovery: (payload: { profile: ProjectManagementProfile; discoveryInput: ProjectManagementDiscoveryInput; planningResult?: string }) => Promise<ProjectManagementState>;
    saveDiscoveryResult: (payload: { discoveryResult: string }) => Promise<ProjectManagementState>;
    saveExecutionInput: (payload: ProjectManagementExecutionInput) => Promise<ProjectManagementState>;
    generateExecution: (payload: { profile: ProjectManagementProfile; executionInput: ProjectManagementExecutionInput; planningResult?: string; discoveryResult?: string }) => Promise<ProjectManagementState>;
    saveExecutionResult: (payload: { executionResult: string }) => Promise<ProjectManagementState>;
    saveRiskInput: (payload: ProjectManagementRiskInput) => Promise<ProjectManagementState>;
    generateRisk: (payload: { profile: ProjectManagementProfile; riskInput: ProjectManagementRiskInput; planningResult?: string; discoveryResult?: string; executionResult?: string }) => Promise<ProjectManagementState>;
    saveRiskResult: (payload: { riskResult: string }) => Promise<ProjectManagementState>;
    saveStakeholderInput: (payload: ProjectManagementStakeholderInput) => Promise<ProjectManagementState>;
    generateStakeholder: (payload: { profile: ProjectManagementProfile; stakeholderInput: ProjectManagementStakeholderInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string }) => Promise<ProjectManagementState>;
    saveStakeholderResult: (payload: { stakeholderResult: string }) => Promise<ProjectManagementState>;
    saveDeliveryInput: (payload: ProjectManagementDeliveryInput) => Promise<ProjectManagementState>;
    generateDelivery: (payload: { profile: ProjectManagementProfile; deliveryInput: ProjectManagementDeliveryInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string; stakeholderResult?: string }) => Promise<ProjectManagementState>;
    saveDeliveryResult: (payload: { deliveryResult: string }) => Promise<ProjectManagementState>;
    saveReportingInput: (payload: ProjectManagementReportingInput) => Promise<ProjectManagementState>;
    generateReporting: (payload: { profile: ProjectManagementProfile; reportingInput: ProjectManagementReportingInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string; stakeholderResult?: string; deliveryResult?: string }) => Promise<ProjectManagementState>;
    saveReportingResult: (payload: { reportingResult: string }) => Promise<ProjectManagementState>;
    saveCommercialInput: (payload: ProjectManagementCommercialInput) => Promise<ProjectManagementState>;
    generateCommercial: (payload: { profile: ProjectManagementProfile; commercialInput: ProjectManagementCommercialInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string; stakeholderResult?: string; deliveryResult?: string; reportingResult?: string }) => Promise<ProjectManagementState>;
    saveCommercialResult: (payload: { commercialResult: string }) => Promise<ProjectManagementState>;
    saveRetrospectiveInput: (payload: ProjectManagementRetrospectiveInput) => Promise<ProjectManagementState>;
    generateRetrospective: (payload: { profile: ProjectManagementProfile; retrospectiveInput: ProjectManagementRetrospectiveInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string; stakeholderResult?: string; deliveryResult?: string; reportingResult?: string; commercialResult?: string }) => Promise<ProjectManagementState>;
    saveRetrospectiveResult: (payload: { retrospectiveResult: string }) => Promise<ProjectManagementState>;
    saveComplianceInput: (payload: ProjectManagementComplianceInput) => Promise<ProjectManagementState>;
    generateCompliance: (payload: { profile: ProjectManagementProfile; complianceInput: ProjectManagementComplianceInput; planningResult?: string; discoveryResult?: string; executionResult?: string; riskResult?: string; stakeholderResult?: string; deliveryResult?: string; reportingResult?: string; commercialResult?: string; retrospectiveResult?: string }) => Promise<ProjectManagementState>;
    saveComplianceResult: (payload: { complianceResult: string }) => Promise<ProjectManagementState>;
    clear: (projectId?: string) => Promise<{ success: boolean; state: ProjectManagementState }>;
    onEvent: (callback: (event: ProjectManagementState) => void, knownUpdate?: string) => () => void;
  };
  presalesWorkbench: {
    loadState: (projectId?: string) => Promise<PresalesProjectState>;
    listProjects: () => Promise<PresalesProjectList>;
    createProject: (payload?: { projectName?: string; profile?: Partial<PresalesProjectProfile> }) => Promise<{ state: PresalesProjectState; projects: PresalesProjectList }>;
    switchProject: (projectId: string) => Promise<PresalesProjectState>;
    deleteProject: (projectId: string) => Promise<{ success: boolean; state: PresalesProjectState | null; projects: PresalesProjectList }>;
    saveProfile: (profile: PresalesProjectProfile) => Promise<PresalesProjectState>;
    saveAnalysisInput: (input: PresalesAnalysisInput) => Promise<PresalesProjectState>;
    saveAnalysisResult: (payload: { markdown: string }) => Promise<PresalesProjectState>;
    saveResearchInput: (input: PresalesResearchInput) => Promise<PresalesProjectState>;
    saveResearchResult: (payload: { markdown: string }) => Promise<PresalesProjectState>;
    saveArchitectureInput: (input: PresalesArchitectureInput) => Promise<PresalesProjectState>;
    saveArchitectureResult: (payload: { markdown: string }) => Promise<PresalesProjectState>;
    saveDiagramInput: (input: PresalesDiagramInput) => Promise<PresalesProjectState>;
    saveDiagramResult: (payload: { markdown: string }) => Promise<PresalesProjectState>;
    savePresentationInput: (input: PresalesPresentationInput) => Promise<PresalesProjectState>;
    savePresentationResult: (payload: { markdown: string }) => Promise<PresalesProjectState>;
    importMaterial: () => Promise<{ success: boolean; message?: string; state: PresalesProjectState; material: PresalesMaterialItem | null }>;
    saveManualMaterial: (input: PresalesManualMaterialInput) => Promise<{ success: boolean; message?: string; state: PresalesProjectState; material: PresalesMaterialItem | null }>;
    readMaterialMarkdown: (materialId: string) => Promise<string>;
    generateAnalysis: () => Promise<PresalesProjectState>;
    generateResearch: () => Promise<PresalesProjectState>;
    generateArchitecture: () => Promise<PresalesProjectState>;
    generateDiagrams: () => Promise<PresalesProjectState>;
    generatePresentation: () => Promise<PresalesProjectState>;
    exportProjectPackage: () => Promise<{ success: boolean; canceled?: boolean; message?: string; fileName?: string; filePath?: string; state: PresalesProjectState }>;
    exportPresentationOutline: () => Promise<{ success: boolean; canceled?: boolean; message?: string; fileName?: string; filePath?: string; state: PresalesProjectState }>;
    exportPresentationPptx: (options?: { useAiVisuals?: boolean; formats?: Array<'pptx' | 'html'> }) => Promise<{ success: boolean; canceled?: boolean; message?: string; fileName?: string; filePath?: string; outputDir?: string; outputs?: Array<{ type: 'pptx' | 'html'; fileName: string; filePath: string }>; state: PresalesProjectState }>;
    recordExport: (record: Partial<PresalesExportRecord> & { type: 'pptx' | 'html' | 'word' | 'outline'; filePath: string; fileName?: string }) => Promise<{ success: boolean; state: PresalesProjectState; record: PresalesExportRecord }>;
    clearExportRecords: () => Promise<{ success: boolean; state: PresalesProjectState }>;
    showExportFile: (filePath: string) => Promise<{ success: boolean; path: string }>;
    getImageModelAvailability: () => Promise<{ available: boolean; message?: string }>;
    previewProjectPackage: () => Promise<{ success: boolean; markdown: string; state: PresalesProjectState }>;
    clear: () => Promise<{ success: boolean; state: PresalesProjectState }>;
  };
  bidOpportunity: {
    getSnapshot: (filters?: { keyword?: string; monitorId?: string; status?: string; inbox?: string }) => Promise<OpportunitySnapshot>;
    get: (opportunityId: string) => Promise<BidOpportunity>;
    showReminder: () => Promise<{ shown: boolean; message: string; overdue: number; today: number; urgentDeadlines: number }>;
    createWorkspaceBackup: () => Promise<{ success: boolean; latestId: string; createdAt: string; verified: boolean; message: string; path: string }>;
    verifyLatestBackup: () => Promise<{ success: boolean; latestId: string; createdAt: string; verified: boolean; verifiedAt?: string; message: string; path: string }>;
    save: (payload: OpportunityDraft) => Promise<BidOpportunity>;
    importFile: () => Promise<{ success: boolean; message?: string; opportunity?: BidOpportunity }>;
    importTenderFile: (opportunityId: string) => Promise<{ success: boolean; message?: string; opportunity: BidOpportunity }>;
    updateStatus: (payload: { opportunityId: string; status: OpportunityStatus; notes?: string }) => Promise<BidOpportunity>;
    bulkUpdate: (payload: { opportunityIds: string[]; status?: OpportunityStatus; owner?: string }) => Promise<{ success: boolean; updatedCount: number }>;
    updateDecisionWorkflow: (payload: { opportunityId: string; workflowStage: OpportunityWorkflowStage; decisionOutcome: OpportunityDecisionOutcome; decisionReason?: string; decisionDueAt?: string; nextAction?: string; nextActionDueAt?: string }) => Promise<BidOpportunity>;
    saveMonitor: (payload: OpportunityMonitorDraft) => Promise<{ monitor: OpportunityMonitor; monitors: OpportunityMonitor[] }>;
    deleteMonitor: (monitorId: string) => Promise<{ success: boolean; monitors: OpportunityMonitor[] }>;
    createPresalesProject: (opportunityId: string, name?: string) => Promise<{ opportunity: BidOpportunity; projectId: string; existing?: boolean }>;
    sendTenderToTechnicalPlan: (opportunityId: string, name?: string) => Promise<{ success: boolean; message: string; projectId: string; opportunity: BidOpportunity }>;
    sendTenderToRejectionCheck: (opportunityId: string) => Promise<{ success: boolean; message: string; opportunity: BidOpportunity }>;
    getEnterpriseProfile: () => Promise<OpportunityEnterpriseProfile>;
    saveEnterpriseProfile: (payload: OpportunityEnterpriseProfile) => Promise<OpportunityEnterpriseProfile>;
    startDeepAnalysis: (opportunityId: string) => Promise<BidOpportunity>;
    startSourceScan: (sourceId: string) => Promise<OpportunityScanRun>;
    startAllSourceScans: () => Promise<OpportunityScanBatch>;
    mergeProjectClusters: (payload: { opportunityId: string; targetClusterId: string }) => Promise<BidOpportunity>;
    splitProjectCluster: (opportunityId: string) => Promise<BidOpportunity>;
    updateSource: (payload: { sourceId: string; enabled?: boolean; maxItems?: number }) => Promise<OpportunitySource>;
    onEvent: (callback: (event: { opportunity?: BidOpportunity; scan?: OpportunityScanRun; source?: OpportunitySource; scanBatch?: OpportunityScanBatch }) => void) => () => void;
  };
  thesisTutor: {
    loadState: () => Promise<ThesisTutorState>;
    saveProfile: (profile: ThesisTutorProfile) => Promise<ThesisTutorState>;
    saveChapters: (payload: { chapters: ThesisTutorGeneratePayload['chapters']; activeChapterId?: string }) => Promise<ThesisTutorState>;
    saveReferences: (payload: { references: ThesisTutorGeneratePayload['references']; activeReferenceId?: string }) => Promise<ThesisTutorState>;
    previewBibliographyImport: (payload: { references: ThesisTutorReference[] }) => Promise<ThesisTutorBibliographyPreview>;
    commitBibliographyImport: (payload: { references: ThesisTutorReference[]; candidates: ThesisTutorBibliographyCandidate[]; fileName: string }) => Promise<{ state: ThesisTutorState; addedCount: number; duplicateCount: number }>;
    lookupDoi: (doi: string) => Promise<{ doi: string; title: string; authors: string; year: string; source: string; url: string }>;
    saveFeedback: (payload: { feedbackItems: ThesisTutorGeneratePayload['feedbackItems']; activeFeedbackId?: string }) => Promise<ThesisTutorState>;
    saveChecks: (payload: { checkItems: ThesisTutorGeneratePayload['checkItems']; activeCheckId?: string }) => Promise<ThesisTutorState>;
    saveHistory: (payload: { history: ThesisTutorHistoryItem[] }) => Promise<ThesisTutorState>;
    saveProfileLock: (payload: { locked: boolean }) => Promise<ThesisTutorState>;
    generate: (payload: ThesisTutorGeneratePayload) => Promise<ThesisTutorState>;
    saveEdits: (edits: ThesisTutorEdit[]) => Promise<{ updated_at: string }>;
    saveDraft: (payload: {
      panel?: ThesisTutorGeneratePayload['panel'];
      importedSourceFileName?: string;
      snapshot?: boolean;
      draft?: string;
      sourceText?: string;
      userInput?: string;
      chapters?: ThesisTutorGeneratePayload['chapters'];
      activeChapterId?: string;
      references?: ThesisTutorGeneratePayload['references'];
      activeReferenceId?: string;
      feedbackItems?: ThesisTutorGeneratePayload['feedbackItems'];
      activeFeedbackId?: string;
      checkItems?: ThesisTutorGeneratePayload['checkItems'];
      activeCheckId?: string;
    }) => Promise<ThesisTutorState>;
    importSource: (preview?: boolean) => Promise<ThesisTutorImportSourceResult>;
    exportWorkspace: () => Promise<ThesisTutorWorkspaceTransferResult>;
    exportProjectPackage: () => Promise<ThesisTutorWorkspaceTransferResult>;
    importWorkspace: () => Promise<ThesisTutorWorkspaceTransferResult>;
    clear: () => Promise<{ success: boolean; state: ThesisTutorState }>;
    onEvent: (callback: (event: ThesisTutorState) => void, replay?: boolean) => () => void;
  };
  knowledgeBase: {
    getMigrationStatus: () => Promise<KnowledgeBaseMigrationStatus>;
    migrateLegacy: () => Promise<KnowledgeBaseMigrationResult>;
    list: () => Promise<KnowledgeBaseIndex>;
    createFolder: (name: string) => Promise<KnowledgeFolder>;
    renameFolder: (folderId: string, name: string) => Promise<KnowledgeFolder>;
    deleteFolder: (folderId: string) => Promise<KnowledgeBaseMutationResult>;
    deleteDocument: (documentId: string) => Promise<KnowledgeBaseMutationResult>;
    uploadDocuments: (folderId: string) => Promise<KnowledgeBaseUploadResult>;
    startMatching: (documentId: string, batchSize: number) => Promise<KnowledgeBaseStartMatchingResult>;
    readMarkdown: (documentId: string) => Promise<string>;
    readItems: (documentId: string) => Promise<KnowledgeItem[]>;
    readAnalysis: (documentId: string) => Promise<KnowledgeAnalysisSnapshot>;
    onEvent: (callback: (event: KnowledgeBaseEvent) => void) => () => void;
  };
  credentialLibrary: {
    selectImages: () => Promise<string[]>;
    listCompanies: () => Promise<CredentialCompany[]>;
    createCompany: (input: { companyName: string; unifiedSocialCreditCode: string }) => Promise<{ companyId: string; companies: CredentialCompany[] }>;
    deleteCompany: (companyId: string) => Promise<{ companies: CredentialCompany[]; fileDeleteFailures: string[] }>;
    load: (companyId: string) => Promise<CredentialLibrarySnapshot>;
    importTestData: (companyId: string) => Promise<CredentialLibraryImportResult | null>;
    saveProfile: (companyId: string, partial: Partial<CredentialLibraryProfile>) => Promise<CredentialLibrarySnapshot>;
    addProfileImages: (companyId: string, fieldKey: CredentialImageFieldKey, filePaths: string[]) => Promise<CredentialLibrarySnapshot>;
    deleteImage: (companyId: string, imageId: string) => Promise<CredentialLibraryMutationResult>;
    saveCertificate: (companyId: string, payload: CredentialRecordSavePayload<CredentialCertificate>) => Promise<CredentialLibraryMutationResult>;
    deleteCertificate: (companyId: string, recordId: string) => Promise<CredentialLibraryMutationResult>;
    saveEmployee: (companyId: string, payload: CredentialRecordSavePayload<CredentialEmployee>) => Promise<CredentialLibraryMutationResult>;
    deleteEmployee: (companyId: string, recordId: string) => Promise<CredentialLibraryMutationResult>;
    saveProject: (companyId: string, payload: CredentialRecordSavePayload<CredentialProject>) => Promise<CredentialLibraryMutationResult>;
    deleteProject: (companyId: string, recordId: string) => Promise<CredentialLibraryMutationResult>;
    saveOtherMaterial: (companyId: string, payload: CredentialRecordSavePayload<CredentialOtherMaterial>) => Promise<CredentialLibraryMutationResult>;
    deleteOtherMaterial: (companyId: string, recordId: string) => Promise<CredentialLibraryMutationResult>;
  };
  knowledgeImage: {
    listFolders: () => Promise<KnowledgeImageFolder[]>;
    createFolder: (name: string) => Promise<KnowledgeImageFolder>;
    renameFolder: (folderId: string, name: string) => Promise<KnowledgeImageFolder>;
    deleteFolder: (folderId: string, options?: { force?: boolean }) => Promise<KnowledgeImageDeleteResult>;
    list: (folderId: string, query?: string) => Promise<KnowledgeImage[]>;
    upload: (folderId: string, retryId?: string) => Promise<KnowledgeImageUploadResult>;
    update: (imageId: string, patch: { name?: string; description?: string; tags?: string[] }) => Promise<KnowledgeImage>;
    move: (imageIds: string[], folderId: string) => Promise<KnowledgeBaseMutationResult>;
    addTags: (imageIds: string[], tags: string[]) => Promise<KnowledgeBaseMutationResult>;
    findReferences: (imageId: string) => Promise<KnowledgeImageReferenceResult>;
    remove: (imageId: string | string[], options?: { force?: boolean }) => Promise<KnowledgeImageDeleteResult>;
    getDataUrl: (imageId: string) => Promise<string>;
    getThumbnailDataUrl: (imageId: string) => Promise<string>;
  };
  technicalPlan: {
    projectSnapshots: (payload: TechnicalPlanProjectPayload & { action: 'list' | 'create' | 'restore' | 'delete' | 'clear'; id?: string }) => Promise<Array<{ id: string; label: string; date: string; chapters: number }>>;
    listProjects: (workflowKind?: TechnicalPlanWorkflowKind | 'all') => Promise<TechnicalPlanProjectList>;
    createProject: (payload?: { workflowKind?: TechnicalPlanWorkflowKind; projectName?: string; name?: string }) => Promise<{ project: TechnicalPlanProject; projects: TechnicalPlanProjectList }>;
    renameProject: (payload: TechnicalPlanProjectPayload & { name: string; projectName?: string }) => Promise<TechnicalPlanProjectList>;
    deleteProject: (payload: TechnicalPlanProjectPayload) => Promise<TechnicalPlanProjectList>;
    switchProject: (payload: TechnicalPlanProjectPayload) => Promise<TechnicalPlanState>;
    loadState: (payload?: TechnicalPlanWorkflowKind | (TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind })) => Promise<TechnicalPlanState>;
    importTenderDocument: (payload?: TechnicalPlanWorkflowKind | TechnicalPlanProjectPayload) => Promise<{ success: boolean; message?: string; state: TechnicalPlanState; markdown: string }>;
    /** add 接受本地拖入的 File[]，由 preload 解析路径。省略时打开多选窗口。 */
    manageTenderFiles: import('./contracts/technicalPlan').TenderFilesApi;
    reviewTenderRequirements: import('./contracts/tenderRequirements').ReviewTenderRequirements;
    removeOriginalPlan: (payload: TechnicalPlanProjectPayload) => Promise<TechnicalPlanState>;
    readPlanExpansionPreview: (payload: TechnicalPlanProjectPayload & { sectionId?: string }) => Promise<import('./contracts/technicalPlan').PlanExpansionPreview>;
    managePlanExpansion: (payload: TechnicalPlanProjectPayload & { marker: string } & import('./contracts/technicalPlan').ExpansionAction) => Promise<{ id: string; state: TechnicalPlanState } | undefined>;
    savePlanExpansionChapter: (payload: TechnicalPlanProjectPayload & import('./contracts/technicalPlan').PlanExpansionChapterInput) => Promise<{ id: string; state: TechnicalPlanState }>;
    preparePlanExpansion: (payload: TechnicalPlanProjectPayload & { requirement?: string }) => Promise<TechnicalPlanState>;
    importOriginalPlanDocument: (payload?: TechnicalPlanWorkflowKind | TechnicalPlanProjectPayload) => Promise<{ success: boolean; message?: string; state: TechnicalPlanState; markdown: string }>;
    importGeneratedOriginalPlan: (payload?: TechnicalPlanProjectPayload & { sourceProjectId?: string; source_project_id?: string }) => Promise<{ success: boolean; message?: string; state: TechnicalPlanState; markdown: string; tenderMarkdown?: string }>;
    readTenderMarkdown: (payload?: TechnicalPlanWorkflowKind | TechnicalPlanProjectPayload) => Promise<string>;
    saveSelectedBidSection: (payload: TechnicalPlanProjectPayload & { sectionId: string }) => Promise<TechnicalPlanState>;
    readOriginalPlanMarkdown: (payload?: TechnicalPlanWorkflowKind | TechnicalPlanProjectPayload) => Promise<string>;
    updateStep: TechnicalPlanUpdateStep;
    switchWorkflowKind: (workflowKind: TechnicalPlanWorkflowKind) => Promise<TechnicalPlanState>;
    saveOutlineConfig: (payload: TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind; outlineMode: OutlineMode; referenceKnowledgeDocumentIds: string[] }) => Promise<TechnicalPlanState>;
    saveOutline: (payload: OutlineData | (TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind } &
      ({ outlineData: OutlineData; removedKey?: string } | { undoDeletionToken: string }))) => Promise<TechnicalPlanState & { undoDeletionToken?: string }>;
    saveTechnicalVolume: (payload: TechnicalPlanProjectPayload & { technicalVolume: TechnicalVolumeConfig }) => Promise<TechnicalPlanState>;
    saveGlobalFacts: (payload: GlobalFactGroupState[] | (TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind; globalFacts: GlobalFactGroupState[] })) => Promise<TechnicalPlanState>;
    saveContentGenerationOptions: (payload: ContentGenerationOptions | (TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind; contentGenerationOptions: ContentGenerationOptions })) => Promise<TechnicalPlanState>;
    saveBusinessDraft: (payload: TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind; content: string; expectedContent: string }) => Promise<TechnicalPlanState['bidAnalysisTasks'][string]>;
    visioIcons: (payload:{action:'read'|'import'; id?:string}) => Promise<{
      id:string; icons:import('../utils/visioCatalog.mjs').DeviceIcons; added?:number;
    } | undefined>;
    figureAction: (payload: TechnicalPlanProjectPayload & ({action:'check';ids?:string[];printArea?:{width:number;height:number}} | import('./figure').FigureRequest))=>Promise<import('./figure').FigureResponse>;
    industrySchedules: (payload: import('./contracts/industrySchedules').ScheduleRequest) => Promise<import('./contracts/industrySchedules').ScheduleResult>;
    contentRevision: (payload: import('./contracts/contentRevision').RevisionRequest) => Promise<import('./contracts/contentRevision').RevisionResult>;
    saveChapterContent: (payload: TechnicalPlanProjectPayload & { workflowKind?: TechnicalPlanWorkflowKind } & ({ nodeId: string; content: string; expectedContent?:string; expectedChapterKey?:string; discardFigureFailure?:boolean; leaveOverviewBlank?:boolean } | { fillEmptyChapters: Array<{ nodeId: string; content: string }> })) => Promise<TechnicalPlanState>;
    clear: (payload?: TechnicalPlanWorkflowKind | TechnicalPlanProjectPayload) => Promise<{ success: boolean; message?: string; state: TechnicalPlanState }>;
  };
  feasibilityReport: {
    listProjects: () => Promise<FeasibilityProjectList>;
    createProject: (payload: { projectName?: string; name?: string }) => Promise<{ project: FeasibilityProjectRecord; projects: FeasibilityProjectList }>;
    renameProject: (payload: FeasibilityProjectPayload & { name: string; projectName?: string }) => Promise<FeasibilityProjectList>;
    deleteProject: (payload: FeasibilityProjectPayload) => Promise<FeasibilityProjectList>;
    switchProject: (payload: FeasibilityProjectPayload) => Promise<FeasibilityReportState>;
    loadState: (payload: FeasibilityProjectPayload) => Promise<FeasibilityReportState>;
    updateStep: (payload: FeasibilityProjectPayload & { step: FeasibilityReportStep }) => Promise<FeasibilityReportState>;
    saveProjectInfo: (payload: FeasibilityProjectPayload & { projectInfo: FeasibilityProjectInfo; clearDownstream?: boolean }) => Promise<FeasibilityReportState>;
    importSources: (payload: FeasibilityProjectPayload) => Promise<{ success: boolean; message?: string; importedSourceIds?: string[]; state: FeasibilityReportState }>;
    readSourceMarkdown: (payload: FeasibilityProjectPayload & { sourceId: string }) => Promise<string>;
    removeSource: (payload: FeasibilityProjectPayload & { sourceId: string }) => Promise<FeasibilityReportState>;
    saveAnalysis: (payload: FeasibilityProjectPayload & { markdown: string }) => Promise<FeasibilityReportState>;
    saveOutlineConfig: (payload: FeasibilityProjectPayload & { outlineTemplate: FeasibilityOutlineTemplate; targetWords: number; referenceDocumentIds: string[] }) => Promise<FeasibilityReportState>;
    saveOutline: (payload: FeasibilityProjectPayload & { outlineData: OutlineData }) => Promise<FeasibilityReportState>;
    saveKeyParameters: (payload: FeasibilityProjectPayload & { markdown: string }) => Promise<FeasibilityReportState>;
    figureAction: (payload: FeasibilityProjectPayload & ({ action: 'check'; ids?: string[]; printArea?: { width: number; height: number } } | import('./figure').FigureRequest)) => Promise<import('./figure').FigureResponse>;
    saveChapterContent: (payload: FeasibilityProjectPayload & { nodeId: string; content: string; expectedContent?: string }) => Promise<FeasibilityReportState>;
    saveContentGenerationOptions: (payload: FeasibilityProjectPayload & { contentGenerationOptions: FeasibilityContentGenerationOptions }) => Promise<FeasibilityReportState>;
    startAnalysis: (payload: FeasibilityProjectPayload) => Promise<FeasibilityBackgroundTaskState>;
    startOutline: (payload: FeasibilityProjectPayload & { outlineTemplate: FeasibilityOutlineTemplate; targetWords: number; referenceDocumentIds: string[] }) => Promise<FeasibilityBackgroundTaskState>;
    startOutlineAdjustment: (payload: FeasibilityProjectPayload & { instruction: string }) => Promise<FeasibilityBackgroundTaskState>;
    startParameters: (payload: FeasibilityProjectPayload) => Promise<FeasibilityBackgroundTaskState>;
    startContent: (payload: FeasibilityProjectPayload & { sectionIds?: string[]; regenerateAll?: boolean; contentGenerationOptions?: FeasibilityContentGenerationOptions }) => Promise<FeasibilityBackgroundTaskState>;
    pauseContent: (payload: FeasibilityProjectPayload) => Promise<FeasibilityBackgroundTaskState>;
    startHumanWriting: (payload: FeasibilityProjectPayload & { sectionIds?: string[] }) => Promise<FeasibilityBackgroundTaskState>;
    getActiveTasks: (payload: FeasibilityProjectPayload) => Promise<{ tasks: FeasibilityBackgroundTaskState[]; state: FeasibilityReportState }>;
    onTaskEvent: (callback: (event: FeasibilityTaskEvent) => void) => () => void;
    clear: (payload: FeasibilityProjectPayload) => Promise<{ success: boolean; message?: string; state: FeasibilityReportState }>;
  };
  duplicateCheck: {
    loadState: () => Promise<DuplicateCheckWorkspaceState>;
    saveFiles: (payload: Pick<DuplicateCheckWorkspaceState, 'tenderFile' | 'tenderAttachments' | 'bidFiles'> & Partial<Pick<DuplicateCheckWorkspaceState, 'step' | 'activeAnalysisTab'>>) => Promise<DuplicateCheckWorkspaceState>;
    saveUiState: (payload: Partial<Pick<DuplicateCheckWorkspaceState, 'step' | 'activeAnalysisTab'>>) => Promise<DuplicateCheckWorkspaceState>;
    updateState: (partial: Partial<DuplicateCheckWorkspaceState>) => Promise<DuplicateCheckWorkspaceState>;
    exportExcel: () => Promise<{ success: boolean; canceled?: boolean; message?: string; path?: string }>;
    clear: () => Promise<{ success: boolean; message?: string; state: DuplicateCheckWorkspaceState }>;
  };
  rejectionCheck: {
    loadState: () => Promise<RejectionCheckWorkspaceState>;
    importDocument: (role: RejectionDocumentRole) => Promise<{ success: boolean; message?: string; state: RejectionCheckWorkspaceState }>;
    importBidDocuments: () => Promise<{ success: boolean; message?: string; state: RejectionCheckWorkspaceState }>;
    importTenderFromTechnicalPlan: (payload?: { projectId?: string; project_id?: string; projectName?: string; workflowKind?: 'technical-plan' | 'existing-plan-expansion' }) => Promise<{ success: boolean; message?: string; state: RejectionCheckWorkspaceState }>;
    importBidFromTechnicalPlan: () => Promise<{ success: boolean; message?: string; state: RejectionCheckWorkspaceState }>;
    removeDocument: (role: RejectionDocumentRole) => Promise<RejectionCheckWorkspaceState>;
    saveUiState: (payload: Partial<Pick<RejectionCheckWorkspaceState, 'step' | 'activeDocumentTab' | 'activeResultTab' | 'activeCheckResultTab' | 'customCheckItems' | 'checkOptions' | 'submissionChecklist'>>) => Promise<RejectionCheckWorkspaceState>;
    updateState: (partial: Partial<RejectionCheckWorkspaceState>) => Promise<RejectionCheckWorkspaceState>;
    exportExcel: () => Promise<{ success: boolean; canceled?: boolean; message?: string; path?: string }>;
    clear: () => Promise<{ success: boolean; message?: string; state: RejectionCheckWorkspaceState }>;
  };
  softwareCopyright: {
    loadState: () => Promise<SoftwareCopyrightState>;
    listCases: (includeArchived?: boolean) => Promise<SoftwareCopyrightCaseList>;
    listExportBatches: () => Promise<SoftwareCopyrightExportBatch[]>;
    openExportBatch: (id: string) => Promise<{ success: boolean; path: string }>;
    getSubmissionReview: () => Promise<SoftwareCopyrightSubmissionReview>;
    saveManualReview: (payload: { checks: SoftwareCopyrightManualReviewChecks; notes?: string }) => Promise<SoftwareCopyrightManualReviewState>;
    saveCodeMaterialReview: (payload: { checks: SoftwareCopyrightCodeMaterialReviewChecks; notes?: string }) => Promise<SoftwareCopyrightState>;
    generateSubmissionGuide: () => Promise<SoftwareCopyrightSubmissionReview>;
    openSubmissionGuideDirectory: () => Promise<{ success: boolean; path: string }>;
    createCase: (payload: { name: string; softwareName?: string; version?: string }) => Promise<SoftwareCopyrightCaseMutationResult>;
    switchCase: (id: string) => Promise<SoftwareCopyrightCaseMutationResult>;
    duplicateCase: (payload: { id: string; name?: string }) => Promise<SoftwareCopyrightCaseMutationResult>;
    deleteCase: (id: string) => Promise<{ item: SoftwareCopyrightCase; state: SoftwareCopyrightState; cases: SoftwareCopyrightCaseList }>;
    renameCase: (payload: { id: string; name: string }) => Promise<{ item: SoftwareCopyrightCase; cases: SoftwareCopyrightCaseList }>;
    setCaseArchived: (payload: { id: string; archived: boolean }) => Promise<{ item: SoftwareCopyrightCase; cases: SoftwareCopyrightCaseList }>;
    selectProject: () => Promise<SoftwareCopyrightSelectResult>;
    saveFields: (fields: Partial<SoftwareCopyrightFields>) => Promise<SoftwareCopyrightState>;
    generateTechnicalFeatures: (payload: { fields: SoftwareCopyrightFields }) => Promise<{ technicalFeatures: string; state: SoftwareCopyrightState }>;
    saveOptions: (options: Partial<SoftwareCopyrightOptions> & {
      fileSelection?: Pick<CodeGenerationState, 'selectedPaths' | 'sortMode'>;
    }) => Promise<SoftwareCopyrightState>;
    saveManualAssetReview: (payload: { checks: SoftwareCopyrightManualAssetReviewChecks; notes?: string }) => Promise<SoftwareCopyrightState>;
    importManualScreenshots: () => Promise<{ success: boolean; message?: string; state: SoftwareCopyrightState }>;
    updateManualScreenshot: (payload: { id: string; caption: string; placement?: string }) => Promise<SoftwareCopyrightState>;
    reorderManualScreenshots: (ids: string[]) => Promise<SoftwareCopyrightState>;
    removeManualScreenshot: (id: string) => Promise<SoftwareCopyrightState>;
    saveAiIllustrationSettings: (payload: { prompt: string; style: 'engineering_diagram' | 'realistic_photo' }) => Promise<SoftwareCopyrightState>;
    generateAiIllustrationPrompt: (payload: { style: 'engineering_diagram' | 'realistic_photo' }) => Promise<{ prompt: string; style: 'engineering_diagram' | 'realistic_photo'; state: SoftwareCopyrightState }>;
    generateAiIllustration: (payload: { prompt: string; style: 'engineering_diagram' | 'realistic_photo'; caption?: string }) => Promise<{ success: boolean; message?: string; state: SoftwareCopyrightState }>;
    regenerateAiIllustration: (payload: { id: string; prompt: string; style: 'engineering_diagram' | 'realistic_photo' }) => Promise<{ success: boolean; message?: string; item?: SoftwareCopyrightAiIllustration; state: SoftwareCopyrightState }>;
    updateAiIllustration: (payload: { id: string; caption: string; placement?: string }) => Promise<SoftwareCopyrightState>;
    reorderAiIllustrations: (ids: string[]) => Promise<SoftwareCopyrightState>;
    removeAiIllustration: (id: string) => Promise<SoftwareCopyrightState>;
    readDraft: (draftKey: string) => Promise<SoftwareCopyrightDraftFile>;
    listDraftVersions: (draftKey: string) => Promise<SoftwareCopyrightDraftVersion[]>;
    compareDraftVersion: (payload: { key: string; versionId: string }) => Promise<SoftwareCopyrightDraftVersionComparison>;
    restoreDraftVersion: (payload: { key: string; versionId: string }) => Promise<SoftwareCopyrightDraftSaveResult>;
    readCodeManifest: () => Promise<SoftwareCopyrightCodeManifest | null>;
    regenerateCodeMaterial: (payload?: { fields?: Partial<SoftwareCopyrightFields>; sourceMode?: 'project' | 'code-generation'; codeExcludedPaths?: string[]; codeIncludedPaths?: string[]; codeClean?: SoftwareCopyrightOptions['codeClean'] }) => Promise<{ state: SoftwareCopyrightState; manifest: SoftwareCopyrightCodeManifest }>;
    saveDraft: (payload: { key: string; content: string }) => Promise<SoftwareCopyrightDraftSaveResult>;
    validateDraft: () => Promise<SoftwareCopyrightDraftValidationResult>;
    startGeneration: (payload?: { fields?: Partial<SoftwareCopyrightFields>; useLocalTemplate?: boolean; useAiImages?: boolean; sourceMode?: 'project' | 'code-generation'; codeExcludedPaths?: string[]; codeIncludedPaths?: string[]; codeClean?: SoftwareCopyrightOptions['codeClean'] }) => Promise<unknown>;
    confirmDraft: () => Promise<SoftwareCopyrightState>;
    exportFinal: (payload?: { exportItems?: SoftwareCopyrightOptions['exportItems'] }) => Promise<unknown>;
    clear: () => Promise<{ success: boolean; message?: string; state: SoftwareCopyrightState }>;
    openOutputDir: () => Promise<{ success: boolean; path: string }>;
    onEvent: (callback: (event: SoftwareCopyrightState) => void) => () => void;
  };
  patentGeneration: {
    listProjects: () => Promise<PatentWorkspaceProjectList>;
    createProject: (payload: { name: string; caseName?: string; topic?: string; applicationType?: PatentCaseInfo['applicationType'] }) => Promise<{ project: PatentWorkspaceProjectList['projects'][number]; state: PatentGenerationState }>;
    switchProject: (projectId: string) => Promise<PatentGenerationState>;
    renameProject: (payload: { id: string; name: string }) => Promise<PatentWorkspaceProjectList>;
    archiveProject: (payload: { id: string; archived: boolean }) => Promise<PatentWorkspaceProjectList>;
    deleteProject: (projectId: string) => Promise<PatentWorkspaceProjectList>;
    loadState: () => Promise<PatentGenerationState>;
    saveCaseInfo: (payload: Partial<PatentCaseInfo>) => Promise<PatentGenerationState>;
    generateTechnicalTopic: (options?: { preview: boolean; caseName: string }) => Promise<PatentGenerationState>;
    selectPatentPoint: (pointId: string) => Promise<PatentGenerationState>;
    generateFactSupplements: (pointId: string) => Promise<PatentGenerationState>;
    saveFactSupplements: (payload: { pointId: string; supplements: NonNullable<PatentPoint['factSupplements']> }) => Promise<PatentGenerationState>;
    selectProject: () => Promise<PatentGenerationSelectProjectResult>;
    startMining: (payload?: { resume?: boolean }) => Promise<PatentGenerationState>;
    pauseMining: () => Promise<PatentGenerationState>;
    stopMining: () => Promise<PatentGenerationState>;
    generateDisclosureDraft: () => Promise<PatentGenerationState>;
    readDisclosureDraft: (draftId?: string) => Promise<PatentDisclosureDraftFile>;
    activateDisclosureDraft: (draftId: string) => Promise<PatentGenerationState>;
    saveWorkingNotes: (payload: Pick<PatentGenerationState, 'caseId' | 'priorArtSourceText' | 'revisionInstruction' | 'revisionKind'>) => Promise<PatentGenerationState>;
    saveDisclosureDraft: (payload: { id: string; content: string }) => Promise<PatentGenerationState>;
    generatePriorArtAnalysis: (payload: { sourceText: string }) => Promise<PatentGenerationState>;
    savePriorArtMarkdown: (markdown: string) => Promise<PatentGenerationState>;
    generateRevision: (payload: { kind: 'merge' | 'correct'; instruction: string }) => Promise<PatentRevisionResult>;
    clear: () => Promise<{ success: boolean; state: PatentGenerationState }>;
    onEvent: (callback: (event: PatentGenerationState) => void) => () => void;
  };
  plugins: {
    list: () => Promise<InstalledPluginRecord[]>;
    importPackage: () => Promise<PluginMutationResult>;
    enable: (pluginId: string) => Promise<PluginMutationResult>;
    disable: (pluginId: string) => Promise<PluginMutationResult>;
    uninstall: (pluginId: string, options?: { removeData?: boolean }) => Promise<PluginMutationResult>;
    request: <TResult = unknown>(pluginId: string, method: string, params?: unknown) => Promise<TResult>;
    onEvent: (callback: (event: PluginEvent) => void) => () => void;
  };
  tasks: {
    startBidSectionExtraction: (payload: unknown) => Promise<unknown>;
    startBidAnalysis: (payload: unknown) => Promise<unknown>;
    pauseBidAnalysis: (payload: TechnicalPlanProjectPayload) => Promise<unknown>;
    resumeBidAnalysis: (payload: TechnicalPlanProjectPayload) => Promise<unknown>;
    stopBidAnalysis: (payload: TechnicalPlanProjectPayload) => Promise<unknown>;
    startBlindCheck: (payload: { aiReview: boolean }) => Promise<Blind.BlindCheckTaskState>;
    startBlindCheckFix: (payload: { ai: boolean }) => Promise<Blind.BlindCheckTaskState>;
    startBlindCheckPresetExtraction: (payload: { source: string; filePath?: string }) => Promise<Blind.BlindCheckTaskState>;
    startOutlineGeneration: (payload: unknown) => Promise<unknown>;
    pauseOutlineGeneration: (payload: unknown) => Promise<unknown>;
    answerOutlineQuestion: (payload: { taskId: string; questionId: string; answer: { bookDecisions?: {id:string; mode:import('./outline').BookMode; description?:string}[]; items?: { id: string; title: string; description?: string }[]; selectedIds?: string[]; leafTargets?: Record<string,number>; action?: string; instructions?: string } }) => Promise<unknown>;
    resumeOutlineGeneration: (payload: unknown) => Promise<unknown>;
    stopOutlineGeneration: (payload: unknown) => Promise<unknown>;
    startGlobalFactsGeneration: (payload: unknown) => Promise<unknown>;
    reviewChangedContent: <T extends {projectId:string; workflowKind:'technical-plan'} & (
      {action:'preview'} | {action:'start'; stamp:string} | {action:'stop'; taskId:string}
    )>(payload:T) => Promise<T extends {action:'preview'} ? {count:number; groups:number; eligible:number; reused:number; oversized:number; stamp:string} : unknown>;
    originalPlanMaterials: <T extends import('./contracts/originalMaterials').MaterialRequest>(payload: T) =>
      Promise<import('./contracts/originalMaterials').MaterialResponse<T>>;
    previewPlanExpansion: (payload: unknown) => Promise<import('./contracts/technicalPlan').ExpansionConfirmation | import('./contracts/technicalPlan').UnavailableReferences>;
    suggestExpansionDirection: (payload: {row:import('./contracts/technicalPlan').ExpansionPlanRow; requirement:string}) => Promise<string>;
    retryContentGeneration: (payload: unknown) => Promise<unknown>;
    startContentGeneration: (payload: unknown) => Promise<unknown>;
    pauseContentGeneration: (payload?: unknown) => Promise<unknown>;
    stopContentGeneration: (payload?: unknown) => Promise<unknown>;
    startRejectionItemsExtraction: (payload: unknown) => Promise<unknown>;
    controlRejectionCheck: (taskId: string, action: 'pause' | 'resume' | 'stop') => Promise<unknown>;
    startRejectionCheck: (payload: unknown) => Promise<unknown>;
    startDuplicateAnalysis: (payload: unknown) => Promise<unknown>;
    stopDuplicateAnalysis: (taskId: string) => Promise<boolean>;
    getActiveTasks: () => Promise<unknown[]>;
    onTaskEvent: <TState = unknown, TRejectionCheckState = unknown, TDuplicateCheckState = unknown>(callback: (event: TaskEvent<TState, TRejectionCheckState, TDuplicateCheckState>) => void) => () => void;
  };
  bidTemplates: {
    setDefault: (id: string) => Promise<BidExportTemplateRecord[]>;
    list: () => Promise<BidExportTemplateRecord[]>;
    get: (templateId: string) => Promise<BidExportTemplateRecord | null>;
    create: (config: BidExportTemplateConfig) => Promise<BidExportTemplateRecord>;
    duplicate: (templateId: string, includeSource?: boolean) => Promise<BidExportTemplateRecord>;
    update: (templateId: string, config: BidExportTemplateConfig) => Promise<BidExportTemplateRecord>;
    delete: (templateId: string) => Promise<{ success: boolean; message: string }>;
    selectCoverLogo: () => Promise<{ canceled: boolean; path?: string; dataUrl?: string }>;
    getCoverLogoPreview: (filePath: string) => Promise<{ dataUrl: string }>;
    export: (templateId: string, includeSource?: boolean) => Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string }>;
    import: () => Promise<{ success: boolean; canceled?: boolean; path?: string; renamed?: boolean; template?: BidExportTemplateRecord; message?: string }>;
    importWord: () => Promise<{ success: boolean; canceled?: boolean; template?: BidExportTemplateRecord; message?: string }>;
  };
  systemFonts: {
    list: () => Promise<string[]>;
  };
  export: {
    getPreparedBusinessStatus: (key: string) => Promise<boolean>;
    saveBusinessDraftWord: (payload: { content: string; prepareKey?: string }) => Promise<string | null>;
    inspectBidQuality: (projectId: string) => Promise<BidQualityReport>;
    saveBidQuality: (payload: { projectId: string; fingerprint: string }) => Promise<{ success: boolean; canceled?: boolean; message: string; warnings?: string[] }>;
    inspectResponseTables: (projectId?: string) => Promise<ResponseWorkspace>;
    submitResponseTable: (payload: ResponseSubmit) => Promise<{ success: boolean; canceled?: boolean; message: string; warnings?: string[] }>;
    getScoringCoverageReport: (payload: { kind?: 'deviation' | 'scoring'; workflowKind: TechnicalPlanWorkflowKind; projectId?: string }) => Promise<{
      status: 'current' | 'stale' | 'missing' | 'partial'; content: string; total?: number;
      rows?: Array<{title:string; label:string; source:string; notes:string[]; evidence:Array<{id:string; title:string; quote:string}>}>;
    }>;
    resetBusinessSession: (key: string) => Promise<unknown>;
    loadBusinessSession: (key: string) => Promise<{ tableRows?: BusinessTableBatch[]; quotes?:import('../utils/bidQuote.mjs').QuoteDraft[]; template: Awaited<ReturnType<YuDuBidBridge['export']['selectBusinessTemplate']>>; formSource: Awaited<ReturnType<YuDuBidBridge['export']['inspectTenderForms']>>; values: Record<string, string>; companyId: string; attachmentIds: Omit<BusinessCredentialSelection, 'companyId'>; selectedForms: string[]; preserveNumbers?: boolean; formDraft: string | null } | null>;
    saveBusinessSession: (key: string, payload: { tableRows?: BusinessTableBatch[]; quotes?:import('../utils/bidQuote.mjs').QuoteDraft[]; values: Record<string, string>; companyId: string; attachmentIds: Omit<BusinessCredentialSelection, 'companyId'>; selectedForms: string[]; preserveNumbers?: boolean; formDraft: string | null; formSourceActive: boolean }) => Promise<boolean>;
    inspectTenderForms: (projectKey?: string) => Promise<{ name: string; sourceKind?: 'original-word' | 'reconstructed'; candidates: Array<{ id: string; title: string; tableCount: number; preview: string }> } | null>;
    readTenderFormDraft: (ids: string[]) => Promise<string>;
    useTenderForms: (ids: string[], editedMarkdown?: string, preserveNumbers?: boolean) => Promise<{ name: string; fields: string[]; tables?: BusinessTable[]; fixed?: Record<string,string>; locations?: import('../utils/bidQuote.mjs').FieldLocations; profileBindings: Partial<Record<string, keyof CredentialLibraryProfile>>; attachmentSlots: BusinessAttachmentSlots } | null>;
    selectBusinessTemplate: () => Promise<{ name: string; fields: string[]; tables?: BusinessTable[]; fixed?: Record<string,string>; locations?: import('../utils/bidQuote.mjs').FieldLocations; profileBindings: Partial<Record<string, keyof CredentialLibraryProfile>>; attachmentSlots: BusinessAttachmentSlots } | null>;
    fillBusinessTemplate: (values: Record<string, string>, attachments?: BusinessCredentialSelection, prepareKey?: string, tableRows?: BusinessTableBatch[]) => Promise<string | null>;
    previewWord: (payload: { project_name?: string; projectId?: string; documentProfile?: 'feasibility-report'; outline: OutlineItem[] }) => Promise<string>;
    exportWord: (payload: unknown) => Promise<WordExportResult>;
    showExportFile: (filePath: string) => Promise<{ success: boolean; path: string }>;
    reviewBidDocument: import('./contracts/bidOutput').ReviewBidDocument;
    checkWordLayout: (filePath: string, chapters?:import('./contracts/bidOutput').ChapterPointer[]) => Promise<WordLayoutAuditResult>;
    onWordExportProgress: (callback: (event: WordExportProgressEvent) => void) => () => void;
  };
}
