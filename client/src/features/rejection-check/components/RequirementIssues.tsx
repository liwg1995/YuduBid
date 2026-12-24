import { useMemo, useState } from 'react';
import { StarFilledIcon, StarIcon } from '@radix-ui/react-icons';
import { AppDialog } from '../../../shared/ui';
import { isStarRequirement, requirementRisk } from '../../../shared/utils/rejectionRisk.mjs';
import { indexResponseSections, readableEvidence, repeatsRequirement } from '../../../shared/utils/rejectionSections.mjs';
import CheckResolutionDialog from './CheckResolutionDialog';
import type { RejectionReviewMode, RejectionComplianceItem, RejectionQualificationCheckItem, RejectionResolutionState, RejectionCommitmentCheck } from '../types';

const columns = ['投标应答与位置', '招标要求', '核验说明', '状态', '处理记录'];

type Row = { id: string; requirement: string; response: string; evidence: string; status: string; source?: string; kind?: string; qualification?: boolean; commitmentCheck?: RejectionCommitmentCheck };
function highlight(value:string) {
  return value.split(/((?:≥|≤|>=|<=)?\d+(?:\.\d+)?\s*(?:毫秒|分钟|小时|秒|天|年|台|个|次|%|Gbps|Mbps|GB|MB|TB|ms|s))/gi)
    .map((s,i)=>i%2?<mark key={i}>{s}</mark>:s);
}
function EvidenceComparison({ row, tender, bid }: {row: Row; tender: string; bid: string}) {
  const records = row.evidence.split(/\n(?=(?:响应表第|投标正文第|正文第|投标第)\d+)/);
  const table = records.find(text => /响应表第\d+行·实际响应/.test(text));
  const [location, answer] = table?.split(/：(.*)/s) ?? [];
  const declaration = answer?.split(/；(?:所属章节|对象|型号|章条号|对应章节页码)：/)[0];
  const copied = declaration && repeatsRequirement(declaration,row.requirement);
  const section = useMemo(() => table && isStarRequirement({requirement:row.requirement,requirementSource:row.source})
    ? indexResponseSections(tender,bid)(row.source,location) : undefined, [row,tender,bid,table,location]);
  const gap = section?.empty && copied;
  const chapterRecords = records.filter(record => /^投标正文第\d+行/.test(record));
  const other = records.filter(record => record !== table && !chapterRecords.includes(record));
  const checkOther = row.status === 'unclear' && chapterRecords.length > 0;
  return <div className="rejection-compare">
    <section>
      <h3>招标要求</h3>
      <small>{row.source}</small>
      <p><strong>{highlight(readableEvidence(row.requirement))}</strong></p>
    </section>
    <section>
      <h3>投标核验</h3>
      {gap && <div className="rejection-compare-gap">
        <strong>{row.status === 'missing' && '正文缺项 · 废标风险 · '}{section.title} · 第 {section.line} 行</strong>
        <div>{section.media ? '本节含图片或附件，请核对原件。' : '本节未见实质应答，响应表仅复述招标要求。'}</div>
        {section.alternate && <div>请另行核对表中引用的其他章节。</div>}
        {checkOther && <div>{row.response}</div>}
      </div>}
      {!gap && <p>{highlight(readableEvidence(row.response))}</p>}
      {!gap && chapterRecords.map((text,i) => <p key={i}><strong>{highlight(readableEvidence(text))}</strong></p>)}
      {table && <div className="rejection-compare-record">
        <strong>{copied ? '响应表声明（与要求相同）' : '响应表声明'}</strong>
        <small>{location}</small>
        <p>{highlight(readableEvidence(answer || table))}</p>
      </div>}
      {other.length > 0 && (table
        ? <details className="rejection-remediation-details" open={!!checkOther}><summary>其他检索线索（{other.length}）</summary>
            {other.map((text,i) => <p key={i}>{highlight(readableEvidence(text))}</p>)}
          </details>
        : other.map((text,i) => <p key={i}>{highlight(readableEvidence(text))}</p>))}
    </section>
  </div>;
}

