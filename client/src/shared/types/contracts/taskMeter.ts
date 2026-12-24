export interface TaskMeterSnapshot {
  requests?: number;
  tokens: number;
  input: number;
  output: number;
  unknown: number;
  reported: number;
  elapsedMs: number;
  remainingMs?: number;
  phased?: boolean;
  batchMs?: Record<string, number>;
}
