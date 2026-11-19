import type { FactoryStage } from '../../shared/types/factory';
import { parallelGroupStart } from './factoryParallelStages';
import { conditionGroup } from './factoryStageConditions';

export interface FactoryTemplateDraft {
  name: string;
  description: string;
  instructions: string;
  steps: FactoryStage[];
}

export interface FactoryTemplateIssue {
  panel: string;
  field: string;
  message: string;
}

export function validateFactoryTemplate(draft: FactoryTemplateDraft, original: FactoryStage[]): FactoryTemplateIssue[] {
  const issues: FactoryTemplateIssue[] = [];
  function text(value: string, panel: string, field: string, label: string, limit: number, required = false) {
    if (required && !value.trim()) issues.push({ panel, field, message: '请输入' + label + '。' });
    else if (value.trim().length > limit) issues.push({ panel, field, message: label + '不超过 ' + limit + ' 字。' });
  }
  text(draft.name, 'settings', 'template-name', '模板名称', 80, true);
  text(draft.description, 'settings', 'description', '模板简介', 400);
  text(draft.instructions, 'settings', 'instructions', '通用交付要求', 4000);
  const fixed = original.filter((stage) => !stage.optional).map((stage) => stage.id);
  const requested = draft.steps.filter((stage) => !stage.optional).map((stage) => stage.id);
  if (JSON.stringify(fixed) !== JSON.stringify(requested) || draft.steps.at(-1)?.id !== 'final-review') {
    issues.push({ panel: 'settings', field: 'template-name', message: '请保留关键步骤顺序，并将成稿验收放在最后。' });
  }
  const preceding = new Map<string, FactoryStage>();
  for (const [index, stage] of draft.steps.entries()) {
    if (preceding.has(stage.id)) issues.push({ panel: stage.id, field: 'step-text', message: '步骤编号重复，请移除重复步骤。' });
    if (stage.optional) text(stage.label, stage.id, 'step-name', '步骤名称', 40, true);
    text((stage.review ? stage.criteria : stage.instruction) || '', stage.id, 'step-text', stage.review ? '审核要求' : '步骤说明', 4000, !stage.review);
    const previous = draft.steps[index - 1];
    if (stage.parallelWith && (!stage.optional || !previous?.optional || previous.id !== stage.parallelWith)) {
      issues.push({ panel: stage.id, field: 'step-parallel', message: '并行分支须连接紧邻的前一个可选步骤。' });
    }
    if (stage.condition) {
      if (!stage.optional) issues.push({ panel: stage.id, field: 'step-text', message: '执行条件仅适用于可选步骤。' });
      const group = conditionGroup(stage.condition);
      if (!['all', 'any'].includes(group.match) || !group.rules.length) {
        issues.push({ panel: stage.id, field: 'condition-add', message: '请选择组合方式并至少配置一条条件。' });
      }
      const start = parallelGroupStart(draft.steps, index);
      for (const [ruleIndex, rule] of group.rules.entries()) {
        const source = preceding.get(rule.sourceStepId);
        if (!source || source.review || draft.steps.findIndex((step) => step.id === source.id) >= start) {
          issues.push({ panel: stage.id, field: 'condition-source-' + ruleIndex, message: '条件须引用本步骤或并行组开始前的产物。' });
        }
        if (!['has-output', 'contains', 'not-contains'].includes(rule.operator)) {
          issues.push({ panel: stage.id, field: 'condition-operator-' + ruleIndex, message: '请选择有效的判断方式。' });
        }
        if (rule.operator !== 'has-output') text(rule.keyword || '', stage.id, 'condition-keyword-' + ruleIndex, '条件关键词', 200, true);
      }
    }
    preceding.set(stage.id, stage);
  }
  return issues;
}

export function factoryTemplateChanges(before: FactoryTemplateDraft, after: FactoryTemplateDraft) {
  const previous = new Map(before.steps.map((step) => [step.id, step]));
  const current = new Map(after.steps.map((step) => [step.id, step]));
  return {
    settingsChanged: before.name !== after.name || before.description !== after.description || before.instructions !== after.instructions,
    added: after.steps.filter((step) => !previous.has(step.id)),
    removed: before.steps.filter((step) => !current.has(step.id)),
    modified: after.steps.filter((step) => previous.has(step.id) && JSON.stringify(previous.get(step.id)) !== JSON.stringify(step)),
    orderChanged: JSON.stringify(before.steps.filter((step) => current.has(step.id)).map((step) => step.id))
      !== JSON.stringify(after.steps.filter((step) => previous.has(step.id)).map((step) => step.id)),
  };
}
