const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {fixtureSkillUsage}=require('./factory-sop-model-fixture.cjs');
const {createFactoryStaticPreview}=require('../electron/services/factoryStaticPreview.cjs');

async function verify(root){
 const previewHtml=`<button onclick="localStorage.setItem('score',5);this.textContent=5">保存成绩</button>
 <script>const score=localStorage.getItem('score');if(score)document.querySelector('button').textContent=score;</script>`;
 const app={getPath:()=>root};
 const previews=createFactoryStaticPreview({app,openExternal:async()=>{}});
 const base={scope:'实现模块',acceptance:'运行声明的检查'};
 const modules=[
  {...base,id:'api',name:'数据接口',checks:['test']},
  {...base,id:'ui',name:'录入页面',dependencies:['api'],checks:['test','build'],previewRoute:'/students',previewEntry:'source/dist/index.html'},
  {...base,id:'blocked',name:'受阻模块'},
  {...base,id:'dependent',name:'依赖模块',dependencies:['blocked']},
  {...base,id:'independent',name:'独立日志',checks:['test']},
  {...base,id:'alpha',name:'格式化模块',checks:['test'],parallelFile:'source/src/alpha/format.cjs'},
  {...base,id:'beta',name:'汇总模块',checks:['test'],parallelFile:'source/src/beta/total.cjs'},
  {...base,id:'repairable',name:'待修独立校验',checks:['test:repair']},
 ];
 let simultaneous=0,peak=0;
 const aiService={chat:async({messages,responseMetaCallback})=>{
  responseMetaCallback?.({usage:{prompt_tokens:100,prompt_cache_hit_tokens:40}});
  const system=messages[0].content;
  const skillUsage=fixtureSkillUsage(system);
  if(system.startsWith('你是执行问题诊断助手'))return JSON.stringify({analysis:'命令失败',steps:['核对本地文件'],impact:'仅当前模块',decision:'continue',decisionReason:'routine'});
  const {task}=JSON.parse(messages[1].content);
  const pilotFile=task.match(/本轮只新增 (source\/src\/[^。]+)/)?.[1];
  if(pilotFile){
   if(messages.some(message=>message.role==='assistant'&&message.content.includes('"write"')))return '{"action":"finish","summary":"隔离结果"}';
   simultaneous++;peak=Math.max(peak,simultaneous);await delay(70);simultaneous--;
   return JSON.stringify({action:'write',skillUsage,path:pilotFile,expectedHash:null,content:'module.exports=()=>5;'});
  }
  if(task.startsWith('独立复核并行合并')){
   const paths=['source/src/alpha/format.cjs','source/src/beta/total.cjs'];
   const unread=paths.find(file=>!messages.some(message=>message.role==='assistant'&&message.content.includes(file)));
   return JSON.stringify(unread?{action:'read',path:unread}:{action:'finish',summary:'复核通过',decision:'approve',issues:[]});
  }
  const heading=task.match(/【本批模块】([^\n]+)/)?.[1];
  if(heading==='受阻模块')return JSON.stringify({action:'read',path:'source/missing.ts'});
  const wanted=heading?[
   ...(heading==='数据接口'?[
    ['source/package.json',JSON.stringify({scripts:{test:'node --test score.test.cjs',build:'node build.cjs','test:repair':'node repair-check.cjs'}})],
    ['source/repair-check.cjs','if(!require("node:fs").existsSync("repair.flag"))process.exit(2);'],
    ['source/score.test.cjs','require("node:test")("保存成绩",()=>require("node:assert/strict").equal(2+3,5));'],
    ['source/build.cjs','const fs=require("node:fs");setTimeout(()=>{fs.mkdirSync("dist",{recursive:true});fs.writeFileSync("dist/index.html",'+JSON.stringify(previewHtml)+');},600);'],
   ]:[]),...(heading==='待修独立校验'&&task.includes('【本批修复】')?[['source/repair.flag','ready']]:[]),
   ['implementation.md','# 本批报告\n'+heading+(task.includes('【本批修复】')?'已修复':'')],
  ]:[['development-plan.md',JSON.stringify({modules})]];
  const pairs=messages.slice(2).map(message=>{try{return JSON.parse(message.content);}catch{return {};}});
  for(const [file,content] of wanted){
   if(pairs.some(item=>['write','append'].includes(item.action)&&item.path===file))continue;
   const previous=pairs.at(-2);
   if(previous?.action==='read'&&previous.path===file)return JSON.stringify({action:'write',skillUsage,path:file,content,expectedHash:pairs.at(-1).toolResult?.hash||null});
   return JSON.stringify({action:'read',path:file});
  }
  if(heading==='待修独立校验'&&task.includes('【本批修复】')&&!pairs.some(item=>item.action==='run'))return JSON.stringify({action:'run',script:'test:repair'});
  return JSON.stringify({action:'finish',summary:'本批完成'});
 }};
 const projects=createFactoryProjects({app,aiService});
 const requirements=createFactoryRequirements({app,projects,staticPreviews:previews});
 const id=requirements.create({title:'自动推进样例',description:'开发成绩录入界面与独立模块',workflowId:'personal-full-delivery',sourceMode:'new',executor:'model'});
 const file=path.join(root,'workspace/factory-requirements',id+'.json');
 const task=JSON.parse(fs.readFileSync(file,'utf8'));
 task.workflow.nodes=task.workflow.nodes.filter(node=>node.id==='implement');
 task.workflow.edges=[];
 fs.writeFileSync(file,JSON.stringify(task),'utf8');
 async function paused(){
  for(let i=0;i<700;i++){
   const value=requirements.get(id);
   if(value.status!=='running'){assert.equal(value.status,'paused',value.error);return value;}
   await delay(20);
  }
  throw Error('等待批次超时');
 }
 try{
  requirements.start({id});
  let value=await paused();
  requirements.developmentUpdate({id,expectedRevision:value.developmentPlan.revision,action:'start',mode:'all'});
  let pending;
  for(let i=0;i<500;i++){
   const current=requirements.get(id);
   const batch=current.developmentPlan.batches.at(-1);
   if(batch.moduleIds.includes('ui')&&batch.pendingVerification&&batch.verification?.some(check=>check.script==='test'&&check.status==='passed')){
    pending=batch;
    break;
   }
   await delay(20);
  }
  assert(pending,'先取得一条核验回执再模拟中断');
  const verifiedRun=pending.verification[0].runId;
  requirements.stop({id});
  for(let i=0;i<200;i++){
   try{requirements.start({id});break;}
   catch(error){if(i===199)throw error;await delay(20);}
  }
  value=await paused();
  const [api,ui]=value.developmentPlan.batches;
  assert.equal(ui.verification.find(check=>check.script==='test').runId,verifiedRun,'同一源码基线应复用已通过的脚本回执');
  assert.equal(ui.runId,pending.pendingVerification.runId,'续跑检查应复用完成的编码结果');
  assert.equal(api.decision,'verified');
  assert.equal(api.verification[0].exitCode,0);
  assert(api.execution.usage.cachedTokens>0);
  assert.equal(ui.status,'review');
  assert(ui.previewId,ui.previewError);
  const url=await previews.url(ui.previewId);
  const redirect=await fetch(url,{redirect:'manual'});
  assert.equal(redirect.headers.get('location'),'/students');
  const html=await fetch(new URL('/students',url),{headers:{Accept:'text/html',Cookie:redirect.headers.get('set-cookie').split(';')[0]}}).then(reply=>reply.text());
  assert.match(html,/保存成绩/);
  if(process.versions.electron){
   const {BrowserWindow}=require('electron');
   const browser=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true}});
   try{
    await browser.loadURL(url);
    const result=await browser.webContents.executeJavaScript('document.querySelector("button").click(); document.querySelector("button").textContent');
    assert.equal(result,'5','真实 Electron 页面点击后应更新内容');
    const loaded=new Promise(resolve=>browser.webContents.once('did-finish-load',resolve));
    browser.reload();
    await loaded;
    assert.equal(await browser.webContents.executeJavaScript('document.querySelector("button").textContent'),'5','刷新后仍能查看样例保存的成绩');
   }finally{browser.destroy();}
  }
  requirements.developmentUpdate({id,expectedRevision:value.developmentPlan.revision,action:'approve'});
  value=await paused();
  assert.equal(value.pendingDecision,undefined);
  assert.equal(value.developmentPlan.batches.find(batch=>batch.moduleIds.includes('blocked')).status,'parked');
  assert.equal(value.developmentAction,'blocked');
  assert.equal(value.developmentPlan.modules.find(module=>module.id==='blocked').status,'pending');
  const parallel=value.developmentPlan.batches.find(batch=>batch.moduleIds.length===2);
  const repairs=value.developmentPlan.batches.filter(batch=>batch.moduleIds.includes('repairable'));
  assert.equal(repairs.length,2,'失败的真实检查只自动触发一次定向修复');
  assert.equal(repairs[0].verification[0].exitCode,2);
  assert.equal(repairs[1].decision,'verified');
  assert.equal(parallel.decision,'verified',parallel.parallelError);
  assert.deepEqual(parallel.moduleIds,['alpha','beta']);
  assert.equal(peak,2,'两个隔离工作区须实际同时执行');
  const runs=value.attempts.filter(item=>item.kind==='parallel-pilot');
  assert.equal(new Set(runs.map(item=>item.projectId)).size,3,'两个开发副本和一个组合验证副本');
  assert.equal(projects.readFile({id:value.projectId,file:'source/src/alpha/format.cjs'}).content,'module.exports=()=>5;');
  assert.equal(projects.readFile({id:value.projectId,file:'source/src/beta/total.cjs'}).content,'module.exports=()=>5;');
  assert.deepEqual(value.developmentPlan.queuedModuleIds,['dependent']);
  assert(JSON.parse(fs.readFileSync(file,'utf8')).parkedExecution);
  assert(!value.parkedExecution);
  const {publishDevelopmentPilot}=require('../electron/services/factoryDevelopmentPilot.cjs');
  const workspace=projects.get(value.projectId);
  assert.throws(()=>publishDevelopmentPilot(workspace,[
   {file:'source/src/alpha/rollback.cjs',content:'fixture'},
   {file:'source/src/alpha/format.cjs',content:'unexpected overwrite'},
  ]));
  assert(!fs.existsSync(path.join(workspace.root,'source/src/alpha/rollback.cjs')));
  assert.equal(projects.readFile({id:value.projectId,file:'source/src/alpha/format.cjs'}).content,'module.exports=()=>5;');
  console.log('自动推进通过：真实脚本、冻结预览、首个页面人工复核、受阻模块检查点及独立批次推进。');
 }finally{previews.close();}
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'软件工厂自动推进-'));
const electronApp=process.versions.electron?require('electron').app:undefined;
electronApp?.setPath('userData',root);
electronApp?.on('window-all-closed',()=>{});
Promise.resolve(electronApp?.whenReady()).then(()=>verify(root)).catch(error=>{console.error(error);process.exitCode=1;})
 .finally(()=>{fs.rmSync(root,{recursive:true,force:true});electronApp?.exit(process.exitCode||0);});
