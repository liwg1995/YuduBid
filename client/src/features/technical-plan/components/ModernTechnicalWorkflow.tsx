import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, ExclamationTriangleIcon, HomeIcon, ResetIcon } from '@radix-ui/react-icons';
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import type { TechnicalPlanStep } from '../types';
import '../../../shared/ui/bidVisuals.css';
import './modernTechnicalWorkflow.css';

export type WorkflowStepStatus = 'pending' | 'running' | 'waiting' | 'success' | 'error' | 'paused';
interface StepItem { id: TechnicalPlanStep; label: string; status?: WorkflowStepStatus; available?: boolean }
const statusLabels: Record<WorkflowStepStatus, string> = { pending: '未完成', running: '进行中', waiting: '等待确认', success: '已完成', error: '失败', paused: '已暂停' };
export interface WorkflowAction { id: string; label: string; icon?: ReactNode; variant?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; tooltip?: string; onClick: () => void }

interface Props {
  modern: boolean;
  projectName: string;
  activeStep: TechnicalPlanStep;
  steps: StepItem[];
  nextDisabled: boolean;
  nextHint: string;
  onStepChange: (step: TechnicalPlanStep) => void;
  onBackToProjects?: () => void;
  actions: WorkflowAction[];
  children: ReactNode;
}

function navigateSteps(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const offset = event.key === 'ArrowUp' ? -1 : 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + offset + items.length) % items.length;
  items[next].focus();
}

export default function ModernTechnicalWorkflow({ modern, projectName, activeStep, steps, nextDisabled, nextHint, onStepChange, onBackToProjects, actions, children }: Props) {
  const hintId = useId();
  const [stepsOpen, setStepsOpen] = useState(false);
  if (!modern) return <>{children}</>;
  const activeIndex = steps.findIndex((step) => step.id === activeStep);
  const current = steps[activeIndex];
  const lastStage = !!current && activeIndex === steps.length - 1;
  const hint = !lastStage && nextDisabled && nextHint;
  const navigationIds = new Set(['previous-step', 'next-step', 'skip-settings', 'export-word', 'continue-expand']);
  const commandIcons: Record<string, ReactNode> = {
    reset: <ResetIcon />, home: <HomeIcon />, 'previous-step': <ArrowLeftIcon />, 'next-step': <ArrowRightIcon />
  };
  const renderAction = (action: WorkflowAction) => {
    if (lastStage && action.id === 'next-step' && action.disabled) return null;
    const icon = commandIcons[action.id] ?? action.icon;
    const primary = action.variant === 'primary' && action.id !== 'home';
    return <button key={action.id} type="button"
      className={`modern-workflow-command${primary ? ' is-primary' : ''}${action.variant === 'danger' ? ' is-danger' : ''}`}
      aria-describedby={action.id === 'next-step' && hint ? hintId : undefined}
      disabled={action.disabled} title={action.tooltip} onClick={action.onClick}>
      {action.id !== 'next-step' && icon && <span aria-hidden="true">{icon}</span>}
      {action.label}
      {action.id === 'next-step' && <span aria-hidden="true">{icon}</span>}
    </button>;
  };
  return (
    <div className="modern-workflow-layout">
      <div className="modern-workflow-main">
        <header className="modern-workflow-heading">
          <div className="modern-workflow-heading-top">
            <button type="button" className="modern-workflow-back" onClick={onBackToProjects} disabled={!onBackToProjects}><ArrowLeftIcon aria-hidden="true" />返回项目列表</button>
            <div className="modern-workflow-location"><span title={projectName}>{projectName}</span></div>
          </div>
          <Popover.Root open={stepsOpen} onOpenChange={setStepsOpen}><Popover.Trigger asChild><button type="button" className="modern-workflow-stage-picker" aria-label={`选择工作阶段，当前${current?.label}，第 ${activeIndex + 1} 步，共 ${steps.length} 步`}>
            {current?.label}
            <span>{activeIndex + 1} / {steps.length}</span>
            <i className="bid-workflow-progress" aria-hidden="true">
              {steps.map((step, index) => <i key={step.id} data-status={index === activeIndex ? 'current' : step.status} />)}
            </i>
            <ChevronDownIcon aria-hidden="true" />
          </button></Popover.Trigger><Popover.Portal><Popover.Content className="modern-workflow-stage-popover" align="end" sideOffset={8} collisionPadding={12} aria-label="选择工作阶段"
            onOpenAutoFocus={event => {
              const current = (event.target as HTMLElement).querySelector<HTMLButtonElement>('[aria-current="step"]');
              if (current) { event.preventDefault(); current.focus(); }
            }}>
      <aside className="modern-workflow-steps modern-workflow-steps-popover" aria-label="技术方案步骤">
        <div className="modern-workflow-steps-head"><span>工作流程</span><strong>{String(activeIndex + 1).padStart(2, '0')} <small>/ {String(steps.length).padStart(2, '0')}</small></strong></div>
        <nav aria-label="技术方案步骤" onKeyDown={navigateSteps}>
          {steps.map((step, index) => {
            const isCurrent = index === activeIndex;
            const isAvailable = step.available ?? (!isCurrent && (step.status === 'success' || steps.slice(0, index).every((previous) => previous.status === 'success') || index < activeIndex || (index === activeIndex + 1 && !nextDisabled)));
            return <button key={step.id} type="button" className={`${isCurrent ? 'is-current' : ''}${step.status === 'success' ? ' is-past' : ''}`}
              aria-current={isCurrent ? 'step' : undefined} disabled={!isAvailable && !isCurrent} title={!isAvailable && !isCurrent ? index === activeIndex + 1 && nextDisabled ? nextHint : '请按顺序完成前面的步骤' : undefined}
              onClick={() => { if (!isCurrent) onStepChange(step.id); setStepsOpen(false); }}>
              <span className="modern-workflow-step-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="modern-workflow-step-label">{step.label}<small className={`workflow-status is-${step.status || 'pending'}`}>{statusLabels[step.status || 'pending']}</small></span>
              <span className="modern-workflow-step-mark" aria-hidden="true">{step.status === 'success' ? <CheckIcon /> : step.status === 'error' ? <ExclamationTriangleIcon /> : isCurrent ? '●' : ''}</span>
            </button>;
          })}
        </nav>
        <p>按顺序完成每个阶段，项目数据会持续保存在本地。</p>
      </aside>
          </Popover.Content></Popover.Portal></Popover.Root>
        </header>
        <div className="modern-workflow-stage" key={activeStep}>{children}</div>
        <div className="modern-workflow-commandbar" aria-label="方案生成操作">
          <div>{actions.filter((action) => !navigationIds.has(action.id)).map(renderAction)}</div>
          {hint && <p className="modern-workflow-next-hint" id={hintId} role="status">{hint}</p>}
          <div>{actions.filter((action) => navigationIds.has(action.id)).map(renderAction)}</div>
        </div>
      </div>
    </div>
  );
}
