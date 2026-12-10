interface RequirementRiskInput { commitmentCheck?: { status: string }; status?: string; kind?: string; requirement?: string; requirementSource?: string }
export function isStarRequirement(item: RequirementRiskInput): boolean;
export function isCriticalDocument(item: RequirementRiskInput): boolean;
export function requirementRisk(item: RequirementRiskInput, qualification?: boolean): { star: boolean; commitment: boolean; criticalDocument: boolean; rejectionRisk: boolean; label: string };
