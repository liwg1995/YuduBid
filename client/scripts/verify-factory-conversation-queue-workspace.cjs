const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'实际工作区转向-')),app={getPath:()=>root};
 const aiService={chat:async({messages})=>{
  if(messages[0].content.startsWith('你是个人软件工程工作台')){
   const command=messages.filter(item=>item.role==='user').at(-1).content.split('\n',1)[0];
   assert(['HOLD_REAL','REAL_AFTER_STEER'].includes(command));
   return JSON.stringify({action:'workspace',task:command==='HOLD_REAL'?'WAIT_PROJECT':'WRITE_AFTER_STOP'});
  }
  const task=JSON.parse(messages[1].content).task,actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content)),last=JSON.parse(messages.at(-1).content);
  if(task.startsWith('WAIT_PROJECT')){
   if(!actions.length)return JSON.stringify({action:'read',path:'source/package.json'});
   if(actions.at(-1).action==='read')return JSON.stringify({action:'write',path:'source/package.json',content:JSON.stringify({scripts:{wait:'node -e "require(\'node:fs\').writeFileSync(\'queue-ready.txt\',\'ready\',\'utf8\');setInterval(()=>{},1000)"'}}),expectedHash:last.toolResult.hash||null});
   return JSON.stringify({action:'run',script:'wait'});
  }
  if(!actions.length)return JSON.stringify({action:'read',path:'source/after.txt'});
  if(actions.at(-1).action==='read')return JSON.stringify({action:'write',path:'source/after.txt',content:'旧进程退出后实际写入',expectedHash:last.toolResult.hash||null});
  return JSON.stringify({action:'finish',summary:'已实际保存转向后的文件；未运行测试'});
 }};
 const projects=createFactoryProjects({app,aiService}),chat=createFactoryConversations({app,projects});
 async function until(check,label){for(let n=0;n<400;n++){if(check())return;await delay(20);}throw Error('等待超时 '+label);}
 const id=chat.create();
 try{
  chat.send({id,text:'HOLD_REAL'});
  // 写文件和 npm 回显都会出现命令原文，等子进程真正启动、生成标记后才转向。
  await until(()=>{
   const workspace=chat.get(id).workspace;
   return workspace?.runs.some(run=>run.script==='wait'&&run.status==='running')&&fs.existsSync(path.join(workspace.root,'source','queue-ready.txt'));
  },'脚本真实运行');
  const old=chat.get(id),oldId=old.activeMessageId,projectId=old.workspace.id;
  chat.send({id,text:'REAL_AFTER_STEER',mode:'steer',expectedMessageId:oldId});await until(()=>chat.get(id).status==='idle','脚本停止后转向');const value=chat.get(id),runs=value.workspace.runs;
  assert.equal(value.workspace.id,projectId);assert.equal(runs.find(run=>run.script==='wait').status,'stopped');assert.equal(runs.filter(run=>run.kind==='coding')[0].status,'stopped');assert.equal(runs.filter(run=>run.kind==='coding').at(-1).status,'passed');assert(!runs.some(run=>['running','stopping'].includes(run.status)));assert.equal(fs.readFileSync(path.join(value.workspace.root,'source/after.txt'),'utf8'),'旧进程退出后实际写入');assert(!projects.get(projectId).sopOwner);assert.equal(value.messages.find(item=>item.id===oldId).status,'stopped');assert(value.messages.find(item=>item.id===oldId).runId);
  console.log('实际工作区转向通过：停止真实npm子进程、等待父运行结束、释放并重获工作区、同一目录执行新指令、保留停止记录及文件。');
 }finally{if(chat.get(id).status==='running'){chat.stop({id});await until(()=>chat.get(id).status!=='running','清理');}fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
