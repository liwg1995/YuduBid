import type { OutlineItem } from '../types/outline';
import type { ContentGenerationOptions, ExpansionDraft, PlanExpansionPreview } from '../types/contracts/technicalPlan';
export function expansionChapterLabels(chapters: OutlineItem[], sections: PlanExpansionPreview['sections']): PlanExpansionPreview['sections'];
export function isOverviewTitle(title?: string): boolean;
export const overviewWords: number;
export function hasExpansionText(content?: string): boolean;

export function expansionScope(
  chapters: OutlineItem[], sections: PlanExpansionPreview['sections'], selected: string[],
  parentMode: ContentGenerationOptions['parentMode'], parentOverrides: ContentGenerationOptions['parentOverrides'],
  existingMode: ExpansionDraft['existingMode'],
): { overviews:Set<string>; included:string[]; targets:string[]; originalWords:number; addedWords:number; replacedOverviewWords:number; parentCount:number };
export function automaticChildren(chapters:OutlineItem[], sections:{level:number}[], owners?:Record<string,string>):Map<string,OutlineItem[]>;
