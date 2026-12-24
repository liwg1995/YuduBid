export type CheckStatus = 'paused' | 'stopped' | 'idle' | 'running' | 'success' | 'error' | 'disabled' | 'warning' | 'review';
const labels: Record<CheckStatus, string> = {
  paused: '已暂停', stopped: '已停止', idle: '待检查', running: '检查中', success: '已完成', error: '检查失败',
  disabled: '未启用', warning: '发现异常', review: '待核验',
};
export default function CheckStatusBadge({ status, label }: { status: CheckStatus; label?: string }) {
  return <small className={`rejection-check-status is-${status}`}>
    <span className="rejection-check-status-icon" aria-hidden="true">{status === 'running' || status === 'idle' ? '' : status === 'success' ? '✓' : status === 'paused' ? 'Ⅱ' : status === 'stopped' || status === 'disabled' ? '−' : status === 'review' ? '?' : '!'}</span>
    {label || labels[status]}
  </small>;
}
