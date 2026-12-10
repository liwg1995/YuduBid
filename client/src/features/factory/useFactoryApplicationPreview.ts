import { useEffect, useState } from 'react';
import type { FactoryApplicationPreviewState } from '../../shared/types/factoryProjects';

export function useFactoryApplicationPreview(projectId: string) {
  const [state, setState] = useState<FactoryApplicationPreviewState>();
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false, unsubscribe: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
    let revision = 0;
    const api = window.yibiao!.factory;
    setState(undefined); setError('');
    async function refresh() {
      const request = revision;
      try {
        const next = await api.applicationPreviewState({ id: projectId });
        if (!disposed && revision === request) { setState(next); setError(''); }
      } catch (error) { if (!disposed) setError(String(error)); }
    }
    void (async () => {
      await refresh();
      if (disposed) return;
      unsubscribe = api.onApplicationPreviewProgress(next => {
        if (next.projectId === projectId) { revision += 1; setState(next); setError(''); }
      });
      await refresh();
      if (!disposed) timer = setInterval(() => void refresh(), 1500);
    })();
    return () => { disposed = true; unsubscribe?.(); clearInterval(timer); };
  }, [projectId]);
  return { state, error, setState };
}
