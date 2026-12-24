// 同一项目，四段正文中分别含有具体参数应答，部分指标跨段重复、冲突、缺失或仅有附件线索。
// 固定响应只用于验证流程、范围和请求规模，不预测真实模型耗时、费用或准确率。
const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { adjudicateGroup } = require('../electron/services/rejectionVerdict.cjs');
const { reviewMismatch } = require('../src/shared/utils/rejectionRelevance.mjs');
const header = '项目编号：PARK-2026-32\n项目名称：园区边缘监测网络工程';
const items = Array.from({length:120}, (_, i) => {
  const zone = `园区第${i+1}号监测站`;
  const limit = 100 + i;
  const metric = `${zone}每秒采样次数不得低于${limit}次。`;
  const extra = '要求支持端侧缓存和断线自动补传，采集记录应保留原始时间戳、站点编号与校验状态。';
  const quote = `|${i+1}|${i%3===0?'★':'△'}|采样能力|${metric}${extra.repeat(i%11===0?6:i%2)}|否|`;
  const status = i===0?'missing':i===3?'partial':i===6?'unclear':'met';
  const quotes = i===0?[]:[`${zone}每秒实际采样${limit+(i===3?-10:10)}次。${extra}`];
  if (i%8===1) quotes.push(`补充测试：${zone}每秒实测采样${limit+10}次。`);
  if (i===6) quotes.push(`例外：${zone}调试记录每秒仅采样30次，见附件。`);
  return {quote,quotes,status};
});
const byQuote = new Map(items.map(item=>[item.quote,item]));
const input = {
  mode:'technical', tenderContent:[header,'|序号|重要性|指标项|指标要求|证明材料要求|','|---|---|---|---|---|',...byQuote.keys()].join('\n'),
  bidContent:[header,...Array.from({length:4},(_,p)=>[
    '监测系统服务配置说明。\n'.repeat(520),
    ...items.flatMap((item,i)=>item.quotes.filter((_,j)=>(i+j)%4===p)),
    '采集数据完整性验证及传输测试。\n'.repeat(790),
  ].join('\n'))].join('\n'),
};
async function verifyBinding() {
  const jobs=items.slice(0,4).map(({quote},i)=>({
    req:{kind:'mandatory',id:`requirement_ref0000${i}`,quote,source:'测试技术指标'}, alias:`R${i+1}`, index:i+1,
    records:[{part:1,quotes:[`第${i}项的证据`]}],
  }));
  const saved=[],retried=[];
  const options={
    total:jobs.length,technical:true,bidSegments:['模拟应答'],onProgress(){},
    normalize:(key,payload)=>payload[key],
    async ask(prompt,label) {
      if (label==='同类要求合并定稿') {
        const input=JSON.parse(prompt.split('【逐项材料】')[1]);
        const verdicts=input.map(row=>({requirementId:row.id,ref:row.ref,response:'初次结论',status:'met',evidence:row.records[0].code}));
        verdicts[1].ref=verdicts[0].ref;
        verdicts[2].evidence=verdicts[0].evidence;
        verdicts.push(verdicts[3]);
        return { verdicts };
      }
      assert.equal(label,'重试单项核验定稿');
      const row=JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
      retried.push(row.id);
      return { requirementId:row.id, complianceMatrix:[{requirement:row.quote,response:'单项结论',status:'unclear',evidence:'需复核'}] };
    },
  };
  await adjudicateGroup(jobs,options,(job,row)=>saved.push(row),{singleOnly:false});
  assert.deepEqual(retried,jobs.slice(1).map(job=>job.req.id),'错引、跨项和重复编号只重取问题项');
  assert.deepEqual(saved.map(row=>row.status),['met','unclear','unclear','unclear']);
}

async function run() {
  await verifyBinding();
  assert.equal(reviewMismatch(input.tenderContent,input.bidContent),'');
  const covered = new Set();
  const counts = { catalog:0,evidence:0,verdict:0,inputChars:0,outputChars:0 };
  function verdict(item, records) {
    const expected = byQuote.get(item.quote);
    assert(expected);
    const actual = records.flatMap(record=>record.quotes);
    for (const quote of expected.quotes) assert(actual.some(text=>text.includes(quote)), '跨段证据未丢失');
    const row = {status:expected.status, response:expected.status==='met'?'实测采样满足指标':'需复核采样频率',evidence:records[0]?.code || actual[0] || '无'};
    return item.ref ? {requirementId:item.id,ref:item.ref,...row} :
      {requirementId:item.id,complianceMatrix:[{...row,requirement:item.quote}]};
  }
  function answer(prompt,logTitle) {
    if(logTitle==='建立招标要求清单') {counts.catalog++;return {requirements:[]};}
    if(logTitle==='同类要求合并定稿') {
      counts.verdict++;
      const reqs=JSON.parse(prompt.split('【逐项材料】')[1]);
      return {verdicts:reqs.map(item=>verdict(item,item.records)).reverse()};
    }
    const req=JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if(logTitle==='检索投标全文证据') {
      counts.evidence++;
      const [,part,body]=prompt.match(/【投标原文段(\d+)】([\s\S]+)/);
      const evidence=[],emptyIds=[];
      const raw=body.replace(/\n【\d+】/g,'');
      for (const item of req) {
        covered.add(item.quote+'#'+part);
        const quotes=byQuote.get(item.quote).quotes.filter(q=>raw.includes(q));
        if (quotes.length) evidence.push({id:item.id,quotes,location:'现场测试记录'});
        else emptyIds.push(item.id);
      }
      return {evidence,emptyIds};
    }
    counts.verdict++;
    return verdict(req,JSON.parse(prompt.split('【全文证据】')[1]));
  }
  const service={async collectJsonResponse({logTitle,messages}) {
    const prompt=messages[0].content;
    counts.inputChars+=prompt.length;
    const result=answer(prompt,logTitle);
    counts.outputChars+=JSON.stringify(result).length;
    return result;
  }};
  const storage=new Map();
  const cache={get:(type,key)=>structuredClone(storage.get(type+key)),set:(type,key,value)=>storage.set(type+key,structuredClone(value))};
  const result=await runRejectionItemCheck(service,input,()=>{},undefined,{cache});
  assert.equal(covered.size,480);
  assert.equal(result.complianceMatrix.length,items.length);
  for (const row of result.complianceMatrix) assert.equal(row.status,byQuote.get(row.requirement).status);
  assert.equal(result.findings.length,2);
  assert(counts.evidence <= 8 && counts.verdict <= 14 && counts.inputChars < 360000 && counts.outputChars < 33000);
  assert(items.every(item=>result.complianceMatrix.some(row=>row.requirement===item.quote)), '每条原文完整回填');
  const calls={...counts};
  const rerun=await runRejectionItemCheck(service,input,()=>{},undefined,{cache});
  assert.equal(counts.evidence,calls.evidence,'相同输入直接复用已核准的全文证据');
  assert.equal(counts.catalog,calls.catalog);
  assert.deepEqual(rerun.complianceMatrix.map(row=>row.status),result.complianceMatrix.map(row=>row.status));
  console.log(JSON.stringify({...calls,repeatVerdicts:counts.verdict-calls.verdict,requests:calls.catalog+calls.evidence+calls.verdict,covered:covered.size}));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
