import type { FactoryDevelopmentAction } from '../../shared/types/factoryRequirements';
import { factoryDevelopmentActionLabels, factoryWorkflowStatus } from './factoryWorkflowStatus';

const workflowStates: Record<string, string> = {
  running: 'running',
  pausing: 'running',
  stopping: 'running',
  waiting: 'review',
  failed: 'error',
  interrupted: 'error',
  completed: 'done',
};

const developmentStates: Record<FactoryDevelopmentAction, string> = {
  select: 'review',
  review: 'review',
  revise: 'error',
  blocked: 'error',
};

export default function FactoryWorkflowStatusLabel({ status, developmentAction, decisionLabel }: {
  status: string;
  developmentAction?: FactoryDevelopmentAction;
  decisionLabel?: string;
}) {
  const label = decisionLabel ?? (developmentAction
    ? factoryDevelopmentActionLabels[developmentAction]
    : factoryWorkflowStatus[status] || status);
  const state = decisionLabel ? 'review' : developmentAction
    ? developmentStates[developmentAction]
    : workflowStates[status] ?? 'neutral';

  return (
    <span className="factory-workflow-status-label" data-state={state}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}
