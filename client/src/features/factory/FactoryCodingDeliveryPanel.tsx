import { useState } from 'react';
import type { FactoryCodingDelivery, FactoryCommandRun } from '../../shared/types/factoryProjects';
const labels = { running: '执行中', waiting: '等待你验收', completed: '已验收', failed: '未完成', stopped: '已停止', interrupted: '上次执行中断' };
const stages = { coding: '编码实现', review: '独立代码评审', test: '项目脚本检查', accept: '交付复核' };
export default function FactoryCodingDeliveryPanel({ delivery, runs, busy, onStop, onReview, onRun }: {
  delivery: FactoryCodingDelivery; runs: FactoryCommandRun[]; busy: boolean; onStop: () => void;
  onReview: (decision: 'approve' | 'return', note: string) => void; onRun: (id: string) => void;
}) {
  const [note, setNote] = useState('');
  return <section className="factory-panel" aria-label="开发交付流程"><div className="factory-preview-header"><h2>开发交付流程 · {labels[delivery.status]}</h2>{['running', 'waiting'].includes(delivery.status) && <button disabled={busy} onClick={onStop}>停止流程</button>}</div>
    <ol className="factory-coding-stages">{Object.entries(stages).map(([key, label]) => <li key={key} aria-current={delivery.stage === key ? 'step' : undefined}>{label}</li>)}</ol>
    <p className="factory-field-hint">累计编码尝试 {delivery.attempt} 次{delivery.status === 'running' ? ' · 本轮最多再尝试 ' + Math.max(0, delivery.maxAttempts - delivery.attempt) + ' 次' : ' · 本轮执行已结束'} · 检查脚本 {delivery.script}。每次人工返工最多自动尝试两次。</p>
    {delivery.error && <p className="factory-error">{delivery.error}</p>}
    <div className="factory-actions factory-coding-log-links">{delivery.runIds.map((id, index) => <button key={id} onClick={() => onRun(id)}>第 {index + 1} 步 · {runs.find((run) => run.id === id)?.review ? '独立评审' : runs.find((run) => run.id === id)?.kind === 'coding' ? '编码实现' : '脚本检查'}记录</button>)}</div>
    {['waiting', 'failed'].includes(delivery.status) && <><p>验收依据为通过评审与脚本检查的源码快照。源码变化后必须重新检查；快照排除依赖、构建目录和环境密钥，暂限 5000 文件、64 MB。</p><label>验收或返工意见<textarea aria-label="开发验收意见" value={note} maxLength={4000} rows={3} onChange={(event) => setNote(event.target.value)} /></label><div className="factory-actions"><button disabled={busy || !note.trim()} onClick={() => onReview('return', note)}>退回编码并重新检查</button>{delivery.status === 'waiting' && <button className="factory-primary" disabled={busy} onClick={() => onReview('approve', note)}>确认验收当前源码</button>}</div></>}
  </section>;
}
