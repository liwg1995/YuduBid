import type { ScheduleForm, ScheduleResult } from '../../../shared/types/contracts/industrySchedules';
type ScheduleFinding = { col: number; row: number; message: string };
export function scheduleTotals(form: ScheduleForm, rows: string[][]): ScheduleFinding[];
export function scheduleReview(form: ScheduleForm, rows: string[][], claims?: ScheduleResult['claims']): {
  summary: string;
  stages: Array<ScheduleFinding & { peak: boolean }>;
  issues: ScheduleFinding[];
};