export default function RequirementIssues({ bid='',tender='',onRecheck,logs=[], mode = 'full', compliance = [], qualification = [], complete, partial = false, resolutions = {}, onResolutionChange }: {
  bid?:string;
  tender?:string;
  logs?:readonly string[];
  onRecheck?:(id:string)=>void;
  mode?: RejectionReviewMode;
  compliance?: RejectionComplianceItem[];
  qualification?: RejectionQualificationCheckItem[];
  complete: boolean;
  partial?: boolean;
  resolutions?: Record<string, RejectionResolutionState>;
  onResolutionChange?: (id: string, patch: Partial<RejectionResolutionState>) => void;
}) {
  const [starOnly,setStarOnly] = useState(false);
  const [detail,setDetail] = useState<Row>();
  const counts = logs.find(s=>s.includes('耗时诊断'))?.match(/共 (\d+) 条要求.+本地比对 (\d+) 项.+复用 (\d+) 个步骤/);
  const rows: Row[] = [
    ...compliance.map((item) => ({ ...item, source: item.requirementSource, response: item.status === 'unclear' && item.response === '应答行存在限制或偏离说明，请核对本次交付范围。' && item.evidence?.includes('实际响应 · 满足要求')
      ? '响应表标注满足，请核对对应章节的实际应答。'
      : item.response || item.risk || (item.status === 'met' ? '已找到对应应答' : '未识别到明确响应'), evidence: [item.sourceFile, item.evidence].filter(Boolean).join(' · ') })),
    ...qualification.map((item) => ({ ...item, qualification: true, source: item.requirementSource, response: [item.risk, item.suggestion].filter(Boolean).join('；') || item.certificate || '材料内容待核验' })),
  ];
  const stars = rows.filter(row => isStarRequirement({ requirement: row.requirement, requirementSource: row.source }));
  const shown = starOnly ? stars : rows;
  const shownIssues = shown.filter(item => item.status === 'partial' || item.status === 'missing')
    .sort((a, b) => Number(requirementRisk(b).star) - Number(requirementRisk(a).star));
  const shownManual = shown.filter(item => item.status === 'unclear' || item.status === 'manual');
  const met = shown.filter(item => item.status === 'met');
  const starCount = stars.length;
  const Star = starOnly ? StarFilledIcon : StarIcon;
  const table = (items: Row[]) => <div className="rejection-compliance-table-wrap"><table className="rejection-compliance-table">
    <colgroup><col /><col /><col /><col className="requirement-status-column" /><col className="requirement-actions-column" /></colgroup>
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{items.map((item) => {
      const risk = requirementRisk(item, item.qualification, mode);
      return <tr key={item.id}>
      <td data-label={columns[0]}><div className="rejection-cell-text">{highlight(item.evidence || '全文未检索到提交线索')}</div>
        {bid && <button type="button" className="secondary-action" onClick={()=>setDetail(item)}>对照原文</button>}</td>
      <td data-label={columns[1]}>{(risk.star || risk.rejectionRisk) && <span className={`rejection-star-risk${risk.rejectionRisk ? " is-risk" : ""}`}>{risk.label}</span>}<div className="rejection-cell-text">{highlight(item.requirement)}</div>{item.source && <small className="rejection-requirement-source">{item.source}</small>}</td>
      <td data-label={columns[2]}><div className="rejection-cell-text">{highlight(item.response)}</div></td>
      <td className={risk.rejectionRisk ? "rejection-requirement-risk-status" : undefined}>{item.status === 'missing' ? '缺项' : item.status === 'partial' ? '不完整 / 不符' : item.status === 'met' ? '已满足' : '待核验'}</td>
      <td>{item.status !== 'met' && onResolutionChange && <CheckResolutionDialog title={item.requirement} fields={[{ label: '承诺逐字核验', text: item.commitmentCheck?.message }, { label: '招标承诺正文', text: item.commitmentCheck?.expected.join('\n\n') }, { label: '投标承诺正文', text: item.commitmentCheck?.actual.join('\n\n') }, { label: '风险提示', text: risk.label }, { label: '招标要求', text: item.requirement }, { label: '招标出处', text: item.source }, { label: '投标问题', text: item.response }, { label: '错误 / 核验位置', text: item.evidence }]} value={resolutions[item.id] || { status: 'pending' }} onChange={patch => onResolutionChange(item.id, patch)} label="详情 / 处理" manualOnly={['manual', 'unclear'].includes(item.status)} noteOnly={!['manual', 'unclear'].includes(item.status)} />}
        {item.status !== 'met' && onRecheck && complete && item.kind==='mandatory' && item.id.startsWith('requirement_') &&
          <button type="button" className="secondary-action" onClick={()=>onRecheck(item.id)}>仅复核此项</button>}</td>
    </tr>;})}</tbody>
  </table></div>;
  return <div className="rejection-requirement-issues">
    <div className="rejection-issue-toolbar">
      {(complete || partial) && <div className="rejection-issue-summary">
        <div className="rejection-issue-totals" aria-live="polite">
          <span>{partial ? '已保存部分核验结果' : starOnly ? '星标' : '共核验'} <b className="is-total">{shown.length}</b> 项</span>
          <span>已满足 <b className="is-met">{met.length}</b></span>
          <span>异常 <b className="is-issue">{shownIssues.length}</b></span>
          <span>待核验 <b className="is-pending">{shownManual.length}</b></span>
        </div>
        {counts && complete && !starOnly && <div className="rejection-issue-hint">
          <span>本地比对 <b className="is-local">{counts[2]}</b> 条</span>
          <span>检索或复核 <b className="is-review-count">{Number(counts[1]) - Number(counts[2])}</b> 条</span>
          <span>复用 <b className="is-reuse">{counts[3]}</b> 步</span>
        </div>}
      </div>}
      {(starOnly || starCount > 0) && <button
        type="button"
        className="rejection-star-filter"
        aria-pressed={starOnly}
        title={starOnly ? '取消星标筛选' : '查看全部 ★ 条款，包括已满足项'}
        onClick={() => setStarOnly(value => !value)}
      >
        <Star aria-hidden="true" />
        只看星标
        <span>{starCount}</span>
      </button>}
    </div>
    <AppDialog open={!!detail} onOpenChange={v=>!v && setDetail(undefined)} title="招投标原文对照" cardClassName="rejection-compare-dialog">
      {detail && <EvidenceComparison row={detail} tender={tender} bid={bid} />}
    </AppDialog>
    {shownIssues.length > 0 && table(shownIssues)}
    {shownManual.length > 0 && <details key={String(starOnly)} open={starOnly || !shownIssues.length} className="rejection-remediation-details">
      <summary>待核验 <b className="is-pending">{shownManual.length}</b> 项（不代表通过或缺失）</summary>
      {table(shownManual)}
    </details>}
    {starOnly && met.length > 0 && <details open className="rejection-remediation-details">
      <summary>已满足 <b className="is-met">{met.length}</b> 项</summary>
      {table(met)}
    </details>}
    {!shownIssues.length && !shownManual.length && !(starOnly && met.length) && <div className="markdown-empty-state rejection-finding-empty"><strong>
      {partial ? '以下仅为已完成部分，尚未完成的要求暂无结论' : !complete ? '等待检查' : !shown.length ? '当前范围暂无可核验条款，请核对招标文件。' : '已核验范围内暂未发现明确异常'}
    </strong></div>}
  </div>;
}
