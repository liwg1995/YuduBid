export interface ResponseMatch {
  source: string;
  text: string;
  status: 'matched' | 'review' | 'mention' | 'unlocated';
  line?: number;
  location?: string;
  deviation?: string;
  excerpt: string;
}
export function lookupResponses(tender: string, bid: string, custom?: string): ResponseMatch[];
