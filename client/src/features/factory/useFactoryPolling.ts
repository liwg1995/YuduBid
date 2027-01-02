import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface PollOptions<T> {
  key: string;
  enabled: boolean;
  read: () => Promise<T>;
  delay: (value?: T) => number;
  onRead?: (value: T) => void;
}

type Snapshot<T> = { key: string; value?: T; error?: string };

// 每个数据源独立计时。保留最近一次成功结果，切换任务或手动刷新后丢弃晚到的响应。
export function useFactoryPolling<T>(options: PollOptions<T>) {
  const { key, enabled } = options;
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const request = useRef<(() => Promise<void>) | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
      // 离开详情后释放上一个任务的记录，单纯暂停刷新则保留同一来源的快照。
      setSnapshot(previous => previous?.key === key ? previous : undefined);
      return;
    }
    let ticket = 0;
    let timer: number | undefined;
    const current = (id: number) => ticket === id && latest.current.key === key && latest.current.enabled;
    async function load() {
      window.clearTimeout(timer);
      const id = ++ticket;
      let value: T | undefined;
      try {
        value = await latest.current.read();
        if (!current(id)) return;
        setSnapshot({ key, value });
        latest.current.onRead?.(value);
      } catch (cause) {
        if (!current(id)) return;
        const error = cause instanceof Error ? cause.message : String(cause);
        console.debug('[factory] 读取失败', { source: key, request: id });
        setSnapshot(previous => ({ key, value: previous?.key === key ? previous.value : undefined, error }));
      } finally {
        if (current(id) && !document.hidden) timer = window.setTimeout(load, latest.current.delay(value));
      }
    }
    const visible = () => {
      window.clearTimeout(timer);
      if (!document.hidden) void load();
    };
    request.current = load;
    document.addEventListener('visibilitychange', visible);
    void load();
    return () => {
      ++ticket;
      request.current = undefined;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [key, enabled]);

  const refresh = useCallback(async (value?: T) => {
    if (latest.current.key !== key || !latest.current.enabled || !request.current) return;
    if (value !== undefined) setSnapshot({ key, value });
    await request.current();
  }, [key]);

  const data = snapshot?.key === key ? snapshot : undefined;
  return { value: data?.value, error: data?.error || '', loading: enabled && !data, refresh };
}
