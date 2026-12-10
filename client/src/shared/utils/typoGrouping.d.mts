import type { TypoCheckFinding } from '../types/contracts/rejectionCheck';
export interface TypoOccurrence extends TypoCheckFinding { ids: string[]; verified: boolean; locationKey?: string }
export interface TypoGroup { id: string; index: number; wrongText: string; correctText: string; occurrences: TypoOccurrence[] }
export interface TypoStatistics { groups: TypoGroup[]; groupCount: number; locatedCount: number; unlocatedCount: number; detailCount: number; conflictCount: number }
export function groupTypoFindings(findings: TypoCheckFinding[]): TypoStatistics;
export function restoreTypoLocations(findings: TypoCheckFinding[], text: string, fileName?: string): TypoCheckFinding[];
export function findTypoPosition(text: string, wrong: string, excerpt: string): number | undefined;
export function describeTypoPosition(text: string, start: number, fileName?: string): Pick<TypoCheckFinding, 'startOffset' | 'sourceFile' | 'locationHint'>;
export function minimalEdit(wrong: string, correct: string): {wrong: string; correct: string; prefix: number};
