const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const batches=require('../electron/services/factoryDevelopmentBatches.cjs');
const modules=[{id:'api',name:'后端接口',scope:'实现一个接口',acceptance:'核对接口调用示例',dependencies:[]},{id:'ui',name:'前端页面',scope:'实现一个页面',acceptance:'打开HTML预览',dependencies:['api']},{id:'integration',name:'联调',scope:'连接接口与页面',layers:['frontend','backend'],acceptance:'检查实际请求',dependencies:['api','ui']}];
{
 const api={...modules[0],checks:['test:e2e']};
 const ui={...modules[1],previewRoute:'/students',checks:['test:e2e']};
 const batch={id:'ui-run',moduleIds:['ui'],runId:'code-run',status:'review',checksToRetry:['test:e2e']};
 const task={runtime:'native',workflow:{nodes:[{id:'test',type:'agent'}]},attempts:[],
  developmentPlan:{modules:[api,ui],batches:[batch]}};
 const scripts=['test:e2e','build','test:ui'].map(name=>({name}));
 const scoped=batches.batchChecks(task,batch,scripts);
 assert.deepEqual(scoped,{scripts:['test:ui','build'],retry:[],deferred:['test:e2e']});
 batch.deferredChecks=scoped.deferred;
 assert.deepEqual(batches.failedChecks(task,[{parentRunId:'code-run',script:'test:e2e',status:'failed',startedAt:'1'}]),[]);
 assert.deepEqual(batches.deferredChecks(task),['test:e2e']);
 const e2eFile='source/test/e2e.spec.ts';
 const useful={action:'read',path:'source/src/grades/service.ts'};
 const checkpoint={operations:[useful,...Array.from({length:8},()=>({action:'read',path:e2eFile})),
  {action:'run',script:'test:e2e'}],recentReads:[{path:e2eFile},{path:useful.path}],
  lastFailure:{action:'command',command:"sed source/src/teacher.service.ts | cat -A"},recovery:{focusFile:e2eFile,diagnosticCode:'FACTORY_READ_LOOP'}};
 const clean=batches.checkpointForModule(checkpoint,scoped);
 assert.deepEqual(clean.operations,[useful]);
 assert.deepEqual(clean.recentReads,[{path:useful.path}]);
 assert.equal(clean.recovery,undefined);
 assert.equal(clean.lastFailure,undefined);
 assert.equal(batches.checkpointForModule(checkpoint,{deferred:[]}),checkpoint);

 assert.deepEqual(batches.batchChecks({...task,runtime:'docker'},batch,scripts).scripts,['test:e2e']);
 assert.deepEqual(batches.batchChecks({...task,workflow:{nodes:[{id:'test',type:'sop'}]}},batch,scripts).deferred,[]);
 const directE2e='cd source && npx jest --config test/jest-e2e.json --runInBand';
 assert.equal(batches.deferredScriptForOperation({command:directE2e},scoped.deferred),'test:e2e');
 assert.equal(batches.deferredScriptForOperation({command:directE2e+' -t teacher'},scoped.deferred),undefined);
 assert.equal(batches.deferredScriptForOperation({command:'echo "npm run test:e2e"'},scoped.deferred),undefined);
 const oldHistory={operations:[useful,{action:'command',command:'cd source && npm run "test:e2e"'},
  {action:'command',command:directE2e}],
  lastFailure:{action:'run',script:'test:ui'},recovery:{evidence:{lastFailure:{action:'run',script:'test:e2e'},repeatedReads:[{path:e2eFile}]}}};
 const migrated=batches.checkpointForModule(oldHistory,scoped);
 assert.deepEqual(migrated.operations,[useful]);
 assert.equal(migrated.lastFailure,oldHistory.lastFailure,'保留当前模块有效失败');
 assert.equal(migrated.recovery,undefined);
 const file='implementation.md', paused={operations:[useful]};
 const attempts=[{nodeId:'implement',batchId:'previous',runId:'previous-run',round:3},
  {nodeId:'implement',batchId:'current',runId:'current-run',round:4},
  {nodeId:'implement',batchId:'current',runId:'check',kind:'revision-check',round:4}];
 const runs=[{id:'current-run',artifactPath:file,status:'stopped',executionCheckpoint:paused}];
 const oldTask={attempts,resumeExecution:{nodeId:'implement',batchId:'previous',artifactPath:file,checkpoint:{operations:[]}}};
 assert.equal(batches.resumeForNode(oldTask,'implement',file,'current',runs),paused);
 const older={operations:[],at:'2026-12-07T01:00:00.000Z',recovery:{diagnosticCode:'FACTORY_FOCUSED_VERIFICATION'}};
 const newer={...paused,at:'2026-12-07T01:01:00.000Z'};
 const retryRuns=[{...runs[0],executionCheckpoint:newer}];
 const sameBatch={...oldTask,resumeExecution:{...oldTask.resumeExecution,batchId:'current',checkpoint:older}};
 assert.equal(batches.resumeForNode(sameBatch,'implement',file,'current',retryRuns),newer,'兼容旧存档，重启后续接同一批较新的检查点');
 const enriched={...sameBatch,resumeExecution:{...sameBatch.resumeExecution,runId:'current-run'}};
 assert.equal(batches.resumeForNode(enriched,'implement',file,'current',retryRuns),older,'同一次执行保留已经补充处理方案的检查点');
 const fromEarlierRun={...enriched,resumeExecution:{...enriched.resumeExecution,runId:'earlier-attempt'}};
 assert.equal(batches.resumeForNode(fromEarlierRun,'implement',file,'current',retryRuns),newer);
 assert.equal(batches.resumeForNode(fromEarlierRun,'implement',file,'current',[]),older,'新执行尚未留下检查点时保留上一份进度');
 assert.equal(batches.resumeForNode(oldTask,'implement',file,'next',runs),undefined);
 assert.equal(batches.resumeForNode({...oldTask,resumeExecution:undefined,freshExecutionRound:5},'implement',file,'current',runs),undefined);

}
{
 const file='source/src/http.js',shared=['implementation.md','source/package.json','source/test/api.test.js','source/dist/ui.js'];
 const current={id:'ui',moduleIds:['ui'],status:'running'};
 const passed=script=>({script,status:'passed',exitCode:0});
 const api={id:'api',runId:'old',status:'completed',moduleIds:['api'],verification:[
  ...['test:flow','test:flow','test:ui','test:removed','test:all','test:e2e','test:ci','test:full','build','test','test:global','test:alias'].map(passed),
  {...passed('test:renamed'),runId:'renamed'}, {...passed('test:unrelated'),regressionFile:'source/src/elsewhere.js'},
  {script:'test:failed',status:'failed'},
 ]};
 const unrelated={...api,id:'else',runId:'else',verification:[passed('test:unrelated')]};
 const task={runtime:'native',attempts:[],developmentPlan:{modules,batches:[api,unrelated,current]}};
 const scripts=api.verification.filter(check=>check.script!=='test:removed').map(({script:name})=>({
  name,command:name==='test:global'?'node --test':name==='test:alias'?'npm test':'node --test '+name+'.js',
 }));
 const project={scripts,runs:[{id:'old',writtenFiles:[file,...shared]},{id:'else',writtenFiles:['source/src/elsewhere.js',...shared]},
  {id:'renamed',command:'node --test previous.js'}]};
 const checks={scripts:['test:ui'],deferred:['test','test:e2e']};
 const select=run=>[...batches.regressionChecks(task,project,batches.implementationFiles(task,project,task.developmentPlan.batches.at(-1),run),checks)];
 assert.deepEqual(select({id:'now',writtenFiles:[...shared,'source/frontend/http.js']}),[],'共同修改清单、报告和测试文件不触发其他模块的检查');
 const rewrite={id:'now',events:[{action:'command',fileChanges:[{file,after:'改写接口'}]}]};
 assert.deepEqual(select(rewrite),[['test:flow',file]],'仅补仍存在且通过的定向脚本，每项一次');
 api.status='revision';
 assert.deepEqual(select(rewrite),[],'未确认的批次不作为检查基线');
 api.status='completed';
 task.attempts.push({nodeId:'implement',batchId:current.id,runId:rewrite.id});
 project.runs.push(rewrite);
 task.developmentPlan.batches.push({id:'repair',revisionOf:current.id,status:'running',moduleIds:['ui']});
 assert.deepEqual(select({id:'new',writtenFiles:['implementation.md']}),[['test:flow',file]],'返工只补报告仍需核对本批之前覆盖的实现');
 api.execution={implementationFiles:[file]};
 Object.defineProperty(project.runs[0],'events',{get:()=>assert.fail('有改动路径记录时不应重复加载旧执行详情')});
 assert.deepEqual(select(rewrite),[['test:flow',file]]);
 api.verification=[{...passed('test:flow'),parallelFiles:[file]},{...passed('test:unrelated'),parallelFiles:['source/src/other.js']}];
 assert.deepEqual(select(rewrite),[['test:flow',file]],'只重跑确实涉及被改写文件的并行分支');
}
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'模块开发 中文-')),app={getPath:()=>root};try{
 const model={chat:async({messages})=>{const input=JSON.parse(messages[1].content);const missing=messages.at(-1).content.match(/请先用skill加载：(\[[^\n]+\])/);if(missing)return JSON.stringify({action:'skill',...JSON.parse(missing[1])[0]});
 const catalog=JSON.parse(messages[0].content.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)?.[1]||'[]');
 const skillUsage=catalog.filter(item=>item.requiresApplication).map(({id,defaultRole})=>({id,purpose:defaultRole==='backend-development'?'核对报告中的接口示例及错误响应':'核对页面范围并在报告中说明预览检查'}));
 const actions=messages.filter(item=>item.role==='assistant').map(item=>{try{return JSON.parse(item.content);}catch{return {};}}),planning=input.task.includes('制定分批开发计划'),file=planning?batches.planPath:'implementation.md';
 if(!planning&&input.task.includes('【本批模块】后端接口\n')&&!input.task.includes('补充接口示例')&&process.platform!=='win32'){
  if(!actions.some(item=>item.action==='finish'))return JSON.stringify({action:'finish',summary:'报告已保存'});
  if(!actions.some(item=>item.action==='command'))return JSON.stringify({action:'command',skillUsage,command:"printf '%s\\n' '# 命令写入的本批报告' > implementation.md"});
  return JSON.stringify({action:'finish',summary:'本批完成'});
 }
 if(!actions.some(item=>item.action==='read'&&item.path===file))return JSON.stringify({action:'read',path:file});
 if(!actions.some(item=>item.action==='write'&&item.path===file)){let previous;for(const message of messages){try{const data=JSON.parse(message.content);if(data.toolResult?.hash)previous=data.toolResult;}catch{}}
 return JSON.stringify({action:'write',skillUsage,path:file,expectedHash:previous?.hash||null,content:planning?'```json\n'+JSON.stringify({modules})+'\n```':'# 本批实现报告\n已保存本批代码；未执行测试。接口示例 GET /api/status。\n'+input.task.match(/【本批模块】([^\n]+)/)?.[1]});}
 return JSON.stringify({action:'finish',summary:planning?'计划已保存':'本批完成'});
 }};
 const projects=createFactoryProjects({app,aiService:model});let requirements=createFactoryRequirements({app,projects});
 const id=requirements.create({title:'分批示例',description:'开发前后端模块',workflowId:'personal-full-delivery',sourceMode:'new',executor:'model'});
 const file=path.join(root,'workspace','factory-requirements',id+'.json');let raw=JSON.parse(fs.readFileSync(file,'utf8'));const implement=raw.workflow.nodes.find(node=>node.id==='implement');raw.workflow.nodes=[implement,{id:'confirm',name:'整体验收',type:'approval'}];raw.workflow.edges=[{source:'implement',target:'confirm',when:'success'}];fs.writeFileSync(file,JSON.stringify(raw),'utf8');
 async function wait(status){for(let n=0;n<700;n++){const task=requirements.get(id);if(task.status!=='running'){assert.equal(task.status,status,task.error);await new Promise(r=>setTimeout(r,20));return requirements.get(id);}await new Promise(r=>setTimeout(r,10));}throw Error('任务等待超时');}
 requirements.start({id});let task=await wait('paused');assert.equal(task.developmentPlan.status,'ready');assert.equal(task.cursor,0);assert.equal(task.workspace.sopOwner,undefined);assert.throws(()=>requirements.start({id}),/确认开发计划/);
 requirements=createFactoryRequirements({app,projects});task=requirements.get(id);assert.equal(task.developmentPlan.modules.length,3,'重启后保留计划');
 assert.throws(()=>requirements.developmentUpdate({id,expectedRevision:99,action:'start',mode:'all'}),/已更新/);
 assert.throws(()=>requirements.developmentUpdate({id,expectedRevision:1,action:'start',mode:'selected',moduleIds:['ui']}),/依赖/);
 requirements.developmentUpdate({id,expectedRevision:1,action:'start',mode:'step'});task=await wait('paused');assert.equal(task.developmentPlan.status,'review');assert.equal(task.attempts.filter(item=>item.batchId).length,1);assert.equal(task.cursor,0,'本批完成不提前进入后续流程');
 if(process.platform!=='win32'){
  const latest=task.attempts.at(-1),run=task.workspace.runs.find(item=>item.id===latest.runId);
  assert(run.events.some(item=>item.action==='delivery-check'&&item.success===false),'提前结束应反馈缺失报告');
  assert(run.writtenFiles.includes('implementation.md'),'成功命令实际写入的报告应计入本轮');
  assert.match(task.developmentPlan.batches.at(-1).report,/命令写入/);

  const saved=JSON.parse(fs.readFileSync(file,'utf8')),plan=saved.developmentPlan;
  const report=plan.batches.at(-1).report,reportPath=path.join(task.workspace.root,'implementation.md');
  saved.status='failed';saved.error='节点没有更新本轮产物：implementation.md';saved.artifacts.pop();
  plan.status='running';plan.modules[0].status='running';plan.batches.at(-1).status='running';
  delete plan.batches.at(-1).runId;delete plan.batches.at(-1).report;
  fs.writeFileSync(file,JSON.stringify(saved),'utf8');
  const metaPath=path.join(root,'workspace/factory-projects',task.workspace.id+'.json');
  const meta=JSON.parse(fs.readFileSync(metaPath,'utf8'));
  delete meta.runs.find(item=>item.id===latest.runId).writtenFiles;
  fs.writeFileSync(metaPath,JSON.stringify(meta),'utf8');
  assert.equal(requirements.progress(id).reportRecoveryRunId,latest.runId);
  const recovery={id,expectedRevision:plan.revision,expectedRunId:latest.runId,action:'recover-report'};
  fs.writeFileSync(reportPath,report+'后来修改的内容','utf8');
  await assert.rejects(requirements.developmentUpdate(recovery),/已与本轮保存的版本不同/);
  assert.equal(requirements.get(id).status,'failed');
  fs.writeFileSync(reportPath,report,'utf8');
  task=await requirements.developmentUpdate(recovery);
  assert.equal(task.developmentPlan.status,'review');
  assert.equal(task.attempts.at(-1).runId,latest.runId);
  assert.equal(task.artifacts.at(-1).content,report);
  assert.equal(task.workspace.sopOwner,undefined);
  assert.throws(()=>requirements.developmentUpdate(recovery),/已更新/);
 }
 function batchSkills(current){
  const run=current.workspace.runs.find(item=>item.id===current.developmentPlan.batches.at(-1).runId);
  const loaded=run?.loadedSkills?.map(item=>item.name).sort()||[];
  assert.deepEqual(run?.skillUsage?.map(item=>item.name).sort()||[],loaded);
  if(loaded.includes('backend-development')){
   const backend=run.loadedSkills.find(item=>item.name==='backend-development');
   assert.equal(backend.mode,'preload');
   assert.deepEqual(backend.included,['references/upstream-skill.md']);
   assert(run.skillUsage.find(item=>item.id===backend.id).evidence);
  }
  return loaded;
 }
 assert.deepEqual(batchSkills(task),['backend-development']);
 assert.throws(()=>requirements.start({id}),/确认开发计划/);requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'revise',note:'补充接口示例'});task=requirements.get(id);assert.equal(task.developmentPlan.modules[0].status,'pending');
 requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'start',mode:'selected',moduleIds:['api','ui']});
 task=await wait('paused');assert.deepEqual(task.developmentPlan.batches.at(-1).moduleIds,['api']);assert.deepEqual(task.developmentPlan.queuedModuleIds,['ui']);
 requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'approve'});
 task=await wait('paused');assert.deepEqual(task.developmentPlan.batches.at(-1).moduleIds,['ui']);assert.deepEqual(batchSkills(task),['Design Taste Frontend']);
 requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'approve'});
 task=await wait('paused');assert.equal(task.developmentPlan.modules.filter(item=>item.status==='completed').length,2);
 requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'start',mode:'all'});task=await wait('paused');assert.deepEqual(batchSkills(task),['Design Taste Frontend','backend-development']);requirements.developmentUpdate({id,expectedRevision:task.developmentPlan.revision,action:'approve'});task=await wait('waiting');assert.equal(task.cursor,1);assert.equal(task.developmentPlan.status,'completed');assert.equal(task.developmentPlan.batches.length,4);assert.equal(task.artifacts.length,4,'每个批次均有真实本轮报告');
 const previewPlan=batches.parsePlan(JSON.stringify({modules:[
  {id:'audit',name:'独立报表',scope:'报表',acceptance:'检查报表'},
  {id:'api',name:'数据接口',scope:'接口',acceptance:'检查接口'},
  {id:'ui',name:'学生页面',scope:'页面',acceptance:'打开页面',dependencies:['api'],previewRoute:'/students'},
 ]}));
 assert.equal(batches.parsePlan(JSON.stringify({modules:[{...modules[0],previewEntry:'source/frontend/dist/index.html'}]})).modules[0].previewEntry, 'source/frontend/dist/index.html');
 assert.equal(batches.parsePlan(JSON.stringify({modules:[{...modules[0],previewEntry:'source/frontend/../dist/index.html'}]})).modules[0].previewEntry, undefined);
 assert(batches.pageModule({id:'legacy'}, {batches:[{moduleIds:['legacy'],status:'completed',runId:'page-run'}]}, [{id:'page-run',writtenFiles:['source/frontend/src/views/Legacy.vue']}]));
 assert.deepEqual(batches.selectBatch(previewPlan,{mode:'all'}).moduleIds,['api'],'可预览业务的必要依赖优先');
 batches.completeBatch(previewPlan,{id:'fixture'},'已核验');
 batches.reviewBatch(previewPlan,{decision:'approve'});
 assert.deepEqual(batches.startQueuedBatch(previewPlan).moduleIds,['ui']);
 assert.throws(()=>batches.parsePlan(JSON.stringify({modules:[{...modules[0],dependencies:['future']}]})),/依赖/);
 // Resume the same persisted, stalled one-module batch without another model request.
 const baseline=batches.parsePlan(JSON.stringify({modules:[{id:'foundation',name:'现状核验与构建基线',scope:'盘点 source/ 已有模块；执行 npm run build 与 npm run seed 如实记录结果；本阶段仅制定计划不改源码，仅形成问题清单。',acceptance:'构建结果如实记录（通过/失败及错误明细）；种子脚本可幂等执行。',dependencies:[]},modules[0]]}));
 batches.selectBatch(baseline,{mode:'step'});
 const baselineId=requirements.create({title:'基线重试',description:'保留已有实现',workflowId:'personal-full-delivery',sourceMode:'new',executor:'model'});
 const baselineFile=path.join(root,'workspace/factory-requirements',baselineId+'.json'),baselineTask=JSON.parse(fs.readFileSync(baselineFile,'utf8'));
 const workspace=await projects.sop.prepare(baselineId);
 const src=path.join(workspace.root,'source','src');fs.mkdirSync(src,{recursive:true});
 fs.writeFileSync(path.join(src,'main.js'),'module.exports = 1;\n','utf8');
 fs.writeFileSync(path.join(workspace.root,'implementation.md'),'# 已有项目记录\n旧内容保留。\n','utf8');
 const {randomUUID}=require('node:crypto');
 const question=require('../electron/services/factoryQuestions.cjs').required([{id:'recovery',question:'是否重试？'}]).question;
 question.recovery={failureKind:'stalled',reason:'旧执行停滞'};
 const previousRun=randomUUID(),unrelatedCheck=randomUUID(),projectFile=path.join(root,'workspace/factory-projects',workspace.id+'.json'),projectState=JSON.parse(fs.readFileSync(projectFile,'utf8'));
 projectState.runs.push({id:unrelatedCheck,status:'failed',kind:'script',script:'test:e2e',startedAt:new Date().toISOString(),exitCode:1,output:'旧教师端测试失败'});
 projectState.runs.push({id:previousRun,status:'waiting',kind:'coding',executor:'model',question,startedAt:new Date().toISOString(),output:'',artifactPath:'implementation.md'});
 fs.writeFileSync(projectFile,JSON.stringify(projectState),'utf8');
 Object.assign(baselineTask,{workflow:raw.workflow,projectId:workspace.id,status:'paused',developmentPlan:baseline,pendingDecision:question.id,attempts:[{nodeId:'implement',batchId:baseline.batches[0].id,runId:previousRun,round:1,at:new Date().toISOString()},{nodeId:'implement',kind:'revision-check',batchId:baseline.batches[0].id,runId:unrelatedCheck,script:'test:e2e',round:0,at:new Date().toISOString()}].reverse()});
 fs.writeFileSync(baselineFile,JSON.stringify(baselineTask),'utf8');
 model.chat=()=>{throw Error('构建基线不应再请求模型');};
 assert(requirements.progress(baselineId).developmentBaseline);
 for(const code of [1,0]){
  fs.writeFileSync(path.join(workspace.root,'source/package.json'),JSON.stringify({scripts:{build:'node -e "console.log(12345);process.exit('+code+')"',test:'node -e "process.exit(2)"'}}),'utf8');
  if(code)requirements.start({id:baselineId,questionId:question.id,answers:[{id:'recovery',value:'执行构建核验'}]});
  else {
   const current=requirements.get(baselineId);
   assert.throws(()=>requirements.developmentUpdate({id:baselineId,expectedRevision:current.developmentPlan.revision,action:'revise-and-retry',note:'  '}),/请填写/);
   const returned=requirements.developmentUpdate({id:baselineId,expectedRevision:current.developmentPlan.revision,action:'revise-and-retry',note:'修复构建错误'});
   assert.equal(returned.status,'running');
   assert.equal(returned.developmentPlan.batches[0].reviewNote,'修复构建错误');
  }
  let current;
  for(let n=0;n<700;n++){current=requirements.get(baselineId);if(current.status!=='running')break;await new Promise(r=>setTimeout(r,15));}
  assert.equal(current.developmentPlan.status,'review',current.error);
  const run=current.workspace.runs.find(run=>run.id===current.developmentPlan.batches.at(-1).runId);
  assert.equal(run.exitCode,code,run.error||run.output);
  assert.deepEqual(current.developmentCheckFailures, code ? ['build'] : []);
  if (code) {
    assert.throws(() => requirements.developmentUpdate({id:baselineId,expectedRevision:current.developmentPlan.revision,action:'approve'}), /本批检查未通过.*build/);
    assert.equal(requirements.get(baselineId).developmentPlan.status, 'review');
  } else {
    const [original, repair]=current.developmentPlan.batches;
    assert.equal(repair.revisionOf,original.id);
    assert.deepEqual(repair.moduleIds,original.moduleIds);
    assert.equal(repair.note,'修复构建错误');
    assert.deepEqual(repair.checksToRetry,['build']);
    assert.deepEqual(batches.failedChecks(current,current.workspace.runs.filter(item=>item.id!==repair.runId)),['build'],'修复后没有通过记录时继续拦截确认');
  }
  assert.match(current.developmentPlan.batches.at(-1).report,code?/实际结果：失败/:/实际结果：通过/);
  assert.match(current.developmentPlan.batches.at(-1).report,/12345/);
  assert.match(current.developmentPlan.batches.at(-1).report,/种子脚本尚未运行/);
  assert.equal(current.workspace.runs.filter(run=>run.script==='test:e2e').length,1,'基线不重复执行继承的端到端测试');
  assert.equal(current.developmentPlan.modules[1].status,'pending');
  assert.equal(current.cursor,0);
 }
 assert.match(fs.readFileSync(path.join(workspace.root,'implementation.md'),'utf8'),/旧内容保留/);
 const guarded=requirements.create({title:'重复停滞',description:'开发模块',sourceMode:'new',workflowId:'personal-full-delivery',executor:'model'});
 const guardedFile=path.join(root,'workspace/factory-requirements',guarded+'.json');
 const guardedTask=JSON.parse(fs.readFileSync(guardedFile,'utf8'));
 const guardedPlan=batches.parsePlan(JSON.stringify({modules:[modules[0]]}));
 batches.selectBatch(guardedPlan,{mode:'step'});
 const {factorySourceFingerprintSync}=require('../electron/services/factorySourceFingerprint.cjs');
 const sameHash=factorySourceFingerprintSync(path.join(workspace.root,'source'));
 guardedPlan.batches[0].stalledRetry={sourceHash:sameHash};
 Object.assign(guardedTask,{workflow:raw.workflow,projectId:workspace.id,status:'paused',developmentPlan:guardedPlan,pendingDecision:question.id,attempts:[{nodeId:'implement',batchId:guardedPlan.batches[0].id,runId:previousRun,round:1,at:new Date().toISOString()}]});
 fs.writeFileSync(guardedFile,JSON.stringify(guardedTask),'utf8');
 assert.throws(()=>requirements.start({id:guarded,questionId:question.id,answers:[{id:'recovery',value:'请从保留进度重试当前任务'}]}),/已阻止重复重试/);
 assert.equal(requirements.get(guarded).status,'paused');
 const latestProject = JSON.parse(fs.readFileSync(projectFile,'utf8'));
 const guardedRun = latestProject.runs.find(item => item.id === previousRun);
 guardedRun.executionCheckpoint = {operations: []};
 guardedRun.events = [
  {phase:'completed',action:'command',command:'npm test -- module',success:false,exitCode:1,output:'用例断言失败'},
  {phase:'completed',action:'command',command:'grep -n absent source/index.js',success:false,exitCode:1,output:'未找到匹配'},
 ];
 fs.writeFileSync(projectFile,JSON.stringify(latestProject),'utf8');
 guardedPlan.batches[0].stalledRetry.strategy = 'FACTORY_FOCUSED_VERIFICATION';
 fs.writeFileSync(guardedFile,JSON.stringify(guardedTask),'utf8');
 const retry = {id:guarded,questionId:question.id,answers:[{id:'recovery',value:'请从保留进度重试当前任务'}]};
 assert.throws(() => requirements.start(retry), /已阻止重复重试/, '同一策略仍受防重复限制');
 delete guardedPlan.batches[0].stalledRetry.strategy;
 fs.writeFileSync(guardedFile,JSON.stringify(guardedTask),'utf8');
 let resumedWithEvidence = false;
 model.chat = ({messages}) => {
  const context=JSON.parse(messages[1].content);
  assert.notEqual(context.recoveryPlan?.diagnosticCode,'FACTORY_FOCUSED_VERIFICATION');
  resumedWithEvidence ||= context.historicalFailure?.output === '用例断言失败' && !context.previousCheckpoint.lastFailure;
  throw Object.assign(Error('模型连接已断开'),{code:'ECONNRESET'});
 };
 requirements.start(retry);
 for(let attempt=0;attempt<400&&requirements.get(guarded).status==='running';attempt++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(requirements.get(guarded).status,'failed');
 assert(!requirements.get(guarded).pendingDecision);
 assert(resumedWithEvidence, '无源码版本的旧失败仅作为历史定位依据，不能继续驱动当前修复');
 console.log('旧停滞恢复通过：直接执行真实构建脚本，失败和通过证据均停在本批复核，后续模块仍未启动。');

 // 两个批次分别验收历史接口和首页。故意在第二批覆盖路由，单跑首页测试仍通过。
 const {fixtureSkillUsage}=require('./factory-sop-model-fixture.cjs');
 const scenario=requirements.create({title:'接口回归',description:'接入工单历史页面',sourceMode:'new',workflowId:'personal-full-delivery',executor:'model'});
 const scenarioFile=path.join(root,'workspace/factory-requirements',scenario+'.json');
 const scenarioTask=JSON.parse(fs.readFileSync(scenarioFile,'utf8'));
 scenarioTask.workflow.nodes=scenarioTask.workflow.nodes.filter(node=>['implement','test'].includes(node.id));
 scenarioTask.workflow.edges=[{source:'implement',target:'test',when:'success'}];
 const scenarioWorkspace=await projects.sop.prepare(scenario);
 const source=path.join(scenarioWorkspace.root,'source');
 const plan=batches.parsePlan(JSON.stringify({modules:[
  {...modules[0],checks:['test:flow']},{...modules[1],humanReview:true,checks:['test:ui']},
 ]}));
 Object.assign(scenarioTask,{projectId:scenarioWorkspace.id,status:'paused',developmentPlan:plan});
 fs.writeFileSync(scenarioFile,JSON.stringify(scenarioTask),'utf8');
 fs.writeFileSync(path.join(source,'package.json'),JSON.stringify({scripts:{
  'test:flow':'node --test flow.test.js','test:ui':'node --test ui.test.js',test:'node -e "process.exit(2)"',
 }}),'utf8');
 for(const [name,url] of [['flow','/api/tickets/1/history'],['ui','/']]){
  fs.writeFileSync(path.join(source,name+'.test.js'),[
   'const http=require("node:http"),assert=require("node:assert/strict");',
   'require("node:test")("检查 '+url+'",async t=>{',
   ' const server=http.createServer(require("./src/http.js"));',
   ' server.listen(0,"127.0.0.1"); await require("node:events").once(server,"listening");',
   ' t.after(()=>server.close());',
   ' const response=await fetch("http://127.0.0.1:"+server.address().port+"'+url+'");',
   ' assert.equal(response.status,200);',
   '});',
  ].join('\n'),'utf8');
 }
 model.chat=({messages})=>{
  const {task}=JSON.parse(messages[1].content);
  const skillUsage=fixtureSkillUsage(messages[0].content);
  const replies=messages.slice(2).map(message=>{try{return JSON.parse(message.content);}catch{return {};}});
  const repairing=task.includes('【本批修复】'),api=task.includes('【本批模块】后端接口');
  const routes=api?['/api/tickets/1/history']:repairing?['/','/api/tickets/1/history']:['/'];
  const writes=[
   ['source/src/http.js','module.exports=(req,res)=>{res.statusCode='+JSON.stringify(routes)+'.includes(req.url)?200:404;res.end();};'],
   ['implementation.md','# 工单台\n已处理 '+routes.join('、')],
  ];
  for(const [path,content] of writes){
   if(replies.some(item=>item.action==='write'&&item.path===path))continue;
   if(replies.at(-2)?.action==='read'&&replies.at(-2).path===path)return JSON.stringify({action:'write',skillUsage,path,content,expectedHash:replies.at(-1).toolResult?.hash||null});
   return JSON.stringify({action:'read',path});
  }
  if(repairing&&!replies.some(item=>item.action==='run'))return JSON.stringify({action:'run',script:'test:flow'});
  return JSON.stringify({action:'finish',summary:'已更新路由'});
 };
 requirements.developmentUpdate({id:scenario,expectedRevision:plan.revision,action:'start',mode:'all'});
 let result;
 for(let i=0;i<1000;i++){
  result=requirements.get(scenario);
  if(result.status!=='running')break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(result.status,'paused',result.error);
 const [backend,broken,fixed]=result.developmentPlan.batches;
 assert.equal(backend.decision,'verified');
 assert.deepEqual(backend.execution.implementationFiles,['source/src/http.js']);
 assert.deepEqual(broken.verification.map(check=>[check.script,check.status]),[['test:ui','passed'],['test:flow','failed']]);
 assert.equal(broken.verification[0].regressionFile,undefined);
 assert.equal(broken.verification[1].regressionFile,'source/src/http.js');
 assert.match(broken.verification[1].output,/404/);
 assert.match(broken.report,/source\/src\/http\.js.*test:flow/);
 assert.equal(broken.status,'revision');
 assert(fixed.automaticRepair);
 assert.equal(fixed.status,'review','修复通过仍保留页面确认');
 assert.equal(fixed.verification[1].regressionFile,'source/src/http.js');
 assert.deepEqual(fixed.verification.map(check=>[check.script,check.status]),[['test:ui','passed'],['test:flow','passed']]);
 assert.deepEqual(result.developmentCheckFailures,[]);
 assert.equal(result.workspace.runs.filter(item=>item.script==='test:flow').length,3,'修复编码时已通过的同版本脚本不重复执行');
 assert(!result.workspace.runs.some(item=>item.script==='test'),'全量测试仅在测试阶段执行');
 console.log('跨批次回归通过，首页通过时拦截历史接口 404，定向修复成功后保留人工确认。');

 console.log('分批开发通过：真实后台计划生成、逐模块、依赖检查、多选依赖排队、优先预览、预览确认门禁、返工、本轮产物、重启持久化与过期操作拦截。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
