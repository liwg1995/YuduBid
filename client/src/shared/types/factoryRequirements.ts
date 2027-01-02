import type { FactoryRoleTools } from './factoryRoleAssets';
import type { FactoryCodingExecutor, FactoryProject, FactorySkillTrace } from './factoryProjects';
export interface FactoryRequirementNode { roleName?: string; roleExecutor?: string; roleModel?: string; parallelGroup?: string; id: string; name: string; type: string; artifact?: string; rejectTo?: string }
export interface FactoryRequirementWorkflow { id: string; name: string; description?: string; version: number; published?: boolean; builtin?: boolean; source: { repository: string; path: string; sha: string; derivedFrom?: string; custom?: boolean }; nodes: FactoryRequirementNode[] }
export interface FactoryRepositorySummary { checkFailed?: boolean; category: 'local' | 'prepared' | 'pushed' | 'linked' | 'open' | 'closed' | 'merged' | 'changed' | 'attention'; status: string; remote?: string; branch?: string; commit?: string; pullRequestUrl?: string; checkedAt?: string; branchExists?: boolean; draft?: boolean; error?: string; localCommittedAt?: string; pushedAt?: string }
export type FactoryDevelopmentAction = 'select' | 'review' | 'revise' | 'blocked';
export interface FactoryArchivedBatch { id: string; modules: string[]; automatic?: boolean; confirmedAt?: string }
export interface FactoryArchivedChanges {
  source: 'version' | 'record';
  files: { path: string; kind: 'added' | 'modified' | 'deleted' | 'recorded' }[];
  truncated: boolean;
  report: string;
}
export interface FactoryRequirementSummary {cursor?:number; nodeCount?:number; technicalRecovery?:string; budgetPause?:boolean; confirmedArtifacts?:{id:string;nodeId?:string;path:string;stage:string}[]; confirmedBatches?:FactoryArchivedBatch[]; developmentAction?:FactoryDevelopmentAction; pendingDecision?:string; originConversation?:{deleted?:boolean;id:string;title:string;requestId?:string;key?:string;messageId:string;excerpt:string;truncated:boolean;at:string}; parentRequirementId?: string; repository?: FactoryRepositorySummary; id: string; title: string; status: string; updatedAt: string; workflowName: string; stage?: string }
export interface FactoryRepositoryTarget {targetId:string;projectId:string;delivery:FactoryRepositoryDelivery}
export interface FactoryRequirement extends FactoryRequirementSummary {
  tokenBudget?:number;
  metrics?:FactoryTaskMetrics;
  criteria?:FactoryCriterion[];
  reportRecoveryRunId?: string;
  developmentBaseline?: boolean;
  developmentCheckFailures?: string[];
  progressSnapshot?:boolean;
  progressCompatibility?:boolean;
  developmentPlan?:FactoryDevelopmentPlan;
  reviewId?:string; round?:number; invalidatedArtifactIds?:string[];
  reviews?:{id:string;reviewId:string;nodeId:string;round:number;decision:'approve'|'return';note:string;at:string;targetNodeId?:string;artifactIds:string[]}[];
  previews?: {kind?:'static'|'development';development?:{status:string;error?:string;runId?:string;port?:number};spaFallback?:boolean;status?:string;id:string;nodeId:string;entry:string;bytes:number;createdAt:string}[];
  parentHandoff?: {input:string;artifacts:string[]};
  children?: {id:string;nodeId:string;title:string;workflowName:string;status:string;stage?:string;error?:string;version:number}[];
  repositoryTargets?: FactoryRepositoryTarget[];
  repositoryDelivery?: FactoryRepositoryDelivery;
  description: string; sourceMode: 'new' | 'existing'; sourceProjectId?: string; executor: FactoryCodingExecutor; model?: string; runtime?: 'native' | 'docker'; dockerImage?: string; dockerImageId?: string; dockerEndpoint?: string; cursor: number; error?: string;
  workflow: { id: string; name: string }; nodes: FactoryRequirementNode[]; workspace?: FactoryProject;
  artifacts: { id: string; nodeId: string; path: string; content: string; hash: string; at: string; runId?: string; sourceHash?: string; checkRunIds?: string[] }[];
  attempts: { kind?: 'development-plan' | 'revision-check' | 'parallel-pilot'; script?: string; batchId?: string; childRequirementId?: string; projectId?: string; nodeId: string; runId: string; at: string; round: number; artifactError?: string }[];
}
export interface FactoryRequirementInput { acceptanceCriteria?:string[]; tokenBudget?:number;  title: string; description: string; workflowId: string; sourceMode: 'new' | 'existing'; sourceProjectId?: string; executor?: FactoryCodingExecutor; model?: string; runtime?: 'native' | 'docker'; dockerImage?: string }

