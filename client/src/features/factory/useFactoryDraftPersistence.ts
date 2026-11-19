import { useEffect, useRef, useState } from 'react';
import type { FactoryDraftRecord, FactoryTemplateDraftData } from '../../shared/types/factory';

export interface FactoryDraftStorage {
  recover: () => Promise<void>;
  fork: (data: FactoryTemplateDraftData) => Promise<void>;
  revision: number;
  restored: boolean;
  save: (data: FactoryTemplateDraftData, expectedRevision: number) => Promise<FactoryDraftRecord>;
}

export function useFactoryDraftPersistence(draft: FactoryTemplateDraftData, storage?: FactoryDraftStorage) {
  const latest = useRef(draft);
  latest.current = draft;
  const api = useRef(storage);
  api.current = storage;
  const revision = useRef(storage?.revision || 0);
  const saved = useRef(JSON.stringify(draft));
  const pending = useRef<Promise<void> | null>(null);
  const mounted = useRef(true);
  const [status, setStatus] = useState(storage?.restored ? 'saved' : 'idle');
  const [error, setError] = useState('');

  async function flush(force = false) {
    if (!api.current) return undefined;
    try {
      while (true) {
        if (pending.current) { await pending.current; continue; }
        if (JSON.stringify(latest.current) === saved.current && !force) break;
        force = false;
        const data = latest.current;
        if (mounted.current) { setStatus('saving'); setError(''); }
        pending.current = api.current.save(data, revision.current).then((record) => {
          revision.current = record.revision;
          saved.current = JSON.stringify(data);
        }).finally(() => { pending.current = null; });
        await pending.current;
      }
      if (mounted.current) { setStatus(revision.current > 0 ? 'saved' : 'idle'); setError(''); }
      return revision.current;
    } catch (cause) {
      if (mounted.current) { setStatus('error'); setError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': Error: /, '')); }
      throw cause;
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!storage) return;
    if (JSON.stringify(draft) === saved.current && !pending.current) {
      setStatus(revision.current > 0 ? 'saved' : 'idle');
      setError('');
      return;
    }
    setStatus('pending');
    const timer = window.setTimeout(() => { void flush().catch(() => undefined); }, 800);
    return () => window.clearTimeout(timer);
  }, [draft, Boolean(storage)]);

  return { flush, status, error };
}
