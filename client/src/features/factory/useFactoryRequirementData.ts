import { useCallback, useEffect, useRef } from 'react';
import type { FactoryRequirement, FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import { useFactoryPolling } from './useFactoryPolling';

const changing = new Set(['running', 'pausing', 'stopping']);
const emptyList: FactoryRequirementSummary[] = [];

export function useFactoryRequirementData(id: string | undefined, enabled: boolean, onTaskUpdate?: (task: FactoryRequirement) => void, showQueue = false) {
  const list = useFactoryPolling({
    key: '流程列表',
    enabled: enabled && (!id || showQueue),
    read: () => window.yibiao!.factory.requirementList(),
    delay: items => !id && items?.some(item => changing.has(item.status)) ? 1200 : 4500,
  });
  const detail = useFactoryPolling({
    key: id || '',
    enabled: enabled && Boolean(id),
    read: () => {
      const api = window.yibiao!.factory;
      return api.requirementProgress ? api.requirementProgress(id!) : api.requirementGet(id!);
    },
    onRead: onTaskUpdate,
    delay: task => task && changing.has(task.status) ? 1200 : 4500,
  });

  // 队列切换时复用摘要，返回列表时立即同步刚处理过的任务。
  const wasInDetail = useRef(Boolean(id));
  useEffect(() => {
    if (wasInDetail.current && !id && showQueue) void list.refresh();
    wasInDetail.current = Boolean(id);
  }, [id, showQueue, list.refresh]);

  const setTask = useCallback((task: FactoryRequirement) => {
    if (task.id === id) void detail.refresh(task);
  }, [id, detail.refresh]);
  const refresh = useCallback(async () => {
    if (id) await detail.refresh();
    else await list.refresh();
  }, [id, detail.refresh, list.refresh]);

  return {
    items: list.value || emptyList, task: detail.value, setTask, loading: list.loading,
    error: id ? detail.error : list.error, refresh,
    queueError: id && showQueue ? list.error : '', refreshQueue: list.refresh,
  };
}
