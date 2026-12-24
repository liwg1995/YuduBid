import type { PlanTopic } from '../../../shared/utils/planCompleteness.mjs';

export default function PlanCompleteness({ rows }: { rows: PlanTopic[] }) {
  const pending = rows.filter(row => row.status !== 'located').length;
  return (
    <>
      <div className="rejection-finding-summary">
        <div>
          <h3>方案完整性</h3>
          <p>本地定位 {rows.length} 个招标主题，{pending} 项待核对。仅提示章节和正文线索，不计入废标风险。</p>
        </div>
      </div>
      {!rows.length ? (
        <div className="markdown-empty-state rejection-finding-empty">
          <strong>未识别到可比对的招标主题</strong>
          <p>请核对文件中的技术章节、方案清单和扫描页。</p>
        </div>
      ) : (
        <div className="rejection-fact-list rejection-plan-topics">
          {rows.map(row => (
            <article className={`rejection-fact-item is-${row.status === 'located' ? 'consistent' : 'unclear'}`} key={row.title}>
              <header><strong>{row.title}</strong><em>{row.label}</em></header>
              <small>{[row.source, row.location].filter(Boolean).join(' · ')}</small>
              {row.excerpt && <p>{row.excerpt}</p>}
              <p className="rejection-fact-advice">{row.advice}</p>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
