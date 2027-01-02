import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import type { FeasibilityBackgroundTaskState } from '../types';
import { isTaskRunning } from './TaskProgressCard';

const statusLabels = { pausing: '暂停中', stopping: '停止中', stopped: '已停止', paused: '已暂停' };

export default function AnalysisTaskFeedback({ task, hasResult, subject = '分析' }: {
  task?: FeasibilityBackgroundTaskState; hasResult: boolean; subject?: string;
}) {
  if (!task) return null;
  const logs = task.logs?.slice(-7) || [];
  const history = logs.length > 0 && <ol>{logs.map((log, index) => <li key={index}>{log}</li>)}</ol>;
  if (task.status === 'success') {
    if (!history) return null;
    const kind = subject.startsWith('目录') ? 'outline' : subject === '关键参数生成' ? 'parameters' : 'analysis';
    return <details className={`feasibility-${kind}-completed-task feasibility-task-history`}>
      <summary className="yb-figure" data-tone="success">{subject}已完成 · 查看过程</summary>{history}
    </details>;
  }
  const running = isTaskRunning(task);
  const status = task.status === 'running' ? `${subject}中`
    : task.status === 'error' ? `${subject}失败` : statusLabels[task.status];
  const latestMessage = task.error || logs.at(-1);
  const progress = <BusinessTaskProgress label={`${subject}阶段进度（估算）`}
    percent={Number.isFinite(task.progress) && task.progress >= 0 ? task.progress : undefined}
    status={task.status === 'error' ? 'exception' : task.status === 'paused' ? 'paused' : task.status === 'stopped' ? 'stopped' : 'active'} />;
  return <section className={`feasibility-analysis-feedback is-${task.status}`} aria-label={`${subject}任务`}>
    <div className="feasibility-analysis-task-head">
      <strong className="yb-figure" data-tone={task.status === 'error' ? 'danger' : task.status === 'running' ? 'accent' : 'warning'}>{status}</strong>
      {hasResult && <span>保留上次保存的结果</span>}
    </div>
    {running && progress}
    {latestMessage && latestMessage !== status && <p className={task.error ? 'feasibility-analysis-error' : ''}
      role={task.error ? 'alert' : 'status'}>{latestMessage}</p>}
    {(logs.length > 1 || !running) && <details>
      <summary>查看{subject}过程</summary>{!running && progress}{history}
    </details>}
  </section>;
}
