import { useEffect, useState } from 'react';
import type { RejectionBackgroundTaskState } from '../types';

function formatClock(seconds: number) {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(part => String(part).padStart(2, '0')).join(':');
}

export function CheckTokens({ task }: { task: RejectionBackgroundTaskState }) {
  const meter = task.stats?.meter;
  // 旧检查只有计时数据，不能将旧记录中的默认零值当作缓存命中。
  if (meter?.requests == null) return null;
  const active = ['running', 'pausing', 'stopping'].includes(task.status);
  const incomplete = meter.unknown > 0 || (!active && meter.requests > meter.reported);
  const hasCount = meter.reported > 0 || (!active && !incomplete);
  const count = meter.tokens.toLocaleString('zh-CN');
  const value = hasCount ? (incomplete ? `≥ ${count}` : count) : incomplete ? '未知' : '待返回';
  const details = meter.input + meter.output > 0
    ? `已返回输入 ${meter.input.toLocaleString('zh-CN')}，输出 ${meter.output.toLocaleString('zh-CN')}。` : '';
  const note = incomplete ? '部分请求未返回完整用量，仅统计已知部分。' : '仅统计本次检查，复用本地缓存不计入。';
  return <span className="rejection-check-tokens" title={details + note}>Token：<b className={hasCount ? 'meter-tokens' : undefined}>{value}</b></span>;
}

export default function CheckTiming({ task }: { task: RejectionBackgroundTaskState }) {
  const [now, setNow] = useState(Date.now);
  const running = task.status === 'running';
  const ticking = running || task.status === 'pausing' || task.status === 'stopping';
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const meter = task.stats?.meter;
  const updated = Date.parse(task.updated_at);
  const since = ticking ? Math.max(0, now - updated || 0) : 0;
  const elapsed = meter?.elapsedMs ?? (updated - Date.parse(task.started_at));
  if (!Number.isFinite(elapsed)) return null;
  const remaining = (meter?.remainingMs ?? 0) - since;
  return (
    <small className="rejection-check-timing" title="耗时不含暂停时间。剩余时间按本次检查的实际进度动态估算，首次取得有效进度后显示。">
      <span>耗时：<b className="meter-elapsed">{formatClock(Math.floor(Math.max(0, elapsed + since) / 1000))}</b></span>
      {running && <span>预计还需：<b className={remaining > 0 ? 'meter-remaining' : undefined}>{remaining > 0 ? formatClock(Math.ceil(remaining / 1000)) : '估算中'}</b></span>}
    </small>
  );
}
