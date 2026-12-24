const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');

const { splitTechnicalTender, numberedCatalog } = require('../electron/services/rejectionTechnicalRequirements.cjs');
const header = '|序号|重要性|指标项|指标要求|证明材料要求|\n|---|---|---|---|---|';
const rows = Array.from({length:120}, (_,i) =>
  `|${i + 1}|${i % 3 ? '△' : '★'}|功能${i}|提供第${i}项功能，支持自动切换和连续运行。|否|`);
const scoring = '技术评分：每份性能报告得2分。';
const prose = '技术要求：恢复时间不超过5分钟。';
const input = {
  mode:'technical', invalidBidAndRejectionItems:'上一轮的废标摘要',
  tenderContent: ['# 核心交换机',header,...rows,'',prose,scoring].join('\n'),
  bidContent: '投标方案与应答。\n'.repeat(9200)+'满足所有功能、恢复时间和报告要求。',
};

async function measure() {
  const calls = { catalog:0, evidence:0, verdict:0, inputChars:0 };
  const visited = new Map();
  function verdict(item, records) {
    const record = records[0];
    const evidence = record.code || record.quotes[0];
    const payload = item.kind === 'scoring'
      ? { scoringMatrix:[{scoringItem:'性能报告',scoringRule:item.quote,response:'需核验报告',evidence,status:'unclear'}] }
      : { complianceMatrix:[{requirement:item.quote,response:'满足要求',evidence,status:'met'}] };
    return { requirementId:item.id,...payload };
  }
  const service = { async collectJsonResponse({logTitle,messages}) {
    const prompt = messages[0].content;
    calls.inputChars += prompt.length;
    assert(!prompt.includes(input.invalidBidAndRejectionItems));
    if (logTitle === '建立招标要求清单') {
      calls.catalog++;
      assert(rows.every(row=>!prompt.includes(row)));
      assert(prompt.includes(scoring) && prompt.includes(prose));
      return { requirements: [...rows,prose,scoring].filter(quote=>prompt.includes(quote)).map(quote=>({
        kind:quote===scoring?'scoring':'mandatory', scope:'technical', quote, maxScore:quote===scoring?2:undefined,
      })) };
    }
    if (logTitle === '同类要求合并定稿') {
      calls.verdict++;
      const items = JSON.parse(prompt.split('【逐项材料】')[1]);
      return { verdicts:items.map(item=>verdict(item,item.records)) };
    }
    const req = JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if (logTitle === '检索投标全文证据') {
      calls.evidence++;
      const part = Number(prompt.match(/【投标原文段(\d+)】/)[1]);
      for (const row of req) {
        if (!visited.has(row.quote)) visited.set(row.quote, new Set());
        visited.get(row.quote).add(part);
      }
      return prompt.includes('满足所有功能、恢复时间和报告要求。')
        ? {evidence:req.map(row=>({id:row.id,quotes:['满足所有功能、恢复时间和报告要求。']}))}
        : {emptyIds:req.map(row=>row.id)};
    }
    calls.verdict++;
    return verdict(req, JSON.parse(prompt.split('【全文证据】')[1]));
  }};
  const result = await runRejectionItemCheck(service,input,()=>{});
  assert.equal(result.complianceMatrix.length,121);
  assert.equal(result.scoringMatrix[0].maxScore,2);
  assert.equal(visited.size,122);
  for (const parts of visited.values()) assert.deepEqual([...parts].sort(),[1,2,3,4]);
  // 同一条笼统承诺不能同时证明所有功能与数值，即使模型坚持判定满足。
  assert(result.complianceMatrix.every(row=>row.status==='unclear' && row.response.includes('笼统')));
  assert.equal(result.scoringMatrix[0].status,'unclear');
  assert(calls.catalog === 1 && calls.evidence <= 16 && calls.verdict <= 24 && calls.inputChars < 500000);
  console.log(JSON.stringify({...calls,total:calls.catalog+calls.evidence+calls.verdict,covered:visited.size*4}));
}
async function verifyIndividualResponse() {
  const quote = '必须支持所有节点的自动切换功能。';
  for (const [answer,expected] of [
    ['满足所有节点的自动切换功能。','met'],
    ['满足所有要求，无偏离。','unclear'],
    ['我方完全响应招标文件的各项要求。','unclear'],
  ]) {
    const service = { async collectJsonResponse({logTitle,messages}) {
      if (logTitle==='建立招标要求清单') return {requirements:[{kind:'mandatory',scope:'technical',quote}]};
      if (logTitle==='检索投标全文证据') {
        const [item] = JSON.parse(messages[0].content.split('【要求】')[1].split('\n【投标原文')[0]);
        return {evidence:[{id:item.id,quotes:[answer]}]};
      }
      const item = JSON.parse(messages[0].content.split('【要求】')[1].split('\n【全文证据】')[0]);
      return {requirementId:item.id,complianceMatrix:[{requirement:quote,response:'满足要求',evidence:answer,status:'met'}]};
    }};
    const result=await runRejectionItemCheck(service,{mode:'technical',tenderContent:quote,bidContent:answer},()=>{});
    assert.equal(result.complianceMatrix[0].status,expected,answer);
  }
}

