import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import { useAppDialog } from '../../../shared/ui';
import type { ProjectManagementProfile, ProjectManagementProjectList, ProjectManagementState } from '../types';

const api = () => window.yibiao!.projectManagement;

export function useProjectDirectory(visible = true) {
  const [data, setData] = useState<ProjectManagementProjectList>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => { setError(''); setRevision(n => n + 1); }, []);
  useEffect(() => {
    if (!visible) return;
    if (!window.yibiao?.projectManagement) { setError('请在桌面客户端中打开项目协作'); return; }
    if (!api().saveDraft || !api().generateStage || !api().readStageResult) {
      setError('当前窗口尚未加载新版项目协作，请退出并重新启动桌面客户端。');
      return;
    }
    let alive = true;
    api().listProjects().then(list => {
      if (alive) setData(list);
    }).catch(reason => {
      if (alive) setError(reason instanceof Error ? reason.message : '项目列表加载失败');
    });
    return () => { alive = false; };
  }, [revision, visible]);
  // 列表不订阅大稿件。仅在有任务进行时，等任务结束再刷新进度。
  useEffect(() => {
    if (!visible || !data?.running) return;
    return api().onEvent(state => {
      if (state.task?.status !== 'running') refresh();
    });
  }, [visible, data?.running, refresh]);
  return { data, setData, error, refresh };
}

export function useProjectManagementLifecycle(
  onEnter: (state: ProjectManagementState) => void,
  updateDirectory: (value: ProjectManagementProjectList) => void,
  reload: () => void,
) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  async function run(action: () => Promise<void>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try {
      await action();
      return true;
    } catch (error) {
      if (alive.current) showToast(error instanceof Error ? error.message : '项目操作失败，请重试', 'error');
      return false;
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function enterProject(id: string, active: boolean) {
    return run(async () => {
      const state = active ? await api().loadState() : await api().switchProject(id);
      if (state.projectId !== id) throw new Error('项目列表已变化，请重新打开');
      if (alive.current) onEnter(state);
    });
  }

  function createProject(profile: ProjectManagementProfile, enter: boolean) {
    return run(async () => {
      const result = await api().createProject({ profile });
      if (alive.current) {
        updateDirectory(result.projects);
        if (enter) onEnter(result.state);
        showToast('项目已创建', 'success');
      }
    });
  }

  async function removeProjects(ids: string[], projectName?: string) {
    if (!ids.length || lock.current) return false;
    const names = projectName ? `“${projectName}”` : `选中的 ${ids.length} 个项目`;
    const accepted = await confirm({
      title: projectName ? '删除项目？' : `删除 ${ids.length} 个项目？`,
      description: `将删除${names}的档案、阶段材料和全部成果。删除后无法恢复。`,
      confirmLabel: '确认删除', danger: true,
    });
    if (!accepted || !alive.current) return false;
    const removed = await run(async () => {
      const result = await api().deleteProjects(ids);
      if (!alive.current) return;
      updateDirectory(result.projects);
      showToast('项目已删除', 'success');
    });
    if (!removed && alive.current) reload();
    return removed;
  }

  return { enterProject, createProject, removeProjects, busy };
}
