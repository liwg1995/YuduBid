import type { FactoryTemplate } from '../../shared/types/factory';

const order = ['requirements-spec', 'software-design', 'test-design', 'proposal'];
export const factoryPhaseLabels: Record<string, string> = {
  'requirements-spec': '第一阶段 · 需求规格',
  'software-design': '第二阶段 · 软件设计',
  'test-design': '第三阶段 · 测试验证',
  proposal: '辅助流程 · 通用方案',
};
export function orderFactoryTemplates(templates: FactoryTemplate[]) {
  const rank = (template: FactoryTemplate) => {
    const index = order.indexOf(template.originId || template.id);
    return index < 0 ? order.length : index;
  };
  return [...templates].sort((a, b) => rank(a) - rank(b));
}
