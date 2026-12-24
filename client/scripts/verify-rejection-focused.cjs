const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');
const { focusedEvidence, compareQuantity, guardEvidencePhase } = require('../electron/services/rejectionFocusedEvidence.cjs');
const { starLimitGap } = require('../electron/services/rejectionEvidence.cjs');
const { planCompleteness } = require('../src/shared/utils/planCompleteness.mjs');
const { normalizeReviewOptions } = require('../src/shared/utils/rejectionModes.mjs');

const header = '|招标要求|实际响应|偏离情况|\n|---|---|---|\n';
const q = '集群虚IP切换时间不大于10秒';
const ok = '集群虚IP切换时间为9秒';
const fail = '集群虚IP切换时间为12秒';
const req = { id:'A', kind:'mandatory', quote:'★' + q };
for (const restriction of [false,true]) {
  const result = { status:'met', response:'已核对' };
  guardEvidencePhase(result,req,'',{noteReview:true, caution:true, bodyCaution:true, restriction});
  assert.equal(result.status,'unclear');
  assert.match(result.response,restriction ? /应答行存在限制/ : /相关正文含限制/);
}
const match = (answer, note, body = '', tender = req.quote) =>
  focusedEvidence([req], tender, header + `|${q}|${answer}|${note}|\n${body}`).get(req.id);
// 同一阈值在逐项比对与星标兜底中必须给出一致判断，含严格边界、换算和 Markdown 加粗。
for (const [operators, accepts] of [
  [['大于','>'], value => value > 10],
  [['小于','<'], value => value < 10],
  [['不低于','≥','>=','＞＝'], value => value >= 10],
  [['不高于','≤','<=','＜＝'], value => value <= 10],
]) {
  for (const op of operators) for (const metric of ['响应时间','恢复时间','切换时间']) {
    for (const value of [9.99,10,10.01]) for (const bold of ['','**']) {
      const standard = '★'+bold+metric+op+'10秒'+bold+'。';
      const answer = metric+'='+value+'秒。';
      assert.equal(compareQuantity(standard,answer),accepts(value),standard+answer);
      assert.equal(compareQuantity(standard,metric+'为'+value*1000+'毫秒。'),accepts(value),standard+answer);
      assert.equal(!starLimitGap(standard,[{quotes:[answer]}]),accepts(value),standard+answer);
    }
  }
}
assert.equal(compareQuantity('吞吐量不低于100Gbps','吞吐量2*10Gbps'),undefined);
assert.equal(compareQuantity('吞吐量不低于2 * 10Gbps','吞吐量40Gbps'),undefined);
assert.equal(compareQuantity('**吞吐量≥30Mbps**','**吞吐量30Mbps**'),true);
assert.equal(compareQuantity('吞吐量大于30Mbps', '吞吐量30Mbps'), false);
assert.equal(compareQuantity('吞吐量≥30Mbps', '吞吐量30Mbps'), true);
assert.equal(compareQuantity('吞吐量≥30Mbps', '吞吐量31Gbps'), undefined);
assert.equal(compareQuantity('吞吐量≥30Mbps', '吞吐量31MBps'), undefined);
assert.equal(compareQuantity('容量≥50GB', '磁盘容量51GB'), undefined);
assert.equal(compareQuantity('容量≥50GB', '容量≤51GB'), undefined);
for (const body of ['集群虚IP切换时间为12秒，存在性能瓶颈。','集群虚IP切换时间实测为12秒。','集群虚IP切换时间为12000毫秒。'])
  assert.equal(match(ok,'无偏离',body).decision.status,'unclear',body);
assert.equal(match(ok,'无偏离','集群虚IP切换时间为9000毫秒，备份耗时12秒。').decision.status,'met');
assert.equal(match(q,'无偏离').decision.status, 'met');
assert.equal(match(q,''), undefined);
assert.equal(match('','无偏离'), undefined);
assert.equal(match(ok,'负偏离').decision.status, 'unclear');
assert.equal(match(fail,'负偏离').decision.status, 'partial');
assert.equal(match(ok,'待确认').decision.status, 'unclear');
assert.equal(match(ok,'无偏离','实际虚IP切换时间为12秒。').decision.status, 'unclear');
assert.equal(match(ok,'无偏离','','投标时须提交检测报告。'), undefined);
assert.equal(match(ok,'无偏离','','验收和交付时须提交检测报告。').decision.status, 'met');
assert.equal(match(ok,'无偏离',`|${q}|${fail}|负偏离|`), undefined);
assert.equal(focusedEvidence([req,{...req,id:'B'}],q,header + `|${q}|${ok}|无偏离|`).size,0);
const judgement = {status:'partial', response:'未提供检测报告'};
guardEvidencePhase(judgement,req,'投标文件中须提供检测报告。');
assert.equal(judgement.status,'partial');
const state = { checkOptions:normalizeReviewOptions(), tenderDocument:{content:
  '## 功能要求\n应支持弹性伸缩。\n## 性能要求\n至少支持50个用户。\n## 接口要求\n无。\n## 进度要求\n按期验收交付。'},
  bidDocument:{content: header + '|进度要求|响应进度要求|无偏离|\n## 功能要求实现\n### 具体实现\n。\n## 性能要求实现\n部署两套相互独立的调度实例，根据用户数量配置服务资源并进行动态扩容，支持100个用户。\n'} };
