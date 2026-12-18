import { useEffect, useState } from 'react';
import './reviewStatus.css';

export function ReviewActivity({ message, percent }: { message: string; percent?: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [message]);
  const value = percent && percent > 0 ? Math.min(100, Math.round(percent)) : undefined;
  return (
    <div className="bid-review-activity">
      <div role="status">
        <span className="bid-review-spinner" aria-hidden="true" />
        <span>{message}</span>
        {value !== undefined && <strong>{value}%</strong>}
      </div>
      <div className="bid-review-elapsed">本轮等待 {elapsed} 秒 · 可关闭窗口，检查会在后台继续</div>
      <div role="progressbar"  aria-label="检查进度" aria-valuenow={value}>
        <div style={value === undefined ? undefined : { width: value + '%' }} />
      </div>
    </div>
  );
}

export function ReviewResult({ label, count }: { label: string; count?: number }) {
  return (
    <span className="bid-review-result" data-result={label}>
      {label}{count !== undefined && <b>{count} 项</b>}
    </span>
  );
}
