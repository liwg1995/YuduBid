const assert=require('node:assert/strict');
const {factoryExecutionError,factoryModelBlocked}=require('../electron/utils/factoryExecutionError.cjs');
assert(factoryExecutionError(Error('You’ve reached the API rate limit for free users.')).includes('限流'));
assert(factoryExecutionError(Error('HTTP 429')).includes('前序产物'));
assert(factoryExecutionError(Error('Forbidden')).includes('拒绝访问'));
assert(factoryExecutionError(Error('status code: 403')).includes('模型使用权限'));
assert.equal(factoryExecutionError(Error('源码在复核后发生变化')),'源码在复核后发生变化');
assert.equal(factoryExecutionError(Error('step_429.md 文件不存在')),'step_429.md 文件不存在');
assert(factoryModelBlocked(Error('Insufficient Balance')));assert(factoryModelBlocked('Forbidden'));assert(factoryModelBlocked('并行节点未全部通过，父工作区保持原样。Forbidden'));assert(!factoryModelBlocked('源码发生变化'));assert(factoryExecutionError(Error('Insufficient Balance')).includes('余额'));
console.log('执行错误提示通过：真实限流/拒绝访问响应转中文，源码和普通文件错误保持原意。');
(async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');const root=fs.mkdtempSync(path.join(os.tmpdir(),'模型阻断恢复-'));
 try{
  let designCalls=0;const app={getPath:()=>root};const aiService={chat:async({messages})=>{const task=JSON.parse(messages[1].content).task;if(task.includes('当前节点：方案设计')){designCalls++;throw Error('Insufficient Balance');}return JSON.stringify(require('./factory-sop-model-fixture.cjs').factorySopModelReply(messages));}};
  const projects=require('../electron/services/factoryProjects.cjs').createFactoryProjects({app,aiService});const runtime=require('../electron/services/factoryRequirements.cjs').createFactoryRequirements({app,projects});const id=runtime.create({title:'模型额度阻断',description:'验证前序产物保留',workflowId:'generic-backend-delivery',sourceMode:'new'});runtime.start({id});
  for(let i=0;i<300&&runtime.get(id).status==='running';i++)await new Promise(r=>setTimeout(r,10));const task=runtime.get(id);assert.equal(task.status,'failed');assert.equal(designCalls,1,'额度阻断不得重复消耗重试');assert(task.error.includes('余额'));assert(task.artifacts.some(item=>item.path==='requirement.md'));console.log('模型额度阻断流程通过：只调用一次失败节点，保留前序产物，显示中文恢复提示。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
