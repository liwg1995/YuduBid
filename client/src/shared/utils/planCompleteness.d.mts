export interface PlanTopic {
  title: string;
  source: string;
  status: 'located' | 'review' | 'missing' | 'thin';
  label: string;
  advice: string;
  location: string;
  excerpt: string;
}
export function planCompleteness(tender?: string, bid?: string): PlanTopic[];
