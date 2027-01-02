import { useMemo } from 'react';
import { useFactoryPolling } from './useFactoryPolling';

// 任务与对话可以独立读取，单侧失败时另一侧仍能打开和更新。
export default function useFactoryOverview(includeFlows: boolean, paused = false) {
  const flows = useFactoryPolling({
    key: '流程任务',
    enabled: includeFlows && !paused,
    read: () => window.yibiao!.factory.requirementList(),
    delay: () => 3000,
  });
  const chat = useFactoryPolling({
    key: '对话成果',
    enabled: !paused,
    read: () => window.yibiao!.factory.conversationDeliveriesList(),
    delay: () => 3000,
  });
  const tasks = useMemo(() => flows.value?.filter(item => !item.parentRequirementId) || [], [flows.value]);
  const error = [
    includeFlows && flows.error && '流程任务读取失败。' + flows.error,
    chat.error && '对话成果读取失败。' + chat.error,
  ].filter(Boolean).join(' ');
  return { tasks, deliveries: chat.value || [], error };
}
