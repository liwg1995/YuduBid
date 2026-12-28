type Overrides = Record<string, string[]>;
export type MaterialRequest = { projectId: string; workflowKind: 'technical-plan' } & (
  { action: 'preview' } | { action: 'suggest'; id: string; version: string } |
  { action: 'save'; version: string; overrides: Overrides }
);

export interface MaterialPreview {
  version: string;
  outdated: boolean;
  overrides: Overrides;
  chapters: { id: string; title: string; parent: string }[];
  rows: {
    id: string; path: string; location: string; text: string; reason: string; conflict?: string;
    imageReview?: string; assigned: string[]; automatic: string[]; candidates: string[]; over: boolean;
  }[];
}

export type MaterialResponse<T extends MaterialRequest> =
  T extends {action:'suggest'} ? {suggestion:{ids:string[]; reason:string}} :
    T extends {action:'save'} ? {saved:true; pending:number} : MaterialPreview;
