import type { FactoryHistoryEntry, FactoryStage, FactoryStatus, FactoryTask } from '../../shared/types/factory';
import { parallelGroupEnd } from './factoryParallelStages';

export type FactoryFlowRun = Pick<FactoryTask, 'cursor' | 'status' | 'history' | 'skipped' | 'current' | 'attempts'>;

interface FactoryFlowStep {
  state: 'done' | 'skipped' | 'current' | 'pending' | 'replay';
  label: string;
  entry?: FactoryHistoryEntry;
  outputId?: string;
  skipReason?: string;
}

const currentLabels: Record<FactoryStatus, string> = {
  ready: '待运行',
  running: '运行中',
  pausing: '正在暂停',
  paused: '已暂停',
  waiting: '待确认',
  failed: '运行中断',
  completed: '已完成',
};

export function factoryRunSteps(stages: FactoryStage[], run: FactoryFlowRun): FactoryFlowStep[] {
  const historyByStage = new Map<string, FactoryHistoryEntry[]>();
  for (const entry of run.history) {
    const entries = historyByStage.get(entry.stage);
    if (entries) entries.push(entry);
    else historyByStage.set(entry.stage, [entry]);
  }

  const groupEnd = parallelGroupEnd(stages, run.cursor);
  const inParallelGroup = groupEnd > run.cursor + 1;
  return stages.map((stage, index) => {
    const entries = historyByStage.get(stage.id) || [];
    const entry = entries.at(-1);
    const skipReason = run.skipped?.[stage.id];
    const outputId = run.current[stage.id];
    const inCurrentGroup = index >= run.cursor && index < groupEnd;
    if (index < run.cursor || (inCurrentGroup && (outputId || skipReason !== undefined))) {
      if (skipReason !== undefined) {
        return { state: 'skipped', label: entries.length > 1 ? '重判后跳过' : '已跳过', entry, skipReason };
      }
      let label = stage.review ? '已通过' : '已完成';
      if (entries.length > 1) {
        if (stage.review) label = '已复审';
        else if (entries.slice(0, -1).some((previous) => previous.conditionCheck?.passed !== false)) label = '已重跑';
        else label = '返工后执行';
      }
      return { state: 'done', label, entry, outputId: stage.review ? entry?.outputId : outputId };
    }

    if (inCurrentGroup) {
      let label = currentLabels[run.status];
      if (entry && run.status === 'running') label = '重跑中';
      if (entry && run.status === 'ready') label = stage.review ? '待复审' : '待重跑';
      if (entry && run.status === 'waiting') label = '待复审';
      if (inParallelGroup && run.status === 'failed') label = '待重试';
      const attempt = run.attempts?.findLast((item) => item.stage === stage.id);
      if (attempt?.status === 'failed' && ['running', 'pausing', 'failed'].includes(run.status)) label = '执行失败';
      return { state: 'current', label };
    }

    if (entry) return { state: 'replay', label: stage.review ? '待复审' : '待重跑' };
    return { state: 'pending', label: '待执行' };
  });
}
