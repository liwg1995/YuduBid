import type { RejectionCheckResultState, RejectionCheckOptions, RejectionReviewMode } from '../types/contracts/rejectionCheck';

export const reviewModes: Record<RejectionReviewMode, { label: string; description: string; response: string }>;
export function reviewScopeSummary(scope: RejectionCheckResultState['reviewScope']): string;
export function normalizeReviewOptions(options?: Partial<RejectionCheckOptions> | null): RejectionCheckOptions;
export function reviewVersion(mode: RejectionReviewMode): string;
export function resultMode(signature?: string): RejectionReviewMode | undefined;
