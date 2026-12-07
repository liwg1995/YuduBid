const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const assert=require('node:assert/strict');const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'需求SOP回归-'));const app={getPath:()=>root};
 const aiService={chat:async({messages})=>{
  const task=JSON.parse(messages[1].content).task;const phase=task.match(/当前节点：([^。]+)/)?.[1];
  const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(messages.at(-1).content);
  const response=value=>JSON.stringify(value);
  const ensure=(file,content)=>{if(actions.some(item=>item.action==='write'&&item.path===file))return null;const previous=actions.at(-1);if(previous?.action==='read'&&previous.path===file)return {action:'write',path:file,content,expectedHash:last.toolResult.hash||null};return {action:'read',path:file};};
  const content={需求定型:[['requirement.md','# 需求\n实现加法，并验证2+3=5。']],方案设计:[['design.md','# 设计\nsource/sum.cjs提供CommonJS加法函数。']],开发实现:[['source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"],['implementation.md','# 实现\n已保存加法函数与测试，等待独立测试节点执行。']],独立评审:[['review.md','# 独立评审\n源码实现加法，测试断言2+3=5，无阻塞问题。']],测试验证:[['test-report.md','# 测试报告\nnpm run test实际执行成功，退出码0。']],交付汇总:[['delivery.md','# 交付\n源码位于source/，需求设计评审和真实测试报告均已形成。']]}[phase];
  if(phase==='独立评审'&&!actions.some(item=>item.action==='read'&&item.path==='requirement.md'))return response({action:'read',path:'requirement.md'});
  if(phase==='测试验证'&&!actions.some(item=>item.action==='run'))return response({action:'run',script:'test'});
  for(const [file,body]of content||[]){const next=ensure(file,body);if(next)return response(next);}
  return response({action:'finish',summary:'本节点实际产物已保存',decision:'approve',issues:[]});
 }};
 const projects=createFactoryProjects({app,aiService});const req=createFactoryRequirements({app,projects});
 async function wait(id){for(let n=0;n<300;n++){const task=req.get(id);if(task.status!=='running')return task;await delay(30);}throw Error('等待SOP超时');}
 try{
  assert.deepEqual(req.workflows()[0].nodes.map(n=>n.id),['clarify','design','implement','review','test','accept','mr','deliver']);
  assert.equal(req.workflows()[0].nodes[5].name,'交付复核');
  assert.throws(()=>req.create({title:'修复',description:'修复错误',workflowId:'issue-fix-production',sourceMode:'new'}),/必须/);
  const id=req.create({title:'从零实现加法',description:'编写可测试的加法模块',workflowId:'generic-backend-delivery',sourceMode:'new'});
  assert.equal(req.get(id).workspace,undefined);
  req.start({id});let task=await wait(id);assert.equal(task.status,'waiting',task.error);assert.equal(task.nodes[task.cursor].id,'accept');
  assert.deepEqual(task.artifacts.map(item=>item.nodeId),['clarify','design','implement','review','test']);
  assert(task.workspace.runs.some(item=>item.parentRunId&&item.script==='test'&&item.exitCode===0));
  assert.throws(()=>projects.startCoding({id:task.workspace.id,request:'绕过需求运行'}),/需求标准流程/);
  assert.equal(fs.readFileSync(path.join(task.workspace.root,'source','sum.cjs'),'utf8'),'module.exports=(a,b)=>a+b;');
  await req.review({id,decision:'return',note:'重新核对实现与测试'});task=await wait(id);assert.equal(task.status,'waiting',task.error);
  assert.equal(task.attempts.filter(item=>item.nodeId==='clarify').length,1);
  await req.review({id,decision:'approve',note:'个人复核通过'});task=await wait(id);assert.equal(task.status,'completed',task.error);
  assert.equal(task.artifacts.at(-2).path,'mr-body.md');assert.equal(task.artifacts.at(-1).path,'delivery.md');
  assert(task.artifacts.at(-2).content.includes('未推送'));
  const product=req.create({title:'产品方案',description:'编制方案',workflowId:'generic-product-delivery',sourceMode:'new'});req.start({id:product});let productTask=await wait(product);assert.equal(productTask.status,'waiting',productTask.error);assert(!productTask.attempts.some(item=>['implement','test'].includes(item.nodeId)));await req.review({id:product,decision:'approve'});productTask=await wait(product);assert.equal(productTask.status,'completed',productTask.error);assert(!productTask.artifacts.some(item=>item.nodeId==='mr'));
  const source=path.join(root,'原项目');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'existing.txt'),'原始源码','utf8');fs.writeFileSync(path.join(source,'.env'),'secret','utf8');
  const selecting=createFactoryProjects({app,aiService,dialog:{showOpenDialog:async()=>({filePaths:[source]})}});const sourceProject=await selecting.open();
  const second=req.create({title:'修改已有项目',description:'增加加法模块',workflowId:'generic-backend-delivery',sourceMode:'existing',sourceProjectId:sourceProject.id});req.start({id:second});let other=await wait(second);assert.equal(other.status,'waiting',other.error);assert.equal(fs.readFileSync(path.join(source,'existing.txt'),'utf8'),'原始源码');assert(!fs.existsSync(path.join(other.workspace.root,'source','.env')));req.stop({id:second});
  console.log('LoopForge四模板节点顺序、按需新建工作区、隔离导入已有源码、需求设计先于开发、真实npm测试、个人复核退回目标和本地交付分支通过。');
 }finally{for(const item of req.list()){if(['running','waiting'].includes(item.status))try{req.stop({id:item.id});}catch{}}await delay(100);fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
