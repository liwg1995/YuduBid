import { useState } from 'react';
import type { FactoryTrace, FactoryTraceEvidence, FactoryTraceTable } from '../../shared/types/factory';
import { useToast } from '../../shared/ui/ToastProvider';

function Evidence({ value }: { value: FactoryTraceEvidence }) {
  return (
    <details className="factory-trace-evidence">
      <summary>查看依据 · {value.source}</summary>
      <blockquote>{value.quote}</blockquote>
    </details>
  );
}

function TraceTable({ table }: { table: FactoryTraceTable }) {
  const [onlyUncovered, setOnlyUncovered] = useState(false);
  const rows = onlyUncovered ? table.rows.filter((row) => !row.cases.length) : table.rows;

  return (
    <>
      <p>识别到 {table.rows.length} 条需求、{table.caseCount} 个用例。{table.uncoveredCount} 条需求缺少用例，{table.casesWithoutBasis.length} 个用例的需求依据缺失或无法定位。</p>
      {table.rows.length === 0 && <p>未从输入资料或测试依据分析中识别到明确的需求编号。</p>}
      {table.rows.length > 0 && (
        <>
          <label className="factory-trace-filter">
            <input type="checkbox" checked={onlyUncovered} onChange={(event) => setOnlyUncovered(event.target.checked)} />
            仅查看缺少用例的需求
          </label>
          {rows.length === 0 ? <p>已识别的需求均有用例对应。</p> : (
            <div className="factory-trace-scroll">
              <table className="factory-trace-table">
                <caption className="sr-only">需求、设计章节与测试用例</caption>
                <thead><tr><th scope="col">需求</th><th scope="col">设计章节</th><th scope="col">测试用例</th><th scope="col">用例覆盖</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row"><strong>{row.id}</strong><div>{row.title}</div><Evidence value={row.evidence} /></th>
                      <td>{row.design.length ? row.design.map((item) => (
                        <div key={item.sourceId + '／' + item.section}>{item.section}<Evidence value={item} /></div>
                      )) : '未定位'}</td>
                      <td>{row.cases.length ? row.cases.map((item) => (
                        <div key={item.id}>{item.id} · {item.title}<Evidence value={item.evidence} /></div>
                      )) : '—'}</td>
                      <td>{row.cases.length ? '已关联' : <strong>缺少用例</strong>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {table.casesWithoutBasis.length > 0 && (
        <>
          <h4>需求依据缺失的用例</h4>
          <ul className="factory-trace-unmatched">
            {table.casesWithoutBasis.map((item) => (
              <li key={item.id}>
                <strong>{item.id}</strong> · {item.title}
                {item.missing.length ? (
                  <ul>
                    {item.missing.map((link) => (
                      <li key={link.id}>未在需求依据中找到 {link.id}<Evidence value={link.evidence} /></li>
                    ))}
                  </ul>
                ) : <div>用例未给出需求编号<Evidence value={item.evidence} /></div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function FactoryTracePanel({ trace, draftId, onGenerate, onExport }: {
  trace?: FactoryTrace;
  draftId: string;
  onGenerate: () => Promise<void>;
  onExport: () => Promise<boolean>;
}) {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const current = trace?.draftId === draftId ? trace : undefined;
  const busy = submitting || current?.status === 'running';

  async function run(action: () => Promise<void>) {
    setSubmitting(true);
    try {
      await action();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(message.replace(/^Error invoking remote method '[^']+': Error: /, ''), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="factory-panel">
      <div className="factory-preview-header">
        <h3>需求追踪表</h3>
        {current?.status === 'completed' ? (
          <button type="button" disabled={submitting} onClick={() => void run(async () => {
            if (await onExport()) showToast('需求追踪表已导出', 'success');
          })}>{submitting ? '正在导出…' : '导出追踪表 CSV'}</button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void run(onGenerate)}>
            {busy ? '正在生成…' : current?.status === 'failed' ? '重新生成' : '生成追踪表'}
          </button>
        )}
      </div>
      {!current && <p>比对当前测试方案与需求依据，检查需求覆盖和用例引用。</p>}
      {current?.status === 'running' && <p role="status">正在提取文档中的需求、设计章节和测试用例。</p>}
      {current?.status === 'failed' && <p role="alert" className="factory-error">{current.error}</p>}
      {current?.status === 'completed' && <TraceTable key={current.draftId} table={current.table} />}
    </section>
  );
}
