import { useMemo, useState } from 'react';
import type { FactoryHistoryEntry, FactoryStage } from '../../shared/types/factory';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import { factoryVersionReviews } from './factoryVersionReviews';
import { factoryVersionDiff } from './factoryVersionDiff';

export default function FactoryVersionCompare({ versions, outputId, outputs, history = [], stages = [], initialBeforeId }: {
  versions: FactoryHistoryEntry[];
  outputId: string;
  outputs: Record<string, string>;
  history?: FactoryHistoryEntry[];
  stages?: FactoryStage[];
  initialBeforeId?: string;
}) {
  const selectedIndex = versions.findIndex((entry) => entry.id === outputId);
  const [leftId, setLeftId] = useState(versions.find((entry) => entry.id === initialBeforeId)?.id || versions[Math.max(0, selectedIndex - 1)].id);
  const [rightId, setRightId] = useState(selectedIndex === 0 ? versions[1].id : outputId);
  const [changesOnly, setChangesOnly] = useState(false);
  const before = outputs[leftId] || '';
  const after = outputs[rightId] || '';
  const { rows, coarse } = useMemo(() => factoryVersionDiff(before, after), [before, after]);
  const additions = rows.filter((row) => row.kind === 'added').length;
  const removals = rows.filter((row) => row.kind === 'removed').length;
  const visible = changesOnly ? rows.filter((row) => row.kind !== 'same') : rows;

  const reviews = factoryVersionReviews(history, stages, leftId, rightId);
  const stageName = (id?: string) => stages.find((stage) => stage.id === id)?.label || id;

  function selector(side: 'left' | 'right') {
    const id = side === 'left' ? leftId : rightId;
    return (
      <label>{side === 'left' ? '基准版本' : '对照版本'}
        <select value={id} onChange={(event) => side === 'left' ? setLeftId(event.target.value) : setRightId(event.target.value)}>
          {versions.map((entry, index) => <option key={entry.id} value={entry.id}>
            第 {index + 1} 版 · {new Date(entry.at).toLocaleString('zh-CN', { hour12: false })}
          </option>)}
        </select>
      </label>
    );
  }

  return (
    <div className="factory-version-compare">
      <div className="factory-diff-controls">
        {selector('left')}
        {selector('right')}
        <button type="button" onClick={() => { setLeftId(rightId); setRightId(leftId); }}>交换版本</button>
        <label><input type="checkbox" checked={changesOnly} onChange={(event) => setChangesOnly(event.target.checked)} />仅看变更</label>
      </div>
      <p className="factory-field-hint" role="status">
        {additions || removals ? 'Markdown 原文对比 · 新增 ' + additions + ' 行 · 删除 ' + removals + ' 行' : '两版内容一致。'}
        {coarse && ' · 大段重写按整段标出增删。'}
      </p>
      {reviews.length > 0 && (
        <section className="factory-diff-reviews" aria-label="两版之间的退回记录">
          <h4>两版之间的退回记录</h4>
          <ol>
            {reviews.map(({ entry, beforeId, afterId }) => (
              <li key={entry.id}>
                <p><strong>{stageName(entry.stage)}</strong> · 退回至 {stageName(entry.target)}
                  <time dateTime={entry.at}>{new Date(entry.at).toLocaleString('zh-CN', { hour12: false })}</time>
                </p>
                {entry.note && <p className="factory-prewrap">{entry.note}</p>}
                {beforeId && afterId && outputs[beforeId] && outputs[afterId] && (
                  <button type="button" onClick={() => { setLeftId(beforeId); setRightId(afterId); }}>仅对比此次返工</button>
                )}
                {entry.reportId && outputs[entry.reportId] && (
                  <DeferredDetails summary="查看退回时的评审报告">
                    <div className="factory-diff-review-report">
                      <MarkdownRenderer allowRawHtml={false} enableMermaid={false} components={{ img: ({ alt }) => <span>{alt}</span> }}>
                        {outputs[entry.reportId]}
                      </MarkdownRenderer>
                    </div>
                  </DeferredDetails>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="factory-diff-columns">
        {(['left', 'right'] as const).map((side) => (
          <section key={side} aria-label={side === 'left' ? '基准版本原文' : '对照版本原文'}>
            <h4>{side === 'left' ? '基准版本' : '对照版本'}</h4>
            <ol>
              {visible.filter((row) => side === 'left' ? row.kind !== 'added' : row.kind !== 'removed').map((row) => (
                <li key={side === 'left' ? row.oldLine : row.newLine} data-change={row.kind}>
                  <span className="factory-diff-line-number" aria-hidden="true">{side === 'left' ? row.oldLine : row.newLine}</span>
                  <span aria-label={row.kind === 'removed' ? '删除' : row.kind === 'added' ? '新增' : undefined}>{row.kind === 'removed' ? '−' : row.kind === 'added' ? '+' : ' '}</span>
                  <code>{row.text || '\u00a0'}</code>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  );
}
