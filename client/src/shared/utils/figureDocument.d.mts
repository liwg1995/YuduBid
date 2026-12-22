import type { FigureItem, FigureTheme, RenderedFigure } from '../types/figure';
export const figureThemeColors: Readonly<Record<FigureTheme, string>>;
export interface FigureBlock {
  index: number;
  originalKey?: string;
  start: number;
  end: number;
  title: string;
  url: string;
  caption?: string;
  block: string;
  table: string;
  tableEnd: number;
}
export function flowTable(items: FigureItem[]): string;
export function figureBlocks(text?: string): FigureBlock[];
export function figureMarkdown(figure: RenderedFigure): string;
export function replaceFigure(
  text: string,
  block: FigureBlock | undefined,
  figure?: RenderedFigure,
  keepTable?: boolean,
  originalKey?: string,
): string;
export function figureSource(text: string): string;
export function originalFigures(content: string): { content: string; replacements: FigureBlock[] };
type Block = import('../types/contracts/technicalPlan').PlanExpansionPreviewBlock;
export function mapOriginalImages(blocks: Block[], replacements: FigureBlock[]): Block[];
export function expansionArtwork(content?: string): { first: boolean; retained: string; removed: number };
export function illustrationBlocks(text?: string): (FigureBlock & { mermaid?: boolean })[];
