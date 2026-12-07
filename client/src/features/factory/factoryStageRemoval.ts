import type { FactoryStage } from '../../shared/types/factory';
import { conditionGroup } from './factoryStageConditions';

export function planFactoryStageRemoval(stages: FactoryStage[], id: string) {
  const removed = stages.find((stage) => stage.id === id);
  if (!removed?.optional) return undefined;
  const conditionChanges: { id: string; label: string; removedRules: number; remainingRules: number }[] = [];
  const steps = stages.filter((stage) => stage.id !== id).map((stage) => {
    let next = stage;
    if (stage.parallelWith === id) next = { ...next, parallelWith: removed.parallelWith };
    if (!stage.condition) return next;
    const group = conditionGroup(stage.condition);
    const rules = group.rules.filter((rule) => rule.sourceStepId !== id);
    if (rules.length === group.rules.length) return next;
    conditionChanges.push({ id: stage.id, label: stage.label, removedRules: group.rules.length - rules.length, remainingRules: rules.length });
    return {
      ...next,
      condition: !rules.length ? undefined : 'rules' in stage.condition ? { ...group, rules } : rules[0],
    };
  });
  return { steps, removed, conditionChanges };
}
