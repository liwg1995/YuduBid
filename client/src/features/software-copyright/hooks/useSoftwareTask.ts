import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';

export function errorMessage(error: unknown) {
  return toChineseErrorMessage(error instanceof Error ? error.message : String(error), '操作未完成，请重试');
}

/** Keep controls responsive while making each mutation single-flight. */
export function useSoftwareTask() {
  const { showToast } = useToast();
  const lock = useRef(false);
  const [pending, setPending] = useState('');
  const [failure, setFailure] = useState('');
  const run = useCallback(async (label: string, work: () => Promise<unknown>, success?: string) => {
    if (lock.current) return false;
    lock.current = true;
    setFailure('');
    setPending(label);
    try {
      await work();
      if (success) showToast(success, 'success');
      return true;
    } catch (error) {
      const message = errorMessage(error);
      setFailure(message);
      showToast(message, 'error');
      return false;
    } finally {
      lock.current = false;
      setPending('');
    }
  }, [showToast]);
  return { run, pending, failure, busy: Boolean(pending), clearError: () => setFailure('') };
}

/** A late IPC result must never replace another draft or a different revision. */
export function useSoftwareRead<T>(key: string, read: () => Promise<T>) {
  const [attempt, retry] = useState(0);
  const [response, setResponse] = useState<{ id: string; data?: T; error?: string }>();
  const reader = useRef(read);
  reader.current = read;
  const id = key ? `${key}:${attempt}` : '';
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    reader.current().then(data => {
      if (!cancelled) setResponse({ id, data });
    }).catch(error => {
      if (!cancelled) setResponse({ id, error: errorMessage(error) });
    });
    return () => { cancelled = true; };
  }, [id]);
  const current = id && response?.id === id ? response : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(id && !current), retry: () => retry(value => value + 1) };
}
