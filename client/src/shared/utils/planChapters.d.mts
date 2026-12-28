import type { OutlineItem } from '../types/outline';
export function isOverviewTitle(title?: string): boolean;
export function isOverviewChapter(item: OutlineItem): boolean;
export function isBookProtected(item?: OutlineItem | null): boolean;
export const bookModeLabels: Record<import("../types/outline").BookMode, string>;
export function skipsOverview(item: OutlineItem, overrides?: Record<string, {skip?: boolean}>): boolean;
export const overviewWords: number;
export function contentChapters(items?: OutlineItem[]): OutlineItem[];

export type ContentFailureKind = 'text' | 'svg' | 'visio' | 'html' | 'ai' | 'mermaid' | 'diagram' | 'validation';
export function contentFailureKind(section?: { status: string; error?: string; content?: string }, content?: string): ContentFailureKind | undefined;
export function outlineBudget(roots: {id:string; weight?:number}[], settings?: {minimumWords:number;maximumWords:number;sectionWords:number}, overrides?: Record<string,number>): { target:number; reserved:number; total:number; targets:Record<string,number> } | undefined;
