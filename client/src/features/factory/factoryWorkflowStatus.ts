import type { FactoryDevelopmentAction } from '../../shared/types/factoryRequirements';
import type { FactoryRecoveryProposal } from '../../shared/types/factoryProjects';

export function isFactoryOutputLimit(proposal?: FactoryRecoveryProposal) {
  return proposal?.failureKind === 'output_limit' || /模型输出达到\s*Token\s*上限被截断/i.test(proposal?.reason || '');
}

export const factoryWorkflowStatus:Record<string,string>={'needs-input':'待补充信息',ready:'待启动',running:'执行中',waiting:'待你复核',failed:'需要处理',interrupted:'已中断',paused:'已暂停',pausing:'正在暂停',completed:'已交付',stopping:'正在停止',stopped:'已停止'};

export const factoryDevelopmentActionLabels: Record<FactoryDevelopmentAction, string> = {
  select: '待选择开发模块',
  review: '完成待确认',
  revise: '本批待修复',
  blocked: '有模块执行受阻',
};

export const factoryWorkflowProgressUpdated = 'factory-workflow-progress-updated';
// Older runs may have saved a raw tool receipt with the user-facing message.
export function factoryExecutionFailureSummary(error: string): string {
  if (error.includes('自动排障未取得新进展')) {
    const next = '已保留文件和进度，可从当前阶段继续。';
    if (/No such file or directory|未能定位或补齐项目路径|读取范围无效/i.test(error)) return '自动排障后仍无法读取所需的项目文件。' + next;
    if (/预期|断言|Tests:|AssertionError/i.test(error)) return '本阶段的自动检查仍未通过。' + next;
    return '自动排障后，这一步仍未完成。' + next;
  }
  if (error.includes('\n') || error.length > 240) return '这一步未完成。可查看完整记录并从当前阶段继续。';
  return error;
}
