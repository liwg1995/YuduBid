export function indexResponseSections(tender: string, bid: string): (source?: string, reference?: string) =>
  {title: string; headings: string[]; line: number; end: number; empty: boolean; media: boolean; alternate: boolean} | undefined;
export function readableEvidence(text: string): string;
export function repeatsRequirement(answer: string, requirement: string): boolean;
