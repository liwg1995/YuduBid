export interface ResponseRow {
  index: number;
  number: string;
  requirement: string;
  answer: string;
  status: string;
  chapterId: string;
  pos: number;
  reason: string;
  edited?: boolean;
  previous?: string;
}

export interface ResponseWorkspace {
  fingerprint: string;
  warning: string;
  kinds: string[];
  statuses: string[];
  chapters: { id: string; title: string; excerpts: string[] }[];
  tables: {
    title: string;
    kind: string;
    notes: string[];
    source: string;
    stale: boolean;
    rows: ResponseRow[];
  }[];
}

export type ResponseMode = 'save' | 'table' | 'body';
export interface ResponseSubmit {
  mode: ResponseMode;
  projectId?: string;
  fingerprint: string;
  tableIndex: number;
  kind: string;
  rows: ResponseRow[];
}
