const assert = require('node:assert/strict');
const { __test__:{ runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__:{ rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');
const { evidenceBatches } = require('../electron/services/rejectionRequirementReview.cjs');

const technical = {kind:'mandatory',quote:'★系统支持集群容错。'};
const license = {kind:'qualification',quote:'须提供有效营业执照。'};
const warranty = {kind:'mandatory',quote:'免费质保期3年，期满后额外提供10年售后服务。'};
async function run(rows, extra='', bidContent='项目总体技术方案。', tenderContent) {
  const logs=[], calls=[], visits=new Map(), checkpoints=[];
  const input={mode:'full',tenderContent:tenderContent ?? ['## 功能要求',...rows.map(r=>r.quote),extra].join('\n'),bidContent,
    customCheckItems:'请核对集群容错',invalidBidAndRejectionItems:'# 原文中明确提到的\n原文未提及\n# 此类标书还可能涉及的\n推测需交三份审计报表'};
  const result=await runRejectionItemCheck({async collectJsonResponse({messages,logTitle}) {
    const prompt=messages[0].content;
    calls.push(logTitle);
    if (logTitle==='建立招标要求清单') {
      assert(prompt.includes('请核对集群容错') && !prompt.includes('推测需交'));
      return {requirements:rows};
    }
    if (logTitle==='检索投标全文证据') {
      const batch=JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文段')[0]);
      for(const item of batch) visits.set(item.quote,(visits.get(item.quote)||0)+1);
      return {emptyIds:batch.map(item=>item.id)};
    }
    if (logTitle==='缺项复核与评分定稿') {
      const req=JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
      assert(visits.has(req.quote));
      const key=req.kind==='qualification'?'qualificationChecks':'complianceMatrix';
      return {requirementId:req.id,[key]:[{requirement:req.quote,status:'missing',response:'缺项',evidence:'无'}]};
    }
    assert.fail('意外请求 '+logTitle);
  }},input,s=>logs.push(s),cp=>checkpoints.push(cp));
  assert.equal(calls.filter(c=>c==='建立招标要求清单').length,1);
  assert.deepEqual(checkpoints[0].reviewScope,result.reviewScope);
  return {result,visits,calls,logs};
}
(async()=>{
  const empty = await run([technical,{kind:'qualification',quote:'资格要求：无。'},{kind:'mandatory',scope:'business',quote:'无商务要求。'}]);
  assert.deepEqual(empty.result.reviewScope,{qualification:'skipped',business:'skipped'});
  assert.deepEqual([...empty.visits.keys()],[technical.quote]);
  assert.equal(empty.result.qualificationChecks.length,0);
  assert.equal(empty.result.findings.length,1);
  const sheets=rejectionSheets({checkOptions:{mode:'full'},rejectionCheckResult:{...empty.result,status:'success'}});
  assert(!sheets.some(s=>s.name==='资格条件'));
  assert(sheets[0].rows.some(row=>String(row[1]).includes('未发现资格要求，已跳过')));
  const missed = '★集群虚拟IP切换时间不大于10秒。';
  const partial = await run([technical], '## 性能要求\n' + missed);
  assert.equal(partial.visits.get(missed), 1, '全面检查的模型清单漏掉整条星标时，仍须核验');
  assert.equal(partial.result.findings.length, 2);
  const noMarker = await run([{kind:'mandatory',quote:missed.slice(1)}], '', undefined, '## 性能要求\n9）' + missed);
  assert.equal(noMarker.visits.size,1);
  assert.equal(noMarker.result.findings.length,1,'模型引文省略星号仍保留原文风险');
  const duplicate = await run([technical], '', undefined, '## 核心交换机\n' + technical.quote + '\n## 接入交换机\n' + technical.quote);
  assert.equal(duplicate.visits.get(technical.quote),2,'不同设备下的同名星标不能吞并');
  assert.equal(duplicate.result.findings.length,2);
  const product = '★支持2*10Gbps端口。';
  const aggregate = '★支持210Gbps端口。';
  const speeds = await run([{kind:'mandatory',quote:aggregate}], product);
  assert.equal(speeds.visits.get(product),1,'乘号不能被当作排版符删除');
  assert.equal(speeds.visits.get(aggregate),1);
  const split=await run([technical],'## 资格要求\n无。\n## 商务要求\n不适用');
  assert.deepEqual(split.result.reviewScope,empty.result.reviewScope);
  const image=await run([technical],'![扫描页](附件.png)');
  assert.deepEqual(image.result.reviewScope,{qualification:'review',business:'review'});
  const mixed=await run([technical,warranty]);
  assert.deepEqual(mixed.result.reviewScope,{qualification:'skipped',business:'active'});
  assert.equal(mixed.visits.get(warranty.quote),1);
  const qualified=await run([technical,license]);
  assert.deepEqual(qualified.result.reviewScope,{qualification:'active',business:'skipped'});
  assert.equal(qualified.visits.get(license.quote),1);
  const clues=await run([technical],'|补遗|必须提供营业执照|\n详见附件');
  assert.equal(clues.result.reviewScope.qualification,'review');
  assert.equal(clues.result.qualificationChecks[0].status,'manual');
  const both=await run([technical,license,{kind:'mandatory',scope:'business',quote:'乙方承担全部运输费用。'}]);
  assert.deepEqual(both.result.reviewScope,{qualification:'active',business:'active'});
  const rows=Array.from({length:43},(_,i)=>({kind:'mandatory',quote:'★系统支持集群主机'+(i+1)+'的监控告警和资源调度。'}));
  const large=await run(rows,'',Array.from({length:13},(_,i)=>'# 文档部分'+i+'\n'+('这是第'+i+'部分的运行说明。\n').repeat(1800)).join('\n'));
  const segments=Number(large.logs.find(s=>s.includes('全文证据检索：')).match(/全部 (\d+) 段/)[1]);
  assert(segments>=8);
  assert.equal(large.visits.size,43);
  assert([...large.visits.values()].every(n=>n===segments),'逐条覆盖全文所有分段');
  assert.equal(large.calls.filter(c=>c==='检索投标全文证据').length,segments);
  assert.equal(evidenceBatches(rows).length,3);
  console.log('通过：资格/商务独立跳过、分散履约条款、附件、清单合并、检查点字段、Excel。43 条 × '+segments+' 段，检索请求 '+3*segments+' → '+segments+'。');
})().catch(e=>{console.error(e);process.exitCode=1});
