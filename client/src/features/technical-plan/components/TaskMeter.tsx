import { useEffect, useState } from 'react';
import type { BackgroundTaskState } from '../types';
import { usageAmount } from '../../../shared/utils/usageAmount';
import './taskMeter.css';

function duration(seconds: number) {
  if (seconds < 60) return seconds + ' 秒';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  const prefix = hours ? hours + '时' + twoDigits(minutes) : String(minutes);
  return prefix + '分' + twoDigits(seconds % 60) + '秒';
}

// 正在运行的旧主进程没有分阶段计时。只使用本次观察到的进度估算当前阶段，不推断全任务耗时。
function useStageDeadline(task?: BackgroundTaskState) {
  const stats = task?.stats?.content;
  const meter = task?.stats?.meter;
  const phase = stats?.phase;
  const [stage, done, total] = !stats ? [] :
    phase === 'illustrating' ? [phase, stats.illustration_completed, stats.illustration_total] :
    phase === 'auditing' && stats.audit_fix_total ? ['fixing', stats.audit_fix_completed, stats.audit_fix_total] :
    phase === 'auditing' ? [phase, stats.audit_group_completed, stats.audit_group_total] :
    phase === 'expanding' ? [phase, stats.word_repair_completed, stats.word_repair_total] :
    phase === 'planning' ? [phase, stats.planning_completed, stats.planning_total] : [];
  const key = task?.status === 'running' && meter && !meter.phased && meter.remainingMs == null && stage
    ? task.task_id + '/' + stage : '';
  const elapsed = meter?.elapsedMs;
  const [sample, setSample] = useState<{ key: string; start: number; initial: number; done: number; deadline?: number }>();
  useEffect(() => {
    if (!key || elapsed == null || done == null || !total || done >= total) {
      setSample(undefined);
      return;
    }
    setSample(prev => {
      if (!prev || prev.key !== key || done < prev.done) return { key, start: elapsed, initial: done, done };
      if (prev.done === done || elapsed <= prev.start) return prev;
      return { ...prev, done, deadline: elapsed + (elapsed - prev.start) * (total - done) / (done - prev.initial) };
    });
  }, [key, elapsed, done, total]);
  return sample?.key === key ? sample.deadline : undefined;
}

export default function TaskMeter({ task, showFirstText = false }: { task?: BackgroundTaskState; showFirstText?: boolean }) {
  const [now, setNow] = useState(Date.now);
  const active = task?.status === 'running';
  const data = task?.stats?.meter;
  const stageDeadline = useStageDeadline(task);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!data || !task) return null;
  const since = active ? Math.max(0, now - Date.parse(task.updated_at) || 0) : 0;
  const elapsed = data.elapsedMs + since;
  const remaining = stageDeadline != null ? stageDeadline - elapsed : (data.remainingMs ?? 0) - since;
  // 统一用秒展示，避免三项分别向上取整到分钟后无法相加。
  const elapsedSeconds = Math.floor(elapsed / 1000);
  const remainingSeconds = Math.ceil(remaining / 1000);
  const phase = task.stats?.content?.phase;
  const waiting = data.remainingMs != null || stageDeadline != null ? '已超出预估，等待进度更新'
    : phase === 'validating-images' ? '正在校验配图'
    : phase === 'layout-checking' ? '正在检查排版'
    : phase === 'done' ? '正在收尾' : '等待本阶段首批结果';
  const tokens = data.reported ? (data.unknown || (data.requests || 0) > data.reported ? '≥ ' : '') + data.tokens.toLocaleString('zh-CN') : '未知';
  const input = usageAmount(data.input, data.inputReported, data.requests);
  const output = usageAmount(data.output, data.outputReported, data.requests);
  const cached = usageAmount(data.cached, data.cacheReported, data.requests);
  const firstText = data.firstTextSamples && data.firstTextMs != null
    ? `${(data.firstTextMs / data.firstTextSamples / 1000).toFixed(2)} 秒（${data.firstTextSamples} 次）` : '未知';
  const details = [
    `本任务输入 ${input} Token，输出 ${output} Token，缓存命中 ${cached} Token。仅计服务商返回值。`,
    data.queueSamples && data.queueMs != null
      ? `文本请求平均本地排队 ${(data.queueMs / data.queueSamples / 1000).toFixed(2)} 秒（${data.queueSamples} 次），不含模型响应时间。` : '',
    showFirstText
      ? `流式正文平均首段等待 ${firstText}。从发出请求到首段可见文字，不含排队时间。` : '',
    `剩余时间按工作量、并发数和实际速度估算，不含暂停时间。新增修复或配图任务会影响估时。`,
  ].filter(Boolean).join('\n');
  return (
    <small
      className="bid-task-meter"
      title={details}
    >
      <span>Token <span className="meter-tokens">{tokens}</span></span>
      {' · '}<span>用时 <span className="meter-elapsed">{duration(elapsedSeconds)}</span></span>
      {active && <>{' · '}{remaining > 0
        ? <><span>{stageDeadline != null ? '本阶段还需' : '预计还需'} <span className="meter-remaining">{duration(remainingSeconds)}</span></span>
            {stageDeadline == null && <span>（总计约 <b className="meter-estimate">{duration(elapsedSeconds + remainingSeconds)}</b>）</span>}</>
        : <span className="meter-remaining">{waiting}</span>}</>}
    </small>
  );
}
