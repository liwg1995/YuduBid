import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import { moduleDocumentTitles } from '../model/projectManagementPageModel';
import type { ProjectManagementState, ProjectModuleId } from '../types';
import type { useProjectManagementWorkspaceState } from './useProjectManagementWorkspaceState';

export function useProjectManagementModuleOperations({
  state, apply, flush,
}: ReturnType<typeof useProjectManagementWorkspaceState>) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [starting, setStarting] = useState<ProjectModuleId | 'clear'>();
  const lock = useRef(false);
  const alive = useRef(false);
  const running = state.task?.status === 'running';

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const generate = useCallback(async (moduleId: ProjectModuleId) => {
    if (lock.current || running) return false;
    const title = moduleDocumentTitles[moduleId];
    if (state[`${moduleId}Result`].trim() && !await confirm({
      title: '重新生成这份成果？', description: `生成成功后将替换现有的《${title}》。生成失败会保留原稿。`,
      confirmLabel: '重新生成',
    })) return false;
    if (!alive.current || lock.current) return false;
    lock.current = true;
    setStarting(moduleId);
    try {
      if (!await flush() || !alive.current) return false;
      const result = await window.yibiao!.projectManagement.generateStage({ projectId: state.projectId, moduleId });
      apply(result);
      if (alive.current) showToast(`《${title}》已生成`, 'success');
      return true;
    } catch (e) {
      if (alive.current) showToast(e instanceof Error ? e.message : '生成失败，请重试', 'error');
      return false;
    } finally {
      lock.current = false;
      if (alive.current) setStarting(undefined);
    }
  }, [state, apply, flush, running, showToast, confirm]);

  async function clear() {
    if (lock.current || running || !await confirm({
      title: '清空项目内容？', description: '将清空本项目的档案、各阶段材料和成果，无法恢复。其他项目不受影响。',
      confirmLabel: '确认清空', danger: true,
    })) return false;
    if (!alive.current || lock.current) return false;
    lock.current = true;
    setStarting('clear');
    try {
      if (!await flush() || !alive.current) return false;
      const result = await window.yibiao!.projectManagement.clear(state.projectId);
      apply(result.state);
      showToast('项目内容已清空', 'success');
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : '清空失败，请重试', 'error');
      return false;
    } finally {
      lock.current = false;
      if (alive.current) setStarting(undefined);
    }
  }

  return { generate, clear, starting, busy: Boolean(starting) || running };
}
