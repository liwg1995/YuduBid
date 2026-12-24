// 全面检查只按招标原文定范围。关键词补充清单遗漏时仅供复核，不据此删除已核实的具体条款。
const qualification = /资格(?:要求|条件|证明|审查|材料|标准|预审)|投标人资格|供应商资格|资质|营业执照|独立法人|法人资格|联合体|失信被执行人|信用中国|政府采购法.{0,10}第二十二条|纳税证明|社保缴纳|特定资格|安全生产许可证|供应商.{0,10}须具备/;
const business = /商务(?:要求|条件|条款|响应|偏离|评分)|投标报价|报价(?:要求|表|方式|上限|不得|有效期|应含|包含|须含)|投标价格|价格分|含税价|违约责任|最高限价|投标有效期|保证金|履约|合同(?:条款|价款|金额|签订)|付款|支付方式|结算方式|交货|交付(?:时间|期限|地点|日期|周期|要求|期)|日内.{0,12}交付|工期|服务期限|质保|保修期|售后服务|验收(?:时间|地点|期限|条件|标准|方式)|完成.{0,10}验收/;
const absent = /^(?:(?:本项目|本次招标|本次采购)?(?:无|没有|不涉及|不设)?(?:投标人|供应商)?(?:资格|资质|商务)(?:条件|要求|条款|审查)?[：:]?(?:无|不涉及|不适用|无需提供|未要求|没有|暂无)|(?:本项目|本次招标|本次采购)?(?:无|不设|不涉及)(?:资格|商务)(?:要求|条件|条款|审查)?)[。；;]?$/;
function clean(text) {
  return text.replace(/<\/?[a-z][^>]*>/gi,'').replace(/[\s#*|]/g,'').replace(/^\d+[、.)）]/,'');
}
function isAbsentScope(text) {
  return text.length < 256 && absent.test(clean(text));
}
function tenderSignals(text) {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const readable = lines.filter((line,i) => !absent.test(line) &&
    !(line.length < 30 && lines[i+1]?.length < 12 && absent.test(line + lines[i+1]))).join('\n');
  const incomplete = !lines.length || /!\[.*?\]\(|<img\b|扫描件|详见(?:附件|附表|另册)|另册提供/i.test(text);
  return {
    qualification:incomplete || qualification.test(readable),
    business:incomplete || business.test(readable),
  };
}
function reviewScope(signals, rows, missing) {
  const state = (key, matches) => rows.some(matches) ? 'active'
    : signals[key] || missing.some(matches) ? 'review' : 'skipped';
  return {
    qualification:state('qualification', row => row.kind === 'qualification' || (row.kind === 'mandatory' && qualification.test(clean(row.quote || '')))),
    business:state('business', row => row.scope === 'business' || business.test(clean(row.quote || row.requirement || ''))),
  };
}
module.exports = { tenderSignals, reviewScope, isAbsentScope };
