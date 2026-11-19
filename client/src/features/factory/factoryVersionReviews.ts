import type { FactoryHistoryEntry, FactoryStage } from '../../shared/types/factory';

export function factoryVersionReviews(history: FactoryHistoryEntry[], stages: FactoryStage[], leftId: string, rightId: string) {
  const left = history.findIndex((entry) => entry.id === leftId);
  const right = history.findIndex((entry) => entry.id === rightId);
  if (left < 0 || right < 0 || history[left].stage !== history[right].stage) return [];
  const stageId = history[left].stage;
  const stageIndex = stages.findIndex((stage) => stage.id === stageId);
  if (stageIndex < 0) return [];
  const start = Math.min(left, right);
  const end = Math.max(left, right);

  return history.slice(start + 1, end).flatMap((entry, offset) => {
    if (entry.decision !== 'return') return [];
    const target = stages.findIndex((stage) => stage.id === entry.target);
    const gate = stages.findIndex((stage) => stage.id === entry.stage);
    if (target < 0 || gate < 0 || stageIndex < target || stageIndex >= gate) return [];
    const position = start + offset + 1;
    // 以持久化历史顺序关联，避免同一毫秒内生成的记录发生错配。
    const pair = factoryReviewVersions(history, history[position].id, stageId);
    return [{ entry, beforeId: pair?.beforeId, afterId: pair?.afterId }];
  });
}

export function factoryReviewVersions(history: FactoryHistoryEntry[], reviewId: string, stageId: string) {
  const position = history.findIndex((entry) => entry.id === reviewId && entry.decision === 'return');
  if (position < 0) return undefined;
  const before = history.slice(0, position).findLast((entry) => entry.stage === stageId && !entry.decision && entry.conditionCheck?.passed !== false);
  const after = history.slice(position + 1).find((entry) => entry.stage === stageId && !entry.decision && entry.conditionCheck?.passed !== false);
  if (!before || !after) return undefined;
  return { beforeId: before.id, afterId: after.id };
}
