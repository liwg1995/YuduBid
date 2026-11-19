import type { FactoryStage } from '../../shared/types/factory';
import { parallelGroupEnd, parallelGroupStart } from './factoryParallelStages';
import { moveFactoryStages } from './factoryStageOrder';
import { conditionGroup } from './factoryStageConditions';

export function connectFactoryStages(stages: FactoryStage[], sourceId: string, targetId: string, relation: 'after' | 'parallel') {
  const source = stages.findIndex((stage) => stage.id === sourceId);
  const target = stages.findIndex((stage) => stage.id === targetId);
  if (source < 0 || target < 0) return { error: '请选择有效的流程节点。' };
  if (!stages[target].optional) return { error: '关键步骤的连接顺序已固定，请选择可选步骤作为后续节点。' };
  if (parallelGroupStart(stages, source) === parallelGroupStart(stages, target)) {
    return { error: '这两个节点已在同一执行组中。' };
  }
  if (relation === 'parallel' && !stages[source].optional) return { error: '并行连接需要两个可选步骤。' };

  const boundary = parallelGroupEnd(stages, source);
  const moved = moveFactoryStages(stages, target, boundary);
  if (moved && 'error' in moved) return moved;
  const steps = moved && 'steps' in moved ? moved.steps : [...stages];
  if (relation === 'parallel') {
    const targetIndex = steps.findIndex((stage) => stage.id === targetId);
    const start = parallelGroupStart(steps, targetIndex);
    steps[start] = { ...steps[start], parallelWith: steps[start - 1].id };
    const positions = new Map(steps.map((stage, index) => [stage.id, index]));
    for (const [index, stage] of steps.entries()) {
      if (!stage.condition) continue;
      const groupStart = parallelGroupStart(steps, index);
      if (conditionGroup(stage.condition).rules.some((rule) => (positions.get(rule.sourceStepId) ?? steps.length) >= groupStart)) {
        return { error: '「' + stage.label + '」的条件来源位于合并后的并行组内，请先调整执行条件。' };
      }
    }
  }
  return { steps, announcement: relation === 'parallel' ? '已连接为并行组，全部处理后汇合。' : '已调整后续步骤连接。' };
}
