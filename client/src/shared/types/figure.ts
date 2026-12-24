export type FigureTheme = 'software' | 'engineering' | 'service' | 'business' | 'official' | 'mono';
export type VisioDraft = { title: string; type: import('../utils/visioCatalog.mjs').VisioType; [field: string]: unknown };
interface VisioSource {
  visioSourceHash?: string;
  visioDraft?: VisioDraft;
  visioStyle?: import('../utils/visioCatalog.mjs').VisioSettings;
}
export interface FigureStyle {
  font?: 'yahei' | 'song' | 'hei' | 'deng';
  size?: number;
  look?: 'flat' | 'technical' | 'depth' | 'academic';
  aspect?: 'auto' | 'wide' | 'classic' | 'portrait';
  caption?: 'inside' | 'outside' | 'word' | 'both';
  numbering?: 'continuous' | 'chapter';
  color?: string;
}
export interface FigureItem {
  label: string;
  detail: string;
  from?: string;
  to?: string;
  owner?: string;
  period?: string;
  links?: string[];
  target?: string;
  method?: string;
  relation?: string;
  verb?: string;
  role?: string;
  direction?: string;
  fromType?: string;
  toType?: string;
  parent?: string;
  feedback?: string;
}
export interface FigureDraft {
  modules?: FigureItem[];
  bands?: Record<string, string>;
  subject?: string;
  title: string;
  kind: string;
  theme: FigureTheme;
  style: FigureStyle;
  items: FigureItem[];
  paired?: boolean;
  legacy?: boolean;
  legacyText?: string[];
}
export interface RenderedFigure extends VisioSource {
  url: string;
  title: string;
  kind: string;
  style?: FigureStyle;
  flows?: FigureItem[];
  paired?: boolean;
  notices?: string[];
  draft?: FigureDraft;
}
export interface FigureRequest extends VisioSource {
  draftOnly?: boolean;
  mermaidStart?: number;
  nodeId: string;
  action: 'draw' | 'history' | 'export' | 'draft' | 'preview' | 'render' | 'restyle';
  expected?: string;
  originalKey?: string;
  kind?: string;
  previousLayouts?: string[];
  theme?: string;
  direction?: string;
  url?: string;
  format?: string;
  source?: string[];
  title?: string;
  style?: FigureStyle;
  draft?: FigureDraft;
  paired?: boolean;
}
export interface FigureResponse extends VisioSource {
  originalPreview?: string;
  usage?: { tokens: number; unknown: number };
  missing?: string[];
  unavailable?: string;
  scoringNotice?: string;
  issues?: Array<{ smallVisio?:boolean; nodeId: string; title: string; index: number; alt: string; reason: string }>;
  versions?: Array<{ version_id: number; content: string; saved_at: string }>;
  figure?: RenderedFigure;
  saved?: boolean;
  canceled?: boolean;
  draft?: FigureDraft;
  preview?: string;
  notices?: string[];
  originalTable?: string;
  history?: Array<{ draft: FigureDraft; savedAt: number }>;
}
