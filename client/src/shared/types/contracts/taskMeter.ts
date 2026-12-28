export interface TaskMeterSnapshot {
  requests?: number;
  tokens: number;
  input: number;
  inputReported?: number;
  cached?: number;
  cacheReported?: number;
  firstTextMs?: number;
  firstTextSamples?: number;
  queueMs?: number;
  queueSamples?: number;
  output: number;
  outputReported?: number;
  unknown: number;
  reported: number;
  elapsedMs: number;
  remainingMs?: number;
  phased?: boolean;
  batchMs?: Record<string, number>;
}
