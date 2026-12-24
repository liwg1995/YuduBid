const assert = require('node:assert/strict');
const { __test__:{runRejectionItemCheck} } = require('../electron/services/rejectionCheckTask.cjs');
const { focusedEvidence } = require('../electron/services/rejectionFocusedEvidence.cjs');
const { starFinding, requirementRisk } = require('../src/shared/utils/rejectionRisk.mjs');
const { readableEvidence, indexResponseSections } = require('../src/shared/utils/rejectionSections.mjs');
const { __test__:{rejectionSheets} } = require('../electron/services/checkResultExportService.cjs');

const feature = '支持按处理器使用率动态伸缩';
const metric = '集群切换时间不大于10秒';
const tender = ['## 功能要求','1）★'+feature+'；','## 性能要求','1）★'+metric+'；'].join('\n');
const table = [
  '|招标要求|实际响应|符合性|偏离情况|对应章节页码|',
  '|---|---|---|---|---|',
  '|'+feature+'|'+feature+'|满足要求|无偏离|3.1节|',
  '|'+metric+'|'+metric+'|满足要求|正偏离|3.2节|',
].join('\n');
const bid = ['4.1 功能要求实现 10','4.2 性能要求实现 15','# 偏离表',table,
  '## 功能要求实现','### 功能要求分析','。','### 实现方案','## 性能要求实现','### 响应','待补充',
  '## 可靠性','检查服务是否就绪，启动后方可建立连接。','## 试验记录','验证节点状态和网络切换情况。'].join('\n');
const req = {id:'metric',kind:'mandatory',quote:'1）★'+metric+'；',source:'招标原文第4行 · ★ 条款 · 性能要求'};
const trace = text => focusedEvidence([req],tender,text).get(req.id);
const mock = {collectJsonResponse(){ throw Error('空模板与复述可在本地定位'); }};
(async()=>{
  const logs=[];
  const result=await runRejectionItemCheck(mock,{mode:'special',tenderContent:tender,bidContent:bid,invalidBidAndRejectionItems:'原文未提及'},m=>logs.push(m));
  assert.deepEqual(result.complianceMatrix.map(r=>r.status),['missing','missing']);
  assert.equal(result.findings.length,2);
  assert(logs.some(m=>m.includes('章节正文缺项 2 项')));
  for(const [index,row] of result.complianceMatrix.entries()) {
    assert(requirementRisk(row).rejectionRisk);
    assert(starFinding(row));
    assert.match(row.evidence,index ? /4.2 性能要求实现/ : /4.1 功能要求实现/);
    assert(!/可靠性|试验记录/.test(row.evidence));
  }
  const sheets=rejectionSheets({checkOptions:{mode:'special'},rejectionCheckResult:{...result,status:'success'}});
  assert.equal(sheets.find(s=>s.name==='废标与重点条款异常').rows.length,3);
  assert.equal(trace(bid.replace('待补充','![实测截图](test.png)')).decision.status,'unclear');
  assert.equal(trace(bid+'\n## 3.2 切换实测\n实际集群切换时间为8秒。').decision.status,'unclear');
  const cross = trace(bid+'\n## 运行保障\n本系统集群切换时间为8秒。');
  assert.equal(cross.decision.status,'unclear');
  assert.match(cross.records.at(-1).quotes[0],/8秒/);
  assert.equal(trace(bid.replace('3.2节','见试验记录')).decision.status,'unclear');
  assert.equal(trace(bid.replace('待补充','实际集群切换时间为8秒。')).sectionGap,undefined);
  assert.equal(trace(bid.replace('|'+metric+'|满足要求','|集群切换时间为8秒|满足要求')).sectionGap,undefined);
  assert.equal(trace(bid.replace('## 性能要求实现','## 其他章节')).sectionGap,undefined);
  assert.equal(trace(bid+'\n## 性能要求实现\n本平台切换时间为8秒。').sectionGap,undefined);
  assert.equal(trace(bid.replace('## 性能要求实现','## 性能要求实现\n### 指标应答\n切换时间为8秒。')).sectionGap,undefined);
  assert.equal(indexResponseSections(tender,bid)('招标原文第2行').line,8);
  assert.equal(readableEvidence('<td>实际切换时间为8秒</td>').includes('<td>'),false);
  console.log('通过：章节缺项、响应表照抄、跨章引用、非空子章节、重名章节、图片、实际应答及 Excel 风险。');
})().catch(e=>{console.error(e);process.exitCode=1;});
