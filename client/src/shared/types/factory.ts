export type FactoryStatus = 'ready' | 'running' | 'pausing' | 'paused' | 'waiting' | 'failed' | 'completed';

export type FactoryConditionOperator = 'has-output' | 'contains' | 'not-contains';

export interface FactoryStageCondition {
  sourceStepId: string;
  operator: FactoryConditionOperator;
  keyword?: string;
}

export type FactoryConditionMatch = 'all' | 'any';

export interface FactoryConditionGroup {
  match: FactoryConditionMatch;
  rules: FactoryStageCondition[];
}

export type FactoryStepCondition = FactoryStageCondition | FactoryConditionGroup;

export interface FactoryConditionRuleCheck {
  sourceStepId: string;
  sourceOutputId?: string;
  passed: boolean;
  reason: string;
}

export type FactoryConditionCheck = FactoryConditionRuleCheck | {
  match: FactoryConditionMatch;
  rules: FactoryConditionRuleCheck[];
  passed: boolean;
  reason: string;
};

export interface FactoryStage {
  id: string;
  label: string;
  instruction?: string;
  review?: boolean;
  optional?: boolean;
  criteria?: string;
  returnTargets?: string[];
  condition?: FactoryStepCondition;
  parallelWith?: string;
}

export interface FactoryTemplate {
  id: string;
  version: number;
  name: string;
  builtIn?: boolean;
  originId?: string;
  basedOnVersion?: number;
  publishedAt?: string;
  description?: string;
  instructions: string;
  stages: FactoryStage[];
}

export interface FactoryTemplateFields {
  draftRevision?: number;
  draftTarget?: FactoryDraftTarget;
  name: string;
  description?: string;
  instructions?: string;
  stages?: { id: string; text: string; label?: string; condition?: FactoryStepCondition | null; parallelWith?: string | null }[];
}

export interface FactoryCopyTemplate extends FactoryTemplateFields {
  sourceId: string;
  sourceVersion?: number;
}

export interface FactoryPublishTemplate extends FactoryTemplateFields {
  templateId: string;
  expectedVersion: number;
  baseVersion: number;
}

export interface FactoryTaskSummary {
  id: string;
  title: string;
  status: FactoryStatus;
  updatedAt: string;
  stage?: string;
  bundleExportCount?: number;
}

export interface FactoryStepAttempt {
  id: string;
  stage: string;
  status: 'running' | 'completed' | 'skipped' | 'failed' | 'interrupted';
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  outputId?: string;
  error?: string;
}

type FactoryDocumentSkill = { id: string; name: string; revision: number; hash: string };
type FactoryDocumentSkillUsage = FactoryDocumentSkill & { included: string[] };

export interface FactoryHistoryEntry {
  skillUsage?: FactoryDocumentSkillUsage;
  id: string;
  stage: string;
  at: string;
  decision?: 'approve' | 'return';
  note?: string;
  target?: string;
  outputId?: string;
  targetOutputId?: string;
  reportId?: string;
  conditionCheck?: FactoryConditionCheck;
}

export interface FactoryDesignSource {
  kind?: 'requirements' | 'design';
  taskId: string;
  title: string;
  outputId: string;
}

export interface FactoryCreateInput {
  draftId?: string;
  draftRevision?: number;
  title: string;
  brief: string;
  templateId: string;
  templateVersion?: number;
  source?: Pick<FactoryDesignSource, 'taskId' | 'outputId'>;
}

export interface FactoryTraceEvidence {
  sourceId: string;
  source: string;
  quote: string;
}

interface FactoryTraceCase {
  id: string;
  title: string;
  evidence: FactoryTraceEvidence;
}

export interface FactoryTraceTable {
  cases?: FactoryTraceCase[];
  rows: (FactoryTraceCase & {
    design: (FactoryTraceEvidence & { section: string })[];
    cases: FactoryTraceCase[];
  })[];
  casesWithoutBasis: (FactoryTraceCase & {
    missing: { id: string; evidence: FactoryTraceEvidence }[];
  })[];
  caseCount: number;
  uncoveredCount: number;
}

export type FactoryTrace = { draftId: string } & (
  | { status: 'running' }
  | { status: 'failed'; error: string }
  | { status: 'completed'; table: FactoryTraceTable; at: string }
);

export type FactoryCaseStatus = 'not-run' | 'passed' | 'failed' | 'blocked';

export interface FactoryCaseAttachment {
  id: string;
  name: string;
  bytes: number;
  at: string;
}

export interface FactoryExecutionCase extends FactoryTraceCase {
  status: FactoryCaseStatus;
  actual: string;
  revision: number;
  updatedAt?: string;
  attachments: FactoryCaseAttachment[];
}

export type FactoryExecution = { draftId: string } & (
  | { ready: false }
  | { ready: true; cases: FactoryExecutionCase[]; counts: Record<FactoryCaseStatus, number> }
);

