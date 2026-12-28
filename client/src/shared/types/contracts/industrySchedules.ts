import type { BackgroundTaskState } from './technicalPlan';

export interface ScheduleCell {
  text: string;
  col: number;
  span: number;
  merge?: 'restart' | 'continue' | '';
}
export interface ScheduleRow { cells: ScheduleCell[] }
export interface ScheduleCitation {
  row: number;
  references: { id: number; label: string; text: string }[];
}

export interface ScheduleForm {
  id: string;
  type?: string;
  title: string;
  group: string;
  source: string;
  columns: string[];
  serial: boolean;
  header: ScheduleRow[];
  body: ScheduleRow[];
  footer: ScheduleRow[];
  notes: string[];
  seed: string[][];
  rows: string[][];
  stale: boolean;
  revision: string;
  confirmed: boolean;
  citations: ScheduleCitation[];
  suggestion?: { rows: string[][]; citations: ScheduleCitation[] };
}

export type ScheduleKey = { id: string; revision: string };
export type ScheduleRequest = { projectId: string } & (
  | { action: 'inspect' }
  | { action: 'stop'; taskId: string }
  | ({ signature: string } & (
    | (ScheduleKey & ({ action: 'save' | 'confirm'; rows: string[][] } | { action: 'generate' | 'adopt' | 'reject' }))
    | { action: 'export'; selected: ScheduleKey[]; withBody: boolean }
  ))
);

export interface ScheduleResult {
  claims?: Array<{ type: 'labor' | 'land'; value: string; unit: string; source: string; text: string }>;
  task?: BackgroundTaskState;
  signature?: string;
  warning?: string;
  hasBody?: boolean;
  forms?: ScheduleForm[];
  canceled?: boolean;
  success?: boolean;
  message?: string;
  warnings?: string[];
}
