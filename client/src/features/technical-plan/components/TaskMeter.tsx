import { useEffect, useState } from 'react';
import type { BackgroundTaskState } from '../types';

function duration(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return seconds + ' 秒';
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟';
}
export default function TaskMeter({ task }: { task?: BackgroundTaskState }) {
  const [now, setNow] = useState(Date.now);
  const active = task?.status === 'running';
  const data = task?.stats?.meter;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!data || !task) return null;
  const since = active ? Math.max(0, now - Date.parse(task.updated_at) || 0) : 0;
  const remaining = (data.remainingMs || 0) - since;
  const tokens = data.reported ? (data.unknown ? '≥ ' : '') + data.tokens.toLocaleString('zh-CN') : '未知';
  return (
    <small
      className="bid-task-meter"
      title={`仅统计本任务文本模型返回的用量。已上报输入 ${data.input}，输出 ${data.output}，${data.unknown} 次用量不完整。剩余时间按实际进度估算，不含暂停时间。`}
    >
      <span>Token <span className="meter-tokens">{tokens}</span></span>
      {' · '}<span>用时 <span className="meter-elapsed">{duration(data.elapsedMs + since)}</span></span>
      {active && <>{' · '}{remaining > 0
        ? <><span>预计还需 <span className="meter-remaining">{duration(remaining)}</span></span>
            <span>（总计约 {duration(data.elapsedMs + since + remaining)}）</span></>
        : <span>剩余时间<span className="meter-remaining">估算中</span></span>}</>}
    </small>
  );
}
