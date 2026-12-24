import type { OutlineItem } from '../types/outline';
export function isOverviewTitle(title?: string): boolean;
export function isOverviewChapter(item: OutlineItem): boolean;
export function skipsOverview(item: OutlineItem, overrides?: Record<string, {skip?: boolean}>): boolean;
export const overviewWords: number;
export function contentChapters(items?: OutlineItem[]): OutlineItem[];

export type ContentFailureKind = 'text' | 'svg' | 'visio' | 'html' | 'ai' | 'mermaid' | 'diagram' | 'validation';
export function contentFailureKind(section?: { status: string; error?: string; content?: string }, content?: string): ContentFailureKind | undefined;
