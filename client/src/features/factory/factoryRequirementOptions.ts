import type { FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';

export const defaultWorkflowId = 'personal-full-delivery';

const workflowOptions: Record<string, { purpose: string; title: string; description: string }> = {
  [defaultWorkflowId]: {
    purpose: '先复核需求、设计和测试用例，再开发、评审和测试，最后由你验收。',
    title: '制作一个离线待办清单',
    description: '用原生 HTML、CSS 和 JavaScript 做一个本地待办页面，无需安装依赖。\n支持新增、勾选完成和删除，空白任务不能提交，刷新后保留清单。\n为任务逻辑编写并运行 Node.js 测试，提供启动和验收说明。',
  },
  'generic-backend-delivery': {
    purpose: '开发接口或业务逻辑，评审代码并运行测试后交付。',
    title: '开发订单合计模块',
    description: '用 Node.js 编写模块，按单价（分）和数量计算订单总额（分）。空订单返回 0，负数或小数数量应报错。\n不使用第三方依赖。请编写并运行测试，给出调用示例。',
  },
  'generic-frontend-delivery': {
    purpose: '开发页面与交互，评审代码并检查页面行为。',
    title: '制作商品筛选页面',
    description: '使用原生 HTML、CSS 和 JavaScript 制作商品列表，用本地示例数据展示。支持关键词搜索、按品类筛选和一键重置。\n无匹配时显示空状态，在窄窗口也能操作。请测试筛选逻辑并说明验收步骤。',
  },
  'issue-fix-production': {
    purpose: '必须选择已有源码。先复现问题，再修复并运行回归测试。',
    title: '修复清空搜索条件后列表不恢复的问题',
    description: '在列表输入关键词，再清空输入框，列表仍只显示之前的搜索结果。应恢复所有数据，保留原排序。\n请先复现问题，补充回归测试，修复后运行测试并说明原因。',
  },
  'generic-product-delivery': {
    purpose: '只交付需求与产品方案，包含独立评审，不开发代码。',
    title: '设计会议室预约方案',
    description: '为小型团队设计会议室预约流程，说明预约、改期和取消的操作。\n明确时间冲突时的提示与处理方式，为每个场景列出验收标准。只输出方案文档。',
  },
};

export function workflowHint(workflow: FactoryRequirementWorkflow) {
  return workflowOptions[workflow.id]?.purpose || workflow.description;
}

export function workflowExample(workflow: FactoryRequirementWorkflow) {
  return workflowOptions[workflow.source.derivedFrom || workflow.id];
}
