import type { FactoryDevelopmentAction, FactoryRepositorySummary, FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import { factoryDisplayName } from './factoryDisplayName';
import { factoryDevelopmentActionLabels, factoryWorkflowStatus } from './factoryWorkflowStatus';

export const deliveryLabels: Record<FactoryRepositorySummary['category'], string> = {
  local: '本地交付', prepared: '待推送', pushed: '分支已推送', linked: 'PR/MR 待查询', open: 'PR/MR 已打开',
  merged: '已合并', closed: '已关闭', changed: '远程提交变化', attention: '需要处理',
};
export function deliveryNeedsAction(repo?: FactoryRepositorySummary) {
  return repo?.category === 'attention' || repo?.category === 'changed';
}
export function deliveryLabel(repo?: FactoryRepositorySummary) {
  if (!repo) return '流程已完成';
  if (repo.category !== 'attention') return deliveryLabels[repo.category];
  if (repo.checkFailed) return '远程核对失败';
  return ({ failed: '交付失败', stopped: '交付已停止', interrupted: '交付中断' } as Record<string,string>)[repo.status] || '交付异常';
}
const moduleActions: Record<FactoryDevelopmentAction, string> = {
  select: '选择模块', review: '确认本批', revise: '修复本批', blocked: '查看阻塞',
};
const moduleStatus: Record<FactoryDevelopmentAction, string> = {
  select: '待选模块', review: '批次待确认', revise: '批次待修复', blocked: '开发受阻',
};
function pauseStatus(item: FactoryRequirementSummary) {
  if (item.pendingDecision) return item.technicalRecovery ? '异常待处理' : '待补充';
  if (item.budgetPause) return '预算暂停';
  return item.developmentAction ? moduleStatus[item.developmentAction] : factoryWorkflowStatus.paused;
}
export function taskState(item: FactoryRequirementSummary) {
  const {status,repository} = item;
  const problem = deliveryNeedsAction(repository);
  const action = status === 'completed' ? problem ? '核对交付' : '查看成果'
    : item.pendingDecision ? item.technicalRecovery ? '处理异常' : '补充信息'
    : item.budgetPause ? '调整预算'
    : item.developmentAction ? moduleActions[item.developmentAction]
    : status === 'waiting' ? '去复核' : status === 'running' ? '查看进度'
    : status === 'failed' || status === 'interrupted' ? '查看原因' : status === 'needs-input' ? '补充信息' : '查看任务';
  const label = status === 'completed' ? deliveryLabel(repository)
    : status === 'paused' ? pauseStatus(item)
    : status === 'failed' ? '执行失败' : factoryWorkflowStatus[status] || status;
  const group = status === 'completed' ? problem ? 'attention' : 'completed'
    : ['needs-input','waiting','paused','interrupted','failed'].includes(status) ? 'attention'
    : ['pausing', 'stopping'].includes(status) ? 'running' : status;
  const tone = problem ? 'danger' : status === 'completed' ? repository && ['prepared','linked','closed','open'].includes(repository.category) ? 'accent' : 'success'
    : ['failed','interrupted'].includes(status) ? 'danger' : group === 'attention' ? 'warning' : status === 'running' ? 'accent' : 'neutral';
  const stage = status === 'completed' ? '流程已完成'
    : item.developmentAction ? factoryDevelopmentActionLabels[item.developmentAction] : item.stage;
  return { action, label, group, tone, stage };
}

// 支持界面显示名、原流程名、任务编号和实际可见的下一步操作。
export function matchesTaskSearch(item: FactoryRequirementSummary, query: string, state = taskState(item)) {
  if (!query) return true;
  return [item.title, item.id, item.workflowName, factoryDisplayName(item.workflowName), item.stage,
    state.stage, state.label, state.action, item.parentRequirementId && '子流程']
    .filter(Boolean).join(' ').toLowerCase().includes(query);
}
