import type { ReactNode } from 'react';
import { FloatingToolbar } from '../../../shared/ui';
import type { TechnicalPlanStep } from '../types';
import type { WorkflowAction } from './ModernTechnicalWorkflow';

interface Props {
  projectName: string;
  activeStep: TechnicalPlanStep;
  steps: Array<{ id: TechnicalPlanStep; label: string; available: boolean }>;
  onStepChange: (step: TechnicalPlanStep) => void;
  onBackToProjects: () => void;
  projectActions: WorkflowAction[];
  resetAction: WorkflowAction;
  navigationActions: WorkflowAction[];
  children: ReactNode;
}

export default function ClassicExpansionWorkflow({
  projectName, activeStep, steps, onStepChange, onBackToProjects, projectActions, resetAction, navigationActions, children,
}: Props) {
  return (
    <div className="page-stack technical-workbench classic-expansion-workflow">
      <section className="technical-project-context">
        <div className="classic-expansion-project">
          <span className="section-kicker">方案扩写</span>
          <strong title={projectName}>{projectName}</strong>
        </div>
        <div className="technical-project-actions">
          <button type="button" className="secondary-action" onClick={onBackToProjects}>返回项目列表</button>
          {projectActions.map(action => (
            <button key={action.id} type="button" className={action.variant === 'danger' ? 'danger-action' : 'secondary-action'}
              disabled={action.disabled} onClick={action.onClick}>{action.label}</button>
          ))}
        </div>
      </section>
      <nav className="classic-expansion-steps" aria-label="方案扩写步骤">
        {steps.map((step, index) => (
          <button key={step.id} type="button" aria-current={activeStep === step.id ? 'step' : undefined}
            disabled={!step.available} onClick={() => onStepChange(step.id)}>
            <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{step.label}
          </button>
        ))}
      </nav>
      {children}
      <FloatingToolbar groups={[
        { id: 'expansion-reset', actions: [resetAction] },
        { id: 'expansion-navigation', actions: navigationActions },
      ]} label="方案扩写工具条" />
    </div>
  );
}
