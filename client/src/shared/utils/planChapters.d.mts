import type { OutlineItem } from '../types/outline';
export function isOverviewTitle(title?: string): boolean;
export function isOverviewChapter(item: OutlineItem): boolean;
export const overviewWords: number;
export function contentChapters(items?: OutlineItem[]): OutlineItem[];
