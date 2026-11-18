import type { FactoryHistoryEntry, FactoryStage, FactoryStatus, FactoryTask } from '../../shared/types/factory';

export type FactoryFlowRun = Pick<FactoryTask, 'cursor' | 'status' | 'history' | 'skipped' | 'current'>;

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

  return stages.map((stage, index) => {
    const entries = historyByStage.get(stage.id) || [];
    const entry = entries.at(-1);
    if (index < run.cursor) {
      const skipReason = run.skipped?.[stage.id];
      if (skipReason !== undefined) {
        return { state: 'skipped', label: entries.length > 1 ? '重判后跳过' : '已跳过', entry, skipReason };
      }
      let label = stage.review ? '已通过' : '已完成';
      if (entries.length > 1) {
        if (stage.review) label = '已复审';
        else if (entries.slice(0, -1).some((previous) => previous.conditionCheck?.passed !== false)) label = '已重跑';
        else label = '返工后执行';
      }
      return { state: 'done', label, entry, outputId: stage.review ? entry?.outputId : run.current[stage.id] };
    }

    if (index === run.cursor) {
      let label = currentLabels[run.status];
      if (entry && run.status === 'running') label = '重跑中';
      if (entry && run.status === 'ready') label = stage.review ? '待复审' : '待重跑';
      if (entry && run.status === 'waiting') label = '待复审';
      return { state: 'current', label };
    }

    if (entry) return { state: 'replay', label: stage.review ? '待复审' : '待重跑' };
    return { state: 'pending', label: '待执行' };
  });
}
