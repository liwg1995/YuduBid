const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs'),{createFactoryConversations}=require('../electron/services/factoryConversations.cjs');const {factorySopModelReply}=require('./factory-sop-model-fixture.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'检查点接管-')),app={getPath:()=>root};let hold=true;
 const aiService={chat:async({messages,signal})=>{if(messages[0].content.includes('你是个人软件工程工作台'))return JSON.stringify({action:'reply',content:'接管工作区已就绪'});if(hold&&JSON.parse(messages[1].content).task.includes('当前节点：开发实现'))return new Promise((resolve,reject)=>{if(signal.aborted)reject(Error('停止'));else signal.addEventListener('abort',()=>reject(Error('停止')),{once:true});});return JSON.stringify(factorySopModelReply(messages));}};
 const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects}),chat=createFactoryConversations({app,projects,requirements});
 async function until(check,label){for(let n=0;n<500;n++){if(check())return;await delay(15);}throw Error('等待超时 '+label);}
 async function finishDevelopment(id,label){
  for(let n=0;n<6;n++){
   await until(()=>requirements.get(id).status!=='running',label);
   const task=requirements.get(id);
   if(task.status==='waiting')return task;
   assert.equal(task.status,'paused',task.error);
   const plan=task.developmentPlan;
   assert(plan&&['ready','review'].includes(plan.status));
   requirements.developmentUpdate({id,expectedRevision:plan.revision,action:plan.status==='ready'?'start':'approve',mode:'all'});
  }
  assert.fail('流程未进入复核 '+label);
 }
 const id=requirements.create({title:'检查点测试',description:'实现加法',workflowId:'generic-backend-delivery',sourceMode:'new'});
 try{requirements.start({id});await until(()=>requirements.get(id).attempts.some(item=>item.nodeId==='implement'),'开发中');const point=await requirements.pause({id});let value=requirements.get(id);assert.equal(value.status,'paused');assert(!value.workspace.sopOwner);assert(value.workspace.runs.every(run=>!['running','stopping'].includes(run.status)));assert.equal((await requirements.checkpointList(id)).length,1);
 const originalRoot=value.workspace.root;fs.writeFileSync(path.join(originalRoot,'source/after.txt'),'原目录后续修改','utf8');const restored=await requirements.restoreCheckpoint({id,checkpointId:point.id});value=requirements.get(restored);assert.notEqual(value.workspace.root,originalRoot);assert(!fs.existsSync(path.join(value.workspace.root,'source/after.txt')));assert.equal(fs.readFileSync(path.join(originalRoot,'source/after.txt'),'utf8'),'原目录后续修改');hold=false;requirements.start({id:restored});value=await finishDevelopment(restored,'恢复继续');assert(fs.existsSync(path.join(requirements.get(restored).workspace.root,'source/sum.cjs')));
 const next=chat.takeover({requirementId:id});assert.equal(chat.get(next).workspace.root,originalRoot);chat.send({id:next,text:'仅讨论接管'});await until(()=>chat.get(next).status==='idle','对话接管');const chatPoint=await chat.checkpoint({id:next});fs.writeFileSync(path.join(originalRoot,'source/after.txt'),'接管后修改','utf8');const cloned=await chat.restoreCheckpoint({id:next,checkpointId:chatPoint.id});assert.equal(fs.readFileSync(path.join(chat.get(cloned).workspace.root,'source/after.txt'),'utf8'),'原目录后续修改');assert.equal(fs.readFileSync(path.join(originalRoot,'source/after.txt'),'utf8'),'接管后修改');
 requirements.start({id});await finishDevelopment(id,'接管后重新开发');assert(requirements.get(id).attempts.filter(item=>item.nodeId==='implement').length>=2);
 const secret=path.join(requirements.get(id).workspace.root,'source/.env');fs.writeFileSync(secret,'SECRET','utf8');const safe=await requirements.checkpoint({id});const manifest=JSON.parse(fs.readFileSync(path.join(root,'workspace/factory-checkpoints',safe.id,'manifest.json'),'utf8'));assert(!manifest.files.some(item=>item.path.includes('.env')));const first=manifest.files[0];fs.writeFileSync(path.join(root,'workspace/factory-checkpoints',safe.id,'files',first.path),'损坏','utf8');await assert.rejects(requirements.restoreCheckpoint({id,checkpointId:safe.id}),/校验失败/);assert(fs.existsSync(originalRoot));await assert.rejects(requirements.restoreCheckpoint({id:restored,checkpointId:point.id}),/不属于/);
 if(process.platform!=='win32'){fs.symlinkSync(root,path.join(originalRoot,'source/link'));await assert.rejects(requirements.checkpoint({id}),/链接/);fs.unlinkSync(path.join(originalRoot,'source/link'));}
 console.log('检查点通过：实际源码/阶段文档快照、暂停等待退出、恢复独立副本并接续SOP、对话接管、接管后重做开发验证、原目录保留、密钥排除、链接拒绝、损坏与跨任务恢复拒绝。');
 }finally{for(const task of requirements.list())if(['running','waiting'].includes(task.status))requirements.stop({id:task.id});await delay(60);fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
