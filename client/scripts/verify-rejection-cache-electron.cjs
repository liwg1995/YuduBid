const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
if (!process.versions.electron) {
 const result=require('node:child_process').spawnSync(require('electron'),[__filename],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit'});
 process.exit(result.status ?? 1);
}
const { EventEmitter } = require('node:events');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createRejectionCheckStore } = require('../electron/services/rejectionCheckStore.cjs');
const { runRejectionCheckTask } = require('../electron/services/rejectionCheckTask.cjs');
const { setTimeout:delay } = require('node:timers/promises');
(async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'检查恢复真实数据库-'));
 const app=new EventEmitter();app.getPath=()=>directory;
 let database;
 try {
  database=createSqliteDatabase(app);
  let store=createRejectionCheckStore({app,db:database.db});
  const tender='要求一：提交材料甲。\n要求二：提交材料乙。\n要求三：提交材料丙。';
  store.updateRejectionCheck({tenderDocument:{role:'tender',fileName:'招标.md',source:'upload',content:tender},bidDocument:{role:'bid',fileName:'投标.md',source:'upload',content:'材料甲正文。'.repeat(4500)+'材料甲正文。\n材料乙正文。\n材料丙正文。'},invalidBidAndRejectionItems:{status:'success',content:tender},checkOptions:{mode:"full",rejectionCheck:true,typoCheck:false,logicCheck:false}});
  let calls=0,active=0,peak=0;
  const service={reviewProfile:()=>({key:'isolated-model',concurrency:2}),collectJsonResponse:async({messages,logTitle})=>{
   calls++;active++;peak=Math.max(peak,active);
   try {
    await delay(5);const prompt=messages[0].content;
    if(logTitle==='建立招标要求清单')return {requirements:tender.split('\n').map(quote=>({kind:'mandatory',requirement:quote,quote}))};
    if(logTitle==='同类要求合并定稿'){
     const items=JSON.parse(prompt.split('【逐项材料】')[1]);
     return {verdicts:items.map(req=>({requirementId:req.id,complianceMatrix:[{requirement:req.quote,status:'met',response:'材料已提交',evidence:'材料甲正文。'}]}))};
    }
    const req=JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if(logTitle==='检索投标全文证据')return {evidence:req.map(item=>({id:item.id,quotes:['材料甲正文。'],location:'投标正文'}))};
    return {requirementId:req.id,complianceMatrix:[{requirement:req.quote,status:'met',response:'材料已提交',evidence:'投标正文'}]};
   } finally {active--;}
  }};
  async function run(){let task={task_id:'fixture-'+Date.now(),type:'rejection-check-run',status:'running',started_at:new Date().toISOString()};const progress=[];await runRejectionCheckTask({aiService:service,workspaceStore:store,updateTask:partial=>{task={...task,...partial,updated_at:new Date().toISOString()};progress.push(task.progress);return task;},payload:{}});return progress;}
  const progress=await run();assert.equal(store.loadRejectionCheck().rejectionCheckResult.status,'success');assert.equal(peak,2);assert(progress.some(value=>value>5&&value<95));
  const coldCalls=calls;database.close();database=createSqliteDatabase(app);store=createRejectionCheckStore({app,db:database.db});
  await run();assert.equal(calls,coldCalls,'重新打开SQLite和Store后复用已验证步骤，不重新请求模型');
  assert.equal(store.loadRejectionCheck().rejectionCheckResult.complianceMatrix.filter(row=>row.kind==='mandatory').length,3);
  assert.deepEqual(store.loadRejectionCheck().rejectionCheckResult.reviewScope,{qualification:'skipped',business:'skipped'});
  const cache=store.createReviewCache('isolated-model');cache.set('probe','key',{valid:true});assert(cache.get('probe','key'));
  store.clearRejectionCheck();assert.equal(store.createReviewCache('isolated-model').get('probe','key'),undefined,'重置工作区一并清理检查步骤缓存');
  console.log('通过：真实Electron/SQLite任务执行、模型并发上限、进度推进、重开数据库恢复缓存、重置清理；首次请求'+coldCalls+'次，第二次0次。');
 } finally {database?.close();fs.rmSync(directory,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