assert.equal(planCompleteness(state.tenderDocument.content,'## 功能要求实现\n本章节内容将在后续阶段进行详细说明，目前方案正在编写当中，暂未完成。')[0].status,'thin');
const topics = planCompleteness(state.tenderDocument.content,state.bidDocument.content);
assert.deepEqual(topics.map(t=>t.status), ['thin','located','missing']);
assert.equal(planCompleteness('技术方案应包含：部署方案、培训计划。','目录\n1.1 部署方案 12\n2.1 培训计划 13').filter(t=>t.status==='missing').length,2);
assert.equal(state.checkOptions.completenessCheck,false);
const before = rejectionSheets(state);
assert(!before.some(sheet=>sheet.name==='方案完整性'));
state.checkOptions.completenessCheck = true;
const after = rejectionSheets(state);
assert.equal(after.find(sheet=>sheet.name==='方案完整性').rows.length,4);
assert.deepEqual(after.find(sheet=>sheet.name==='废标项'),before.find(sheet=>sheet.name==='废标项'));

(async()=>{
  const calls = [];
  const service = { async collectJsonResponse({messages,logTitle}) {
    const prompt = messages[0].content;
    calls.push(logTitle);
    assert.equal(logTitle,'同类要求合并定稿');
    assert(!prompt.includes('冗余正文'));
    assert(prompt.includes('验收交付材料'));
    const items = JSON.parse(prompt.split('【逐项材料】')[1]);
    assert.equal(items.length,2);
    return { verdicts:items.map((r,i)=>({requirementId:r.id,ref:r.ref,status:'partial',
      response:i?'未提供实际测试结果':'未提供实施细节', evidence:r.records[0].code})) };
  }};
  const input = {mode:'special', invalidBidAndRejectionItems:'原文未提及',tenderContent:
    `1）★${q}；\n2）★支持服务编排功能；\n3）★支持集群故障接管功能；\n# 验收和交付\n交付时提供测试报告。`,
    bidContent:`<table><tr><th>招标要求</th><th>实际响应</th><th>偏离情况</th></tr>
<tr><td>1）${q}；2）支持服务编排功能；3）支持集群故障接管功能；</td><td>1）${ok}；2）支持服务编排功能；3）支持集群故障接管功能；</td><td>无偏离</td></tr></table>\n` + '冗余正文。\n'.repeat(18000)};
  const result = await runRejectionItemCheck(service,input,()=>{});
  assert.deepEqual(calls,['同类要求合并定稿']);
  assert.deepEqual(result.complianceMatrix.map(row=>row.status),['met','unclear','unclear']);
  assert.equal(result.findings.length,0);
  for (const mode of ['special','technical']) {
    const tenderContent = mode === 'special' ? req.quote :
      `|序号|重要性|指标项|指标要求|证明材料要求|\n|---|---|---|---|---|\n|1|★|切换|${q}|否|`;
    const below = await runRejectionItemCheck(service,{...input,mode,tenderContent,bidContent:header+`|${q}|${fail}|负偏离|`},()=>{});
    assert.equal(below.complianceMatrix[0].status,'partial');
    const single = await runRejectionItemCheck(service,{...input,mode,tenderContent,bidContent:header+`|${q}|${fail}|负偏离|`,
      recheckId:below.complianceMatrix[0].id},()=>{});
    assert.deepEqual(single.complianceMatrix,below.complianceMatrix);
    await assert.rejects(runRejectionItemCheck(service,{...input,mode,tenderContent,recheckId:'unknown'},()=>{}),/条款已变化/);
    assert.equal(below.findings[0].severity,'high');
    assert.match(below.complianceMatrix[0].evidence,/12秒/);
  }
  assert.equal(calls.length,1);
  console.log('通过：实际响应和分项编号、冲突与证明材料、数值上下限、专项和技术检查、局部合并定稿、独立完整性报告。');
})().catch(error=>{console.error(error);process.exitCode=1;});
