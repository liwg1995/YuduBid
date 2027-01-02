export type PriceField = { label: string; value: string };
export type QuoteLine = { label: string; quantity?: string; unitPrice?: string; amount?: string; ambiguous?: boolean };
export type PriceGroup = { key: string; lines: QuoteLine[]; totals: PriceField[]; uppers: PriceField[]; limits: PriceField[] };
export type QuoteDraft = {
  key: string;
  round: 'line' | 'total';
  digits: number;
  truncate: boolean;
  limit: string;
  total: string;
  upper: string;
  lines: QuoteLine[];
};
export function priceScope(text: string): string;
export function priceRole(field: string): string | undefined;
export function quoteGroups(fields: string[], values: Record<string, string>): PriceGroup[];
export function calculateQuote(input: Omit<PriceGroup, 'key'> & Pick<QuoteDraft, 'round' | 'digits' | 'truncate'>): {
  amounts: (string | undefined)[];
  total?: string;
  upper?: string;
  issues: string[];
};
export function upperMoney(cents: bigint): string | undefined;
export function decimal(value: string): bigint | undefined;
export type FieldLocations = Record<string, Array<{ source: string; batchId?: string; spare?: boolean; optional?: boolean; signature?: boolean }>>;
export function reviewBusinessFields(fields: string[], values: Record<string, string>, locations?: FieldLocations): {
  pending: string[];
  signatures: string[];
  unused: string[];
  optional: string[];
  exempt: string[];
  quoteFields: string[];
};
export function totalDifferences(totals: PriceField[]): Array<{ first: string; other: string; delta: string }>;
