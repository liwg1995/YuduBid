import type { TechnicalPlanProjectPayload, TechnicalPlanState, TenderDocument } from './technicalPlan';

export interface RequirementSource {
  fileId: string;
  scope: string;
  quote: string;
  location: string;
  heading: string;
  line?: number;
  headers?: string;
  details?: string;
  amendment: boolean;
  excel?: {
    sheet: string;
    row: number;
    addresses: string[];
    headers: string[];
    merges: string[];
    inherited: string[];
  };
}
export interface RequirementGroup {
  id: string;
  title: string;
  category: string;
  status: 'single' | 'scope' | 'conflict' | 'amended';
  recommended: string;
  options: { id: string; text: string; sources: RequirementSource[] }[];
}
export interface RequirementDecision {
  id: string;
  category: string;
  choice: string;
}
export interface TenderRequirementReport {
  selectedLot?: string;
  writing?: { lot: string; title: string; current: boolean };
  token: string;
  categories: string[];
  files: Pick<TenderDocument, 'id' | 'fileName' | 'version' | 'scope' | 'category'>[];
  lot: string;
  lots: { id: string; title: string }[];
  groups: RequirementGroup[];
  decisions: RequirementDecision[];
  confirmedAt?: string;
}
interface ImpactTarget {
  id: string;
  title: string;
  count: number;
  topics: number[];
  hasText: boolean;
  excerpt?: string;
  sourceExcerpt?: string;
  aiNotes?: { change: number; quote: string; reason: string; advice: string; readOnly: boolean }[];
}
interface ChangeSource {
  text: string;
  category: string;
  citations: string[];
}
export interface TenderConsistencyCheck {
  title: string;
  advice: string;
  evidence: string[];
}
export interface TenderUpdateSelection {
  keepFacts: boolean;
  indices: number[];
}
export interface RequirementImpact {
  from: string;
  to: string;
  count: number;
  stamp: string;
  scopeChanged: boolean;
  chapters: ImpactTarget[];
  facts: ImpactTarget[];
  changes: {
    title: string;
    kind: 'added' | 'changed' | 'removed';
    before: ChangeSource[];
    after: ChangeSource[];
    suggestSection: boolean;
    uncertain?: boolean;
  }[];
  edits: {
    kind: 'fact' | 'chapter';
    id: string;
    title: string;
    original: string;
    proposed: string;
    removeSentence?: boolean;
    ai?: boolean;
    change: number;
  }[];
}
export type TenderReviewScope = { mode: 'related' | 'all' } | { mode: 'custom'; ids: string[] };
export interface TenderRemovalImpact extends RequirementImpact {
  scanned: number;
  aiPlan?: {
    batches: number; skipped: number; chapters: number; changes: number; includesOriginal: boolean;
    ruleBatches: number;
    options: { id: string; title: string; related: boolean; includesOriginal: boolean; sizes: number[] }[];
  };
  aiResult?: {
    matched: number; rejected: number; editable: number; skipped?: number;
    scope: { mode: TenderReviewScope['mode']; chapters: number; total: number };
  };
}
type BasisChange = TechnicalPlanProjectPayload & { lot: string; token: string; primaryOnly: boolean };
export interface ReviewTenderRequirements {
  (payload: BasisChange & { action: 'preview' }): Promise<{ impact: RequirementImpact }>;
  (
    payload: BasisChange & TenderUpdateSelection & { action: 'apply'; impactToken: string; confirmReset: true },
  ): Promise<{ state: TechnicalPlanState; markdown: string; checks: TenderConsistencyCheck[] }>;
  (
    payload: TechnicalPlanProjectPayload &
      (
        | { action: 'load'; lot?: string }
        | { action: 'confirm'; lot: string; token: string; decisions: RequirementDecision[] }
      ),
  ): Promise<TenderRequirementReport>;
}
