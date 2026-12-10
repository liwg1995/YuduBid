import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PlanExpansionPreview } from '../../../shared/types/contracts/technicalPlan';

interface PreviewResult { source: string; id: string; blocks?: PlanExpansionPreview['blocks']; error?: string; }

/** A small, source-scoped cache avoids transferring the same original chapter on every visit. */
export default function useExpansionOriginalPreview(source: string, projectId: string | undefined, id: string | undefined, enabled: boolean) {
  const cache = useMemo(() => ({ entries: new Map<string, PreviewResult>(), pending: new Map<string, Promise<PlanExpansionPreview>>() }), [source]);
  const [result, setResult] = useState<PreviewResult>();
  const preview = id ? cache.entries.get(id) || (result?.source === source && result.id === id ? result : undefined) : undefined;
  const loading = enabled && Boolean(id) && !preview;
  const retry = useCallback(() => setResult(previous => previous?.error ? undefined : previous), []);
  useEffect(() => {
    if (!loading || !id) return;
    let cancelled = false;
    const api = window.yibiao?.technicalPlan.readPlanExpansionPreview;
    if (!api) {
      setResult({ source, id, error: '原稿预览服务需要重新启动客户端后加载。' });
      return;
    }
    const started = performance.now();
    let request = cache.pending.get(id);
    if (!request) {
      request = api({ workflowKind: 'existing-plan-expansion', projectId, sectionId: id });
      cache.pending.set(id, request);
    }
    void request.then(value => {
      const next = { source, id, blocks: value.blocks };
      cache.entries.delete(id);
      cache.entries.set(id, next);
      if (cache.entries.size > 12) cache.entries.delete(cache.entries.keys().next().value!);
      if (!cancelled) setResult(next);
      if (import.meta.env.DEV) console.debug('[方案扩写] 章节预览读取', { milliseconds: Math.round(performance.now() - started), blocks: value.blocks?.length || 0 });
    }).catch(error => {
      if (!cancelled) setResult({ source, id, error: error.message || '原稿预览读取失败' });
    }).finally(() => { cache.pending.delete(id); });
    return () => { cancelled = true; };
  }, [loading, id, source, projectId, cache]);
  return { preview, loading, retry };
}
