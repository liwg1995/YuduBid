import type { FactoryDevelopmentPlan } from '../../shared/types/factoryRequirements';

export const factoryDevelopmentModuleStatus: Record<FactoryDevelopmentPlan['modules'][number]['status'], string> = {
  pending: '未开始',
  running: '开发中',
  review: '完成待确认',
  completed: '完成已确认',
};

export function factoryDevelopmentProgress(plan: FactoryDevelopmentPlan) {
  const confirmed = plan.modules.filter(item => item.status === 'completed').length;
  const awaiting = plan.modules.filter(item => item.status === 'review').length;
  return { finished: confirmed + awaiting, confirmed, awaiting, total: plan.modules.length };
}
