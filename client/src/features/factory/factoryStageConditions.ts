import type { FactoryConditionOperator, FactoryStage, FactoryStageCondition } from '../../shared/types/factory';

export const conditionOptions: { value: FactoryConditionOperator; label: string }[] = [
  { value: 'has-output', label: '前序步骤有产物' },
  { value: 'contains', label: '前序产物包含关键词' },
  { value: 'not-contains', label: '前序产物不包含关键词' },
];

export function conditionDescription(rule: FactoryStageCondition, steps: FactoryStage[]) {
  const source = steps.find((step) => step.id === rule.sourceStepId)?.label || rule.sourceStepId;
  const name = '「' + source + '」';
  if (rule.operator === 'has-output') return name + '有产物时执行';
  return name + '的产物' + (rule.operator === 'contains' ? '包含' : '不包含') + '「' + rule.keyword + '」时执行';
}
