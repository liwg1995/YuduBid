// 项目只保存用户在选择框里看过的字段。证件、联系电话、银行信息和附件路径不进入快照。
export const materialKinds = { certificate: '企业资质', employee: '拟派人员', project: '项目业绩', capability: '服务能力' };
const clean = text => String(text || '').replace(/\s+/g, ' ').trim();

export function bidderMaterials(companyId, source) {
  const items = [];
  function add(kind, id, title, fields, dates = {}) {
    if (!id || !clean(title)) return;
    const detail = Object.entries(fields).filter(([, value]) => clean(value))
      .map(([key, value]) => key + '：' + clean(value)).join('，');
    items.push({ companyId, key: kind + '/' + id, kind, title: clean(title), detail, ...dates });
  }
  for (const c of source.certificates || []) {
    const validTo = c.validityMode === 'long-term' ? '' : clean(c.validTo);
    const validFrom = clean(c.validFrom);
    add('certificate', c.certificateId, c.name, {
      编号: c.number, 生效日期: validFrom, 有效期: c.validityMode === 'long-term' ? '长期' : validTo || '待核实',
    }, { validFrom, validTo });
  }
  for (const p of source.employees || []) {
    add('employee', p.employeeId, p.name, { 岗位: p.position, 职称: p.professionalTitle, 专业: p.major, 学历: p.education });
  }
  for (const p of source.projects || []) {
    add('project', p.projectId, p.projectName, {
      客户: p.customerName, 开始日期: p.startDate, 结束日期: p.endDate, 状态: p.projectStatus, 实施经验: p.introduction,
    });
  }
  const profile = source.profile;
  if (clean(profile?.businessScope)) add('capability', 'businessScope', '经营范围', { 内容: profile.businessScope });
  if (clean(profile?.companyIntro)) add('capability', 'companyIntro', '企业介绍', { 内容: profile.companyIntro });
  return items;
}

export function materialWarning(item, now = new Date()) {
  if (item.kind !== 'certificate') return '';
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  for (const value of [item.validFrom, item.validTo]) {
    if (!value) continue;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return '有效期格式异常';
  }
  if (item.validTo && item.validTo < today) return '已过期';
  if (item.validFrom && item.validFrom > today) return '未生效';
  return '';
}

export function assertCurrentMaterials(options) {
  for (const item of options?.bidderMaterials || []) {
    if (item.companyId !== options.bidderCompanyId) throw new Error('所选资料与投标企业不一致，请重新选择');
    const warning = materialWarning(item);
    if (warning) throw new Error('资质《' + item.title + '》' + warning + '，请在生成设置中重新选择');
  }
}
