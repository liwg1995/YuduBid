import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryTaskDraft, FactoryTaskDraftData } from '../../shared/types/factory';

export function useFactoryCreateDraft(data: FactoryTaskDraftData, restored?: FactoryTaskDraft) {
  const [id] = useState(() => restored?.id || crypto.randomUUID());
  const revision = useRef(restored?.revision || 0);
  const latest = useRef(data); latest.current = data;
  const saved = useRef(restored?.data ? JSON.stringify(restored.data) : '');
  const pending = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const [status, setStatus] = useState(restored ? '已恢复本机草稿' : '填写后自动保存到本机');
  const [error, setError] = useState('');
  const flush = useCallback(async (force = false) => {
    try {
      while (true) {
        if (pending.current) { await pending.current; continue; }
        const value = latest.current;
        if ((!force && !revision.current && !value.title && !value.brief) || saved.current === JSON.stringify(value)) break;
        if (!value.templateId || !value.templateVersion) throw new Error('模板尚未加载完成，请稍候再保存。');
        if (!window.yibiao) throw new Error('请在桌面客户端中保存草稿。');
        force = false;
        if (mounted.current) setStatus('正在保存草稿…');
        pending.current = window.yibiao.factory.saveTaskDraft({ id, expectedRevision: revision.current, data: value }).then((record) => {
          revision.current = record.revision; saved.current = JSON.stringify(value);
        }).finally(() => { pending.current = null; });
        await pending.current;
      }
      if (mounted.current) { setStatus(revision.current ? '草稿已保存到本机' : '填写后自动保存到本机'); setError(''); }
      return { draftId: id, draftRevision: revision.current };
    } catch (cause) {
      if (mounted.current) setError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': Error: /, ''));
      throw cause;
    }
  }, [id]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!data.templateVersion || (!revision.current && !data.title && !data.brief) || saved.current === JSON.stringify(data)) return;
    setStatus('草稿待保存');
    const timer = window.setTimeout(() => { void flush().catch(() => undefined); }, 600);
    return () => window.clearTimeout(timer);
  }, [data.title, data.brief, data.templateId, data.templateVersion, data.source, flush]);
  return { flush, status, error };
}
