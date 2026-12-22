import type { BackgroundTaskState, TechnicalPlanState } from './technicalPlan';
import type { QualityIssue } from './bidQuality';

export type RevisionInput =
  | { mode: 'ai'; instruction: string }
  | { mode: 'replace'; find: string; replace: string };

export type RevisionDraft = RevisionInput & {
  id: string;
  nodeIds: string[];
  done: number;
  total?: number;
  complete: boolean;
  edits: { nodeId: string; start: number; before: string; after: string; reason?: string }[];
  notes: { nodeId: string; reason: string }[];
  review?: { nodeId: string; issues: QualityIssue[] };
};

export type RevisionAction =
  | { action: 'inspect' }
  | { action: 'review'; fingerprint: string; nodeId: string; indices: number[]; instruction: string }
  | { action: 'stop'; taskId: string }
  | ({ action: 'start'; nodeIds: string[]; source: string } & RevisionInput)
  | { action: 'retry'; id: string; source: string }
  | { action: 'apply'; id: string; indices: number[] }
  | { action: 'discard' | 'undo'; id: string };

export type RevisionRequest = RevisionAction & { projectId: string };
export interface RevisionResult {
  source?: string;
  task?: BackgroundTaskState;
  draft?: RevisionDraft;
  stale?: boolean;
  undo?: { id: string; count: number };
  state?: TechnicalPlanState;
}
