import { useCallback, useEffect, useRef, useState } from 'react';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import { useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';
import { panelCopy } from '../model/thesisTutorPanelConfig';
import type { ThesisTutorEdit, ThesisTutorPanel, ThesisTutorState } from '../types';

type ThesisApi = NonNullable<Window['yibiao']>['thesisTutor'];
type Mutation = (api: ThesisApi, state: ThesisTutorState) => Promise<ThesisTutorState | null | void>;
export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed';
export type RunAction = (name: string, action: Mutation, success?: string) => Promise<boolean>;

export function getPaper(state: ThesisTutorState, panel: ThesisTutorPanel) {
  const chapter = panel === 'writing' ? state.chapters.find(item => item.id === state.activeChapterId) : undefined;
  const saved = state.panelResults[panel];
  return {
    chapter,
    input: (chapter ? chapter.input : saved?.input) || '',
    draft: (chapter ? chapter.draft : saved?.content) || '',
    key: chapter ? `writing:${chapter.id}` : panel,
  };
}

function applyEdit(state: ThesisTutorState, edit: ThesisTutorEdit): ThesisTutorState {
  const { panel } = edit;
  const paper = getPaper(state, panel);
  // 外部窗口切章后保留未提交的修改，不能把另一个章节的要求写入本章。
  if (edit.chapterId !== undefined && edit.chapterId !== (paper.chapter?.id || '')) return state;
  const input = edit.input ?? paper.input;
  const content = edit.draft ?? paper.draft;
  const result = { panel, panelLabel: panelCopy[panel].label, input, content, updated_at: state.updated_at };
  const chapters = edit.chapterId ? state.chapters.map(chapter => {
    if (chapter.id !== edit.chapterId) return chapter;
    const status = edit.draft === undefined || chapter.status === 'done'
      ? chapter.status : content.trim() ? 'drafted' as const : 'writing' as const;
    return { ...chapter, input, draft: content, status };
  }) : state.chapters;
  return { ...state, chapters, activePanel: panel, draft: content, latestResult: content,
    panelResults: { ...state.panelResults, [panel]: result } };
}

/** 阶段共用订阅和保存队列。切页即时响应，离开论文、导出或生成前才等待写入完成。 */
export function useThesisTutorLifecycle() {
  const { showToast, dismissToast } = useToast();
  const { confirm } = useAppDialog();
  const [state, setState] = useState<ThesisTutorState>();
  const latest = useRef<ThesisTutorState | undefined>(undefined);
  const [loadError, setLoadError] = useState('');
  const [revision, retry] = useState(0);
  const [operation, setOperation] = useState('');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [modelMissing, setModelMissing] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(new Map<string, ThesisTutorEdit>());
  const inflight = useRef<Promise<boolean> | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const failure = useRef<number | undefined>(undefined);
  const locked = useRef(false);

  const publish = useCallback((value: ThesisTutorState) => {
    let next = value;
    for (const edit of pending.current.values()) next = applyEdit(next, edit);
    latest.current = next;
    if (mounted.current) setState(next);
  }, []);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (inflight.current) return inflight.current;
    if (!pending.current.size) return Promise.resolve(true);
    async function drain() {
      if (mounted.current) setStatus('saving');
      try {
        while (pending.current.size) {
          const batch = [...pending.current.entries()];
          const receipt = await window.yibiao!.thesisTutor.saveEdits(batch.map(([, edit]) => edit));
          // 只移除已确认的批次。延迟回执不能改写后续的输入或把视图切回老阶段。
          for (const [key, edit] of batch) {
            if (pending.current.get(key) === edit) pending.current.delete(key);
          }
          if (latest.current) {
            latest.current = { ...latest.current, updated_at: receipt.updated_at };
            if (mounted.current) setState(latest.current);
          }
        }
        if (mounted.current) {
          if (failure.current !== undefined) dismissToast(failure.current);
          failure.current = undefined;
          setStatus('saved');
        }
        return true;
      } catch (error) {
        if (mounted.current) {
          if (failure.current !== undefined) dismissToast(failure.current);
          failure.current = showToast(toChineseErrorMessage(error, '保存失败，请重试'), 'error');
          setStatus('failed');
        }
        return false;
      } finally {
        inflight.current = undefined;
      }
    }
    inflight.current = drain();
    return inflight.current;
  }, [dismissToast, showToast]);

  const edit = useCallback((panel: ThesisTutorPanel, changes: Pick<ThesisTutorEdit, 'input' | 'draft'>) => {
    const current = latest.current;
    if (!current || locked.current || current.task?.status === 'running') return;
    const { chapter, key } = getPaper(current, panel);
    const patch = { ...pending.current.get(key), panel, chapterId: chapter?.id || '', ...changes };
    pending.current.set(key, patch);
    latest.current = applyEdit(current, patch);
    setState(latest.current);
    setStatus('pending');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 550);
  }, [flush]);

  useEffect(() => {
    const api = window.yibiao?.thesisTutor;
    if (!api?.saveEdits) {
      setLoadError('请完整退出并重启桌面客户端，加载新版论文导师。');
      return;
    }
    let alive = true;
    mounted.current = true;
    setLoadError('');
    // 订阅在首次加载前建立，主进程不再重复读盘和回传初始快照。
    let received = false;
    const unsubscribe = api.onEvent(value => {
      if (!alive) return;
      received = true;
      publish(value);
    }, false);
    api.loadState().then(value => {
      if (alive && !received) publish(value);
    }).catch(error => {
      if (alive) setLoadError(toChineseErrorMessage(error, '读取论文工作区失败'));
    });
    window.yibiao?.config.load().then(config => {
      if (alive) setModelMissing(!config?.api_key?.trim() || !config.base_url?.trim() || !config.model_name?.trim());
    }).catch(() => undefined);

    const unregister = registerNavigationBlocker(async destination => {
      if (destination.startsWith('thesis-')) return true;
      if (await flush()) return true;
      const discard = await confirm({ title: '修改还没有保存', description: '可以留在当前页面重试保存。离开会丢失本次未保存的内容。',
        cancelLabel: '留在本页', confirmLabel: '放弃修改并离开', danger: true });
      if (discard) pending.current.clear();
      return discard;
    });
    const save = () => { void flush(); };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!document.querySelector('[role="dialog"]')) save();
      }
    };
    window.addEventListener('keydown', shortcut);
    window.addEventListener('pagehide', save);
    window.addEventListener('blur', save);
    return () => {
      mounted.current = alive = false;
      unsubscribe();
      unregister();
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('blur', save);
      save();
    };
  }, [revision, publish, flush, confirm]);

  const run: RunAction = useCallback(async (name, action, success) => {
    if (locked.current || latest.current?.task?.status === 'running') return false;
    locked.current = true;
    setOperation(name);
    try {
      if (!await flush() || !mounted.current || !latest.current) return false;
      const updated = await action(window.yibiao!.thesisTutor, latest.current);
      if (updated === null || !mounted.current) return false;
      if (updated) publish(updated);
      if (success) showToast(success, 'success');
      return true;
    } catch (error) {
      if (mounted.current) showToast(toChineseErrorMessage(error, '操作失败，请重试'), 'error');
      return false;
    } finally {
      locked.current = false;
      if (mounted.current) setOperation('');
    }
  }, [flush, publish, showToast]);

  return { state, status, operation, modelMissing, edit, flush, run, loadError, retryLoad: () => retry(v => v + 1) };
}
