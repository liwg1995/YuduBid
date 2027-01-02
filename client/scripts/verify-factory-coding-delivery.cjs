const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { codingDiagnostic } = require('../electron/services/factoryCodingDiagnostics.cjs');
(async () => {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'编码交付流程-'));
 const repo=path.join(root,'项目');fs.mkdirSync(repo);
 const cli=path.join(root,'cli.cjs');
 fs.writeFileSync(cli,`const fs=require('node:fs');if(process.argv.includes('--version')){console.log('fixture cli');process.exit(0);}let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{
 const message=(text)=>console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}));
 if(input.includes('你是独立代码评审者')) {if(!process.argv.includes('--read-only')){process.exitCode=8;return;}message(input.includes('INVALID_REVIEW')?'非JSON结论':JSON.stringify({decision:input.includes('REVIEW_CHANGES')&&Number(fs.readFileSync('.cache/count','utf8'))===1?'changes':'approve',issues:input.includes('REVIEW_CHANGES')&&Number(fs.readFileSync('.cache/count','utf8'))===1?['sum.cjs 请修订边界']:[]}));return;}
 if(input.includes('HOLD')){console.log('ready');setInterval(()=>{},100);return;}
 if(input.includes('MODEL_ERROR')){console.log(JSON.stringify({type:'turn.failed',error:{message:'model_not_found: model not supported'}}));return;}
 fs.mkdirSync('.cache',{recursive:true});let count=fs.existsSync('.cache/count')?Number(fs.readFileSync('.cache/count','utf8')):0;fs.writeFileSync('.cache/count',String(++count));
 fs.writeFileSync('sum.cjs',input.includes('ALWAYS_FAIL')||(input.includes('REWORK_TEST')&&count===1)?'module.exports=(a,b)=>a-b;':'module.exports=(a,b)=>a+b;');message('完成编码');});`,'utf8');
 fs.writeFileSync(path.join(repo,'package.json'),JSON.stringify({scripts:{test:'node --test sum.test.cjs'}}),'utf8');
 fs.writeFileSync(path.join(repo,'sum.cjs'),'module.exports=(a,b)=>a-b;','utf8');
 fs.writeFileSync(path.join(repo,'sum.test.cjs'),"const assert=require('node:assert/strict');require('node:test')('sum',()=>assert.equal(require('./sum.cjs')(2,3),5));",'utf8');
 const aiService={chat:async({messages})=>{const task=JSON.parse(messages[1].content).task;const actions=messages.filter(m=>m.role==='assistant').map(m=>{try{return JSON.parse(m.content)}catch{return {}}});if(!actions.some(a=>a.action==='read'))return JSON.stringify({action:'read',path:'sum.cjs'});if(task.includes('INVALID_REVIEW'))return JSON.stringify({action:'finish',summary:'评审结论无效',decision:'invalid',issues:[]});const changes=task.includes('REVIEW_CHANGES')&&Number(fs.readFileSync(path.join(repo,'.cache/count'),'utf8'))===1;return JSON.stringify({action:'finish',summary:'已实际读取代码',decision:changes?'changes':'approve',issues:changes?['sum.cjs 请修订边界']:[]});}};
 const options={aiService,app:{getPath:()=>path.join(root,'state')},dialog:{showOpenDialog:async()=>({filePaths:[repo]})},codingExecutable:process.execPath,codingArguments:[cli]};
 const service=createFactoryProjects(options); const project=await service.open();const id=project.id;await service.codingStatus('codex');
 const start=(request)=>service.delivery.start({id,request,model:'fixture-model',script:'test',packageHash:project.packageHash});
 async function settled(){for(let n=0;n<300;n++){const p=service.get(id);if(p.delivery.status!=='running')return p;await delay(50);}throw Error('流程等待超时');}
 try {
  const first=start('REWORK_TEST 修复加法');
  assert.throws(()=>service.startCoding({id,request:'并发修改'}),/流程|正在执行/);
  let value=await settled();assert.equal(value.delivery.status,'waiting');assert.equal(value.delivery.attempt,2);
  assert.equal(value.runs.filter(run=>run.deliveryId===first&&run.script==='test').length,2);
  assert(value.runs.some(run=>run.script==='test'&&run.status==='failed'));assert(value.runs.some(run=>run.script==='test'&&run.status==='passed'));
  assert.equal(value.runs[0].model,'fixture-model');assert(value.runs.filter(run=>run.review).every(run=>run.executor==='model'));
  fs.appendFileSync(path.join(repo,'sum.cjs'),'// external');
  await assert.rejects(()=>service.delivery.review({id,deliveryId:first,decision:'approve'}),/源码已变化/);
  await service.delivery.review({id,deliveryId:first,decision:'return',note:'恢复并重新核对代码'});
  value=await settled();assert.equal(value.delivery.status,'waiting');
  await service.delivery.review({id,deliveryId:first,decision:'approve',note:'验收通过'});
  assert.equal(service.get(id).delivery.status,'completed');
  const restored=createFactoryProjects(options);assert.equal(restored.get(id).delivery.status,'completed');
  fs.rmSync(path.join(repo,'.cache'),{recursive:true,force:true});
  start('REVIEW_CHANGES 修订代码');value=await settled();assert.equal(value.delivery.status,'waiting');assert.equal(value.delivery.attempt,2);service.delivery.stop({id,deliveryId:value.delivery.id});
  assert.equal(service.get(id).deliveryHistory.length,1);
  start('ALWAYS_FAIL');value=await settled();assert.equal(value.delivery.status,'failed');assert.equal(value.delivery.attempt,2);
  start('INVALID_REVIEW');value=await settled();assert.equal(value.delivery.status,'failed');assert(/评审.*(格式|结构化)|结论格式/.test(value.delivery.error));
  const rejected = value.runs.filter(run => run.deliveryId === value.delivery.id);
  assert.equal(value.delivery.stage,'review');
  assert.equal(rejected.length,2,'评审格式异常后不能重新编码或进入验收测试');
  const review = rejected.at(-1);
  assert.equal(review.review,true);
  assert.equal(review.status,'failed');
  assert.equal(review.recovery.diagnosticCode,'FACTORY_TOOL_PROTOCOL');
  assert.equal(review.events.filter(step=>step.action==='format-retry').length,2,'只对模型的错误格式进行两次纠正');
  assert.equal(review.events.filter(step=>step.action==='read'&&step.phase==='completed').length,1,'格式错误不应从头再读源码');
  start('MODEL_ERROR');value=await settled();assert.equal(value.delivery.status,'failed');assert.equal(value.runs.at(-1).diagnostic.code,'model-unavailable');
  const hold=start('HOLD');await delay(150);service.delivery.stop({id,deliveryId:hold});await delay(300);assert.equal(service.get(id).delivery.status,'stopped');
  const storage=path.join(options.app.getPath(),'workspace','factory-projects',id+'.json');const saved=JSON.parse(fs.readFileSync(storage,'utf8'));saved.delivery.status='running';fs.writeFileSync(storage,JSON.stringify(saved),'utf8');
  assert.equal(createFactoryProjects(options).get(id).delivery.status,'interrupted');
  assert.equal(codingDiagnostic('request timed out model_not_found').code,'model-unavailable');
  console.log('编码/只读评审/真实npm测试/自动返工上限、结构化结论、源码变化拦截验收、人工返工、任务级模型、停止与重启恢复通过。执行器为本地协议替身，不代表真实模型通过。');
 }finally{try{const p=service.get(id);if(['running','waiting'].includes(p.delivery?.status))service.delivery.stop({id,deliveryId:p.delivery.id});}catch{}await delay(200);fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
