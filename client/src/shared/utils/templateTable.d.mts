import type { ExportFormatConfig, TableStyleConfig } from '../types/exportFormat';
type Area = { width: number; height: number };
export const tableDefaults: TableStyleConfig;
export function restoreTableDefaults(config: ExportFormatConfig): ExportFormatConfig;
export function contentArea(page: ExportFormatConfig['page'], paper: Area): Area;
export function tableGeometry(config: TableStyleConfig, area: Area, count: number): {width:number; columns:number[]; row:number};
