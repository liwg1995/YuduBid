import { useState, type FormEvent } from 'react';
import type { FactoryCaseStatus, FactoryCaseTarget, FactoryExecution, FactoryExecutionCase, FactorySaveCaseResult } from '../../shared/types/factory';
import { useToast } from '../../shared/ui/ToastProvider';

const labels: Record<FactoryCaseStatus, string> = {
  'not-run': '未执行',
  passed: '通过',
  failed: '失败',
  blocked: '阻塞',
};

const statuses: FactoryCaseStatus[] = ['not-run', 'passed', 'failed', 'blocked'];

interface ExecutionActions {
  saveResult: (input: FactorySaveCaseResult) => Promise<number>;
  attachEvidence: (input: FactoryCaseTarget) => Promise<boolean>;
  revealEvidence: (input: FactoryCaseTarget & { attachmentId: string }) => Promise<void>;
  refresh: () => Promise<void>;
}

function CaseRecord({ item, target, actions }: { item: FactoryExecutionCase; target: FactoryCaseTarget; actions: ExecutionActions }) {
  const { showToast } = useToast();
  const [status, setStatus] = useState(item.status);
  const [actual, setActual] = useState(item.actual);
  const [revision, setRevision] = useState(item.revision);
  const [busy, setBusy] = useState(false);
  const stale = revision < item.revision;
  const dirty = status !== item.status || actual.trim() !== item.actual;

  function reload() {
    setStatus(item.status);
    setActual(item.actual);
    setRevision(item.revision);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const savedRevision = await actions.saveResult({ ...target, status, actual, expectedRevision: revision });
      setRevision(savedRevision);
      setActual(actual.trim());
      showToast('执行记录已保存', 'success');
      await actions.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function attach() {
    setBusy(true);
    try {
      if (await actions.attachEvidence(target)) {
        showToast('证据附件已保存', 'success');
        await actions.refresh();
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function reveal(attachmentId: string) {
    try {
      await actions.revealEvidence({ ...target, attachmentId });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    }
  }

  return (
    <div className="factory-case-record">
      <h4>{item.id} · {item.title}</h4>
      <details className="factory-trace-evidence">
        <summary>查看用例原文 · {item.evidence.source}</summary>
        <blockquote>{item.evidence.quote}</blockquote>
      </details>
      <form className="factory-form" onSubmit={save}>
        <label>执行状态
          <select value={status} disabled={busy} onChange={(event) => setStatus(event.target.value as FactoryCaseStatus)}>
            {statuses.map((entry) => <option key={entry} value={entry}>{labels[entry]}</option>)}
          </select>
        </label>
        <label>实际结果
          <textarea value={actual} onChange={(event) => setActual(event.target.value)} rows={4} maxLength={8000}
            required={status !== 'not-run'} disabled={busy} placeholder="记录实际表现、错误信息或阻塞原因。" />
        </label>
        <div className="factory-actions">
          <button className="factory-primary" disabled={busy || stale || !dirty || (status !== 'not-run' && !actual.trim())}>保存执行记录</button>
          {stale && <button type="button" onClick={reload}>载入最新记录</button>}
          {item.updatedAt && <small>上次保存 {new Date(item.updatedAt).toLocaleString('zh-CN', { hour12: false })}</small>}
        </div>
      </form>
      <div className="factory-actions">
        <h4>证据附件</h4>
        <button type="button" disabled={busy || item.attachments.length >= 10} onClick={() => void attach()}>添加证据</button>
      </div>
      {item.attachments.length === 0 ? <p>可添加截图、PDF 或文本记录，单份不超过 20 MB。</p> : (
        <ul className="factory-case-attachments">
          {item.attachments.map((attachment) => (
            <li key={attachment.id}>
              <span>{attachment.name}</span>
              <button type="button" onClick={() => void reveal(attachment.id)}>在文件夹中查看</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function FactoryExecutionPanel({ execution, taskId, actions }: {
  execution: FactoryExecution;
  taskId: string;
  actions: ExecutionActions;
}) {
  const [filter, setFilter] = useState<FactoryCaseStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const matches = execution.ready
    ? execution.cases.filter((item) => (filter === 'all' || item.status === filter)
      && (item.id + ' ' + item.title).toLocaleLowerCase().includes(needle))
    : [];
  const current = execution.ready
    ? execution.cases.find((item) => item.id === selected)
    : undefined;

  return (
    <section className="factory-panel">
      <h3>用例执行台账</h3>
      {!execution.ready ? <p>生成当前验收版本的需求追踪表后，可按用例登记执行结果。</p> : (
        <>
          <p>{statuses.map((status) => labels[status] + ' ' + execution.counts[status]).join(' · ')}</p>
          {execution.cases.length === 0 ? <p>当前追踪表未识别到有明确编号的用例。</p> : (
            <>
              <div className="factory-actions factory-case-filters">
                <label>查找用例<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="编号或名称" /></label>
                <label>筛选状态
                  <select value={filter} onChange={(event) => setFilter(event.target.value as FactoryCaseStatus | 'all')}>
                    <option value="all">全部</option>
                    {statuses.map((status) => <option key={status} value={status}>{labels[status]}</option>)}
                  </select>
                </label>
              </div>
              <div className="factory-case-workspace">
                <ul className="factory-case-list" aria-label="待登记用例">
                  {matches.map((item) => (
                    <li key={item.id}>
                      <button type="button" aria-current={current?.id === item.id ? 'true' : undefined} onClick={() => setSelected(item.id)}>
                        <strong>{item.id} · {item.title}</strong><small>{labels[item.status]}</small>
                      </button>
                    </li>
                  ))}
                  {matches.length === 0 && <li>没有符合条件的用例。</li>}
                </ul>
                {current && (
                  <CaseRecord key={current.id} item={current} actions={actions}
                    target={{ taskId, draftId: execution.draftId, caseId: current.id }} />
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
