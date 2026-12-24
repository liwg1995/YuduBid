const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { verifyEntries } = require('../electron/services/rejectionEvidence.cjs');
const { createReviewRequester } = require('../electron/services/rejectionReviewPerformance.cjs');

(async () => {
  const { lookupResponses } = await import('../src/features/rejection-check/responseLookup.mjs');
  const tender = '7）★支持自动伸缩；\n8）★性能损耗不高于10%；\n9）★提供质检报告。\n不签章则投标无效。\n★提供安装清单。';
  const bid = `<table><tr><th>技术要求</th><th>实际响应</th><th>偏离情况</th><th>对应章节页码</th></tr>
<tr><td>支持自动伸缩；</td><td><p>7）支持自动伸缩；</p></td><td>无偏离</td><td>3.1节</td></tr>
<tr><td>性能损耗不高于10%；</td><td>性能损耗不高于15%；</td><td>负偏离</td><td>25页</td></tr>
<tr><td>提供质检报告。</td><td></td><td>符合</td><td></td></tr></table>
| 招标要求 | 投标响应 |
| --- | --- |
| 提供安装清单。 | 我方提供安装清单。 |
不签章则投标无效。`;
  const rows = lookupResponses(tender, bid, '应有授权书');
  assert.deepEqual(rows.map(r => r.status), ['matched','review','review','mention','matched','unlocated']);
  assert.equal(rows[0].location, '3.1节');
  assert.equal(rows[0].line, 2);
  assert.equal(rows[1].deviation, '负偏离');
  assert(!rows[2].excerpt.includes('符合'));
  assert.deepEqual(lookupResponses('仅供参考', bid), []);
  const empty = verifyEntries({emptyIds:['R1']}, [{id:'R1'},{id:'R2'}], '文本', true);
  assert(!empty[0].invalid && empty[1].invalid);

  const requirements = Array.from({length:18}, (_,i) => ({kind:'mandatory',quote:`第${i}项必备。`}));
  const input = { mode: 'full', tenderContent: requirements.map(row=>row.quote).join('\n'), bidContent: '提交材料。\n'.repeat(25000) };
  let peak = 0, active = 0, retries = 0;
  const service = createReviewRequester({ async collectJsonResponse({logTitle,messages}) {
    active++; peak = Math.max(active, peak);
    try {
      await new Promise(resolve => setTimeout(resolve,5));
      const prompt = messages[0].content;
      if (logTitle === '建立招标要求清单') return {requirements};
      if (logTitle === '同类要求合并定稿') {
        const items = JSON.parse(prompt.split('【逐项材料】')[1]);
        return { verdicts: items.map(item=>({ requirementId:item.id, complianceMatrix:[{requirement:item.quote,status:'met',response:'已提交',evidence:'提交材料。'}] })) };
      }
      const req = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
      if (logTitle === '检索投标全文证据') return prompt.includes('【投标原文段1】') ? {evidence:[]} : {emptyIds:req.map(x=>x.id)};
      assert.equal(logTitle,'重取未匹配的投标证据');
      retries++;
      return {evidence:req.map(item=>({id:item.id, quotes:['提交材料。']}))};
    } finally { active--; }
  }}, undefined, 10);
  const result = await runRejectionItemCheck(service,input,()=>{},undefined,{concurrency:10});
  assert.equal(peak,6);
  assert.equal(retries,1);
  assert.equal(result.complianceMatrix.filter(row=>row.status==='met').length,18);
  console.log('通过：本地应答栏对照、空栏与数字差异、纯正文定位、六路并发、空段编号和合并重取。');
})().catch(error=>{ console.error(error); process.exitCode=1; });
