import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryTask } from '../../shared/types/factory';

export function useFactoryReviewDraft(task: FactoryTask, note: string, target: string) {
  const initial = task.reviewDraft?.reviewId === task.reviewId ? task.reviewDraft : undefined;
  const revision = useRef(initial?.revision || 0);
  const latest = useRef({ note, target });
  latest.current = { note, target };
  const saved = useRef(JSON.stringify(latest.current));
  const pending = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const [status, setStatus] = useState(initial ? '审核草稿已恢复' : '审核意见修改后自动保存到本机');
  const [error, setError] = useState('');
  const flush = useCallback(async () => {
    try {
      while (true) {
        if (pending.current) { await pending.current; continue; }
        if (saved.current === JSON.stringify(latest.current)) break;
        if (!window.yibiao || !task.reviewId) throw new Error('请在桌面客户端中保存审核意见。');
        const value = latest.current;
        if (mounted.current) setStatus('正在保存审核意见…');
        pending.current = window.yibiao.factory.saveReviewDraft({ id: task.id, reviewId: task.reviewId, expectedRevision: revision.current, ...value }).then((record) => {
          revision.current = record.revision; saved.current = JSON.stringify(value);
        }).finally(() => { pending.current = null; });
        await pending.current;
      }
      if (mounted.current) { setStatus('审核意见已保存到本机'); setError(''); }
      return revision.current;
    } catch (cause) {
      if (mounted.current) setError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': Error: /, ''));
      throw cause;
    }
  }, [task.id, task.reviewId]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (JSON.stringify({ note, target }) === saved.current) return;
    setStatus('审核意见待保存');
    const timer = window.setTimeout(() => { void flush().catch(() => undefined); }, 600);
    return () => window.clearTimeout(timer);
  }, [note, target, flush]);
  return { flush, status, error };
}
