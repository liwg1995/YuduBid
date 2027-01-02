import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import { errorMessage } from '../model/patentWorkflow';
import type { PatentWorkspace } from './usePatentWorkspace';
import type { PatentGenerationState } from '../types';

// 文本只在当前页面编辑。切换步骤、离开模块或开始任务前，等待最新输入落到所属案件。
export function usePatentChanges(workspace: PatentWorkspace, dirty: boolean, persist: () => Promise<PatentGenerationState>) {
  const { flush, update, setError } = workspace;
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const inflight = useRef<Promise<boolean> | null>(null);
  const save = useCallback((): Promise<boolean> => {
    if (inflight.current) return inflight.current;
    if (!dirty) return Promise.resolve(true);
    setSaving(true);
    setError('');
    const promise = Promise.resolve().then(persist).then(next => {
      update(next);
      return true;
    }).catch(reason => {
      const message = '未能保存，输入已保留。' + errorMessage(reason);
      setError(message);
      showToast(message, 'error');
      return false;
    }).finally(() => {
      inflight.current = null;
      setSaving(false);
    });
    inflight.current = promise;
    return promise;
  }, [dirty, persist, setError, showToast, update]);

  useLayoutEffect(() => {
    flush.current = dirty || saving ? save : null;
    return () => { flush.current = null; };
  }, [dirty, flush, save, saving]);
  return { save, saving };
}
