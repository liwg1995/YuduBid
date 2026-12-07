import type { FactoryStage } from '../../shared/types/factory';
import { parallelGroupEnd, parallelGroupStart } from './factoryParallelStages';
import { conditionGroup } from './factoryStageConditions';

type MoveResult = { steps: FactoryStage[]; announcement: string } | { error: string };

export function moveFactoryStages(stages: FactoryStage[], index: number, boundary: number): MoveResult | undefined {
  if (!stages[index]?.optional) return;
  const start = parallelGroupStart(stages, index);
  const end = parallelGroupEnd(stages, index);
  if (boundary >= start && boundary <= end) return;

  if (boundary < 0 || boundary >= stages.length) return { error: '可选步骤须放在最终验收之前。' };
  if (parallelGroupStart(stages, boundary) !== boundary) return { error: '请将步骤放在并行组之前或之后。' };

  const moving = stages.slice(start, end);
  const steps = stages.filter((_, position) => position < start || position >= end);
  const destination = boundary > end ? boundary - moving.length : boundary;
  steps.splice(destination, 0, ...moving);

  const originalPositions = new Map(stages.map((stage, position) => [stage.id, position]));
  const newPositions = new Map(steps.map((stage, position) => [stage.id, position]));
  for (const [position, stage] of steps.entries()) {
    if (!stage.condition) continue;
    const originalStart = parallelGroupStart(stages, originalPositions.get(stage.id)!);
    const newStart = parallelGroupStart(steps, position);
    for (const rule of conditionGroup(stage.condition).rules) {
      const originalSource = originalPositions.get(rule.sourceStepId);
      const newSource = newPositions.get(rule.sourceStepId);
      if (originalSource !== undefined && originalSource < originalStart && newSource !== undefined && newSource >= newStart) {
        const source = steps[newSource];
        return { error: '「' + stage.label + '」的执行条件依赖「' + source.label + '」，来源须先执行。' };
      }
    }
  }

  const announcement = moving.length === 1
    ? '已将「' + moving[0].label + '」移至第 ' + (destination + 1) + ' 步。'
    : '已将并行组移至第 ' + (destination + 1) + ' 至 ' + (destination + moving.length) + ' 步。';
  return { steps, announcement };
}
