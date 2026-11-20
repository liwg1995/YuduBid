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
 fs.writeFileSync(path.join(repo,'package.json'),JSON.stringify({scripts:{test:'node --test sum.test.cjs'}}),'utf8');fs.writeFileSync(path.join(repo,'sum.cjs'),'module.exports=(a,b)=>a-b;','utf8');fs.writeFileSync(path.join(repo,'sum.test.cjs'),"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));",'utf8');
 const service=createFactoryProjects(options);const p=await service.open();
 try{
  const deliveryId=service.delivery.start({id:p.id,executor:'model',request:'修复加法',script:'test',packageHash:p.packageHash});
  for(let n=0;n<200&&service.get(p.id).delivery.status==='running';n++)await delay(50);
  const value=service.get(p.id);assert.equal(value.delivery.status,'waiting');assert(value.runs.filter(item=>item.kind==='coding').every(item=>item.executor==='model'));assert.equal(value.runs.at(-1).exitCode,0);assert(calls>=4);
  await service.delivery.review({id:p.id,deliveryId,decision:'approve'});assert.equal(service.get(p.id).delivery.status,'completed');
  const stopped=createFactoryProjects({...options,aiService:{chat:({signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});})}});
  const runId=stopped.startCoding({id:p.id,request:'等待取消',executor:'model'});stopped.stop({id:p.id,runId});await delay(30);assert.equal(stopped.get(p.id).runs.at(-1).status,'stopped');
  console.log('已配置文本模型工具读取/实际写入、真实npm脚本、独立评审、源码验收和取消通过；无需任何编码CLI。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
