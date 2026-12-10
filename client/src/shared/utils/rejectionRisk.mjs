// 风险展示以已核验状态和招标要求原文为依据，不从投标问题描述推断星号。
export function isStarRequirement(item) {
  return /★/.test([item.requirement, item.requirementSource].filter(Boolean).join('\n'));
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
export function requirementRisk(item, qualification = false) {
  const abnormal = ['partial', 'missing'].includes(item.status);
  const star = isStarRequirement(item);
  const commitment = ['mismatch', 'missing'].includes(item.commitmentCheck?.status);
  const criticalDocument = isCriticalDocument(item);
  const rejectionRisk = abnormal && (star || commitment || criticalDocument || qualification || item.kind !== 'format');
  return { star, commitment, criticalDocument, rejectionRisk, label: abnormal && star ? '★ 重点条款异常 · 废标风险' : abnormal && commitment ? '承诺内容异常 · 废标风险' : abnormal && criticalDocument ? '关键资格 / 授权 / 承诺材料异常 · 废标风险' : rejectionRisk ? '资格 / 实质性响应异常 · 废标风险' : star ? '★ 重点条款' : '' };
}
