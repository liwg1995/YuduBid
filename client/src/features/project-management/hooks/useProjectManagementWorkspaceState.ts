import { useCallback, useEffect, useRef, useState } from 'react';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import { useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { ProjectDraft, ProjectManagementProfile, ProjectManagementState } from '../types';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed';

export function useProjectManagementWorkspaceState(initial: ProjectManagementState) {
  const { projectId } = initial;
  const { showToast, dismissToast } = useToast();
  const failureToast = useRef<number | undefined>(undefined);
  const { confirm } = useAppDialog();
  const [state, setState] = useState(initial);
  const [status, setStatus] = useState<SaveStatus>('saved');
  const pending = useRef<ProjectDraft>({});
  const timer = useRef<number | undefined>(undefined);
  const saving = useRef<Promise<boolean> | undefined>(undefined);
  const mounted = useRef(false);

  const apply = useCallback((next: ProjectManagementState) => {
    if (next.projectId !== projectId || !mounted.current) return;
    const local = pending.current;
    setState(current => next.updated_at < current.updated_at ? current : { ...next, ...local });
  }, [projectId]);

  // 阶段间切换不等待磁盘。同一时刻只写一批，回执不能覆盖较新的输入。
  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (saving.current) return saving.current;
    if (!Object.keys(pending.current).length) return Promise.resolve(true);

    async function drain() {
      if (mounted.current) setStatus('saving');
      try {
        while (Object.keys(pending.current).length) {
          const changes = pending.current;
          const receipt = await window.yibiao!.projectManagement.saveDraft({ projectId, changes });
          if (receipt.projectId !== projectId) throw new Error('当前项目已切换');
          const rest = { ...pending.current };
          for (const key of Object.keys(changes) as (keyof ProjectDraft)[]) {
            if (rest[key] === changes[key]) delete rest[key];
          }
          pending.current = rest;
          if (mounted.current) setState(current => ({ ...current, updated_at: receipt.updated_at }));
        }
        if (mounted.current) {
          if (failureToast.current !== undefined) dismissToast(failureToast.current);
          failureToast.current = undefined;
          setStatus('saved');
        }
        return true;
      } catch (error) {
        if (mounted.current) {
          setStatus('failed');
          if (failureToast.current !== undefined) dismissToast(failureToast.current);
          failureToast.current = showToast(error instanceof Error ? error.message : '保存失败，草稿仍在当前页面', 'error');
        }
        return false;
      } finally {
        saving.current = undefined;
      }
    }
    saving.current = drain();
    return saving.current;
  }, [projectId, showToast, dismissToast]);

  const leave = useCallback(async () => {
    if (await flush()) return true;
    const discard = await confirm({
      title: '修改还没有保存', description: '留在当前页面可以重试保存。离开将丢失本次未保存的内容。',
      cancelLabel: '留在本页', confirmLabel: '放弃修改并离开', danger: true,
    });
    if (discard) pending.current = {};
    return discard;
  }, [confirm, flush]);

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = window.yibiao!.projectManagement.onEvent(apply, initial.updated_at);
    const unregister = registerNavigationBlocker(leave);
    const save = () => { void flush(); };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!document.querySelector('[role="dialog"]')) save();
      }
    };
    window.addEventListener('keydown', shortcut);
    window.addEventListener('blur', save);
    window.addEventListener('pagehide', save);
    return () => {
      mounted.current = false;
      unregister();
      unsubscribe();
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener('blur', save);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [apply, flush, leave, initial.updated_at]);

  const change = useCallback((changes: ProjectDraft) => {
    pending.current = { ...pending.current, ...changes };
    setState(current => ({ ...current, ...changes }));
    setStatus('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 550);
  }, [flush]);

  async function saveProfile(profile: ProjectManagementProfile) {
    if (!await flush()) return false;
    try {
      const receipt = await window.yibiao!.projectManagement.saveDraft({ projectId, changes: { profile } });
      if (mounted.current) setState(current => ({ ...current, ...receipt }));
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : '项目档案保存失败', 'error');
      return false;
    }
  }

  return { state, status, apply, change, saveProfile, flush, leave };
}
