import type { BusinessTable, BusinessTableBatch } from '../types/contracts/credentialLibrary';
export function validateRows(tables: BusinessTable[], batches?: BusinessTableBatch[]): BusinessTableBatch[];
export function parseTablePaste(table: BusinessTable, text: string): string[][];
export function batchQuoteValues(tables: BusinessTable[], batches: BusinessTableBatch[]): Record<string, string>;
