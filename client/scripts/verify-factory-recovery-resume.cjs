const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs'),{createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
async function verify(failureKind){const root=fs.mkdtempSync(path.join(os.tmpdir(),'故障续接 中文-')),app={getPath:()=>root};try{let resume=false,sawCheckpoint=false,writes=0;
 const model={chat:async({messages})=>{
 if(messages[0].content.startsWith('你是执行问题诊断助手'))return JSON.stringify({analysis:'执行未推进',steps:['保留并核对当前文件'],impact:'当前工作区',decision:'continue',decisionReason:'routine'});
 const input=JSON.parse(messages[1].content),actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));if(!resume){if(!actions.length)return JSON.stringify({action:'write',path:'requirement.md',content:'# 已有需求\n保留原内容。',expectedHash:null});if(failureKind==='stalled')return JSON.stringify({action:'read',path:'requirement.md',limit:200});if(failureKind==='output_limit')throw Object.assign(Error('模型输出达到 Token 上限被截断'),{code:'FACTORY_OUTPUT_TRUNCATED'});throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}});}
  sawCheckpoint ||= Boolean(input.previousCheckpoint?.operations.some(item=>item.action==='write'&&item.path==='requirement.md'));
  assert.equal(input.recoveryPlan?.failureKind,failureKind,'点击继续后传入已确认的恢复方案');
  if(failureKind==='stalled')assert.equal(input.recoveryPlan.focusFile,'requirement.md');
  if(!actions.length)return JSON.stringify({action:'read',path:'requirement.md'});
  if(!actions.some(item=>item.action==='append')){const result=JSON.parse(messages.at(-1).content).toolResult;writes++;return JSON.stringify({action:'append',path:'requirement.md',content:'\n继续补齐验收范围。',expectedHash:result.hash});}
  return JSON.stringify({action:'finish',summary:'已核对原文件并继续。'});
 }};
 const projects=createFactoryProjects({app,aiService:model}),requirements=createFactoryRequirements({app,projects});
 const id=requirements.create({title:'恢复示例',description:'生成需求文档',workflowId:'personal-full-delivery',sourceMode:'new',executor:'model'}),file=path.join(root,'workspace','factory-requirements',id+'.json');const raw=JSON.parse(fs.readFileSync(file,'utf8'));raw.roles=raw.roles.map(role=>({...role,skills:[]}));raw.workflow.nodes=[raw.workflow.nodes.find(node=>node.id==='clarify'),{id:'confirm',name:'确认需求',type:'approval'}];raw.workflow.edges=[{source:'clarify',target:'confirm',when:'success'}];fs.writeFileSync(file,JSON.stringify(raw),'utf8');
 async function wait(status){for(let n=0;n<500;n++){const value=requirements.get(id);if(value.status!=='running'){assert.equal(value.status,status,value.error);await new Promise(r=>setTimeout(r,20));return requirements.get(id);}await new Promise(r=>setTimeout(r,10));}throw Error('等待超时');}
 requirements.start({id});
 let task=await wait('failed');
 const run=task.workspace.runs.at(-1);
 assert.equal((run.question?.recovery||run.recovery).failureKind,failureKind);
 assert(run.executionCheckpoint.operations.some(item=>item.path==='requirement.md'));
 assert(!run.question);assert(!task.pendingDecision);
 if(failureKind==='stalled'){
  const metaPath=path.join(root,'workspace','factory-projects',task.projectId+'.json');
  const project=JSON.parse(fs.readFileSync(metaPath,'utf8'));
  const previous=project.runs.find(item=>item.id===run.id);
  const question=require('../electron/services/factoryQuestions.cjs').required([{id:'recovery',question:'是否按处理建议继续当前任务？'}]).question;
  question.kind='recovery';
  question.recovery={...run.recovery,reason:'连续两次自动调整均未取得有效进展，已保留进度。'};
  Object.assign(previous,{status:'waiting',question});delete previous.recovery;
  fs.writeFileSync(metaPath,JSON.stringify(project),'utf8');
  const paused=JSON.parse(fs.readFileSync(file,'utf8'));
  Object.assign(paused,{status:'paused',pendingDecision:question.id,technicalRecovery:'stalled'});
  delete paused.resumeExecution;
  fs.writeFileSync(file,JSON.stringify(paused),'utf8');
  task=requirements.get(id);
  assert.equal(task.status,'failed');
  assert(!task.pendingDecision);
  assert(task.resumeExecution?.checkpoint.operations.some(item=>item.action==='write'));
 }
 resume=true;
 requirements.start({id});
 task=await wait('waiting');assert(sawCheckpoint,'新一轮必须取得上一轮实际操作记录');assert.equal(writes,1);assert.equal(projects.readFile({id:task.projectId,file:'requirement.md'}).content,'# 已有需求\n保留原内容。\n继续补齐验收范围。');assert(!task.resumeExecution,'完成后清理本轮恢复上下文');
 }finally{fs.rmSync(root,{recursive:true,force:true});}}
(async()=>{await verify('connection');await verify('output_limit');await verify('stalled');console.log('故障续接通过：连接中断、持续截断和反复读取均保留既有文件，从检查点按真实 hash 分段续写后进入复核。');})().catch(error=>{console.error(error);process.exitCode=1;});
