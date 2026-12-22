import type { CredentialLibrarySnapshot } from '../types/contracts/credentialLibrary';
import type { ContentGenerationOptions } from '../types/contracts/technicalPlan';

export const materialKinds: Record<'certificate' | 'employee' | 'project' | 'capability', string>;
export interface BidderMaterial {
  companyId: string;
  key: string;
  kind: keyof typeof materialKinds;
  title: string;
  detail: string;
  validFrom?: string;
  validTo?: string;
}
export function bidderMaterials(companyId: string, source: CredentialLibrarySnapshot): BidderMaterial[];
export function materialWarning(item: BidderMaterial, now?: Date): string;
export function assertCurrentMaterials(options: ContentGenerationOptions): void;
