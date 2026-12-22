import type { TenderRemovalImpact, TenderReviewScope } from '../types/contracts/tenderRequirements';

export function batchEnds(sizes: number[], budget?: number, limit?: number): number[];
export function reviewScope(plan: NonNullable<TenderRemovalImpact['aiPlan']>, scope: TenderReviewScope): {
  ids: string[];
  ends: number[];
  chapters: number;
  batches: number;
  includesOriginal: boolean;
};
