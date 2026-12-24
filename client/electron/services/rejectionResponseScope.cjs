// 同名指标的数值只有在同一设备、型号和适用范围下才有可比性。
const { normalizeClause } = require('../../src/shared/utils/bidText.mjs');
const general = /^(?:(?:招标|采购|投标|项目|主要|总体|技术|产品|设备|服务|性能|功能|参数|配置|规格|指标|要求|响应|应答|偏离|正负|一览|明细|清单|对照|章节|表|表格|说明|需求|文件|标准|实质性|内容|条款|方案|详情|分项|部分|及|与|和)+)$/;
const subjectHeader = /^(?:设备|产品|服务|模块|子系统|系统|设备或服务|标的|货物|物料|设备及服务)(?:名称|名|类别|类型)?$|型号/;
function identity(value) {
  return normalizeClause(value).replace(/^(?:第[一二三四五六七八九十\d]+[章节]|\d+(?:\.\d+)*[、.])/, '')
    .replace(/[（(]?(?:技术)?(?:参数|指标|性能|规格)?(?:要求|响应|应答|偏离表|参数表)[）)]?$/, '');
}
function specific(value) {
  return value.length >= 2 && !general.test(value) && !/^第.{1,8}[章节目]$/.test(value);
}
function requirementScope(req) {
  const parts = (req.source || '').split(' · ').filter(s =>
    !/^招标原文第\d+行$|^★ 条款$|^已解析废标项$|^用户补充项$/.test(s));
  const headers = req.quote.startsWith('|') && parts.at(-1)?.includes(' / ') ? parts.pop().split(' / ') : [];
  const cells = req.quote.slice(1,-1).split('|');
  const fields = headers.flatMap((label,i) => subjectHeader.test(label) && cells[i]?.trim() ? [cells[i].trim()] : []);
  const device = req.quote.match(/^[★*\s]*((?:核心|接入|汇聚|主用|备用|生产|灾备)(?:存储)?(?:阵列|交换机|路由器|网关|服务器|防火墙|中心))/)?.[1];
  const heading = parts.filter(s => specific(identity(s))).at(-1);
  return [...new Set([heading, device, ...fields].filter(Boolean))];
}
function includesName(text, name) {
  const at = text.indexOf(name);
  if (at < 0) return false;
  // S57 与 S5700、S57-Pro 不可互相代替。
  return !(/^[a-z0-9]/.test(name) && /[a-z0-9-]/.test(text[at-1] || '')) &&
    !(/[a-z0-9]$/.test(name) && /[a-z0-9-]/.test(text[at+name.length] || ''));
}
function scopeState(scope, row) {
  const fields = [...(row.objects || []), ...(row.models || [])].map(identity).filter(specific);
  const headings = row.sections.map(identity).filter(specific);
  const declared = fields.length ? fields : headings.slice(-1);
  if (!scope.length) return 'unspecified';
  if (!declared.length) return 'unknown';
  const names = scope.map(identity);
  const match = name => declared.some(value => value === name ||
    (includesName(value,name) && !/^(?:非|备用|备份|原有|历史)/.test(value.slice(0,value.indexOf(name))))) ||
    (declared.length > 1 && declared.join('') === name);
  if (names.every(match)) {
    // 表中对象与明确的设备小节冲突时，不以任一方单独放行。
    const device = /(?:交换机|路由器|网关|阵列|服务器|防火墙|中心)$/;
    const section = headings.at(-1);
    if (fields.length && section && device.test(section) && names.some(name =>
      device.test(name) && name !== section && !name.includes(section))) return 'unknown';
    return 'match';
  }
  return 'different';
}
function rowDetails(row) {
  const fields = [];
  if (row.sections.length) fields.push('所属章节：' + row.sections.join(' / '));
  if (row.objects.length) fields.push('对象：' + row.objects.join(' / '));
  if (row.models.length) fields.push('型号：' + row.models.join(' / '));
  return [...fields, ...row.notes];
}
function noteText(row) {
  const neutral = /^(?:无|无偏离|正偏离|符合|满足|满足要求|符合要求|完全响应|完全满足|是|—+|-+|\/|无备注|不涉及)$/;
  return [row.compliance,row.deviation,...row.notes.map(s=>s.slice(s.indexOf('：')+1))]
    .filter(text => text && !neutral.test(text.trim())).join('；');
}
function explicitlyAbsent(scope, notes) {
  if (/另见|详见|补充|补遗|另附|已提供|已响应|已应答|更正|如果|假设|例如|除外|无需|不适用/.test(notes)) return false;
  const clauses = normalizeClause(notes).split(/[,;。]/);
  return scope.some(value => {
    const name = identity(value);
    const short = name.replace(/^(主用|备用|生产|灾备|核心|接入).+(阵列|网关|服务器|交换机|路由器)$/, '$1$2');
    return [name,short].some(label => clauses.some(clause => {
      const subject = clause.replace(/^(?:本次|我方|本方案)/,'').replace(/(?:技术)?(?:参数|应答|响应)$/, '');
      return ['未提供','未响应','未应答'].some(verb => subject === verb + label || clause === label + verb) ||
        clause === label + '未提供参数';
    }));
  });
}

// 备注只有在明确限定本次交付或生产工况，且同单位、单一实际数值时才覆盖宣传值。
function includedValue(notes, threshold) {
  if (!threshold?.direction || !notes || /补充|补遗|更正|另含|另加|合计|假设|举例|例如|若|如果|非本次|不适用|无需另购|不另收费/.test(notes)) return;
  const clauses = notes.normalize('NFKC').split(/[，,；;。\n]/).map(s=>s.replace(/\s/g,''));
  const values = [];
  for (const clause of clauses) {
    const m = clause.match(/^(?:本次(?:交付|投标|报价|采购|提供|供货|配置|合同|服务|方案)?|实际(?:交付|提供|供货|配置)|(?:实际)?(?:生产|正常|满)(?:环境|负载|工况)(?:下)?)(?:仅|只)?(?:包含|提供|支持|包括|含|为|需|达到|保留)?(\d+(?:\.\d+)?|[一二两三四五六七八九十])([a-zA-Z%一-龥]+)$/);
    if (!m) continue;
    if (m[2] !== threshold.unit) return;
    const number = /^\d/.test(m[1]) ? Number(m[1]) : '零一二三四五六七八九十'.indexOf(m[1].replace('两','二'));
    values.push({ value:number, strict:false, text:clause });
  }
  return values.length === 1 && values[0].value >= 0 ? values[0] : undefined;
}
module.exports = { subjectHeader, requirementScope, scopeState, rowDetails, noteText, explicitlyAbsent, includedValue };

