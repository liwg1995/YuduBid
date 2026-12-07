import { factoryDisplayName } from './factoryDisplayName';
import { useState } from 'react';
import type { FactorySopDraft, FactorySopTemplate } from '../../shared/types/factoryRequirements';
import { factorySopDiff } from './factorySopDiff';
export default function FactorySopVersionCompare({ record, draft, dirty, release = false }: { release?: boolean; record: FactorySopTemplate; draft: FactorySopDraft; dirty: boolean }) {
  const versions = record.versions.filter(version => version.workflow && version.roles);
  const [from, setFrom] = useState(String((release ? versions.at(-1)?.version : versions.at(-2)?.version) || versions[0]?.version || ''));
  const [to, setTo] = useState('draft');
  const resolve = (value: string): FactorySopDraft | undefined => { if (value === 'draft') return draft; const version = versions.find(item => String(item.version) === value); return version?.workflow && version.roles ? { workflow: version.workflow, roles: version.roles } : undefined; };
  const before = resolve(from), after = resolve(to);
  const changes = before && after ? factorySopDiff(before, after) : [];
  const label = (value: string) => value === 'draft' ? dirty ? '当前草稿（含未保存修改）' : '当前草稿' : 'v' + value;
  return <section className="factory-sop-compare" aria-label="标准流程版本比较">
    {!release && <div className="factory-sop-compare-selectors">{([{ title: '原版本', value: from, change: setFrom }, { title: '目标版本', value: to, change: setTo }]).map(select => <label key={select.title}>{select.title}<select aria-label={'比较' + select.title} value={select.value} onChange={event => select.change(event.target.value)}><option value="">选择版本</option>{versions.map(version => <option key={version.version} value={version.version}>v{version.version} · {new Date(version.publishedAt).toLocaleString()}</option>)}<option value="draft">{label('draft')}</option></select></label>)}</div>}
    <p className="factory-field-hint">比较只读，不会载入或覆盖草稿。发布后仅影响新建需求，已有需求继续使用创建时的版本快照。</p>
    {before && after ? <><p role="status">{label(from)} → {label(to)}：{changes.filter(item => !item.layout).length} 项内容变化，{changes.filter(item => item.layout).length} 项布局变化。</p>{changes.length ? changes.map((change, index) => <details className="factory-sop-change" key={index}><summary>{change.node} · {change.field}{change.layout ? '（仅布局，不改变执行顺序）' : ''}</summary><div><section><h3>原版本</h3><pre>{change.before || '（无）'}</pre></section><section><h3>目标版本</h3><pre>{change.after || '（无）'}</pre></section></div></details>) : <p>所选版本没有内容或布局差异。</p>}</> : release ? <><h3>首次发布 · {factoryDisplayName(draft.workflow.name)}</h3><p>包含 {draft.workflow.nodes.length} 个节点，发布后可用于新建需求。</p>{draft.workflow.nodes.map(node=><details className="factory-sop-change" key={node.id}><summary>{node.name} · {node.type==='approval'?'个人复核':'处理节点'}</summary><pre>{node.rejectTo?'退回目标：'+node.rejectTo:draft.roles.find(role=>role.id===node.agentId)?.prompt||'系统节点'}</pre></details>)}</> : <p>发布至少一个版本后，即可与当前草稿比较。</p>}
  </section>;
}
