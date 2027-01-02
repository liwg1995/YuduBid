const {randomUUID}=require('node:crypto');
const { posix } = require('node:path');
const { normalizeLayers } = require('./factoryDevelopmentSkills.cjs');
const { isVerificationFailure } = require('./factoryExecutionRecovery.cjs');
const { sourceKind, changedFiles } = require('./factoryStageEvidence.cjs');
const planPath='development-plan.md';
const wholeProject=/^(?:test|e2e|test[:.-](?:all|e2e|integration|full)|(?:e2e|test)[:.-]ci)$/i;
function parsePlan(content){
 const fenced=content.match(/```json\s*([\s\S]*?)```/i);let data;try{data=JSON.parse(fenced?fenced[1]:content.trim());}catch{throw Error('开发计划格式无效，请重新生成模块清单。');}
 if(!Array.isArray(data.modules)||!data.modules.length||data.modules.length>12)throw Error('开发计划需要包含1至12个模块。');
 const ids=new Set();const modules=data.modules.map((item,index)=>{
  if(!item||typeof item.name!=='string'||!item.name.trim()||typeof item.scope!=='string'||!item.scope.trim()||typeof item.acceptance!=='string'||!item.acceptance.trim())throw Error('每个模块必须说明名称、范围和验收方式。');
  const id=String(item.id||'module-'+(index+1));if(!/^[a-zA-Z0-9_-]{1,50}$/.test(id)||ids.has(id))throw Error('模块编号无效或重复。');
  const dependencies=item.dependencies||[];if(!Array.isArray(dependencies)||dependencies.some(value=>!ids.has(value)))throw Error('模块依赖必须指向前面已定义的模块。');ids.add(id);
  const previewRoute=typeof item.previewRoute==='string'&&/^\/(?!\/)[a-zA-Z0-9_./:-]{0,199}$/.test(item.previewRoute)?item.previewRoute:undefined;
 const checks=Array.isArray(item.checks)?item.checks.map(check=>typeof check==='string'
  ? check.trim().replace(/^npm\s+(?:run\s+([\w:.-]+)|(test|start))$/, '$1$2') : check):item.checks??[];
 if(!Array.isArray(checks)||checks.length>5||checks.some(check=>typeof check!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,79}$/.test(check)))throw Error('模块「'+item.name+'」的 checks 只能填写 package.json 中的脚本名，例如 ["test"]。不要填写命令、参数或说明。');
  const previewEntry=typeof item.previewEntry==='string'&&item.previewEntry.length<240&&/^source\/(?:[a-zA-Z0-9_-]+\/)*(?:dist|build)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.html$/.test(item.previewEntry)?item.previewEntry:undefined;
  const parallelFile=typeof item.parallelFile==='string'&&item.parallelFile.length<=180&&/^source\/src\/(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_-]+\.(?:ts|tsx|js|jsx|cjs|mjs|vue|css)$/.test(item.parallelFile)?item.parallelFile:undefined;
  return {id,layers:normalizeLayers(item.layers),previewRoute,previewEntry,parallelFile,checks:[...new Set(checks)],humanReview:item.humanReview===true,name:item.name.trim().slice(0,100),scope:item.scope.trim().slice(0,2000),acceptance:item.acceptance.trim().slice(0,1500),dependencies:[...new Set(dependencies)],status:'pending'};
 });
 return {revision:1,status:'ready',mode:'step',modules,batches:[],queuedModuleIds:[]};
}
function planningRequest(task){return '请为以下任务制定分批开发计划，读取 requirement.md、design.md、test-cases.md 和现有 source/ 后，仅写入 '+planPath+'。已有代码必须保留，计划覆盖剩余开发及现有模块核验，不重新从零实现。按业务模块或前后端合理拆成1至12个可验证的小步骤，避免单个模块覆盖整个大型系统。单个小功能（例如纯函数及对应测试）只规划一个模块，将实现、配套用例和运行入口一起交付，不按文件拆成多个模块。验收命令依赖的脚本和配置必须已存在或由本模块提供，不要依赖未来模块。每步必须有可见结果及验收方式，并用 layers 数组声明本模块实际开发或核验的技术范围，前端为 frontend，后端为 backend，前后端都修改则同时填写。仅验证已有构建基线或文档时可为空。页面仅调用既有接口仍为 frontend。如果已确认需求或设计要求浏览器界面，计划必须覆盖前端页面和前后端联调。在必要的基础依赖完成后，优先安排一条可预览的端到端业务路径，写清页面、所接接口和预览验收方式。已有后端接口的核验不能代替缺失页面。彼此独立的模块不要添加串行依赖。有页面产出的模块必须用 previewRoute 标出与实际路由配置一致的页面路径。为能自动核验的模块声明 checks 数组，优先填写本模块专用脚本，例如 test:students。全项目测试应安排在测试验证阶段，不能用全量测试替代模块级验收。界面预览模块还需提供 previewEntry，例如 source/frontend/dist/index.html，要求构建并通过真实交互验收脚本。确需人工决定的模块设 humanReview=true。对于仅需新增一个独立源码文件、可使用已有项目脚本检查、无需人工决定的模块，可以声明 parallelFile（source/src/<子目录>/<文件名>）。不要虚构已运行的预览、测试或精确工时。文件使用单个json代码块：{"modules":[{"id":"foundation","name":"基础与数据层","scope":"具体工作","acceptance":"如何预览/验证，后端可使用接口示例","layers":["backend"],"dependencies":[]}]}。依赖仅指向前面的模块。当前阶段禁止改源码。任务：'+task.description;}
function selectBatch(plan,{mode,moduleIds,note=''}){
 if(!['step','selected','all'].includes(mode))throw Error('请选择开发执行方式。');
 if(typeof note!=='string'||note.length>4000)throw Error('补充要求不能超过4000字。');
 const remaining=plan.modules.filter(item=>item.status!=='completed');
 const ids=mode==='all'?remaining.map(item=>item.id):mode==='step'?[nextReady(plan,remaining)?.id]:moduleIds;
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!remaining.some(item=>item.id===id)))throw Error('请选择尚未完成的模块。');
 const selected=new Set(ids);if(remaining.filter(item=>selected.has(item.id)).some(item=>item.dependencies.some(id=>!selected.has(id)&&plan.modules.find(module=>module.id===id)?.status!=='completed')))throw Error('请同时选择依赖模块，或先完成依赖模块。');
 plan.mode=mode;
 const scopeNote=note.trim()||(plan.batches.at(-1)?.status==='revision'?plan.batches.at(-1).reviewNote:'');
 if(!plan.queuedModuleIds)return beginBatch(plan,ids,scopeNote);
 plan.queuedModuleIds=ids;
 plan.queueNote=scopeNote;
 const batch=startQueuedBatch(plan);
 if(!batch)throw Error('当前没有依赖已完成的模块。');
 return batch;
}
function nextReady(plan,modules){
 const completed=new Set(plan.modules.filter(item=>item.status==='completed').map(item=>item.id));
 const ready=modules.filter(item=>item.dependencies.every(id=>completed.has(id)));
 const previewTargets=new Set(modules.filter(item=>item.previewRoute).map(item=>item.id));
 for(const item of [...modules].reverse()){
  if(previewTargets.has(item.id))for(const id of item.dependencies)previewTargets.add(id);
 }
 const next=ready.find(item=>previewTargets.has(item.id))||ready[0];
 return next;
}
function beginBatch(plan,ids,note){
 plan.status='running';plan.revision++;
 const previous=ids.length===1?plan.batches.findLast(item=>item.moduleIds.includes(ids[0])):undefined;
 const parked=previous?.status==='parked'?previous:undefined;
 const batch={id:randomUUID(),moduleIds:ids,note:note||parked?.note||'',status:'running',startedAt:new Date().toISOString(),resumedFrom:parked?.id};
 if(parked?.revisionOf){batch.revisionOf=parked.revisionOf;batch.checksToRetry=parked.checksToRetry;}
 plan.batches.push(batch);
 for(const item of plan.modules)if(ids.includes(item.id))item.status='running';
 return batch;
}
function startQueuedBatch(plan){
 if(plan.status!=='ready'||!plan.queuedModuleIds?.length)return undefined;
 const queued=new Set(plan.queuedModuleIds);
 const next=nextReady(plan,plan.modules.filter(item=>queued.has(item.id)));
 if(!next)return undefined;
 plan.queuedModuleIds=plan.queuedModuleIds.filter(id=>id!==next.id);
 return beginBatch(plan,[next.id],plan.queueNote||'');
}
function parkBatch(plan,run,reason) {
 const batch=plan.batches.at(-1);
 Object.assign(batch,{status:'parked',runId:run.id,blockedReason:reason,finishedAt:new Date().toISOString()});
 plan.status='ready';plan.revision++;
 for(const item of plan.modules)if(batch.moduleIds.includes(item.id))item.status='pending';
 return startQueuedBatch(plan);
}
function autoVerifyBatch(plan) {
 const batch=plan.batches.at(-1);
 batch.status='completed';batch.decision='verified';
 plan.status=plan.modules.every(item=>batch.moduleIds.includes(item.id)||item.status==='completed')?'completed':'ready';
 for(const item of plan.modules)if(batch.moduleIds.includes(item.id))item.status='completed';
 plan.revision++;
 return startQueuedBatch(plan);
}
function retryRevision(plan,{note,checks}){
 const previous=plan.batches.at(-1);
 if(plan.status!=='ready'||previous?.status!=='revision')throw Error('当前没有待修复的开发批次。');
 const batch=beginBatch(plan,previous.moduleIds,note?.trim()||previous.reviewNote||'');
 batch.revisionOf=previous.id;
 batch.checksToRetry=checks;
}
function batchChecks(task, batch, projectScripts = []) {
 const modules=task.developmentPlan.modules.filter(item=>batch.moduleIds.includes(item.id));
 const declared=[...new Set(modules.flatMap(item=>item.checks||[]))];
 const previous=batch.checksToRetry||[];
 const hasFinalTest=task.runtime!=='docker'&&task.workflow.nodes.some(node=>node.id==='test'&&node.type==='agent');
 if(!hasFinalTest)return {scripts:declared,retry:previous,deferred:[]};
 const deferred=[...new Set([...declared,...previous,...projectScripts.map(item=>item.name)].filter(script=>wholeProject.test(script)))];
 const scoped=projectScripts.filter(({name})=>modules.some(item=>
  [`test:${item.id}`,`test:e2e:${item.id}`,`e2e:${item.id}`].includes(name))).map(item=>item.name);
 const previewBuild=modules.some(item=>item.previewEntry||item.previewRoute)&&projectScripts.some(({name})=>name==='build')?['build']:[];
 return {scripts:[...new Set([...declared.filter(script=>!deferred.includes(script)),...scoped,...previewBuild])],
  retry:previous.filter(script=>!deferred.includes(script)),deferred};
}
// 续跑或退回修复时，最后一次执行可能只补报告。只存路径，后续批次无需反复读取旧执行详情。
function implementationFiles(task, project, batch, run) {
 const batches=new Map(task.developmentPlan.batches.map(item=>[item.id,item]));
 const ids=new Set([batch.id]),runIds=new Set(),files=new Set();
 for(const id of ids){
  const item=batches.get(id);
  if(item?.runId)runIds.add(item.runId);
  if(item?.revisionOf)ids.add(item.revisionOf);
  if(item?.resumedFrom)ids.add(item.resumedFrom);
 }
 for(const attempt of task.attempts||[])if(attempt.nodeId==='implement'&&ids.has(attempt.batchId))runIds.add(attempt.runId);
 const add=execution=>{
  for(const file of changedFiles(execution))if(sourceKind(file)==='implementation')files.add(posix.normalize(file));
 };
 if(run)add(run);
 for(const execution of project.runs)if(execution.id!==run?.id&&runIds.has(execution.id))add(execution);
 return [...files];
}
// 只在编码完成后按实际写入求交集。依赖关系或共同修改 package.json 不代表两个模块改了同一份实现。
function regressionChecks(task, project, files, checks) {
 const result=new Map(),plan=task.developmentPlan,changed=new Set(files);
 if(!changed.size||task.runtime==='docker')return result;
 const runs=new Map(project.runs.map(item=>[item.id,item]));
 const scripts=new Map(project.scripts.map(item=>[item.name,item]));
 const wholeScripts=['test',...checks.deferred,...[...scripts.keys()].filter(name=>wholeProject.test(name))];
 for(const prior of plan.batches){
  if(prior.status!=='completed'||!prior.verification?.length)continue;
  const previous=prior.execution?.implementationFiles||implementationFiles(task,project,prior);
  for(const {script,status,exitCode,runId,regressionFile,parallelFiles} of prior.verification){
   const file=(parallelFiles||previous).find(item=>changed.has(item));
   if(!file)continue;
   // 补跑的检查不转成新模块自己的检查，避免之后改动无关文件时层层扩散。
   if(status!=='passed'||exitCode!=null&&exitCode!==0||regressionFile||result.has(script)||checks.scripts.includes(script))continue;
   if(!/^test:.+/.test(script)||wholeProject.test(script)||checks.deferred.includes(script)||prior.deferredChecks?.includes(script))continue;
   const available=scripts.get(script),verified=runs.get(runId);
   if(!available||verified?.command&&verified.command!==available.command)continue;
   if(deferredScriptForOperation(available,wholeScripts)||/^\s*(?:node\s+--test|(?:npx\s+)?(?:jest|vitest(?:\s+run)?))\s*$/.test(available.command))continue;
   result.set(script,file);
  }
 }
 return result;
}
function deferredChecks(task) {
 return [...new Set((task.developmentPlan?.batches||[]).flatMap(batch=>batch.deferredChecks||[]))];
}
function deferredScriptForOperation(operation, scripts = []) {
 if(!operation||!scripts.length)return undefined;
 if(scripts.includes(operation.script))return operation.script;
 if(typeof operation.command!=='string')return undefined;
 const command=operation.command;
 const targeted=args=>/(?:^|\s)(?:-t|--testNamePattern|--testPathPatterns?|--runTestsByPath|--grep)(?:=|\s+)(?:"[^"]+"|'[^']+'|[^\s;&|]+)/.test(args);
 const invocations=command.matchAll(/(?:^|[\n;&|()])\s*(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:(?:run|run-script)\s+)?["']?([\w:.-]+)["']?(?=$|[\s;&|()])([^\n;&|]*)/gi);
 for(const [,script,args] of invocations)if(scripts.includes(script)&&!targeted(args))return script;
 const e2e=scripts.find(script=>/(?:^|[.:-])e2e(?:$|[.:-])/i.test(script));
 if(e2e&&/(?:^|[\n;&|()])\s*(?:(?:npx|pnpm\s+exec|yarn\s+exec|npm\s+exec\s+--)\s+)?(?:[.\w/\\-]*\/)?jest(?:\.cmd)?\s+--config(?:=|\s+)["']?[\w./\\-]*e2e[\w./\\-]*\.json["']?(?:\s+--runInBand)?\s*(?=$|[;&|()])/i.test(command))return e2e;
 return undefined;
}
function checkpointForModule(checkpoint, policy, {sourceHash} = {}) {
 if(!checkpoint)return checkpoint;
 const outdated=failure=>sourceHash&&isVerificationFailure(failure)&&
  (failure.sourceHashBefore!==sourceHash||failure.sourceHashAfter!==sourceHash);
 const oldFailure=outdated(checkpoint.lastFailure),oldRecovery=outdated(checkpoint.recovery?.evidence?.lastFailure);
 if(oldFailure||oldRecovery){
  const recovery=checkpoint.recovery;
  const failure=oldFailure?checkpoint.lastFailure:recovery.evidence.lastFailure;
  checkpoint={...checkpoint,lastFailure:oldFailure?undefined:checkpoint.lastFailure,historicalFailure:failure,
   recovery:oldRecovery||oldFailure&&recovery?.diagnosticCode==='FACTORY_FOCUSED_VERIFICATION'?undefined:recovery};
  console.info('[factory-checkpoint-failure-version]',{action:failure.action,script:failure.script,versionKnown:Boolean(failure.sourceHashAfter)});
 }
 if(!policy?.deferred.length)return checkpoint;
 const deferE2e=policy.deferred.some(script=>/(?:^|[.:-])e2e(?:$|[.:-])/i.test(script));
 const currentFailure=checkpoint.lastFailure||checkpoint.recovery?.evidence?.lastFailure;
 const scopedFailure=isVerificationFailure(currentFailure)&&!deferredScriptForOperation(currentFailure,policy.deferred);
 const isDeferredFile=path=>!scopedFailure&&deferE2e&&typeof path==='string'&&/(?:^|[\/_.-])e2e(?:[\/_.-]|$)/i.test(path);
 const irrelevant=operation=>isDeferredFile(operation?.path)||Boolean(deferredScriptForOperation(operation,policy.deferred));
 const {recovery}=checkpoint;
 const staleFocus=isDeferredFile(recovery?.focusFile)||irrelevant(recovery?.evidence?.lastFailure)||
  (irrelevant(checkpoint.lastFailure)&&!recovery?.evidence?.lastFailure);
 const lastFailure=irrelevant(checkpoint.lastFailure)||staleFocus&&
  !policy.scripts?.includes(checkpoint.lastFailure?.script)?undefined:checkpoint.lastFailure;
 const filteredRecovery=staleFocus?undefined:recovery?.evidence?{...recovery,evidence:{
  ...recovery.evidence,repeatedReads:recovery.evidence.repeatedReads?.filter(entry=>!isDeferredFile(entry.path)),
 }}:recovery;
 return {...checkpoint,lastFailure,recovery:filteredRecovery,historicalFailure:irrelevant(checkpoint.historicalFailure)?undefined:checkpoint.historicalFailure,
  operations:checkpoint.operations?.filter(operation=>!irrelevant(operation)),
  recentReads:checkpoint.recentReads?.filter(entry=>!isDeferredFile(entry.path))};
}
function resumeForNode(task, nodeId, artifactPath, batchId, runs) {
 const saved=task.resumeExecution;
 const rootAttempts=task.attempts.filter(item=>item.nodeId===nodeId&&(!task.freshExecutionRound||item.round>=task.freshExecutionRound)&&
  !['revision-check','parallel-pilot'].includes(item.kind));
 const latest=rootAttempts.at(-1);
 const attempt=rootAttempts.findLast(item=>item.batchId===batchId);
 const run=runs.find(item=>item.id===attempt?.runId&&item.artifactPath===artifactPath);
 const checkpoint=run&&['stopped','interrupted','failed'].includes(run.status)?run.executionCheckpoint:undefined;
 if(saved?.nodeId===nodeId&&saved.artifactPath===artifactPath&&
  (saved.batchId?saved.batchId===batchId:!batchId||latest?.batchId===batchId)){
  // Keep recovery details added to the same attempt. Older records only have a checkpoint timestamp.
  const newer=checkpoint&&(saved.runId?saved.runId!==run.id:checkpoint.at>saved.checkpoint?.at);
  if(!newer)return saved.checkpoint||checkpoint;
 }
 return checkpoint;
}
function batchRequest(plan, verification=[], checkPolicy){
 const batch=plan.batches.at(-1),modules=plan.modules.filter(item=>batch.moduleIds.includes(item.id));
 const heading='\n【本批模块】'+modules.map(item=>item.name).join('、');
 const deferredSet=new Set(batch.deferredChecks||[]);
 const checks=checkPolicy?.scripts||modules.flatMap(item=>item.checks||[]);
 const userNote=(batch.note||'').split('\n').filter(line=>{
  const automatic=line.match(/^修复本批未通过的项目检查 (.+)$/);
  return !automatic||!automatic[1].split('、').every(script=>deferredSet.has(script));
 }).join('\n');
 const deferred=batch.deferredChecks?.length?'\n这些全项目检查留到测试验证阶段执行：'+batch.deferredChecks.join('、')+'。本批只运行模块相关检查。若无模块专用脚本，保留实际构建、预览或定向核验结果并注明全项目检查尚待执行。':'';
 const boundary='\n【本轮开发边界】保留已有成果及已确认模块。完成本批即结束，不启动下一批。增量更新 implementation.md，记录实际改动及核验结果。未执行的检查不可标通过。';
 const goal=batch.revisionOf?'\n【本批修复】只处理退回意见和以往未通过的检查，保留既有业务需求。优先从实际失败输出着手，必要时只读取直接相关文件。对每项待复核脚本使用 run 工具，script 只填脚本名。'+JSON.stringify({checksToRetry:checkPolicy?.retry||batch.checksToRetry||[],checks,verification,userNote}):'\n使用项目脚本工具运行本批相关检查，失败时修复并重跑。记录验证结果或未验证原因、预览入口或后端接口示例。\n'+JSON.stringify({modules:modules.map(item=>({...item,checks:item.checks?.filter(script=>!deferredSet.has(script))})),checks,completed:plan.modules.filter(item=>item.status==='completed').map(item=>item.name),userNote});
 const skillChecks='\n涉及界面时，按前端设计技能约定当页的信息层级、布局、字体和间距，在真实浏览器检查预览路由、常用操作、窄屏及相关空态或错误态。记录实际打开的路由、发现并修复的问题和未核验项。环境无法打开页面时，说明缺什么，留给人工预览复核。涉及后端时，按后端开发技能核对实际改动的接口契约、权限、输入验证和异常路径，记录对应测试。';
 return heading+boundary+deferred+goal+skillChecks;
}
function baselineModule(plan) {
 const batch=plan?.batches.at(-1);
 if(plan?.status!=='running'||batch?.moduleIds.length!==1)return undefined;
 const module=plan.modules.find(item=>item.id===batch.moduleIds[0]);
 if(!module||!/构建基线/.test(module.name)||!/(?:不修改源码|不改源码|仅核验|仅制定计划不改源码)/.test(module.scope))return undefined;
 if(!/npm run build/.test(module.scope)||!/(?:npm run build|构建结果)/.test(module.acceptance))return undefined;
 return module;
}

function baselineReport({module,project,projects,run}) {
 const root=project.scriptDirectory==='.'?'':project.scriptDirectory;
 const sourceDirectory=[root,'src'].filter(Boolean).join('/');
 const entries=projects.files({id:project.id,directory:root});
 const sourceEntries=entries.items.some(item=>item.path===sourceDirectory&&item.directory)
  ? projects.files({id:project.id,directory:sourceDirectory}).items
  : entries.items;
 const inventory=sourceEntries
  .filter(item=>!/[.](?:log|md|json|sqlite|db)$/i.test(item.path))
  .slice(0,40)
  .map(item=>'- `'+item.path.replace(/[`\r\n]/g,'')+(item.directory?'/':'')+'` · '+(item.directory?'已发现源码目录':'已发现文件'));
 const outcome=run.status==='passed'?'通过':'失败';
 const output=[run.error,run.output].filter(Boolean).join('\n').trim().slice(-8000);
 const fence='~~~~';
 return [
  '## '+module.name,
  '构建命令：`npm run build`，实际结果：'+outcome+'，退出码：'+(run.exitCode??'未返回')+'。',
  '### 源码现状',
  inventory.join('\n')||'未找到可列出的源码入口。',
  '目录和文件存在仅用于盘点。接口、权限及测试用例的完成度留待各模块验证。',
  /npm run seed|种子脚本/.test(module.scope+' '+module.acceptance)?'种子脚本尚未运行，由配置种子与测试数据模块核验。':undefined,
  '### 下一步',
  outcome==='通过'
   ? '确认本批后，可选择下一模块。'
   : '本批构建失败。请核对实际输出，修复后重新运行构建。',
  output?'### 实际构建输出\n'+fence+'text\n'+output.replace(/^~{4,}/gm,' $&')+'\n'+fence:'',
 ].filter(Boolean).join('\n\n');
}
function completeBatch(plan,run,report){const batch=plan.batches.at(-1);batch.status='review';batch.runId=run.id;batch.report=report;batch.finishedAt=new Date().toISOString();plan.status='review';plan.revision++;for(const item of plan.modules)if(batch.moduleIds.includes(item.id))item.status='review';}
function failedChecks(task, runs) {
 const plan=task.developmentPlan,batch=plan?.batches.at(-1);
 if (!batch?.runId || !['review','revision'].includes(batch.status)) return [];
 if(batch.baseline){
  const build=runs.find(run=>run.id===batch.runId);
  return build?.status==='passed'?[]:['build'];
 }

 const ids = new Set(), runIds = new Set();
 for(let current=batch;current&&!ids.has(current.id);current=plan.batches.find(item=>item.id===current.revisionOf)){
  ids.add(current.id);
  if(current.runId)runIds.add(current.runId);
 }
 for(const attempt of task.attempts)if(ids.has(attempt.batchId))runIds.add(attempt.runId);
 const checks = runs.flatMap(run => {
  if (run.kind !== 'coding' && (runIds.has(run.id) || runIds.has(run.parentRunId))) {
   return [{ script: run.script, status: run.status, at: run.startedAt }];
  }
  return runIds.has(run.id) ? run.scriptEvidence || [] : [];
 });
 const latest = new Map(checks.sort((a, b) => a.at.localeCompare(b.at)).map(check => [check.script, check.status]));
 for(const check of batch.verification||[])latest.set(check.script,check.status);
 return [...latest.entries()].filter(([script,status])=>status!=='passed'&&!batch.deferredChecks?.includes(script)).map(([script])=>script);
}
function reviewBatch(plan,{decision,note=''}){
 if(plan.status!=='review'||!['approve','revise'].includes(decision))throw Error('当前没有待确认的开发批次。');
 if(typeof note!=='string'||note.length>4000)throw Error('补充要求不能超过4000字。');
 const batch=plan.batches.at(-1);batch.decision=decision;batch.reviewNote=note.trim();batch.reviewedAt=new Date().toISOString();
 for(const item of plan.modules)if(batch.moduleIds.includes(item.id))item.status=decision==='approve'?'completed':'pending';
 batch.status=decision==='approve'?'completed':'revision';plan.status=plan.modules.every(item=>item.status==='completed')?'completed':'ready';plan.revision++;
}
function hasFrontendWrites(run) {
 return Boolean(run?.writtenFiles?.some(file =>
  /^source\/(?:[^/]+\/)*(?:frontend|web|client|pages|views|app)\/.*\.(?:html|vue|svelte|tsx|jsx)$/i.test(file) ||
  /^source\/(?:[^/]+\/)*index\.html$/i.test(file)));
}
function pageModule(module, plan, runs = []) {
 if (module.previewRoute || module.previewEntry) return true;
 const batch = plan.batches.findLast(item => ['review', 'completed'].includes(item.status) &&
  item.moduleIds.length === 1 && item.moduleIds[0] === module.id);
 return hasFrontendWrites(runs.find(item => item.id === batch?.runId));
}
function actionForTask(task, nodeId) {
 if(task.status!=='paused'||nodeId!=='implement'||task.pendingDecision||task.error)return undefined;
 if(task.developmentPlan?.status==='ready'){
  const plan=task.developmentPlan;
  if(plan.batches.at(-1)?.status==='revision')return 'revise';
  if(plan.modules.some(module=>module.status==='pending'&&plan.batches.findLast(batch=>batch.moduleIds.includes(module.id))?.status==='parked'))return 'blocked';
  return 'select';
 }
 if(task.developmentPlan?.status==='review')return 'review';
}
module.exports={batchChecks,implementationFiles,regressionChecks,deferredChecks,checkpointForModule,deferredScriptForOperation,resumeForNode,hasFrontendWrites,pageModule,actionForTask,planPath,parsePlan,planningRequest,selectBatch,startQueuedBatch,parkBatch,autoVerifyBatch,retryRevision,batchRequest,baselineModule,baselineReport,completeBatch,failedChecks,reviewBatch};
