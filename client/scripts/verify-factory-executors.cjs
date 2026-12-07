const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {executors,executorArgs,executorResult}=require('../electron/services/factoryCodingExecutors.cjs');const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
(async()=>{
 assert.deepEqual(executors.map(item=>item.id),['codex','claude','gemini','opencode','qwen']);
 for(const item of executors){assert(item.installUrl.startsWith('https://'));const args=executorArgs(item.id,{model:'fixture-model',review:true});assert(args.includes('fixture-model'));assert(!args.some(arg=>/yolo|bypass|dangerously/.test(arg)));}
 assert(executorArgs('claude',{review:true}).includes('plan'));assert(executorArgs('gemini',{review:true}).includes('plan'));assert(executorArgs('qwen',{review:true}).includes('plan'));assert(executorArgs('opencode',{review:true}).includes('plan'));
 assert.equal(executorResult('codex',JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'done'}})).result,'done');
 assert.equal(executorResult('claude',JSON.stringify({type:'result',result:'done',is_error:false})).result,'done');
 assert.equal(executorResult('gemini',JSON.stringify({response:'done'})).result,'done');
 assert.equal(executorResult('qwen',JSON.stringify([{type:'result',result:'done'}])).result,'done');
 assert.equal(executorResult('opencode',JSON.stringify({type:'text',part:{text:'done'}})).result,'done');
 assert(executorResult('gemini',JSON.stringify({error:{message:'failure'}})).error);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'执行器检测回归-'));const repo=path.join(root,'code');fs.mkdirSync(repo);
 try{const service=createFactoryProjects({app:{getPath:()=>path.join(root,'state')},dialog:{showOpenDialog:async()=>({filePaths:[repo]})}});const project=await service.open();
 assert.throws(()=>service.startCoding({id:project.id,executor:'claude',request:'不应启动'}),/先检测/);
 assert.throws(()=>service.startCoding({id:project.id,executor:'unknown',request:'不应启动'}),/无效/);
 assert.equal(service.get(project.id).runs.length,0);
 assert.equal(service.executors().length,5);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
 console.log('五类CLI独立参数、结果与错误解析、官方安装入口、未检测调用拦截及未知执行器拒绝通过。未安装CLI不计为真实运行通过。');
})().catch(error=>{console.error(error);process.exitCode=1;});
