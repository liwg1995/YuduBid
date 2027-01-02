import { useCallback, useEffect, useRef, useState } from 'react';
import { ReloadIcon } from '@radix-ui/react-icons';
import { useToast } from '../../shared/ui/ToastProvider';

export function useFactoryResourceLoad<T>(read: () => Promise<T>, apply: (value: T) => void, enabled = true) {
  const request = useRef(0);
  const applyCurrent = useRef(apply);
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { applyCurrent.current = apply; }, [apply]);
  const refresh = useCallback(async () => {
    const version = ++request.current;
    setLoading(true);
    setError('');
    try {
      const value = await read();
      if (version === request.current) applyCurrent.current(value);
    } catch (cause) {
      if (version !== request.current) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      showToast(message, 'error');
    } finally {
      if (version === request.current) setLoading(false);
    }
  }, [read, showToast]);

  useEffect(() => {
    if (enabled) void refresh();
    return () => { request.current++; };
  }, [refresh, enabled]);
  return { loading, error, refresh };
}

export function FactoryReadState({ error, refresh, label }: { error: string; refresh: () => void; label: string }) {
  return error
    ? <div role="alert" className="factory-resource-error">
        <div><strong>{label}读取失败</strong><p>{error}</p></div>
        <button type="button" onClick={refresh}><ReloadIcon/>重新加载</button>
      </div>
    : <p role="status" className="factory-reading-label">正在读取{label}…</p>;
}
