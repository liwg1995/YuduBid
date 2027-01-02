import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useState } from 'react';
import type { FactoryDocumentQuality, FactoryReferenceEvidence } from '../../shared/types/factory';

type Source = NonNullable<FactoryDocumentQuality['sourceTrace']>['sources'][number];
function Evidence({ value }: { value?: FactoryReferenceEvidence }) {
  if (!value) return <p className="factory-field-hint">当前正文未引用，请补充映射或说明待确认原因。</p>;
  return <><p className="factory-field-hint">共 {value.occurrences} 处引用{value.occurrences > 5 ? '，展示前 5 处' : ''}</p>{value.evidence.map((item) => <blockquote key={item.line}><p className="factory-field-hint">第 {item.line} 行 · {item.section}</p><p>{item.excerpt}</p>{item.caseIds.length > 0 && <p>同一行用例候选：{item.caseIds.join('、')}（待人工核实）</p>}</blockquote>)}</>;
}
export default function FactoryReferenceEvidencePanel({ source }: { source: Source }) {
  const [query, setQuery] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const rows = source.mappings.filter((item) => (!missingOnly || !item.current) && item.id.toLowerCase().includes(query.trim().toLowerCase()));
  const page = useCollectionPage(rows, { label: '引用依据', resetKey: JSON.stringify([query, missingOnly]), compact: true });
  return <section className="factory-reference-evidence"  aria-label="需求引用依据">
    <div className="factory-actions"><label>查找需求编号 <input value={query} placeholder="例如 REQ-001" onChange={(event) => setQuery(event.target.value)} /></label><label><input type="checkbox" checked={missingOnly} onChange={(event) => setMissingOnly(event.target.checked)} />仅未引用</label></div>
    <p className="factory-field-hint">找到 {rows.length} 项。展开编号对照来源与正文依据；引用关系仍需人工复核。</p>
    {page.items.map((item) => <details key={item.id}><summary>{item.id} · {item.current ? '已找到引用 · 待核实映射' : '未引用'}</summary><h5>来源快照依据</h5><Evidence value={item.source} /><h5>当前正文依据</h5><Evidence value={item.current} /></details>)}
    {!rows.length && <p className="factory-field-hint">没有匹配的编号。可调整筛选；自定义编号需要人工核对。</p>}
    {page.pagination}
  </section>;
}
