interface Props {
  taskStatus?: import('../types').RejectionBackgroundTaskStatus;
  title: string;
  message: string;
  description: string;
  stages?: readonly string[];
  activeStage?: number;
  fileName?: string;
  updates?: readonly string[];
}

export default function CheckRunningCard({ taskStatus, title, message, description, stages, activeStage = 1, fileName, updates = [] }: Props) {
  const paused = taskStatus === 'paused';
  const phase = paused ? '已暂停' : taskStatus === 'pausing' ? '正在暂停' : taskStatus === 'stopping' ? '正在停止' : '';
  const recent = updates.filter((value, index) => value.trim() && value !== message && value !== updates[index - 1]).slice(-3);
  return <section className="rejection-check-running" data-paused={paused} aria-label={phase || title}>
    <div className="rejection-running-panel">
      <header className="rejection-running-heading">
        <span className="rejection-running-spinner" aria-hidden="true" />
        <div role="status" aria-live="polite"><span>{phase || title}</span><h3>{message}</h3></div>
      </header>
      {fileName && <p className="rejection-running-source" title={fileName}>检查文件 <strong>{fileName}</strong></p>}
      <div className={`rejection-running-body${stages ? ' has-stages' : ''}`}>
        {stages && <ol className="rejection-running-phases" aria-label="检查阶段">{stages.map((label, index) => {
          const complete = index + 1 < activeStage;
          const current = index + 1 === activeStage;
          return <li key={label} className={complete ? 'is-complete' : current ? 'is-current' : ''} aria-current={current ? 'step' : undefined}>
            <span aria-hidden="true">{complete ? '✓' : String(index + 1).padStart(2, '0')}</span><div><strong>{label}</strong><small>{complete ? '已完成' : current ? phase || '进行中' : '等待前序完成'}</small></div>
          </li>;
        })}</ol>}
        <div className="rejection-running-context"><p>{description}</p>{recent.length > 0 && <><h4>最近进展</h4><ul>{recent.map((text, index) => <li key={`${index}-${text}`}>{text}</li>)}</ul></>}</div>
      </div>
      <footer>{paused ? '本次进度已保留，点击「继续检查」从当前进度接着检查。'
        : taskStatus === 'pausing' ? '已暂停分派新请求，正在等待已发出的请求返回。'
        : taskStatus === 'stopping' ? '正在取消请求并保留已完成的结果。'
        : '任务在后台执行，完成后自动显示结果。'}</footer>
    </div>
  </section>;
}
