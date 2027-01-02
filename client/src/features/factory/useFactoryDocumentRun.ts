import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryTask, FactoryTaskSummary } from '../../shared/types/factory';
import type { FactorySectionId } from '../../shared/types/navigation';

function running(item: FactoryTaskSummary) {
  return item.status === 'running' || item.status === 'pausing';
}

// 详情会读取历次产物和源材料。仅在当前视图仍有后台任务时继续刷新。
export default function useFactoryDocumentRun(section: FactorySectionId, selected: string | null, suspended: boolean) {
  const [summaries, setSummaries] = useState<FactoryTaskSummary[]>([]);
  const [task, setTask] = useState<FactoryTask | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const sequence = useRef(0);
  const mounted = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const current = useRef({ selected, section, suspended });
  current.current = { selected, section, suspended };

  const refresh = useCallback(async function read() {
    const view = current.current;
    if (!mounted.current || suspended || view.selected !== selected || view.section !== section || view.suspended) return;
    window.clearTimeout(timer.current);
    const version = ++sequence.current;
    const api = window.yibiao!.factory;
    try {
      let active: boolean;
      if (selected) {
        const detail = await api.get(selected);
        if (version !== sequence.current) return;
        if (!detail || detail.id !== selected) throw Error('未找到这份文档任务，请返回列表重新选择。');
        setTask(detail);
        active = running(detail) || detail.importing;
      } else {
        const items = await api.list();
        if (version !== sequence.current) return;
        setSummaries(items);
        active = items.some(running);
      }
      setLoadError('');
      if (active && !document.hidden) timer.current = window.setTimeout(read, 1250);
    } catch (error) {
      if (version === sequence.current) setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (version === sequence.current) setLoaded(true);
    }
  }, [section, selected, suspended]);

  useEffect(() => {
    setTask(null);
    setLoadError('');
    setLoaded(false);
    if (suspended) return;
    mounted.current = true;
    const visible = () => {
      window.clearTimeout(timer.current);
      if (!document.hidden) void refresh();
    };
    void refresh();
    document.addEventListener('visibilitychange', visible);
    return () => {
      mounted.current = false;
      sequence.current++;
      window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh, suspended]);
  return { summaries, task, loaded, loadError, refresh };
}
