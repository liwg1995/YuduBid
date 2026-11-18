export type FactoryStatus = 'ready' | 'running' | 'waiting' | 'failed' | 'completed';

export interface FactoryStage {
  id: string;
  label: string;
  instruction?: string;
  review?: boolean;
}

export interface FactoryTemplate {
  id: string;
  version: number;
  name: string;
  description?: string;
  instructions: string;
  stages: FactoryStage[];
}

export interface FactoryTaskSummary {
  id: string;
  title: string;
  status: FactoryStatus;
  updatedAt: string;
  stage?: string;
}

export interface FactoryHistoryEntry {
  id: string;
  stage: string;
  at: string;
  decision?: 'approve' | 'return';
  note?: string;
  target?: string;
  outputId?: string;
  targetOutputId?: string;
  reportId?: string;
}

export interface FactoryDesignSource {
  taskId: string;
  title: string;
  outputId: string;
}

export interface FactoryCreateInput {
  title: string;
  brief: string;
  templateId: string;
  source?: Pick<FactoryDesignSource, 'taskId' | 'outputId'>;
}

export interface FactoryTask extends FactoryTaskSummary {
  template: FactoryTemplate;
  brief: string;
  cursor: number;
  reviewId?: string;
  error?: string;
  importing: boolean;
  acceptedDesign?: FactoryDesignSource;
  materials: { ref: string; name: string; length: number; source?: FactoryDesignSource }[];
  current: Record<string, string>;
  history: FactoryHistoryEntry[];
  outputs: Record<string, string>;
  exports: { fileName: string; at: string; outputId: string }[];
}

export interface FactoryReview {
  id: string;
  reviewId: string;
  decision: 'approve' | 'return';
  target?: string;
  note: string;
}
