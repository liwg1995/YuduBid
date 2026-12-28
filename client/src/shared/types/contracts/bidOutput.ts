import type { BidWordExportMode, BidPageStyleConfig, BidImageStyleConfig } from '../exportFormat';

export type ChapterPointer = { id: string; chapterKey?: string; title: string };
export type BidOutputIssue = ChapterPointer & { stage: string; detail: string; blocking: boolean; source?: string; quote?: string };
export interface LayoutSummary {
  renderer: '内置分页预检' | '内置结构检查';
  pageCount: number | null;
  checkedPages: number;
  issueCount: number;
}
export interface LastBidExport {
  id: string;
  mode: BidWordExportMode;
  date: string;
  includeToc: boolean;
  figureIndex: boolean;
  audit?: LayoutSummary;
  templateName?: string;
  page?: BidPageStyleConfig;
  image?: BidImageStyleConfig;
}
export type BlindChoice = {
  id: string;
  target: 'technical' | 'business' | 'all' | 'unspecified';
  anonymous: boolean;
  mono: boolean;
};
export type BidDocumentReview = {
  lot: string;
  token: string;
  confirmed: boolean;
  terms: string[];
  choices: BlindChoice[];
  rules: Array<BlindChoice & { source: string; quote: string; heading: string }>;
  targets: Array<ChapterPointer & { anonymous: boolean; mono: boolean }>;
  pricing: { source: string; text: string; heading: string }[];
  priceForms: { id: string; title: string; source?: string }[];
};
export type BidOutputCheck = { pending: boolean; issues: BidOutputIssue[]; stamp: string; formSummary?: string; handledFormIds?: string[] };
export interface ReviewBidDocument {
  (input: { projectId: string; action: 'last-export' }): Promise<LastBidExport | null>;
  (input: { projectId: string; action: 'status' }): Promise<{ confirmed: boolean; count: number }>;
  (
    input:
      | { projectId: string; action: 'load' }
      | { projectId: string; action: 'confirm'; token: string; choices: BlindChoice[]; terms: string[] },
  ): Promise<BidDocumentReview>;
  (input: { projectId: string; action: 'check'; rootIds?: string[]; volumeOnly?: boolean; original?: boolean; repeat?: boolean }): Promise<BidOutputCheck>;
}
