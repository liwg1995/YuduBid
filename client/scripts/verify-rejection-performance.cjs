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
 const calls = { catalog:0, evidence:0, verdict:0 }, visits = new Map();
 let active=0, peak=0, total=0, settled=0;
 return {
  calls, visits, metrics:()=>({active,peak,total,settled}),
  collectJsonResponse: async ({messages,logTitle}) => {
   active++;peak=Math.max(peak,active);total++;
   const ordinal=total;
   try {
    await delay(8 + ordinal%3);
    if (failAt && ordinal===failAt) {const error=new Error('network unavailable');error.code='ECONNRESET';throw error;}
    const prompt=messages[0].content;
    if(logTitle==='建立招标要求清单'){calls.catalog++;return {requirements};}
    const req=JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if(logTitle==='检索投标全文证据'){
     calls.evidence++;
     const source=prompt.split(/【投标原文段\d+】\n/)[1],part=Number(prompt.match(/【投标原文段(\d+)】/)[1]);
     for(const item of req){const key=item.id;const parts=visits.get(key)||new Set();parts.add(part);visits.set(key,parts);}
     return {evidence:req.map(item=>{const i=requirements.findIndex(row=>row.quote===item.quote),text=`材料${i}的完整正文。`;return {id:item.id,quotes:source.includes(text)?[text]:[],location:'材料附件'};})};
    }
    calls.verdict++;
    const records=JSON.parse(prompt.split('【全文证据】')[1]);
    assert(visits.get(req.id)?.size>1 || failAt===-1,'定稿前已覆盖多段全文');
    return {requirementId:req.id,complianceMatrix:[{requirement:req.quote,status:records.length?'met':'missing',response:records.length?'完整材料':'无材料',evidence:'全文已检索'}]};
   } finally {active--;settled++;}
  },
 };
}
const selected=result=>result.complianceMatrix.filter(row=>row.id.startsWith('requirement_')).map(row=>({id:row.id,status:row.status,evidence:row.evidence}));
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'大标书缓存验证-'));
 try {
  const serial=mock();let start=performance.now();
  const first=await runRejectionItemCheck(serial,{tenderContent,bidContent},()=>{},undefined,{concurrency:1});const serialMs=performance.now()-start;
  const parallel=mock();const cache=createReviewCache(dir,'model-A');const progress=[];
  start=performance.now();const second=await runRejectionItemCheck(parallel,{tenderContent,bidContent},(_message,detail)=>{if(detail)progress.push(detail.fraction);},undefined,{concurrency:3,cache});const parallelMs=performance.now()-start;
  assert.deepEqual(selected(second),selected(first),'并发不改变结果、来源和顺序');
  assert.equal(parallel.metrics().peak,3);assert.equal(parallel.metrics().active,0);
  assert.equal(parallel.calls.evidence,serial.calls.evidence,'首次检查不减少全文覆盖');
  for(let i=1;i<progress.length;i++)assert(progress[i]>=progress[i-1],'实际完成量单调递增');
  const resumed=mock(-1);const third=await runRejectionItemCheck(resumed,{tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});
  assert.equal(resumed.metrics().total,0,'重启缓存后完全相同材料不重复请求');assert.deepEqual(selected(third),selected(first));
  const changed=mock(-1);await runRejectionItemCheck(changed,{tenderContent,bidContent:bidContent+'\n新增正文。'},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});
  assert.equal(changed.calls.catalog,0,'投标修改不重提取招标清单');assert(changed.calls.evidence>0&&changed.calls.evidence<serial.calls.evidence,'仅变化正文段及邻接段重新检索');assert.equal(changed.calls.verdict,count,'全文改变后缺项/满足结论全部重新定稿');
  const changedTender=mock(-1);await runRejectionItemCheck(changedTender,{tenderContent:tenderContent+'\n补遗适用条件。',bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-A')});assert(changedTender.calls.catalog>0&&changedTender.calls.verdict===count,'招标或补充依据变化后重新提取并重新定稿');
  const model=mock(-1);await runRejectionItemCheck(model,{tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(dir,'model-B')});assert(model.calls.catalog>0&&model.calls.evidence>0,'模型配置变化缓存失效');
  const interruptedDir=path.join(dir,'interrupted');const interrupted=mock(7);
  await assert.rejects(runRejectionItemCheck(interrupted,{tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(interruptedDir,'A')}),/network/);
  assert.equal(interrupted.metrics().active,0,'失败返回前等待在途请求结束');
  const resumedFailure=mock(-1);await runRejectionItemCheck(resumedFailure,{tenderContent,bidContent},()=>{},undefined,{concurrency:3,cache:createReviewCache(interruptedDir,'A')});assert(resumedFailure.calls.catalog===0&&resumedFailure.calls.evidence<serial.calls.evidence,'中断后复用已完成步骤');
  const filesBefore=new Set(fs.readdirSync(dir));const corruptionCache=createReviewCache(dir,'model-A');corruptionCache.set('probe','corrupt',{valid:true});const corrupted=fs.readdirSync(dir).find(name=>!filesBefore.has(name));fs.writeFileSync(path.join(dir,corrupted),'{bad json','utf8');assert.equal(corruptionCache.get('probe','corrupt'),undefined,'损坏缓存视为未命中');
  let started=0;await assert.rejects(mapLimited([1,2,3,4,5],2,async value=>{started++;if(value===1)throw Error('stop');await delay(10);}),/stop/);assert.equal(started,2,'失败后不调度后续工作');
  const state={bidDocument:{fileName:'投标.md'},checkOptions:{rejectionCheck:true},invalidBidAndRejectionItems:{content:tenderContent}};const taskProgress=[];let task={};const live=mock(-1);live.reviewProfile=()=>({key:'live',concurrency:2});
  await runRejectionCheckTask({aiService:live,workspaceStore:{loadRejectionCheck:()=>state,readDocumentMarkdown:role=>role==='bid'?bidContent:tenderContent,createDocumentSignature:()=> 'bid',createRejectionCheckInputSignature:()=> 'input',updateRejectionCheck:partial=>Object.assign(state,partial)},updateTask:partial=>{task={...task,...partial};taskProgress.push(task.progress);return task;},payload:{}});
  assert.equal(live.metrics().peak,2,'生产任务遵循模型并发配置');assert(taskProgress.some(value=>value>5&&value<95),'检查过程中实际推进百分比');assert.equal(state.rejectionCheckResult.status,'success');
  console.log(JSON.stringify({passed:true,requests:serial.metrics().total,serialMs:Math.round(serialMs),parallelMs:Math.round(parallelMs),peak:parallel.metrics().peak,sameInputRequests:resumed.metrics().total,changedSegmentRequests:changed.calls.evidence,fullEvidenceRequests:serial.calls.evidence,afterInterruptionRequests:resumedFailure.metrics().total}));
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
