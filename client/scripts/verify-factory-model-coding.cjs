const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const assert=require('node:assert/strict');const {setTimeout:delay}=require('node:timers/promises');const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'文本模型工具回归-'));const repo=path.join(root,'code');fs.mkdirSync(repo);let calls=0;
 const aiService={chat:async({messages})=>{
  calls++;const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(messages.at(-1).content);
  if(messages[0].content.includes('当前为独立只读评审'))return JSON.stringify(actions.some(item=>item.action==='read')?{action:'finish',summary:'代码符合加法要求',decision:'approve',issues:[]}:{action:'read',path:'sum.cjs'});
  if(!actions.length)return JSON.stringify({action:'read',path:'sum.cjs'});
  if(actions.at(-1).action==='read')return JSON.stringify({action:'write',path:'sum.cjs',content:'module.exports=(a,b)=>a+b;',expectedHash:last.toolResult.hash});
  return JSON.stringify({action:'finish',summary:'已实际保存sum.cjs'});
 }};
 const options={app:{getPath:()=>path.join(root,'state')},dialog:{showOpenDialog:async()=>({filePaths:[repo]})},aiService};
 fs.writeFileSync(path.join(repo,'package.json'),JSON.stringify({scripts:{test:'node --test sum.test.cjs','test:full':'node --test sum.test.cjs'}}),'utf8');fs.writeFileSync(path.join(repo,'sum.cjs'),'module.exports=(a,b)=>a-b;','utf8');fs.writeFileSync(path.join(repo,'sum.test.cjs'),"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));",'utf8');
 const service=createFactoryProjects(options);const p=await service.open();
 try{
  const deliveryId=service.delivery.start({id:p.id,executor:'model',request:'修复加法',script:'test',packageHash:p.packageHash});
  for(let n=0;n<200&&service.get(p.id).delivery.status==='running';n++)await delay(50);
  const value=service.get(p.id);assert.equal(value.delivery.status,'waiting');assert(value.runs.filter(item=>item.kind==='coding').every(item=>item.executor==='model'));assert.equal(value.runs.at(-1).exitCode,0);assert(calls>=4);
  await service.delivery.review({id:p.id,deliveryId,decision:'approve'});assert.equal(service.get(p.id).delivery.status,'completed');
  // 在同一轮纠正回复格式，仍需经过真实代码读取和合法结论校验。
  const reviewResponses = [
    JSON.stringify({action:'read',path:'sum.cjs'}),
    '不是 JSON',
    JSON.stringify({action:'finish',summary:'已有结论',decision:'invalid',issues:[]}),
    JSON.stringify({action:'finish',summary:'已核对加法',decision:'approve',issues:[]}),
  ];
  const corrected = createFactoryProjects({...options,aiService:{chat:async()=>reviewResponses.shift()}});
  const reviewId = corrected.sop.startCoding({id:p.id,request:'只读评审加法',executor:'model',review:true});
  const reviewed = await corrected.sop.waitRun(p.id,reviewId);
  assert.equal(reviewed.status,'passed',reviewed.error);
  assert.deepEqual(JSON.parse(reviewed.result),{decision:'approve',issues:[]});
  assert.equal(reviewed.events.filter(step=>step.action==='format-retry').length,2);
  assert.equal(reviewed.events.filter(step=>step.action==='read'&&step.phase==='completed'&&step.success).length,1);
  let scriptTurn=0;
  const verification=createFactoryProjects({...options,aiService:{chat:async({messages})=>{
    const turn=scriptTurn++;
    if(turn===1)assert.match(messages.at(-1).content,/用 run 执行真实检查/);
    if(turn===1||turn===2||turn===7)return JSON.stringify({action:'run',script:'test'});
    if(turn===3){
      const result=JSON.parse(messages.at(-1).content).toolResult;
      assert.equal(result.reused,true);
      assert.equal(result.status,'passed');
    }
    if(turn===4){
      assert.match(messages.at(-1).content,/全项目检查.*test:full/);
      return JSON.stringify({action:'read',path:'sum.cjs'});
    }
    if(turn===5){
      const {toolResult}=JSON.parse(messages.at(-1).content);
      return JSON.stringify({action:'append',path:'sum.cjs',expectedHash:toolResult.hash,content:'\n// 源码变化后重新验证'});
    }
    if(turn===6)return JSON.stringify({action:'run',script:'test:full'});
    if(turn===8)assert.equal(JSON.parse(messages.at(-1).content).toolResult.reused,false);
    return JSON.stringify({action:'finish',summary:'已完成核验'});
  }}});
  const verificationId=verification.sop.startCoding({id:p.id,request:'核验加法',executor:'model',allowScripts:true,requiredScripts:['test:full']});
  const verified=await verification.sop.waitRun(p.id,verificationId);
  assert.equal(verified.status,'passed',verified.error);
  assert.equal(verified.scriptRuns.length,3);
  assert.equal(verification.get(p.id).runs.find(run=>run.id===verified.scriptRuns[0]).exitCode,0);
  assert(verified.events.some(event=>event.action==='delivery-check'&&!event.success));
  const storePath=path.join(root,'state','workspace','factory-projects');
  const projectPath=path.join(storePath,p.id+'.json');
  const index=JSON.parse(fs.readFileSync(projectPath,'utf8'));
  const entry=index.runs.find(item=>item.id===verificationId);
  assert(entry.historyFields.includes('events'));
  assert.equal(entry.events,undefined);
  const archived=path.join(storePath,'run-history',p.id,verificationId+'.json');
  const oldDetails=fs.statSync(archived,{bigint:true}).mtimeNs;
  const reopened=createFactoryProjects(options);
  assert.equal(reopened.get(p.id).runs.find(item=>item.id===verificationId).events.length,verified.events.length);
  const restoredIndex={...index,runs:index.runs.map(item=>item.id===verificationId?{...entry,...JSON.parse(fs.readFileSync(archived,'utf8')),historyFields:undefined}:item)};
  fs.writeFileSync(projectPath,JSON.stringify(restoredIndex),'utf8');
  assert.equal(reopened.get(p.id).runs.find(item=>item.id===verificationId).events.length,verified.events.length);
  assert(oldDetails>0n);
  let deferredTurn=0;
  const selective=createFactoryProjects({...options,aiService:{chat:async({messages})=>{
    const turn=deferredTurn++;
    if(turn===0)return JSON.stringify({action:'command',command:'npm run "test:full"'});
    const {toolResult}=JSON.parse(messages.at(-1).content);
    assert.equal(toolResult.status,'deferred');
    if(turn===1)return JSON.stringify({action:'run',script:'test:full'});
    return JSON.stringify({action:'finish',summary:'已保留交付检查'});
  }}});
  const selectiveId=selective.sop.startCoding({id:p.id,request:'本模块只核对源码',executor:'model',allowScripts:true,optionalScripts:true,deferredScripts:['test:full']});
  const skipped=await selective.sop.waitRun(p.id,selectiveId);
  assert.equal(skipped.status,'passed',skipped.error);
  assert.equal(skipped.events.filter(event=>event.deferredCheck).length,2);
  assert(!skipped.scriptRuns?.length);
  assert(!skipped.executionCheckpoint?.lastFailure);
  const stopped=createFactoryProjects({...options,aiService:{chat:({signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});})}});
  const runId=stopped.startCoding({id:p.id,request:'等待取消',executor:'model'});stopped.stop({id:p.id,runId});await delay(30);assert.equal(stopped.get(p.id).runs.at(-1).status,'stopped');
  const files=Array.from({length:12},(_,index)=>`fixture-${index}.txt`);
  for(const file of files)fs.writeFileSync(path.join(repo,file),'读取检查','utf8');
  let turn=0;
  const batch=createFactoryProjects({...options,aiService:{chat:async()=>{
    const file=files[turn++];
    if(turn===7)await delay(750);
    return JSON.stringify(file?{action:'read',path:file}:{action:'finish',summary:'已核对所有示例文件。'});
  }}});
  const saves=[];
  const unsubscribe=batch.subscribe((_,run)=>{if(run)saves.push({status:run.status,reads:(run.events||[]).filter(event=>event.action==='read'&&event.phase==='completed').length});});
  try{
   const batchId=batch.startCoding({id:p.id,request:'只读核对示例文件',executor:'model'});
   const result=await batch.sop.waitRun(p.id,batchId);
   assert.equal(result.status,'passed',result.error);
   assert(saves.some(save=>save.status==='running'&&save.reads>=6));
   assert.equal(saves.at(-1).reads,files.length);
   assert(saves.length<=5,'合并普通进度落盘：'+JSON.stringify(saves));
   console.log(`${files.length} 次文件读取产生 ${saves.length} 次执行记录保存，含启动和结束，完整事件仍可回读。`);
  }finally{unsubscribe();}
  const reviewConflict = [
    {action:'read',path:'sum.cjs'},
    {action:'finish',summary:'存在问题',decision:'approve',issues:['问题尚需核对']},
    {action:'finish',summary:'尚未列出缺陷',decision:'changes',issues:[]},
    {action:'finish',summary:'核对后需修改',decision:'changes',issues:['需补边界校验']},
  ];
  const recheck=createFactoryProjects({...options,aiService:{chat:async()=>JSON.stringify(reviewConflict.shift())}});
  const recheckId=recheck.sop.startCoding({id:p.id,request:'核对加法',review:true,executor:'model'});
  const rechecked=await recheck.sop.waitRun(p.id,recheckId);
  assert.equal(JSON.parse(rechecked.result).decision,'changes');
  assert.equal(reviewConflict.length,0);
  // 常规源码不能在下一步就丢掉导出签名。压缩大文件时仍需明确提示重新读取。
  const source='// '+ 'a'.repeat(4000)+'\nmodule.exports = (db, id) => db.get(id);';
  const write=(name,content)=>({action:'write',path:'source/'+name,content,expectedHash:null});
  const history=createFactoryProjects({...options,aiService:{chat:async({messages})=>{
   const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
   const result=JSON.parse(messages.at(-1).content).toolResult;
   switch(actions.length){
    case 0:return JSON.stringify(write('ticket.js',source));
    case 1:
     assert.equal(actions[0].content,source);
     return JSON.stringify(write('large.js',source.repeat(4)));
    case 2:
     assert.equal(actions[1].content,undefined);
     assert.match(result.contextHint,/先读取/);
     return JSON.stringify(write('missing.js'));
    case 3:
     assert.match(result.error,/完整字符串 content/);
     return JSON.stringify({action:'finish',summary:'已核对历史与缺失正文提示'});
    default:throw Error('不应继续请求模型');
   }
  }}});
  const historyId=history.startCoding({id:p.id,request:'保存源码后检查历史回执',executor:'model'});
  const checked=await history.sop.waitRun(p.id,historyId);
  assert.equal(checked.status,'passed',checked.error);
  assert.equal(fs.existsSync(path.join(repo,'source','missing.js')),false);
  console.log('已配置文本模型工具读取/实际写入、真实npm脚本、独立评审、源码验收和取消通过；无需任何编码CLI。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
