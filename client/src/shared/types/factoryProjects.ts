export interface FactoryRecoveryProposal {failureKind?:'connection'|'stalled'|'output_limit';diagnosticCode?:string;userQuestion?:string;evidence?:{repeatedReads:{path:string;count:number}[];lastFailure?:{action:string;script?:string;command?:string;path?:string;exitCode?:number;output?:string}};reason:string;analysis:string;steps:string[];impact:string;modelGenerated:boolean;routineDecisionsDelegated?:boolean;autoContinue?:boolean}
export type FactoryCodingExecutor = 'model' | 'codex' | 'claude' | 'gemini' | 'opencode' | 'qwen';
export interface FactoryCliExecutor { id: Exclude<FactoryCodingExecutor, 'model'>; name: string; installUrl: string }
export interface FactoryCliDetection { executor: string; available: boolean; mcp?:{available:boolean;reason?:string}; version?: string; reason?: string; installUrl?: string; path?: string; checkedAt?: string; isolation?: { available: boolean; kind?: string; message: string; imageId?: string; endpoint?: string } }
export interface FactoryProjectSummary { id: string; name: string; root: string; managedWorkspace?: boolean }
export interface FactoryExecutionFileDiff { file: string; before?: string; after?: string }
export interface FactoryExecutionEvent {
  waitSeconds?: number;
  retry?: number;
  skillLoadMode?: 'preload' | 'tool' | 'reuse';
  reused?: boolean;
  failureCode?:string;sourceHashBefore?:string;sourceHashAfter?:string;
  deferredCheck?: boolean;fileChanges?:FactoryExecutionFileDiff[];estimatedTokens?:number;inputTokens?:number;skillName?:string;skillId?:string;skillRevision?:number;output?:string;truncated?:boolean;command?:string;exitCode?:number|null;commandRunId?:string;content?:string;turn:number;action:string;phase?:'started'|'completed';path?:string;script?:string;server?:string;tool?:string;success?:boolean;error?:string;at:string}
interface FactorySkillVersion { id: string; name: string; revision: number }
export interface FactorySkillEvidence {
  action: 'read' | 'read_many' | 'write' | 'command' | 'run' | 'mcp';
  target?: string;
  turn: number;
}
export interface FactorySkillTrace {
  boundSkills?: FactorySkillVersion[];
  injectedSkills?: FactorySkillVersion[];
  loadedSkills?: (FactorySkillVersion & {mode?: 'preload' | 'tool'; included?: string[]; readFiles?: string[]})[];
  skillUsage?: (FactorySkillVersion & {purpose: string; evidence?: FactorySkillEvidence})[];
}
export interface FactoryCommandRun extends FactorySkillTrace {
  modelUsage?: { requests:number; promptTokens:number; cachedTokens:number; completionTokens?:number; totalTokens?:number };
  modelPendingSince?: string;
  failureCode?:string;recovery?:FactoryRecoveryProposal;
  eventsTruncated?:boolean;eventCount?:number;
  question?:{kind?:'recovery';recovery?:FactoryRecoveryProposal;id:string;fingerprint:string;createdAt:string;questions:{id:string;question:string;options?:{label:string;value:string}[];recommendation?:{value:string;reason:string}}[]};
  completionTask?:{id:string;plan?:import('./factoryConversations').FactoryTaskPlan};deliveryValidation?:import('./factoryConversations').FactoryDeliveryValidation;
  versionBefore?:string;versionAfter?:string;versionError?:string;
  writtenFiles?:string[];
  sourceHashBefore?:string;sourceHashAfter?:string;evidenceError?:string;
  events?:FactoryExecutionEvent[];
  mcpCalls?:{action:'mcp';server:string;tool:string;success:boolean;at:string}[];
  codingModel?: { mode: 'global' | 'custom'; revision: number; modelName?: string };
  executor?: FactoryCodingExecutor; model?: string; review?: boolean; deliveryId?: string; diagnostic?: { code: string; message: string; suggestion: string };
  permissions?: import('./factoryConversations').FactoryPermissionMode; isolation?: 'docker'|'seatbelt'|'bwrap'|'full-access'; scriptEvidence?: { script: string; isolation: string; status: string; exitCode: number | null; at: string; output?: string }[];
  kind?: 'coding' | 'script'; scriptHash?: string; scriptConfig?: import('./factoryRequirements').FactorySopScript; timedOut?: boolean; request?: string; result?: string;
  parentRunId?: string;
  id: string; script: string; command: string;
  status: 'running' | 'stopping' | 'passed' | 'failed' | 'stopped' | 'interrupted' | 'waiting';
  startedAt: string; finishedAt?: string; exitCode?: number | null; output: string; truncated: boolean; error?: string;
}
export interface FactoryProject extends FactoryProjectSummary {
  delivery?: FactoryCodingDelivery; deliveryHistory?: FactoryCodingDelivery[];
  sopOwner?: string; sourceRepository?: { head: string; clean: boolean };
  autoVersion?:{enabled:boolean;commit?:string;savedAt?:string;error?:string};scriptFile?:string;scriptDirectory?:string;
  createdAt: string; packageHash?: string; scripts: { name: string; command: string }[]; runs: FactoryCommandRun[];
}
export interface FactoryProjectFile { file: string; content: string; hash: string }
export interface FactoryProjectFiles { items: { name: string; path: string; directory: boolean }[]; truncated: boolean }
export interface FactoryProjectGit { turn?: FactoryTurnSnapshot; changeStats?:{baselineRunId:string;files:{path:string;added:number|null;removed:number|null}[]}; lastVersionDiff?:string; versions?:{commit:string;at:string;label:string}[];autoVersion?:{enabled:boolean;commit?:string;error?:string}; available: boolean; reason?: string; status?: string; diff?: string; staged?: string }

