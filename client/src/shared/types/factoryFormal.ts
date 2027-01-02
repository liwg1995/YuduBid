export type FormalPictureMode = 'auto' | 'blank';
export type FormalEngine = 'auto' | 'word' | 'wps' | 'off';

export interface FactoryFormalReviewRequest {
  id: string;
  engine: Exclude<FormalEngine, 'off'>;
}

export interface FactoryFormalRequest {
  id: string;
  unit: FormalPictureMode;
  integration: FormalPictureMode;
  system: FormalPictureMode;
  engine?: FormalEngine;
}

export interface FactoryFormalState {
  id: string;
  status: 'idle' | 'preparing' | 'ready' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage: string;
  progress: number;
  review?: {
    status: 'running' | 'passed' | 'pending' | 'skipped';
    requested: FormalEngine;
    engine?: 'word' | 'wps';
    pages?: number;
    repairs?: number;
    message?: string;
  };
  skill?: string;
  error?: string;
  hasDraft?: boolean;
  baseline?: {
    softwareName: string;
    version: string;
    requirements: number;
    unit: number;
    integration: number;
    system: number;
    missingLogs?: ('unit' | 'integration')[];
    source: 'import' | 'model' | 'task';
  };
  files?: { code: string; name: string; bytes: number; pages?: number; issues: string[] }[];
  warnings?: string[];
  issues?: string[];
  output?: string;
  traceLinks?: number;
  evidence?: { verified: number; pending: number; failed: number };
}