export interface FactoryCaseTarget {
  taskId: string;
  draftId: string;
  caseId: string;
}

export interface FactorySaveCaseResult extends FactoryCaseTarget {
  status: FactoryCaseStatus;
  actual: string;
  expectedRevision: number;
}

export interface FactoryReportTarget {
  taskId: string;
  reportId: string;
}

export interface FactoryReportDetail {
  id: string;
  content: string;
}

export interface FactoryBundleVerification {
  fileName: string;
  bytes: number;
  sha256: string;
  digestMatches?: boolean;
  valid: boolean;
  fileCount: number;
  matchedCount: number;
  issues: { path: string; message: string }[];
  manifest?: {
    title: string;
    exportedAt: string;
    draftId: string;
    reportId: string;
    reportAt: string;
    counts: Record<FactoryCaseStatus, number>;
  };
}

export interface FactoryBundleExport {
  fileName: string;
  at: string;
  sha256: string;
  fileCount: number;
  evidenceCount: number;
}

export interface FactoryReportSummary {
  id: string;
  draftId: string;
  at: string;
  counts: Record<FactoryCaseStatus, number>;
  exports: { fileName: string; at: string }[];
  bundleExports?: FactoryBundleExport[];
}

export interface FactoryReviewDraft {
  reviewId: string;
  revision: number;
  note: string;
  target: string;
  updatedAt: string;
}
export interface FactoryTask extends FactoryTaskSummary {
  documentSkill?: FactoryDocumentSkill;
  documentProfile?: FactoryDocumentProfile;
  documentProfilePinned?: boolean;
  documentQualities?: Record<string, FactoryDocumentQuality>;
  reviewDraft?: FactoryReviewDraft;
  importResult?: { status: 'success' | 'failed'; name?: string; message: string; at: string };
  template: FactoryTemplate;
  brief: string;
  cursor: number;
  reviewId?: string;
  error?: string;
  importing: boolean;
  acceptedDesign?: FactoryDesignSource;
  acceptedRequirements?: FactoryDesignSource;
  traceAvailable: boolean;
  trace?: FactoryTrace;
  execution?: FactoryExecution;
  reports: FactoryReportSummary[];
  materials: { ref: string; name: string; length: number; source?: FactoryDesignSource }[];
  current: Record<string, string>;
  skipped?: Record<string, string>;
  history: FactoryHistoryEntry[];
  attempts?: FactoryStepAttempt[];
  outputs: Record<string, string>;
  exports: { fileName: string; at: string; outputId: string; kind?: 'trace-csv' }[];
}

export interface FactoryReview {
  draftRevision?: number;
  id: string;
  reviewId: string;
  decision: 'approve' | 'return';
  target?: string;
  note: string;
}

export interface FactoryTemplateDraftData {
  name: string;
  description: string;
  instructions: string;
  steps: FactoryStage[];
}
export interface FactoryDraftTarget {
  draftId?: string;
  sourceId: string;
  sourceVersion: number;
  mode: 'copy' | 'publish';
}
export interface FactoryDraftRecord {
  name?: string;
  target: FactoryDraftTarget;
  revision: number;
  updatedAt?: string;
  data: FactoryTemplateDraftData | null;
}
export interface FactorySaveDraft {
  target: FactoryDraftTarget;
  expectedRevision: number;
  data: FactoryTemplateDraftData;
}

export interface FactoryTaskDraftData {
  title: string;
  brief: string;
  templateId: string;
  templateVersion: number;
  source?: FactoryDesignSource;
}
export interface FactoryTaskDraft {
  id: string;
  revision: number;
  updatedAt?: string;
  data: FactoryTaskDraftData | null;
}

export interface FactoryDocumentProfile {
  id: string;
  name: string;
  version: number;
  references: { title: string; url: string }[];
  sections: { id: string; title: string; aliases: string[] }[];
  guidance: string[];
}
export interface FactoryReferenceEvidence {
  id: string;
  occurrences: number;
  evidence: { line: number; section: string; excerpt: string; caseIds: string[] }[];
}
export interface FactoryDocumentQuality {
  skillUsage?: FactoryDocumentSkillUsage;
  sourceTrace?: {
    ruleVersion: number;
    outputId: string;
    sources: { title: string; taskId: string; outputId: string; kind: string; mappings: { id: string; source: FactoryReferenceEvidence; current?: FactoryReferenceEvidence }[]; ids: string[]; referenced: string[]; missing: string[] }[];
    currentOnly: string[];
    scope: string;
  };
  ruleVersion: number;
  outputId: string;
  profileId: string;
  profileVersion: number;
  checks: { id: string; label: string; passed: boolean }[];
  findings: { id: string; severity: 'error' | 'warning'; message: string; suggestion: string }[];
  passed: boolean;
  scope: string;
}