export type FactoryScmProvider = 'git' | 'github' | 'gitlab' | 'gitcode' | 'gitee' | 'gitea';
export interface FactoryScmConnection { provider: FactoryScmProvider; webUrl?: string; apiBaseUrl?: string; repository: string; hasToken: boolean; requestLabel?: string }
export interface FactoryScmSavedConnection extends FactoryScmConnection { projectId?: string; remote?: string; id: string; savedAt?: string }
export interface FactoryRepositoryRemoteStatus { checkedAt: string; branchExists: boolean; headCommit?: string; matchesPreview?: boolean; pullRequest?: { state: 'open' | 'closed' | 'merged'; draft: boolean; headCommit?: string; matchesPreview?: boolean } }
export interface FactoryRepositoryBinding { repositoryPath?: string; localOnly?: boolean; platform?: FactoryScmProvider; repository?: string; webUrl?: string; projectId: string; baseBranch: string; baseCommit: string; remote: string; github?: string; authorName: string; authorEmail: string; branch: string }
export interface FactoryRepositoryDelivery extends Partial<FactoryRepositoryBinding> { id: string; status: string; remoteStatus?: FactoryRepositoryRemoteStatus; remoteCheckError?: string; scm?: FactoryScmConnection; pullRequestDraft?: boolean; previewId?: string; commit?: string; sourceHash?: string; stat?: string; diff?: string; preparedAt?: string; localCommittedAt?: string; pushedAt?: string; pullRequestUrl?: string; error?: string }

export interface FactorySopScript { mode?: 'inline' | 'file'; code?: string; runner: 'node' | 'python' | 'shell'; file: string; args: string[]; timeoutSeconds: number }
export interface FactorySubSop {name?:string;workflowId:string;version:number;input:string;output:string}
export interface FactorySopNode { preview?: {kind?:'static'|'development';script?:string;preset?:'vite'|'next'|'generic';startupSeconds?:number;directory:string;entry:string;spaFallback?:boolean}; subflow?: FactorySubSop; script?: FactorySopScript; parallelGroup?: string; id: string; name: string; type: 'agent' | 'approval' | 'script' | 'sop' | 'preview'; agentId?: string; maxAttempts: number; rejectTo?: string; position: { x: number; y: number }; artifactOutputs?: { name: string; path: string; mediaType: string; required: boolean }[] }
export interface FactorySopDraft { workflow: { id: string; name: string; description: string; version: number; nodes: FactorySopNode[]; edges: { id: string; source: string; target: string; when: string }[] }; roles: FactoryRoleSnapshot[] }
export interface FactorySopTemplate { id: string; baseId: string; builtin?: boolean; revision: number; draft: FactorySopDraft; versions: { version: number; publishedAt: string; workflow?: FactorySopDraft['workflow']; roles?: FactorySopDraft['roles'] }[] }

