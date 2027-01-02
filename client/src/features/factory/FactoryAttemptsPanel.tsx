import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useState } from 'react';
import type { FactoryStage, FactoryStepAttempt } from '../../shared/types/factory';

const statusLabels: Record<FactoryStepAttempt['status'], string> = {
  running: '运行中', completed: '已完成', skipped: '已跳过', failed: '失败', interrupted: '已中断',
};

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return seconds + ' 秒';
  return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒';
}

export default function FactoryAttemptsPanel({ attempts, stages, onOpenOutput }: {
  attempts: FactoryStepAttempt[];
  stages: FactoryStage[];
  onOpenOutput: (id: string) => void;
}) {
  const [stageId, setStageId] = useState('');
  const [failuresOnly, setFailuresOnly] = useState(false);
  const attemptsByStage = new Map<string, number>();
  const numbered = attempts.map((attempt) => {
    const number = (attemptsByStage.get(attempt.stage) || 0) + 1;
    attemptsByStage.set(attempt.stage, number);
    return { ...attempt, number };
  });
  const visible = numbered.filter((attempt) => (!stageId || attempt.stage === stageId)
    && (!failuresOnly || attempt.status === 'failed' || attempt.status === 'interrupted'));
  const page = useCollectionPage(visible.reverse(), { label: '步骤运行记录', resetKey: JSON.stringify([stageId, failuresOnly]), compact: true });
  const running = attempts.filter((attempt) => attempt.status === 'running').length;

  return (
    <details className="factory-panel factory-attempts">
      <summary>步骤运行明细{running > 0 && <small> · {running} 个步骤运行中</small>}</summary>
      <div className="factory-attempt-filters">
        <label>步骤
          <select value={stageId} onChange={(event) => setStageId(event.target.value)}>
            <option value="">全部步骤</option>
            {stages.filter((stage) => attemptsByStage.has(stage.id)).map((stage) =>
              <option key={stage.id} value={stage.id}>{stage.label}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={failuresOnly} onChange={(event) => setFailuresOnly(event.target.checked)} />仅失败与中断</label>
      </div>
      {page.pagination}
      {!visible.length && <p className="factory-field-hint">没有符合条件的运行记录。</p>}
      <ol className="factory-history">
        {page.items.map((attempt) => (
          <li key={attempt.id}>
            <div className="factory-attempt-heading">
              <strong>{stages.find((stage) => stage.id === attempt.stage)?.label || attempt.stage}</strong>
              <span data-attempt-status={attempt.status}>{statusLabels[attempt.status]}</span>
              <small>第 {attempt.number} 次执行</small>
            </div>
            <p className="factory-field-hint">
              开始于 <time dateTime={attempt.startedAt}>{new Date(attempt.startedAt).toLocaleString('zh-CN', { hour12: false })}</time>
              {attempt.durationMs !== undefined && ' · 耗时 ' + duration(attempt.durationMs)}
              {attempt.status === 'running' && ' · 已运行 ' + duration(Date.now() - Date.parse(attempt.startedAt))}
            </p>
            {attempt.error && <p className="factory-error factory-prewrap">{attempt.error}</p>}
            {attempt.outputId && <button type="button" onClick={() => onOpenOutput(attempt.outputId || '')}>查看此次产物</button>}
          </li>
        ))}
      </ol>
    </details>
  );
}