export interface FactoryCodingDelivery {
  id: string; request: string; model?: string; executor?: FactoryCodingExecutor; script: string; packageHash: string;
  status: 'running' | 'waiting' | 'completed' | 'failed' | 'stopped' | 'interrupted';
  stage: 'coding' | 'review' | 'test' | 'accept'; attempt: number; maxAttempts: number; runIds: string[];
  createdAt: string; finishedAt?: string; reviewDecision?: string; sourceHash?: string; note?: string; error?: string;
}

export interface FactoryCodingModelConfig {
  apiProtocol?: 'auto'|'chat'|'responses'; name?: string; tested?: boolean; mode: 'global' | 'custom'; revision: number; provider: 'custom' | 'ollama'; baseUrl: string; modelName: string; hasApiKey: boolean; outputLimit: number; requestMode: 'normal' | 'stream';
}
export interface FactoryCodingModelInput extends Omit<FactoryCodingModelConfig, 'revision' | 'hasApiKey' | 'tested'> { name?: string; scope?: string; expectedRevision: number; apiKey?: string; clearApiKey?: boolean }

export interface FactoryTurnSnapshot {runId:string;available:boolean;before?:string;after?:string;reason?:string;files:{path:string;kind:'added'|'modified'|'deleted'}[];diff:string;diffError?:string;truncated?:boolean}
export interface FactoryWorkbench {turn?:FactoryTurnSnapshot;project:FactoryProject;files:string[];truncated:boolean;sourceHash?:string;evidenceError?:string;previewEntries:string[];applicationPreviewAddress?:string}

export interface FactoryApplicationPreviewState {
  projectId: string;
  status: 'idle' | 'preparing' | 'ready' | 'stopping' | 'stopped' | 'failed' | 'interrupted';
  stage: string;
  mode?: 'application' | 'static' | 'external';
  sourceHash?: string;
  outdated?: boolean;
  entry?: string;
  url?: string;
  ports?: number[];
  note?: string;
  error?: string;
  logs?: string;
  runIds?: string[];
  createdAt?: string;
  updatedAt?: string;
}
