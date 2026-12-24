const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createReviewCache, mapLimited } = require('../electron/services/rejectionReviewPerformance.cjs');
const { __test__: { runRejectionItemCheck }, runRejectionCheckTask } = require('../electron/services/rejectionCheckTask.cjs');
const count = 18;
const requirements = Array.from({ length: count }, (_, i) => ({ kind: 'mandatory', title: '事项'+i, requirement: `响应事项${i}：必须提交材料${i}。`, quote: `响应事项${i}：必须提交材料${i}。` }));
const tenderContent = requirements.map(row=>row.quote).join('\n');
const bidContent = '普通背景内容。\n'.repeat(12000) + '\n' + Array.from({length:count},(_,i)=>`材料${i}的完整正文。`).join('\n');
function mock(failAt = 0) {
 const calls = { catalog:0, evidence:0, verdict:0, verdictItems:0 }, visits = new Map();
 let chars=0, active=0, peak=0, total=0, settled=0;
 return {
  calls, visits, metrics:()=>({chars,active,peak,total,settled}),
  collectJsonResponse: async ({messages,logTitle}) => {
   active++;peak=Math.max(peak,active);total++;
   const ordinal=total;
   try {
    await delay(8 + ordinal%3);
    if (failAt && ordinal===failAt) {const error=new Error('network unavailable');error.code='ECONNRESET';throw error;}
    const prompt=messages[0].content;chars+=prompt.length;
    if(logTitle==='建立招标要求清单'){calls.catalog++;return {requirements};}
    function verdict(item, records) {
     calls.verdictItems++;
     assert(visits.get(item.quote)?.size===5 || failAt===-1,'定稿前已覆盖全部五段');
     const i=requirements.findIndex(r=>r.quote===item.quote);
     assert(records.some(record=>record.quotes.includes(`材料${i}的完整正文。`)),'准确关联对应证据');
     return {requirementId:item.id,complianceMatrix:[{requirement:item.quote,status:'met',response:'完整材料',evidence:records[0].quotes[0]}]};
    }
    if(logTitle==='同类要求合并定稿'){
     calls.verdict++;
     const items=JSON.parse(prompt.split('【逐项材料】')[1]);
     assert(items.length>=2 && items.length<=4);
     return {verdicts:items.map(item=>verdict(item,item.records)).reverse()};
    }
    const req=JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if(logTitle==='检索投标全文证据'){
     calls.evidence++;
     const source=prompt.split(/【投标原文段\d+】\n/)[1],part=Number(prompt.match(/【投标原文段(\d+)】/)[1]);
     for(const item of req){const key=item.quote;const parts=visits.get(key)||new Set();parts.add(part);visits.set(key,parts);}
     const entries=req.map(item=>{const i=requirements.findIndex(row=>row.quote===item.quote),text=`材料${i}的完整正文。`;return {id:item.id,quotes:source.includes(text)?[text]:[],location:'材料附件'};});
     return {evidence:entries.filter(row=>row.quotes.length).reverse(),emptyIds:entries.filter(row=>!row.quotes.length).map(row=>row.id)};
    }
    calls.verdict++;
    const records=JSON.parse(prompt.split('【全文证据】')[1]);
    return verdict(req,records);
   } finally {active--;settled++;}
  },
 };
}
const selected=result=>result.complianceMatrix.filter(row=>row.id.startsWith('requirement_')).map(row=>({id:row.id,status:row.status,evidence:row.evidence}));
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'大标书缓存验证-'));
 try {
  const serial=mock();let start=performance.now();
  const first=await runRejectionItemCheck(serial,{mode:'full',tenderContent,bidContent},()=>{},undefined,{concurrency:1});const serialMs=performance.now()-start;
  assert.equal(serial.calls.evidence,5,'18 条短要求合并覆盖五段投标正文');
  assert.equal(serial.calls.verdict,5);
  assert.equal(serial.calls.verdictItems,count);
  assert.equal(selected(first).length,count);
  assert(selected(first).every(row=>row.status==='met'));
  assert(serial.metrics().chars<140000,'同样例上版输入 260771 字符');
  assert.equal(serial.visits.size,count);
  for(const parts of serial.visits.values()) assert.deepEqual([...parts],[1,2,3,4,5]);
  const {evidenceBatches}=require('../electron/services/rejectionRequirementReview.cjs');
  const long=[...requirements,{kind:'format',quote:'原文'.repeat(3200)},...requirements];
  const batches=evidenceBatches(long);
  assert.deepEqual(batches.flatMap(b=>b.rows),long,'长条款不截断、不错序');
  assert.equal(batches.find(b=>b.offset===18).rows.length,1);
  const parallel=mock();const cache=createReviewCache(dir,'model-A');const progress=[];
  start=performance.now();const second=await runRejectionItemCheck(parallel,{mode:'full',tenderContent,bidContent},(_message,detail)=>{if(detail)progress.push(detail.fraction);},undefined,{concurrency:3,cache});const parallelMs=performance.now()-start;
  assert.deepEqual(selected(second),selected(first),'并发不改变结果、来源和顺序');
  assert.equal(parallel.metrics().peak,3);assert.equal(parallel.metrics().active,0);
  assert.equal(parallel.calls.evidence,serial.calls.evidence,'首次检查不减少全文覆盖');
  for(let i=1;i<progress.length;i++)assert(progress[i]>=progress[i-1],'实际完成量单调递增');
  const resumed=mock(-1);const third=await runRejectionItemCheck(resumed,{mode:'full',tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});
  assert.equal(resumed.metrics().total,0,'重启缓存后完全相同材料不重复请求');assert.deepEqual(selected(third),selected(first));
  const changed=mock(-1);await runRejectionItemCheck(changed,{mode:'full',tenderContent,bidContent:bidContent+'\n新增正文。'},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});
  assert.equal(changed.calls.catalog,0,'投标修改不重提取招标清单');assert(changed.calls.evidence>0&&changed.calls.evidence<serial.calls.evidence,'仅变化正文段及邻接段重新检索');assert.equal(changed.calls.verdictItems,count,'全文改变后缺项/满足结论全部重新定稿');
  const changedTender=mock(-1);await runRejectionItemCheck(changedTender,{mode:'full',tenderContent:tenderContent+'\n补遗适用条件。',bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});assert(changedTender.calls.catalog>0&&changedTender.calls.verdictItems===count,'招标或补充依据变化后重新提取并重新定稿');
  const model=mock(-1);await runRejectionItemCheck(model,{mode:'full',tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-B')});assert(model.calls.catalog>0&&model.calls.evidence>0,'模型配置变化缓存失效');
  const interruptedDir=path.join(dir,'interrupted');const interrupted=mock(7);
  await assert.rejects(runRejectionItemCheck(interrupted,{mode:'full',tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(interruptedDir,'A')}),/network/);
  assert.equal(interrupted.metrics().active,0,'失败返回前等待在途请求结束');
  const resumedFailure=mock(-1);await runRejectionItemCheck(resumedFailure,{mode:'full',tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(interruptedDir,'A')});assert(resumedFailure.calls.catalog===0&&resumedFailure.calls.evidence<serial.calls.evidence,'中断后复用已完成步骤');
  const filesBefore=new Set(fs.readdirSync(dir));const corruptionCache=createReviewCache(dir,'model-A');corruptionCache.set('probe','corrupt',{valid:true});const corrupted=fs.readdirSync(dir).find(name=>!filesBefore.has(name));fs.writeFileSync(path.join(dir,corrupted),'{bad json','utf8');assert.equal(corruptionCache.get('probe','corrupt'),undefined,'损坏缓存视为未命中');
  let started=0;await assert.rejects(mapLimited([1,2,3,4,5],2,async value=>{started++;if(value===1)throw Error('stop');await delay(10);}),/stop/);assert.equal(started,2,'失败后不调度后续工作');
  const state={bidDocument:{fileName:'投标.md'},checkOptions:{mode:"full",rejectionCheck:true},invalidBidAndRejectionItems:{content:tenderContent}};const taskProgress=[];let task={};const live=mock(-1);live.reviewProfile=()=>({key:'live',concurrency:2});
  await runRejectionCheckTask({aiService:live,workspaceStore:{loadRejectionCheck:()=>state,readDocumentMarkdown:role=>role==='bid'?bidContent:tenderContent,createDocumentSignature:()=> 'bid',createRejectionCheckInputSignature:()=> 'input',updateRejectionCheck:partial=>Object.assign(state,partial)},updateTask:partial=>{task={...task,...partial};taskProgress.push(task.progress);return task;},payload:{}});
  assert.equal(live.metrics().peak,2,'生产任务遵循模型并发配置');assert(taskProgress.some(value=>value>5&&value<95),'检查过程中实际推进百分比');assert.equal(state.rejectionCheckResult.status,'success');
  console.log(JSON.stringify({passed:true,inputChars:serial.metrics().chars,requests:serial.metrics().total,verdictCalls:serial.calls.verdict,verdictItems:serial.calls.verdictItems,serialMs:Math.round(serialMs),parallelMs:Math.round(parallelMs),peak:parallel.metrics().peak,sameInputRequests:resumed.metrics().total,changedSegmentRequests:changed.calls.evidence,fullEvidenceRequests:serial.calls.evidence,afterInterruptionRequests:resumedFailure.metrics().total}));
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
