import { FactoryPhases } from './FactoryTaskDesk';
import { useEffect, useRef, useState } from 'react';
import {
  ArchiveIcon, BadgeIcon, CheckIcon, CheckboxIcon, CheckCircledIcon, ChevronDownIcon, ChevronLeftIcon,
  ChevronRightIcon, CodeIcon, CommitIcon, Cross2Icon, DesktopIcon, FileTextIcon, GearIcon, LayersIcon,
  ListBulletIcon, MagnifyingGlassIcon, Pencil2Icon, PersonIcon, ReaderIcon, TargetIcon,
} from '@radix-ui/react-icons';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import { shouldReduceMotion } from '../../shared/motionPreference';
import { factoryRequirementNodeState } from './factoryRequirementNodeState';
import { factorySopStageName } from './factorySopOrder';
import { factoryDevelopmentActionLabels } from './factoryWorkflowStatus';
import './factoryExecutionTimeline.css';

const icons: Record<string, typeof TargetIcon> = {
  clarify: TargetIcon, requirements_check: ReaderIcon, design: Pencil2Icon, design_check: CheckboxIcon,
  test_design: ListBulletIcon, development_check: CheckCircledIcon, implement: CodeIcon, review: MagnifyingGlassIcon,
  test: GearIcon, accept: BadgeIcon, mr: FileTextIcon, deliver: ArchiveIcon,
  script: CommitIcon, sop: LayersIcon, preview: DesktopIcon, approval: PersonIcon,
};
const shortNames: Record<string, string> = {
  需求规格说明: '需求规格', 复核需求规格: '需求复核', 软件设计说明: '软件设计', 复核软件设计: '设计复核',
  测试方案与用例设计: '用例设计', 复核用例并确认开始开发: '用例复核', 准备交付说明: '交付说明',
};

type TimelineProps = {
  task: FactoryRequirement;
  embedded: boolean;
  selectedNode?: string;
  onSelect: (id: string) => void;
};

export default function FactoryExecutionTimeline({ task, embedded, selectedNode, onSelect }: TimelineProps) {
  const track = useRef<HTMLOListElement>(null);
  const [arrows, setArrows] = useState({ left: false, right: false });
  const steps = task.nodes.map((node, index) => {
    const state = factoryRequirementNodeState(task, index);
    const label = state.key === 'current' && task.developmentAction ? factoryDevelopmentActionLabels[task.developmentAction] : state.label;
    return { node, state, label, name: factorySopStageName(node) };
  });
  const activeIndex = steps.findIndex(step => step.state.key === 'current');
  const active = steps[activeIndex];
  const completed = task.status === 'completed';
  const anchor = active?.node.id || (completed ? steps.at(-1)?.node.id : undefined);

  useEffect(() => {
    const list = track.current;
    if (!list) return;
    const details = list.closest('details');
    function syncArrows() {
      if (!list?.clientWidth) return;
      const left = list.scrollLeft > 1;
      const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setArrows(prev => prev.left === left && prev.right === right ? prev : { left, right });
    }
    function revealActive() {
      if (!list?.clientWidth || !details?.open) return;
      const columns = Math.max(1, Math.floor(list.clientWidth / (embedded ? 76 : 82)));
      list.style.setProperty('--timeline-columns', String(columns));
      const item = list.querySelector<HTMLElement>('[data-anchor=true]');
      if (item) {
        const bounds = list.getBoundingClientRect(), box = item.getBoundingClientRect();
        if (box.left < bounds.left || box.right > bounds.right) {
          list.scrollLeft += box.left - bounds.left - Math.floor(columns / 2) * box.width;
        }
      }
      syncArrows();
    }
    const observer = new ResizeObserver(revealActive);
    observer.observe(list);
    details?.addEventListener('toggle', revealActive);
    list.addEventListener('scroll', syncArrows, { passive: true });
    revealActive();
    return () => {
      observer.disconnect();
      details?.removeEventListener('toggle', revealActive);
      list.removeEventListener('scroll', syncArrows);
    };
  }, [task.id, anchor, steps.length, embedded]);

  function scroll(direction: number) {
    const list = track.current;
    if (!list) return;
    const width = list.firstElementChild?.getBoundingClientRect().width || 80;
    const count = Math.max(1, Math.round(list.clientWidth / width) - 1);
    list.scrollBy({ left: direction * count * width, behavior: shouldReduceMotion() ? 'instant' : 'smooth' });
  }

  return <aside className="factory-req-timeline" aria-label="标准流程节点进度" data-embedded={embedded}>
    <details key={task.id} open>
      <summary>
        <ChevronDownIcon aria-hidden="true" />执行流程
        <small>{completed ? '已完成全部 ' + steps.length + ' 步' : active ? '第 ' + (activeIndex + 1) + ' / ' + steps.length + ' 步' : '已结束'}</small>
        {active && <span className="factory-workflow-status-label" data-state={active.state.tone} title={active.name + ' · ' + active.label}>
          <span>{active.name}</span>{active.label}
        </span>}
        {!embedded&&!task.parentRequirementId&&<FactoryPhases task={task}/>}
      </summary>
      <ol ref={track} aria-label="执行步骤">
        {steps.map(({ node, state, label, name }, index) => {
          const Icon = icons[node.id] || icons[node.type] || PersonIcon;
          const title = name + (node.parallelGroup ? ' · 并行' : '') + ' · ' + label;
          const short = shortNames[name] || name;
          return <li key={node.id} data-state={state.key} data-tone={state.tone} data-anchor={node.id === anchor}>
            <button type="button" title={title + ' · 查看节点详情'} aria-label={'第 ' + (index + 1) + ' 步 · ' + title + ' · 查看节点详情'}
              aria-pressed={node.id === selectedNode} aria-current={state.key === 'current' ? 'step' : undefined} onClick={() => onSelect(node.id)}>
              <span aria-hidden="true" className="factory-timeline-icon factory-workflow-status-label factory-req-node-status" data-state={state.tone}>
                <Icon /><i />
                {state.key === 'done' && <CheckIcon className="factory-timeline-badge" />}
                {state.tone === 'error' && <Cross2Icon className="factory-timeline-badge" />}
              </span>
              <strong>{short}</strong>
              {name !== short && <span hidden>{name}</span>}
            </button>
          </li>;
        })}
      </ol>
      {(arrows.left || arrows.right) && <div className="factory-timeline-scroll">
        <button type="button" aria-label="向左查看步骤" disabled={!arrows.left} onClick={() => scroll(-1)}><ChevronLeftIcon /></button>
        <button type="button" aria-label="向右查看步骤" disabled={!arrows.right} onClick={() => scroll(1)}><ChevronRightIcon /></button>
      </div>}
    </details>
  </aside>;
}
