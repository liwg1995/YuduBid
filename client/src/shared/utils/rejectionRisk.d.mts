import type { RejectionCheckFinding, RejectionCheckResultState } from '../types/contracts/rejectionCheck';
interface RequirementRiskInput { commitmentCheck?: { status: string }; status?: string; kind?: string; requirement?: string; requirementSource?: string }
export function isStarRequirement(item: RequirementRiskInput): boolean;
export function isCriticalDocument(item: RequirementRiskInput): boolean;
export function requirementRisk(item: RequirementRiskInput, qualification?: boolean, mode?: 'special' | 'technical' | 'full'): { star: boolean; commitment: boolean; criticalDocument: boolean; rejectionRisk: boolean; label: string };
export function separateFindings(result: Partial<RejectionCheckResultState>): { stars: RejectionCheckFinding[]; standalone: RejectionCheckFinding[] };
export function starFinding(item: RequirementRiskInput & { id: string }): RejectionCheckFinding | null;
export function isEmptyExtractionNote(value: string): boolean;
export function isLegacyExtractionNote(row: RequirementRiskInput & { id: string }): boolean;
