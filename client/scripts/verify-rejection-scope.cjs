const assert = require('node:assert/strict');
const { focusedEvidence, guardEvidencePhase } = require('../electron/services/rejectionFocusedEvidence.cjs');
const { matchesEvidence } = require('../electron/services/rejectionEvidence.cjs');
const metric = '交换容量不低于400Gbps';
const answer = '交换容量为480Gbps';
const header = '|设备名称|型号|招标要求|实际响应|偏离情况|备注|\n|---|---|---|---|---|---|\n';
const row = (name, model = '', memo = '', value = answer) =>
  '|' + [name,model,metric,value,'无偏离',memo].join('|') + '|';
const req = (name, id = 'A') => ({ id, kind:'mandatory', quote:'★' + metric + '。', source:'招标原文第2行 · ★ 条款 · ' + name });
const target = req('核心交换机');
function lookup(bid, item = target) {
  return focusedEvidence([item], item.quote, bid).get(item.id);
}
const wrong = row('接入交换机');
assert.equal(lookup(header + wrong).decision.status,'unclear');
assert.equal(lookup(header + row('非核心交换机')).decision.status,'unclear');
assert.equal(lookup(header + row('接入交换机','','未提供核心交换机参数。')).decision.status,'missing');
for (const memo of ['未提供核心交换机参数，补遗中已提供。','未提供核心交换机截图。','并非未提供核心交换机参数。','未提供核心交换机参数时请参考附件。']) {
  assert.equal(lookup(header + row('接入交换机','',memo)).decision.status,'unclear');
}
assert.equal(lookup('# 接入交换机\n' + header + row('核心交换机')).decision.status,'unclear');
assert.equal(lookup('# 核心交换机\n## 技术参数\n' + header + row('')).decision.status,'met');
const pair = [target,req('接入交换机','B')];
const table = header + row('接入交换机','','','交换容量为200Gbps') + '\n' + row('核心交换机');
const selected = focusedEvidence(pair, pair.map(x=>x.quote).join('\n'), table);
assert.equal(selected.get('A').decision.status,'met');
assert.equal(selected.get('B').decision.status,'partial');
assert.equal(lookup(table + '\n' + row('核心交换机')),undefined);
const withModel = { ...target, offset:0, quote:'|核心交换机|S57|'+metric+'|', source:'设备名称 / 型号 / 指标要求' };
assert.equal(lookup(header + row('核心交换机','S57'),withModel).decision.status,'met');
for (const model of ['S5700','S57-Pro','XS57','']) {
  assert.equal(lookup(header + row('核心交换机',model),withModel).decision.status,'unclear');
}
const html = '<table>' + [header.split('\n')[0],row('核心交换机','S57','仅在空载时为480Gbps，生产负载下为380Gbps。')].map(line =>
  '<tr><td>' + line.slice(1,-1).split('|').join('</td><td>') + '</td></tr>').join('') + '</table>';
assert.equal(lookup(html,withModel).decision.status,'partial');
for (const [question,actual,memo] of [
  ['历史数据保留期不少于180天','历史数据保留期为180天','180天需另购扩容包，本次报价仅含90天。'],
  ['驻场保障期不少于3年','驻场保障期为3年','第三年为可选续费服务，本次交付只含两年。'],
]) {
  const entry = lookup(header + row('运维服务','',memo,actual).replace(metric,question),{...req('运维服务'),quote:'★'+question});
  assert.equal(entry.decision.status,'partial');
  assert(entry.records[0].quotes.some(q=>q.includes(memo)));
}
for (const memo of ['需另购授权。','仅测试环境可用','本次交付仅含2台','本次交付仅含200Gbps，本次配置提供480Gbps']) {
  const entry = lookup(header + row('核心交换机','',memo));
  assert.equal(entry.decision,undefined);
  const verdict = {status:'met'};
  guardEvidencePhase(verdict,target,'',entry);
  assert.equal(verdict.status,'unclear');
}
const quote = '我方承诺集群虚IP切换耗时为19000毫秒。';
const record = {location:'正文第10303行 · # 文件：技术响应.md',quotes:[quote]};
for (const text of [quote,'正文第10303行：'+quote,record.location+'；'+quote,record.location+': “'+quote+'”',
  '文件：技术响应.md：19000 毫秒','技术响应.md：'+quote]) assert(matchesEvidence(record,text,true),text);
for (const text of ['正文第10304行：'+quote,'文件：其他.md：'+quote,'凭空添加：'+quote,'9000毫秒','19000','19000秒',
  '我方承诺集群虚IP切换耗时为9000毫秒。','正文第10303行：']) assert(!matchesEvidence(record,text,true),text);
assert(!matchesEvidence(record,'9000毫秒'));
assert(!matchesEvidence(record,'切换耗时为190'));
console.log('通过设备归属、同名指标、型号边界、HTML 与 Markdown 整行备注、实际交付、生产工况及引文校验。');
