import type { FactoryDevelopmentAction, FactoryRepositorySummary } from './factoryRequirements';
export interface FactoryTaskPlanItem {documentCode?:string;id:string;kind:'work'|'requirement'|'design'|'test'|'check'|'custom';title:string;status:'pending'|'in_progress'|'completed'|'blocked';reason?:string;evidence:{file?:string;hash?:string;command?:string;runId?:string}[]}
export interface FactoryTaskPlan {revision:number;items:FactoryTaskPlanItem[]}
export interface FactoryArtifactImpact {file:string;hash:string;status:'current'|'stale'|'unknown';changed:string[];dependencies:string[]}
export interface FactoryDeliveryValidation {passed:boolean;expected:string[];artifacts:{file:string;hash:string;kind?:string;documentCode?:string;format?:'markdown'|'word';reused?:boolean}[];audits:{file:string;hash:string;runId:string;passed:boolean}[];issues:string[];limitations:string[]}
export interface FactoryPendingQuestion {kind?:'recovery';recovery?:import('./factoryProjects').FactoryRecoveryProposal;id:string;taskId:string;sourceMessageId:string;createdAt:string;questions:{id:string;question:string;options?:{label:string;value:string}[];recommendation?:{value:string;reason:string}}[]}
export interface FactoryProjectMemory {revision:number;total:number;facts:{id:string;key:string;text:string;kind:'configured'|'observed'|'user';source:string;sourceId:string;hash?:string;messageId?:string;at:string}[]}
export interface FactoryChatProject {id:string;name:string;revision:number;context:FactoryProjectContext;sourceProjectId?:string;sourceName?:string;sourcePath?:string;conversationCount:number;createdAt:string;updatedAt:string}
export interface FactoryWorkflowControl {id:string;requirementId:string;title:string;operation:'pause'|'resume'|'retry'|'takeover'|'inspect';status:string;stage?:string;snapshot:string;createdAt:string;receipt?:FactoryWorkflowControlReceipt}
export interface FactoryWorkflowControlReceipt {state:'executing'|'completed'|'failed'|'interrupted';status?:string;stage?:string;conversationId?:string;checkpointId?:string;error?:string;at:string}
export interface FactoryConversationModels {selectedId:string;options:{id:string;name:string;modelName:string;available:boolean}[]}
export interface FactoryWorkflowProposal {workflowId:string;version:number;name:string;title:string;description:string;stages:{name:string;type:string;parallelGroup?:string}[]}
export interface FactoryProjectContext {name:string;goal:string;stack:string;conventions:string;references:FactoryConversationReference[]}
export interface FactoryConversationReference {hasScripts?:boolean;fileCount?:number;archive?:{files:number;skipped:number};bytes?:number;mime?:string;hash?:string;kind:'attachment'|'role'|'skill'|'requirement'|'sop'|'repository';id:string;name?:string;revision?:number;description?:string;roleKind?:'text'|'development';data?:unknown}
import type { FactoryProject } from './factoryProjects';
export interface FactoryConversationSummary { chatProjectId?:string; linkedTasks?:{decisions?:number;selection?:number;batchReview?:number;batchRevision?:number;blocked?:number;running:number;waiting:number;attention:number}; id: string; title: string; status: string; updatedAt: string; queuedCount?:number; queuePaused?:boolean }
export type FactoryPermissionMode='read'|'workspace'|'full';
export interface FactoryQueuedMessage {permissions?:FactoryPermissionMode;
  id:string; text:string; references:FactoryConversationReference[]; allowDevelopment:boolean;
  status:'pending'|'cancelled'; revision:number; queuedAt:string; trigger?:'message'|'steer';
}
export interface FactoryConversation extends FactoryConversationSummary {
  chatProject?:{id:string;name:string;revision:number;sourceProjectId?:string};
  permissions?:FactoryPermissionMode; activePermissions?:FactoryPermissionMode;
  modelResourceId?:string;
  modelInfo?:{model:string;provider?:string;source:'global'|'custom'};errorDetail?:string;
  live?: {messageId:string;content:string;reasoning:string;status:string};
  pendingQuestion?:FactoryPendingQuestion;
  executionTask?:{plan?:FactoryTaskPlan;artifactImpact?:FactoryArtifactImpact[];validation?:FactoryDeliveryValidation;id:string;request:string;task:string;status:'pending'|'running'|'completed';error?:string;lastRunId?:string;outputs?:string[]};
  projectMemory?:FactoryProjectMemory;
  contextState?:{estimatedTokens:number;inputTokens:number;contextTokens:number;source:string;compactions:number;memoryFacts:number;skills:{id:string;name?:string;revision?:number;status:string}[]};
  lastUsage?:{input:number|null;output:number|null;cached:number|null};
  contextSummary?: {generation?:number;content:string;throughMessageId:string;at:string;messageCount:number};
  projectContext?:FactoryProjectContext;
  requirements?:{id:string;title:string;status:string;developmentAction?:FactoryDevelopmentAction;repository?:FactoryRepositorySummary;sourceMessageId?:string}[];
  messages: { permissions?:FactoryPermissionMode; id: string; role: 'user' | 'assistant'; executionIntro?:string; replyToId?:string; pending?:boolean; workflowProposal?:FactoryWorkflowProposal; workflowControl?:FactoryWorkflowControl; content: string; reasoning?:string; references?:FactoryConversationReference[]; allowDevelopment?:boolean; status?:string; error?:string; trigger?:'message'|'steer'; queuedAt?:string; at: string; runId?: string }[];
  queue?:FactoryQueuedMessage[]; queuePaused?:boolean; steerId?:string; activeMessageId?:string;
  phase?: 'discussion' | 'workspace' | 'collaboration';
  runtime?: 'native' | 'docker'; dockerImage?: string;
  executor?: 'model' | 'codex' | 'claude' | 'gemini' | 'qwen' | 'opencode'; model?: string;
  cliTurns?: { mode: string; at: string; isolation: string; resumed: boolean; exitCode: number }[];
  draftReferences?:FactoryConversationReference[];roleCalls?:{id:string;messageId:string;roleName:string;revision:number;task:string;status:string;output?:string;error?:string;capability:string;projectId?:string;runId?:string;executor?:string;runtime?:'native'|'docker';scriptEvidence?:{script:string;status:string;exitCode?:number}[]}[];
  takeoverRequirementId?:string;sourceProjectId?:string;
  draft: string; error?: string; workspace?: FactoryProject; runId?: string;
}

export interface FactoryConversationCliStatus { executor: string; available: boolean; supported: boolean; version?: string; reason?: string; installUrl?: string; isolation?: { available: boolean; kind?: string; message: string; imageId?: string; endpoint?: string } }

export interface FactoryCheckpoint {id:string;name:string;at:string;bytes:number;fileCount:number;projectId:string}

export interface FactoryScheduleInput {id?:string;expectedRevision?:number;name:string;text:string;kind:'conversation'|'sop';repeat:'once'|'interval'|'daily';intervalMinutes?:number;time?:string;at?:string;timeoutMinutes:number;sourceProjectId?:string;workflowId?:string;enabled:boolean}
export interface FactorySchedule extends FactoryScheduleInput {id:string;revision:number;nextAt?:number;timezone:string;runs:{id:string;kind:'conversation'|'sop';status:string;targetId?:string;startedAt:string;error?:string}[]}

export interface FactoryAttachmentArchive {name:string;skipped:number;files:{path:string;kind:string;bytes:number;characters?:number;reason?:string}[]}
export interface FactoryAttachmentFile {file:string;kind:string;content?:string;image?:string;offset:number;total:number}
