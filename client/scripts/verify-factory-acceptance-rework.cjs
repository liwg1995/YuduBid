const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs'),{factorySopModelReply}=require('./factory-sop-model-fixture.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'成果验收返工-')),callbacks=[];const app={getPath:()=>root,once:(_,fn)=>callbacks.push(fn)};let sawNote=false;
 const aiService={chat:async({messages})=>{const reply=factorySopModelReply(messages),task=JSON.parse(messages[1].content).task;if(task.includes('补充验收边界')){sawNote=true;if(reply?.action==='write'&&reply.path==='implementation.md')reply.content+='\n返工：补充验收边界及错误输入处理。';}return JSON.stringify(reply);}};
 const projects=createFactoryProjects({app,aiService}),req=createFactoryRequirements({app,projects});
 async function wait(id){for(let i=0;i<400;i++){const task=req.get(id);if(task.status!=='running')return task;await delay(20);}throw Error('等待流程超时');}
 async function waitForReview(id){
  let task=await wait(id);
  if(task.developmentPlan?.status==='ready'&&task.status==='paused'){
   req.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'start',mode:'all'});
   task=await wait(id);
   assert.equal(task.developmentPlan?.status,'review',task.error);
   req.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'approve'});
   task=await wait(id);
  }
  return task;
 }
 try{const id=req.create({title:'真实验收返工',description:'实现加法并验证',workflowId:'generic-backend-delivery',sourceMode:'new'});req.start({id});let task=await waitForReview(id);assert.equal(task.status,'waiting',task.error);const first=task.reviewId,oldArtifacts=task.artifacts.map(item=>item.id),oldImplementation=task.artifacts.find(item=>item.path==='implementation.md');assert(first);
 await assert.rejects(req.review({id,decision:'approve',expectedReviewId:'outdated'}),/复核阶段已更新/);assert.equal(req.get(id).reviews,undefined,'过期复核不落记录');
 await assert.rejects(req.review({id,decision:'return',expectedReviewId:first,note:'  '}),/返工意见/);
 await req.review({id,decision:'return',expectedReviewId:first,note:'补充验收边界'});task=req.get(id);assert(task.invalidatedArtifactIds.includes(oldImplementation.id));assert.equal(task.reviews[0].targetNodeId,'implement');assert.deepEqual(task.reviews[0].artifactIds,oldArtifacts);
 task=await waitForReview(id);assert.equal(task.status,'waiting',task.error);assert.notEqual(task.reviewId,first);assert(sawNote,'模型收到实际返工意见');assert.equal(task.attempts.filter(item=>item.nodeId==='clarify').length,1,'前置已确认需求保留');const latest=task.artifacts.filter(item=>item.path==='implementation.md').at(-1);assert.notEqual(latest.hash,oldImplementation.hash);assert(!task.invalidatedArtifactIds.includes(latest.id),'新产物不继承失效标记');assert(task.workspace.runs.filter(item=>item.parentRunId&&item.script==='test'&&item.exitCode===0).length>=2,'返工后重新执行实际测试');
 const beforeRestart=task.artifacts.filter(item=>item.path==='design.md').at(-1);req.stop({id});req.start({id,target:'design'});assert(req.get(id).invalidatedArtifactIds.includes(beforeRestart.id),'手动选择前序重试也标记受影响旧产物');task=await waitForReview(id);assert.equal(task.status,'waiting',task.error);assert.equal(task.attempts.filter(item=>item.nodeId==='clarify').length,1,'重试前序节点保留更早已完成阶段');
 await assert.rejects(req.review({id,decision:'approve',expectedReviewId:first}),/复核阶段已更新/);
 await req.review({id,decision:'approve',expectedReviewId:task.reviewId,note:'已核对补充边界及重新测试'});task=await wait(id);assert.equal(task.status,'completed',task.error);assert.equal(task.reviews.length,2);assert.equal(task.reviews[1].decision,'approve');assert(task.artifacts.some(item=>item.path==='delivery.md'));const restarted=createFactoryRequirements({app,projects});assert.deepEqual(restarted.get(id).reviews,task.reviews,'重启保留复核与返工历史');console.log('验收返工通过：阶段令牌校验、必填意见、模板退回、旧产物失效、新旧文档对照、真实重测、最终交付及历史持久化。');
 }finally{for(const item of req.list())if(['running','waiting'].includes(item.status))req.stop({id:item.id});for(const fn of callbacks)fn();await delay(50);fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
