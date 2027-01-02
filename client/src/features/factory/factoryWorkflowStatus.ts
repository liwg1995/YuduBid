import type { FactoryDevelopmentAction } from '../../shared/types/factoryRequirements';
import type { FactoryRecoveryProposal } from '../../shared/types/factoryProjects';

export function isFactoryOutputLimit(proposal?: FactoryRecoveryProposal) {
  return proposal?.failureKind === 'output_limit' || /模型输出达到\s*Token\s*上限被截断/i.test(proposal?.reason || '');
}

export const factoryWorkflowStatus:Record<string,string>={'needs-input':'待补充信息',ready:'待启动',running:'执行中',waiting:'待你复核',failed:'需要处理',interrupted:'已中断',paused:'已暂停',pausing:'正在暂停',completed:'流程已完成',stopping:'正在停止',stopped:'已停止'};

export const factoryDevelopmentActionLabels: Record<FactoryDevelopmentAction, string> = {
  select: '待选择开发模块',
  review: '完成待确认',
  revise: '本批待修复',
  blocked: '有模块执行受阻',
};

export const factoryWorkflowProgressUpdated = 'factory-workflow-progress-updated';
export function factoryExecutionFailureLabel(error = '', recovery?: FactoryRecoveryProposal) {
  const text = error + ' ' + (recovery?.reason || '');
  if (recovery?.diagnosticCode === 'FACTORY_EDIT_BLOCKED' || /修改未保存|原文片段.*(?:匹配|多次)/.test(text)) return '修改未保存';
  if (recovery?.diagnosticCode === 'FACTORY_RUNNER_MISSING' || /运行环境异常|command not found|不是内部或外部命令/.test(text)) return '运行环境异常';
  if (/执行停滞|未取得.*进展|未保存有效产物|重复查阅|反复分片读取/.test(text)) return '执行停滞';
  if (recovery?.diagnosticCode === 'FACTORY_DELIVERY_INCOMPLETE') return '验收未通过';
  if (/检查.*未通过|Tests:.*failed|AssertionError|error TS\d+|BUILD FAILED|expected \d+.*got \d+/i.test(text) || recovery?.diagnosticCode === 'FACTORY_REPEATED_TEST_FAILURE') return '检查未通过';
  return '操作未完成';
}
// Older runs may have saved a raw tool receipt with the user-facing message.
export function factoryExecutionFailureSummary(error: string, recovery?: FactoryRecoveryProposal): string {
  if (factoryExecutionFailureLabel(error, recovery) === '执行停滞') return '执行停滞：本轮未取得新的有效进展，已有文件和检查点已保留。请核对最近一次未成功的修改或检查回执。';
  if (error.includes('自动排障未取得新进展')) {
    const next = '已保留文件和进度，可从当前阶段继续。';
    if (/No such file or directory|未能定位或补齐项目路径|读取范围无效/i.test(error)) return '自动排障后仍无法读取所需的项目文件。' + next;
    if (/预期|断言|Tests:|AssertionError/i.test(error)) return '本阶段的自动检查仍未通过。' + next;
    return '自动排障后，这一步仍未完成。' + next;
  }
  if (error.includes('\n') || error.length > 240) return '这一步未完成。可查看完整记录并从当前阶段继续。';
  return error;
}
