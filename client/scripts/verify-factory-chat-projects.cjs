const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'项目对话-')),app={getPath:()=>root};let hold=false,release;const requests=[];
 const aiService={chat:async({messages,signal})=>{requests.push(messages);if(hold)await new Promise((resolve,reject)=>{release=resolve;signal.addEventListener('abort',()=>reject(Error('停止')),{once:true});});return JSON.stringify({action:'reply',content:'独立回复'});}};
 try{
  const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects});let chat=createFactoryConversations({app,projects,requirements});
  const context={name:'宝宝成长项目',goal:'项目公共范围标记',stack:'前端',conventions:'保留真实证据',references:[]};
  assert.throws(()=>chat.projectSave({context:{...context,name:''}}),/名称/);
  const source=await projects.sop.prepare(require('node:crypto').randomUUID());fs.writeFileSync(path.join(source.root,'start.txt'),'源码起点','utf8');
  let group=chat.projectSave({context,sourceProjectId:source.id}),a=chat.create({chatProjectId:group.id}),b=chat.create({chatProjectId:group.id}),standalone=chat.create();
  assert.equal(chat.get(a).sourceProjectId,source.id);assert.equal(chat.get(b).projectContext.goal,context.goal);assert(!chat.get(standalone).chatProjectId);assert.equal(chat.projectList()[0].conversationCount,2);
  async function wait(id){for(let n=0;n<400;n++){const value=chat.get(id);if(value.status!=='running')return value;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('等待超时');}
  chat.draft({id:a,permissions:'read'});chat.send({id:a,text:'仅A可见的私有历史标记'});await wait(a);chat.send({id:b,text:'B独立问题'});await wait(b);
  assert(!JSON.stringify(requests.at(-1)).includes('仅A可见的私有历史标记'));assert(JSON.stringify(requests.at(-1)).includes(context.goal));assert.equal(chat.get(b).permissions,undefined,'权限不跨对话共享');
  chat.draft({id:a,projectContext:{...context,goal:'更新后的公共目标'},projectRevision:group.revision});group=chat.projectList()[0];assert.equal(chat.get(b).projectContext.goal,'更新后的公共目标');assert.equal(chat.get(a).messages[0].projectContext.goal,context.goal,'旧消息保留公共资料快照');
  assert.throws(()=>chat.projectSave({id:group.id,expectedRevision:1,context}),/更新/);
  const pa=await projects.sop.prepare(a,chat.get(a).sourceProjectId),pb=await projects.sop.prepare(b,chat.get(b).sourceProjectId);assert.notEqual(pa.root,pb.root);fs.writeFileSync(path.join(pa.root,'source/start.txt'),'A改动','utf8');assert.equal(fs.readFileSync(path.join(pb.root,'source/start.txt'),'utf8'),'源码起点');
  chat.projectMove({id:standalone,chatProjectId:group.id});assert.equal(chat.get(standalone).chatProjectId,group.id);chat.projectMove({id:standalone});assert(!chat.get(standalone).chatProjectId);assert.equal(chat.get(standalone).projectContext.goal,'更新后的公共目标');
  hold=true;chat.send({id:b,text:'保持执行'});for(let n=0;n<100&&!release;n++)await new Promise(resolve=>setTimeout(resolve,10));assert.throws(()=>chat.projectRemove({id:group.id,expectedRevision:group.revision}),/正在执行/);assert.throws(()=>chat.projectMove({id:b}),/结束/);assert.throws(()=>chat.projectSave({id:group.id,expectedRevision:group.revision,context}),/正在执行/);hold=false;release();await wait(b);
  const checkpoint=await projects.checkpoints.capture({projectId:pa.id,owner:a,name:'项目对话检查点',context:{kind:'conversation',value:chat.get(a)}});
  chat=createFactoryConversations({app,projects,requirements});assert.equal(chat.projectList()[0].id,group.id);chat.projectRemove({id:group.id,expectedRevision:group.revision});assert.equal(chat.projectList().length,0);assert(!chat.get(a).chatProjectId);assert(chat.get(a).messages.length);assert.equal(chat.get(b).projectContext.goal,'更新后的公共目标');assert(fs.existsSync(pa.root));const restored=await chat.restoreCheckpoint({id:a,checkpointId:checkpoint.id});assert(!chat.get(restored).chatProjectId,'已删除项目中的检查点恢复为独立对话');
  console.log('项目对话通过：独立对话、项目创建及源码起点、历史/权限/工作区隔离、共享说明与消息快照、版本冲突、移动、运行保护、重启恢复、删除分组保留消息与产物。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
