import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import type { DuplicateAnalysisStatus } from '../../../shared/types';

interface Props {
  label: string;
  outcome?: string;
  status: DuplicateAnalysisStatus;
  progress?: number;
  message?: string;
  failures?: Array<{ file_name: string; error?: string }>;
}

/** 进度表示处理量，只有成功状态才表示本维度完成；失败保留具体依据。 */
export default function DuplicateAnalysisFeedback({ label, outcome, status, progress = 0, message, failures = [] }: Props) {
  if (status === 'pending') return null;
  if (status === 'stopped') return <div className="duplicate-dimension-feedback" role="status">{label}分析已取消，本轮未完成比对。</div>;
  return <div className={`duplicate-dimension-feedback is-${status}`}>
    {outcome && outcome !== '已完成'
      ? <strong role={status === 'error' ? 'alert' : 'status'}>{label} · {outcome}</strong>
      : status === 'running' || status === 'success'
      ? <TaskProgressSummary label={`${label}分析`} percent={status === 'success' ? 100 : progress} status={status === 'success' ? 'success' : 'active'} />
      : <strong role="alert">{label}分析未完成</strong>}
    {message && <p role={status === 'running' ? 'status' : undefined}>{message}</p>}
    {failures.length > 0 && <details open><summary>{failures.length} 项文件处理失败</summary><ul>{failures.map((file, index) => <li key={`${file.file_name}-${index}`}><strong>{file.file_name}</strong>{(!file.error || !message?.includes(file.error)) && <span>{file.error || '未能完成处理，请重新查重或更换文件。'}</span>}</li>)}</ul></details>}
    {status === 'error' && !failures.length && <p>当前结果可能不完整，可点击“重新查重”重试，或返回“选择标书”调整文件。</p>}
  </div>;
}
