export type QualityCategory = 'scoring' | 'deviation' | 'body' | 'facts' | 'consistency' | 'figures' | 'forms';
export interface QualityPlace {
  position?: string;
  id: string;
  title: string;
  quote: string;
  value?: string;
  imageIndex?: number;
}
export interface QualityReference {
  kind: 'tender' | 'fact' | 'material' | 'knowledge';
  title: string;
  quote: string;
  value?: string;
}
export interface QualityIssue {
  category: QualityCategory;
  level: 'important' | 'review' | 'pending' | 'traced';
  title: string;
  detail: string;
  source: string;
  places: QualityPlace[];
  references?: QualityReference[];
  evidence?: {
    kind: 'certificate' | 'project' | 'product';
    status: 'missing' | 'conflict' | 'found';
  };
  writing?: {
    kind: 'duplicate' | 'near' | 'vague' | 'boilerplate';
    suggestion: string;
  };
  formKind?: 'missing' | 'unfilled' | 'manual' | 'conditional' | 'present' | 'exempt';
  action?: 'global-facts' | 'settings';
}
export interface BidQualityReport {
  projectName: string;
  bidSection: string;
  fingerprint: string;
  checkedAt: string;
  sections: {
    category: QualityCategory;
    title: string;
    summary: string;
    count: number;
    status?: 'current' | 'missing' | 'stale' | 'partial' | 'invalid';
    total?: number;
    matched?: number;
  }[];
  issues: QualityIssue[];
  traced?: QualityIssue[];
  formRecords?: QualityIssue[];
}
