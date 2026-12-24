// 解析摘要对整类规则的缺省说明，不包含实际条款。仅识别完整的独立说明。
export function isEmptyExtractionNote(value) {
  return /^(?:原文)?未(?:明确)?(?:提及|发现|涉及)\s*\(\s*(?:全文|原文|文中|招标文件)中?未(?:出现|提及|发现|涉及)[^()。;；]*\)[。.!]?$/u.test(String(value || '').normalize('NFKC').trim());
}

export function isLegacyExtractionNote(row) {
  return row?.id?.startsWith('basis_') && row.status === 'unclear' && row.kind === 'mandatory' &&
    row.requirementSource === '招标文件未找到相关内容，请手动查验' && isEmptyExtractionNote(row.requirement);
}

// 风险展示以已核验状态和招标要求原文为依据，不从投标问题描述推断星号。
export function isStarRequirement(item) {
  const text = String(item.requirement || [item.scoringItem, item.scoringRule].filter(Boolean).join('\n'));
  const basis = text.includes('★') ? text : String(item.requirementSource || '');
  const parts = basis.split('★');
  return parts.slice(1).some((part, index) => {
    const before = parts[index].replace(/\s/g, '');
    const after = part.replace(/<br\s*\/?>|\s/gi, '');
    return !/(?:标有|标注|标记为|带有|加注|凡带|以)[“"「（(]?$/u.test(before) &&
      !/^[”"」）)]?(?:为(?:实质|重要|关键)|代表|表示|标识|标记|符号|号表示|项?说明[:：]|条款说明|与[“"☆#]|、[“"☆#])/.test(after);
  });
}
// 关键资格/授权/承诺材料即使被归入格式模板，也需要突出缺项或不符风险。
export function isCriticalDocument(item) {
  const requirement = String(item.requirement || '');
  const source = String(item.requirementSource || '');
  const material = /资格审查(?:一览)?表|资格审查一览表|资格证明文件|法定代表人(?:授权)?(?:委托书|证明书|身份证明)|法人(?:代表)?授权(?:委托)?书|授权委托书|授权书|承诺函|承诺书|声明函|声明书/;
  const heading = requirement.split(/\r?\n/).find(line => line.trim()) || '';
  const layoutOnly = /字体|字号|页边距|行距|页码|字间距|排版|纸张|装订/.test(requirement);
  const namedDocumentHeading = material.test(heading) && heading.length < 80 && !layoutOnly;
  return namedDocumentHeading || (!layoutOnly && (material.test(requirement.slice(0, 500)) || material.test(source) || /(?:投标人|本公司|本单位)(?:郑重)?承诺[：:]/.test(requirement)));
}
export function requirementRisk(item, qualification = false, mode = 'full') {
  const abnormal = ['partial', 'missing'].includes(item.status);
  const star = isStarRequirement(item);
  const commitment = ['mismatch', 'missing'].includes(item.commitmentCheck?.status);
  const criticalDocument = isCriticalDocument(item);
  if (mode === 'technical' && !star && !commitment && !/无效|废标|否决/.test(item.requirement || '')) {
    return { star, commitment, criticalDocument, rejectionRisk: false, label: abnormal ? '技术响应差异' : '' };
  }
  const rejectionRisk = abnormal && (star || commitment || criticalDocument || qualification || item.kind !== 'format');
  return { star, commitment, criticalDocument, rejectionRisk, label: abnormal && star ? `★ 废标项 · ${item.status === 'missing' ? '未响应' : '响应不达标'}（废标风险）` : abnormal && commitment ? '承诺内容异常 · 废标风险' : abnormal && criticalDocument ? '关键资格 / 授权 / 承诺材料异常 · 废标风险' : rejectionRisk ? '资格 / 实质性响应异常 · 废标风险' : star ? '★ 重点条款' : '' };
}

// 共用原检查项 ID，处理记录、检查概览与导出都按同一条款计算。
export function starFinding(item) {
  if (!['missing', 'partial'].includes(item.status) || !isStarRequirement(item)) return null;
  const missing = item.status === 'missing';
  const title = missing ? '★ 条款未响应' : '★ 条款响应不达标';
  return {
    id: item.id, type: 'rejectionItem', severity: 'high', title,
    summary: item.response || item.gap || item.risk || title,
    requirement: item.requirement || item.scoringRule || item.scoringItem,
    bidEvidence: item.evidence || '未检索到有效响应',
    riskReason: `${title}，存在废标风险。`,
    suggestion: missing ? '补充本项的明确响应及所需证明材料。' : '逐项核对招标指标、实际响应和证明材料，确认能否满足要求。',
  };
}

export function separateFindings(result) {
  const rows = [...(result.complianceMatrix || []), ...(result.qualificationChecks || []), ...(result.scoringMatrix || [])];
  const stars = rows.map(starFinding).filter(Boolean);
  const linked = new Set(stars.map(item => item.id));
  const standalone = (result.findings || []).filter(item => !linked.has(item.id));
  return { stars, standalone };
}
