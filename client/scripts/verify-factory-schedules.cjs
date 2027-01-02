const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');const {setTimeout:delay}=require('node:timers/promises');const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs'),{createFactoryConversations}=require('../electron/services/factoryConversations.cjs'),{createFactorySchedules}=require('../electron/services/factorySchedules.cjs');const {factorySopModelReply}=require('./factory-sop-model-fixture.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'个人定时任务-')),app={getPath:()=>root};let now=Date.now();const aiService={chat:async({messages,signal})=>{if(messages[0].content.includes('你是个人软件工程工作台')){if(messages.at(-1).content==='HOLD')return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('停止')),{once:true}));return JSON.stringify({action:'reply',content:'实际触发完成'});}return JSON.stringify(factorySopModelReply(messages));}};const projects=createFactoryProjects({app,aiService,dialog:{showOpenDialog:async()=>({filePaths:[path.join(root,'existing')]})}}),requirements=createFactoryRequirements({app,projects}),conversations=createFactoryConversations({app,projects,requirements});const options={app,projects,requirements,conversations,clock:()=>now,startTimer:false};const jobs=createFactorySchedules(options);const base={name:'周期测试',text:'检查需求',kind:'conversation',repeat:'interval',intervalMinutes:5,timeoutMinutes:1,enabled:true};
 async function settled(id){for(let n=0;n<1000;n++){const value=jobs.list().find(item=>item.id===id);if(value.runs.at(-1)?.status!=='running')return value;await delay(10);}throw Error('定时执行等待超时');}
 const last=id=>jobs.list().find(item=>item.id===id).runs.at(-1);
 async function confirmDevelopment(id){
  let value=await settled(id);
  const first=value.runs.at(-1);
  assert.equal(first.status,'paused',first.error);
  assert.equal(first.finishedAt,undefined);
  assert.equal(first.deadline,undefined);
  const task=requirements.get(first.targetId);
  assert.equal(task.developmentPlan.status,'ready');
  const file=path.join(root,'workspace','factory-schedules',id+'.json');
  const before=fs.statSync(file,{bigint:true}),read=requirements.deliverableSource;
  let reads=0;
  requirements.deliverableSource=targetId=>{reads++;return read(targetId);};
  try{
   now+=61000;await jobs.tick();
   assert.equal(last(id).status,'paused');
   assert.equal(last(id).status,'paused');
   assert.equal(reads,0,'等待确认时反复读取了相同的任务文件');
   assert.equal(fs.statSync(file,{bigint:true}).mtimeNs,before.mtimeNs);
  }finally{requirements.deliverableSource=read;}
  // 用例显式模拟用户确认开发计划及逐批复核。调度器不替用户操作。
  await requirements.developmentUpdate({id:task.id,expectedRevision:task.developmentPlan.revision,action:'start',mode:'all'});
  await jobs.tick();
  assert.equal(last(id).status,'running');
  assert.equal(last(id).deadline,now+60000);
  await assert.rejects(jobs.runNow({id}),/正在执行/);
  let approved=0;
  for(let n=0;n<=task.developmentPlan.modules.length;n++){
   value=await settled(id);
   const run=value.runs.at(-1);
   assert.equal(run.id,first.id);
   if(run.status!=='paused')break;
   const batch=requirements.get(run.targetId);
   assert.equal(batch.developmentPlan.status,'review',batch.error);
   assert.equal(batch.developmentPlan.batches.at(-1).status,'review');
   await requirements.developmentUpdate({id:batch.id,expectedRevision:batch.developmentPlan.revision,action:'approve'});
   approved++;
  }
  assert(approved>0);
  assert.equal(value.runs.at(-1).status,'waiting',value.runs.at(-1).error);
  assert.equal(value.runs.at(-1).finishedAt,undefined);
  return value;
 }
 try{let job=jobs.save(base);assert.throws(()=>jobs.save({...base,id:job.id,expectedRevision:0}),/已变化/);now+=5*60000;await Promise.all([jobs.tick(),jobs.tick()]);job=await settled(job.id);assert.equal(job.runs.length,1);assert.equal(job.runs[0].status,'completed');const target=job.runs[0].targetId;assert.equal(conversations.get(target).messages.at(-1).content,'实际触发完成');await jobs.tick();assert.equal(jobs.list()[0].runs.length,1);
 job=jobs.toggle({id:job.id,expectedRevision:job.revision,enabled:false});now+=10*60000;await jobs.tick();assert.equal(jobs.list()[0].runs.length,1);await jobs.runNow({id:job.id});job=await settled(job.id);assert.equal(job.runs.length,2);assert.notEqual(job.runs[1].targetId,target);
 let missed=jobs.save({...base,name:'错过不补跑',repeat:'once',at:new Date(now+60000).toISOString()});now+=121000;await jobs.tick();assert.equal(jobs.list().find(item=>item.id===missed.id).runs[0].status,'skipped');assert(!jobs.list().find(item=>item.id===missed.id).enabled);
 let restarted=jobs.save({...base,name:'重启不补跑'});now+=6*60000;const reboot=createFactorySchedules(options);await reboot.tick();assert.equal(reboot.list().find(item=>item.id===restarted.id).runs[0].status,'skipped');
 const held=jobs.save({...base,name:'超时与重叠',text:'HOLD'});await jobs.runNow({id:held.id});await assert.rejects(jobs.runNow({id:held.id}),/正在执行/);now+=61000;await jobs.tick();assert.equal(jobs.list().find(item=>item.id===held.id).runs[0].status,'timedout');await delay(30);assert.equal(conversations.get(jobs.list().find(item=>item.id===held.id).runs[0].targetId).status,'stopped');
 const sop=jobs.save({...base,name:'定时SOP',kind:'sop',workflowId:'generic-backend-delivery'});await jobs.runNow({id:sop.id});const result=await confirmDevelopment(sop.id);assert.equal(result.runs.at(-1).status,'waiting');const task=requirements.get(result.runs.at(-1).targetId);assert(fs.existsSync(path.join(task.workspace.root,'source/sum.cjs')));jobs.stopRun({id:sop.id,runId:result.runs.at(-1).id});assert.equal(jobs.list().find(item=>item.id===sop.id).runs.at(-1).status,'stopped');
 await jobs.runNow({id:sop.id});
 const paused=(await settled(sop.id)).runs.at(-1);
 assert.equal(paused.status,'paused');
 jobs.stopRun({id:sop.id,runId:paused.id});
 assert.equal(last(sop.id).status,'stopped');
 assert.equal(requirements.get(paused.targetId).status,'stopped');
 const original=path.join(root,'existing');fs.mkdirSync(original);fs.writeFileSync(path.join(original,'README.md'),'原项目保留','utf8');const registered=await projects.open(),existing=jobs.save({...base,name:'已有源码定时SOP',kind:'sop',workflowId:'generic-backend-delivery',sourceProjectId:registered.id});await jobs.runNow({id:existing.id});const copied=await confirmDevelopment(existing.id),copiedTask=requirements.get(copied.runs.at(-1).targetId);assert.equal(copied.runs.at(-1).status,'waiting');assert.equal(fs.readFileSync(path.join(copiedTask.workspace.root,'source/README.md'),'utf8'),'原项目保留');assert(!fs.existsSync(path.join(original,'sum.cjs')));
 now+=61000;await jobs.tick();assert.equal(last(existing.id).status,'waiting');
 await requirements.review({id:copiedTask.id,decision:'approve',expectedReviewId:copiedTask.reviewId});
 await jobs.tick();
 const done=(await settled(existing.id)).runs.at(-1);
 assert.equal(done.status,'completed',done.error);assert(done.finishedAt);assert.equal(done.id,copied.runs.at(-1).id);
 const invalid=jobs.save({...base,name:'模板变更拒绝',kind:'sop',workflowId:'generic-backend-delivery'});const workflows=requirements.workflows;requirements.workflows=()=>workflows().map(item=>({...item,version:item.version+1}));await jobs.runNow({id:invalid.id});assert.match(jobs.list().find(item=>item.id===invalid.id).runs[0].error,/版本已变化/);requirements.workflows=workflows;
 jobs.remove({id:job.id,expectedRevision:job.revision});assert(!jobs.list().some(item=>item.id===job.id));assert.equal(conversations.get(target).messages.length,2);console.log('本地定时通过：模拟模型对话与SOP/源码/npm、计划暂停与人工确认、批次复核、恢复计时、交付复核同步、周期触发、防重复、停用、手动执行、错过/重启不补跑、超时停止、防重叠、模板版本变化拒绝、指定执行停止和删除保留产物。');
 }finally{for(const item of conversations.list())if(item.status==='running')conversations.stop({id:item.id});for(const item of requirements.list())if(['running','waiting','paused'].includes(item.status))requirements.stop({id:item.id});await delay(50);fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
