import { deliveryLabel, deliveryNeedsAction } from './factoryTaskState';
import type { FactoryDevelopmentAction, FactoryRepositorySummary } from '../../shared/types/factoryRequirements';
import { factoryDevelopmentActionLabels, factoryWorkflowStatus } from './factoryWorkflowStatus';

const workflowStates: Record<string, string> = {
  running: 'running',
  pausing: 'running',
  stopping: 'running',
  waiting: 'review',
  failed: 'error',
  interrupted: 'error',
};

const developmentStates: Record<FactoryDevelopmentAction, string> = {
  select: 'review',
  review: 'review',
  revise: 'error',
  blocked: 'error',
};

export default function FactoryWorkflowStatusLabel({ status, developmentAction, decisionLabel, repository }: {
  status: string;
  repository?: FactoryRepositorySummary;
  developmentAction?: FactoryDevelopmentAction;
  decisionLabel?: string;
}) {
  let label = factoryWorkflowStatus[status] || status;
  let state = workflowStates[status] ?? 'neutral';
  if (status === 'completed') {
    label = deliveryLabel(repository);
    state = deliveryNeedsAction(repository) ? 'error' : 'done';
  } else if (decisionLabel) {
    label = decisionLabel;
    state = 'review';
  } else if (developmentAction) {
    label = factoryDevelopmentActionLabels[developmentAction];
    state = developmentStates[developmentAction];
  }

  return (
    <span className="factory-workflow-status-label" data-state={state}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}