export interface FactoryRoleTextModelSelection {mode:'custom';revision:number;profileId:string}
export interface FactoryRole extends FactoryRoleTools {kind?:'text'|'development';resourceId?:string;resourceRevision?:number;resourceName?:string;runtime?:'native'|'docker';dockerImage?:string;dockerImageId?:string;dockerEndpoint?:string;textModelScope?:string;textModelSelection?:FactoryRoleTextModelSelection;textModelName?:string;id:string;name:string;description:string;prompt:string;executor:'inherit'|import('./factoryProjects').FactoryCodingExecutor;model?:string;artifactPath:string;revision:number;builtin?:boolean;updatedAt?:string;archived?:boolean}
export interface FactoryRoleSnapshot extends FactoryRoleTools {kind?:'text'|'development';resourceId?:string;resourceRevision?:number;resourceName?:string;runtime?:'native'|'docker';dockerImage?:string;dockerImageId?:string;dockerEndpoint?:string;textModelSelection?:FactoryRoleTextModelSelection;textModelName?:string;id:string;prompt:string;executor?:FactoryRole['executor'];model?:string;libraryId?:string;libraryRevision?:number;name?:string}

export interface FactoryExecutionResource {mcp?:{available:boolean;reason?:string};legacyRoleId?:string;runtime?:'native'|'docker';dockerImage?:string;id:string;kind:'model'|'cli';name:string;revision:number;tested:boolean;executor:FactoryCodingExecutor;model?:string;modelName?:string;baseUrl?:string;message?:string}
export interface FactoryExecutionDefaults {revision:number;textResourceId:string;developmentResourceId:string}

export interface FactoryDevelopmentPlan {revision:number;status:'ready'|'running'|'review'|'completed';mode:'step'|'selected'|'all';queuedModuleIds?:string[];modules:{id:string;name:string;scope:string;acceptance:string;layers?:('frontend'|'backend')[];previewRoute?:string;previewEntry?:string;hasPagePreview?:boolean;parallelFile?:string;checks?:string[];humanReview?:boolean;dependencies:string[];status:'pending'|'running'|'review'|'completed'}[];batches:{id:string;moduleIds:string[];status:string;note:string;runId?:string;report?:string;reviewNote?:string;startedAt:string;finishedAt?:string;decision?:string;blockedReason?:string;stalledRetry?:{sourceHash:string;note?:string;strategy?:'FACTORY_FOCUSED_VERIFICATION'};previewId?:string;previewElapsedMs?:number;parallelError?:string;previewError?:string;deferredChecks?:string[];verification?:{script:string;status:string;regressionFile?:string;exitCode?:number;error?:string}[];execution?:FactorySkillTrace&{model?:{modelName?:string};executor?:string;usage?:{requests:number;promptTokens:number;cachedTokens:number;cacheReportedRequests?:number};recovery?:{repairs:number;waitSeconds:number;analysisMs?:number};sourceBefore?:string;sourceAfter?:string;inputs?:{path:string;hash:string}[];outputHash?:string}}[]}
export interface FactoryDevelopmentUpdate {id:string;expectedRevision:number;action:'start'|'approve'|'revise'|'revise-and-retry'|'retry-revision'|'recover-report';mode?:FactoryDevelopmentPlan['mode'];moduleIds?:string[];note?:string;expectedRunId?:string}

export interface FactoryGithubFlow {id?:string;status:string;userCode?:string;verificationUrl?:string;expiresAt?:number;message?:string}

export interface FactoryBrowserPlan { route:string; actions:string; expected:string }
export interface FactoryCaseReceipt {
  id:string; method:'manual'|'browser'; at:string; sourceHash:string; reviewId:string;
  plan?:FactoryBrowserPlan; passed:boolean; actual:string; screenshot?:boolean;
}
export interface FactoryCriterion { id:string; text:string; history:FactoryCaseReceipt[] }
export interface FactoryAcceptanceResult { criteria?:FactoryCriterion[]; sourceHash?:string; image?:string }
export type FactoryAcceptanceInput = {id:string;expectedReviewId?:string} & (
  | {action:'append';text:string}
  | {action:'inspect'}
  | {action:'screenshot';caseId:string;receiptId:string}
  | {action:'manual';caseId:string;actual:string;passed:boolean;expectedHash:string}
  | {action:'browser';caseId:string;plan:FactoryBrowserPlan;expectedHash:string}
);
export interface FactoryTaskMetrics {
  total:number; unknown:number;
  stages:{nodeId:string;duration:number;requests:number;input:number;output:number;cached:number;tokens:number;unknown:number}[];
}
