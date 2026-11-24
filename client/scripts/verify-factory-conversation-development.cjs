const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'对话实际开发-')),app={getPath:()=>root};let roleId,mode='pass',freezeSeen=false,holdSummary=false;
 const aiService={chat:async({messages,signal})=>{
  if(messages[0].content.startsWith('你是个人软件工程工作台')){
   if(holdSummary&&messages.some(item=>item.content.startsWith('角色分析结果')))return new Promise(()=>{});
   if(messages.some(item=>item.content.startsWith('角色分析结果')))return JSON.stringify({action:'reply',content:'委派完成，结果以执行记录为准。'});
   return JSON.stringify({action:'delegate',roleId,task:'实现文件并执行测试'});
  }
  freezeSeen ||= messages[1].content.includes('DEV_V1');
  if(mode==='hold')return new Promise((resolve,reject)=>{if(signal.aborted)reject(Error('停止'));else signal.addEventListener('abort',()=>reject(Error('停止')),{once:true});});
  const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(messages.at(-1).content);
  const docs=[['source/package.json',JSON.stringify({scripts:{test:mode==='fail'?'node -e "process.exit(7)"':'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"]];
  for(const [file,content]of docs){if(actions.some(item=>item.action==='write'&&item.path===file))continue;if(actions.at(-1)?.action==='read'&&actions.at(-1).path===file)return JSON.stringify({action:'write',path:file,content,expectedHash:last.toolResult.hash||null});return JSON.stringify({action:'read',path:file});}
  return JSON.stringify(actions.some(item=>item.action==='run')?{action:'finish',summary:'模型声称测试通过，需核对实际记录'}:{action:'run',script:'test'});
 }};
 const cli=path.join(root,'cli.cjs');fs.writeFileSync(cli,`if(process.argv.includes('--version')){console.log('codex fixture');process.exit(0);}process.stdin.resume();process.stdin.on('end',()=>{require('node:fs').writeFileSync('source/cli.txt','实际子进程写入','utf8');console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'已保存CLI文件；未执行测试'}}));});`,'utf8');
 const projects=createFactoryProjects({app,aiService,codingExecutable:process.execPath,codingArguments:[cli]}),requirements=createFactoryRequirements({app,projects}),chat=createFactoryConversations({app,projects,requirements});
 const base=requirements.roleLibrary.list().find(item=>item.kind==='development');let role=requirements.roleLibrary.save({...base,id:undefined,builtin:undefined,name:'委派开发',prompt:'DEV_V1',kind:'development',executor:'model',mcpToolRefs:[],skillIds:[]});roleId=role.id;
 const refs=()=>[chat.referenceCatalog().find(item=>item.id===roleId)];
 async function wait(id){for(let n=0;n<400;n++){const value=chat.get(id);if(value.status!=='running')return value;await delay(20);}throw Error('开发委派等待超时');}
 try{
  const denied=chat.create();chat.send({id:denied,text:'未授权开发',references:refs()});let value=await wait(denied);assert.equal(value.status,'failed');assert.match(value.error,/未允许/);assert(!value.workspace);
  const id=chat.create();chat.send({id,text:'开发并测试',references:refs(),allowDevelopment:true});role=requirements.roleLibrary.save({...role,prompt:'DEV_V2',expectedRevision:role.revision});value=await wait(id);assert.equal(value.status,'idle',value.error);assert(freezeSeen);assert.equal(value.roleCalls[0].capability,'workspace');assert.equal(value.roleCalls[0].status,'completed');assert.equal(value.roleCalls[0].scriptEvidence[0].exitCode,0);assert.equal(value.workspace.runs.find(item=>item.parentRunId===value.roleCalls[0].runId).exitCode,0);assert.equal(fs.readFileSync(path.join(value.workspace.root,'source/sum.cjs'),'utf8'),'module.exports=(a,b)=>a+b;');const projectId=value.workspace.id;
  chat.send({id,text:'继续开发',references:refs(),allowDevelopment:true});value=await wait(id);assert.equal(value.status,'idle',value.error);assert.equal(value.workspace.id,projectId);assert.equal(value.roleCalls.length,2);assert(!projects.get(projectId).sopOwner);
  holdSummary=true;const summary=chat.create();chat.send({id:summary,text:'完成后停止汇总',references:refs(),allowDevelopment:true});for(let n=0;n<200&&chat.get(summary).roleCalls[0]?.status!=='completed';n++)await delay(20);assert.equal(chat.get(summary).roleCalls[0].status,'completed');assert.doesNotThrow(()=>chat.stop({id:summary}));value=await wait(summary);assert.equal(value.status,'stopped');holdSummary=false;
  mode='fail';const failed=chat.create();chat.send({id:failed,text:'执行失败的测试',references:refs(),allowDevelopment:true});value=await wait(failed);assert.equal(value.status,'failed');assert.match(value.error,/脚本尚未全部通过/);assert.equal(value.roleCalls[0].scriptEvidence[0].exitCode,7);assert.equal(value.roleCalls[0].status,'failed');assert(!projects.get(value.workspace.id).sopOwner);
  mode='hold';const stopped=chat.create();chat.send({id:stopped,text:'等待取消',references:refs(),allowDevelopment:true});for(let n=0;n<100&&!chat.get(stopped).roleCalls[0]?.runId;n++)await delay(20);value=chat.get(stopped);assert(value.roleCalls[0].runId,'运行中角色记录包含runId');chat.stop({id:stopped});value=await wait(stopped);assert.equal(value.status,'stopped');assert.equal(value.roleCalls[0].status,'stopped');assert(!projects.get(value.workspace.id).sopOwner);
  mode='pass';role=requirements.roleLibrary.save({...role,executor:'codex',expectedRevision:role.revision});const native=chat.create();chat.send({id:native,text:'原生CLI委派',references:refs(),allowDevelopment:true});value=await wait(native);assert.equal(value.status,'idle',value.error);assert.equal(value.roleCalls[0].executor,'codex');assert.equal(fs.readFileSync(path.join(value.workspace.root,'source/cli.txt'),'utf8'),'实际子进程写入');assert.match(value.roleCalls[0].output,/未运行项目脚本/);
  role=requirements.roleLibrary.save({...role,runtime:'docker',dockerImage:'fixture/local:1',expectedRevision:role.revision});const docker=chat.create();chat.send({id:docker,text:'Docker委派',references:refs(),allowDevelopment:true});value=await wait(docker);assert.equal(value.status,'failed');assert.match(value.error,/Docker|docker|容器/);assert(!value.workspace);
  assert.equal(createFactoryConversations({app,projects,requirements}).get(id).roleCalls.length,2);
  console.log('开发委派通过：本轮许可、冻结角色、真实文件/真实npm测试、复用工作区、失败退出码不可冒充通过、运行中日志、停止释放、原生CLI实际进程、Docker不可用时明确报错及重启记录。CLI为协议替身，未替代真实平台验收。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