async function verify() {
  await verifyIndividualResponse();
  const fragment = '|2|★|性能|连续工作不得低于|否|';
  const commitment = '|3|★|承诺|须按模板提供承诺函。|是|';
  const table = [header,rows[0],fragment,'','采购需求','第 5 页','||||24小时。||',commitment].join('\r\n');
  const parsed = splitTechnicalTender(table);
  assert.deepEqual(parsed.rows.map(r=>r.quote), [rows[0]]);
  assert(parsed.remaining.includes(fragment) && parsed.remaining.includes(commitment) && parsed.remaining.includes('24小时'));
  assert.equal(splitTechnicalTender([header, ...rows].join('\n')).remaining, '');
  assert.equal(splitTechnicalTender(table.replace('证明材料要求','投标响应情况')).rows.length,0);
  const identical = ['1、核心交换机',header,rows[0],'2、接入交换机',header,rows[0]].join('\n');
  const long = '背景信息不作为评分标准。\n'.repeat(660);
  const star = '★ 必须支持双机热备。';
  const tender = star + '\n' + long;
  const refs = numberedCatalog(tender);
  assert.equal(refs.restore({kind:'mandatory',lines:[1,2]}).quote,star+'\n背景信息不作为评分标准。');
  for(const lines of [1,'L1','[L1]',['1'],['L1','L1'],'[L1]-[L1]']) assert.equal(refs.restore({kind:'mandatory',lines}).quote,star);
  for(const lines of [[0],[4,3],[1,9999],[1,2,3],[],[1.2],'[-1','1,2','L1?','L1-L3-L4']) assert(!refs.restore({kind:'mandatory',lines}));
  for (const scenario of ['indexed','invalid','AI_EMPTY_OUTPUT','JSON_OUTPUT_TRUNCATED','JSON_STRUCTURE_INVALID','badArray','identical','table']) {
    let count = 0;
    const service = { async collectJsonResponse({logTitle,messages,retry_empty_output,split_on_invalid_json}) {
      const prompt = messages[0].content;
      if(logTitle==='建立招标要求清单') {
        count++;
        if (scenario==='identical') return {requirements:[]};
        if (count===1) {
          assert.equal(retry_empty_output,false);
          assert.equal(split_on_invalid_json,true);
          if (scenario==='badArray') return {requirements:{}};
          assert(prompt.includes('[L1]'+star));
          if (scenario==='indexed' || scenario==='invalid') return {requirements:[{kind:'mandatory',lines:[scenario==='indexed'?1:99999]}]};
          throw Object.assign(new Error(scenario),{code:scenario});
        }
        assert(!prompt.includes('[L1]'+star));
        if(scenario!=='invalid') assert(prompt.length<tender.length);
        return {requirements:prompt.includes(star)?[{kind:'mandatory',scope:'technical',quote:star}]:[]};
      }
      assert.equal(logTitle,'检索投标全文证据');
      const batch=JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
      return {emptyIds:batch.map(row=>row.id)};
    }};
    const tenderContent = scenario==='identical'?identical:scenario==='table'?header+'\n'+rows[0]:tender;
    const result=await runRejectionItemCheck(service,{...input,tenderContent,bidContent:'没有相关应答。'},()=>{});
    assert.equal(count,({table:0,identical:1,invalid:2,indexed:1})[scenario]??3);
    assert.equal(result.findings.length,scenario==='identical'?2:1);
    assert(result.complianceMatrix.every(item=>item.status==='missing'));
    if(scenario==='identical') assert.deepEqual(result.complianceMatrix.map(r=>r.requirementSource.split(' · ')[1]),['1、核心交换机','2、接入交换机']);
    else assert.equal(result.complianceMatrix[0].requirement,scenario==='table'?rows[0]:star);
  }
  for (const scenario of ['repair','foreign','duplicate','empty','abort']) {
    const second = '★ 每日异地备份。';
    let recovered = 0;
    const service = { async collectJsonResponse({logTitle,messages}) {
      if(logTitle==='建立招标要求清单') {
        return {requirements:[{kind:'mandatory',lines:['L1']},{kind:'mandatory',title:'备份',lines:[99999]}]};
      }
      if(logTitle==='修正技术要求引用') {
        const failed = JSON.parse(messages[0].content.split('【待修正项】')[1].split('\n【带行号招标原文】')[0]);
        assert.deepEqual(failed.map(x=>x.repairId),['F2']);
        recovered++;
        if(scenario==='abort') throw Object.assign(new Error('停止'),{name:'AbortError'});
        if(scenario==='empty') throw Object.assign(new Error('空正文'),{code:'AI_EMPTY_OUTPUT'});
        const row={kind:'mandatory',repairId:scenario==='foreign'?'F1':'F2',lines:[2]};
        return {requirements:scenario==='duplicate'?[row,row]:[row]};
      }
      assert.equal(logTitle,'检索投标全文证据');
      const batch=JSON.parse(messages[0].content.split('【要求】')[1].split('\n【投标原文')[0]);
      assert.deepEqual(batch.map(r=>r.quote),scenario==='repair'?[star,second]:[star]);
      return {emptyIds:batch.map(row=>row.id)};
    }};
    const work=runRejectionItemCheck(service,{...input,tenderContent:[star,second,long].join('\n'),bidContent:'正文内容。'},()=>{});
    if(scenario==='abort') { await assert.rejects(work,/停止/); continue; }
    const result=await work;
    assert.equal(recovered,1);
    assert.equal(result.complianceMatrix.length,2);
    assert.equal(result.complianceMatrix.filter(x=>x.status==='unclear').length,scenario==='repair'?0:1);
    assert.equal(result.findings.length,scenario==='repair'?2:1);
  }
  await measure();
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
