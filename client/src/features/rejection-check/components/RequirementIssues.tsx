import { requirementRisk } from '../../../shared/utils/rejectionRisk.mjs';
import CheckResolutionDialog from './CheckResolutionDialog';
import type { RejectionComplianceItem, RejectionQualificationCheckItem, RejectionResolutionState, RejectionCommitmentCheck } from '../types';

type Row = { id: string; requirement: string; response: string; evidence: string; status: string; source?: string; kind?: string; qualification?: boolean; commitmentCheck?: RejectionCommitmentCheck };
export default function RequirementIssues({ compliance = [], qualification = [], complete, partial = false, resolutions = {}, onResolutionChange }: {
  compliance?: RejectionComplianceItem[];
  qualification?: RejectionQualificationCheckItem[];
  complete: boolean;
  partial?: boolean;
  resolutions?: Record<string, RejectionResolutionState>;
  onResolutionChange?: (id: string, patch: Partial<RejectionResolutionState>) => void;
}) {
  const rows: Row[] = [
    ...compliance.map((item) => ({ ...item, source: item.requirementSource, response: item.response || item.risk || '未识别到明确响应', evidence: [item.sourceFile, item.evidence].filter(Boolean).join(' · ') })),
    ...qualification.map((item) => ({ ...item, qualification: true, source: item.requirementSource, response: [item.risk, item.suggestion].filter(Boolean).join('；') || item.certificate || '材料内容待核验' })),
  ];
  const issues = rows.filter((item) => item.status === 'partial' || item.status === 'missing');
  const missingBasis = rows.some((item) => item.source === '招标文件未找到相关内容，请手动查验');
  const manual = rows.filter((item) => item.status === 'unclear' || item.status === 'manual');
  const table = (items: Row[]) => <div className="rejection-compliance-table-wrap"><table className="rejection-compliance-table">
    <colgroup><col style={{ width: '24%' }} /><col style={{ width: '25%' }} /><col style={{ width: '31%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /></colgroup>
    <thead><tr><th>错误 / 核验位置</th><th>招标要求</th><th>投标问题</th><th>状态</th><th>处理记录</th></tr></thead>
    <tbody>{items.map((item) => <tr key={item.id}>
      <td><div className="rejection-cell-text">{item.evidence || '全文未检索到提交线索'}</div></td>
      <td>{(requirementRisk(item, item.qualification).star || requirementRisk(item, item.qualification).rejectionRisk) && <span className={`rejection-star-risk${requirementRisk(item, item.qualification).rejectionRisk ? " is-risk" : ""}`}>{requirementRisk(item, item.qualification).rejectionRisk ? (requirementRisk(item, item.qualification).star ? "★ 重点条款异常 · 废标风险" : requirementRisk(item, item.qualification).commitment ? "承诺内容异常 · 废标风险" : "废标风险") : "★ 重点条款"}</span>}<div className="rejection-cell-text">{item.requirement}</div>{item.source && <small className="rejection-requirement-source">{item.source}</small>}</td>
      <td><div className="rejection-cell-text">{item.response}</div></td>
      <td className={requirementRisk(item, item.qualification).rejectionRisk ? "rejection-requirement-risk-status" : undefined}>{item.status === 'missing' ? '缺项' : item.status === 'partial' ? '不完整 / 不符' : '待核验'}</td>
      <td>{onResolutionChange && <CheckResolutionDialog title={item.requirement} fields={[{ label: '承诺逐字核验', text: item.commitmentCheck?.message }, { label: '招标承诺正文', text: item.commitmentCheck?.expected.join('\n\n') }, { label: '投标承诺正文', text: item.commitmentCheck?.actual.join('\n\n') }, { label: '风险提示', text: requirementRisk(item, item.qualification).label }, { label: '招标要求', text: item.requirement }, { label: '招标出处', text: item.source }, { label: '投标问题', text: item.response }, { label: '错误 / 核验位置', text: item.evidence }]} value={resolutions[item.id] || { status: 'pending' }} onChange={patch => onResolutionChange(item.id, patch)} label="详情 / 处理" manualOnly={['manual', 'unclear'].includes(item.status)} noteOnly={!['manual', 'unclear'].includes(item.status)} />}</td>
    </tr>)}</tbody>
  </table></div>;
  return <div className="rejection-requirement-issues">
    {(complete || partial) && <p>{partial ? '已保存部分核验结果：' : '已核验 '}{rows.length} 项 · 发现 {issues.length} 项异常 · {manual.length} 项待核验。正常项已隐藏。</p>}
    {issues.length ? table(issues) : <div className="markdown-empty-state rejection-finding-empty"><strong>{partial ? '以下仅为已完成部分，尚未完成的要求暂无结论' : complete ? missingBasis || !rows.length ? '招标文件未找到相关内容，请手动查验' : '已核验范围内暂未发现明确异常' : '等待检查'}</strong><p>{manual.length ? '仍有待核验内容，请展开确认。' : '检查范围以已导入并成功解析的文本为准。'}</p></div>}
    {manual.length > 0 && <details className="rejection-remediation-details"><summary>待核验 {manual.length} 项（不代表通过或缺失）</summary>{table(manual)}</details>}
  </div>;
}
