const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {ordered}=require('../electron/services/factorySopTemplates.cjs');
const {validateScript}=require('../electron/services/factorySopScript.cjs');
const {factorySopModelReply,advanceDevelopmentFixture}=require('./factory-sop-model-fixture.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'脚本节点 中文路径-'));
 const app={getPath:()=>root};
 const projects=createFactoryProjects({app,aiService:{chat:async({messages})=>JSON.stringify(factorySopModelReply(messages))}});
 const requirements=createFactoryRequirements({app,projects});
 const templates=requirements.sopTemplates;
 const script=(code,extra={})=>({mode:'inline',runner:'node',file:'source/check.cjs',code,args:[],timeoutSeconds:10,...extra});
 function template(config,maxAttempts=1){
  const id=templates.copy({id:'generic-backend-delivery'});let record=templates.get(id);const draft=record.draft,list=ordered(draft.workflow);
  list.splice(list.findIndex(node=>node.id==='review'),0,{id:'script_check',name:'脚本检查',type:'script',maxAttempts,position:{x:40,y:40},script:config,artifactOutputs:[{name:'脚本报告',path:'script-check.md',mediaType:'text/markdown',required:true}]});
  draft.workflow.nodes=list;draft.workflow.edges=list.slice(1).map((node,i)=>({id:'e-'+i,source:list[i].id,target:node.id,when:'success'}));
  draft.workflow.nodes.find(node=>node.type==='approval').rejectTo='script_check';
  record=templates.save({id,expectedRevision:record.revision,draft});templates.publish({id,expectedRevision:record.revision});return id;
 }
 function create(workflowId){return requirements.create({title:'脚本真实执行',description:'实现加法并执行自定义检查',workflowId,sourceMode:'new'});}
 async function wait(id,predicate=value=>value.status!=='running'){
  for(let n=0;n<1000;n++){const value=requirements.get(id);if(!advanceDevelopmentFixture(requirements,value)&&predicate(value))return value;await delay(20);}throw Error('任务等待超时');
 }
 try{
  const good=script("const assert=require('node:assert/strict');assert.equal(require('./sum.cjs')(2,3),5);assert.equal(process.argv[1],'中文 空格 $(no-shell)');assert.equal(process.env.FACTORY_FAKE_SECRET,undefined);console.log('脚本验证通过');",{args:['中文 空格 $(no-shell)']});
  process.env.FACTORY_FAKE_SECRET='fixture-never-forward';
  const sopId=template(good),id=create(sopId);delete process.env.FACTORY_FAKE_SECRET;
  // Freeze the script with the task, even after publishing another version.
  let record=templates.get(sopId);record.draft.workflow.nodes.find(node=>node.type==='script').script.code='process.exit(99)';
  record=templates.save({id:sopId,expectedRevision:record.revision,draft:record.draft});templates.publish({id:sopId,expectedRevision:record.revision});
  process.env.FACTORY_FAKE_SECRET='fixture-never-forward';requirements.start({id});let value=await wait(id);delete process.env.FACTORY_FAKE_SECRET;
  assert.equal(value.status,'waiting',value.error);let run=value.workspace.runs.find(item=>item.kind==='script');
  assert.equal(run.exitCode,0);assert.match(run.output,/脚本验证通过/);assert.match(run.scriptHash,/^[a-f0-9]{64}$/);assert(!run.executor);
  assert(value.artifacts.some(item=>item.nodeId==='script_check'&&item.content.includes(run.id)&&item.content.includes('退出码：0')));
  assert.throws(()=>projects.sop.startScript({id:value.projectId,owner:'other',node:value.workflow.nodes.find(node=>node.type==='script')}),/执行权/);
  await requirements.review({id,decision:'return',note:'重新核对脚本'});value=await wait(id);assert.equal(value.status,'waiting',value.error);assert.equal(value.workspace.runs.filter(item=>item.kind==='script').length,2);
  await requirements.review({id,decision:'approve'});value=await wait(id);assert.equal(value.status,'completed',value.error);
  const failed=create(template(script("console.error('真实失败');process.exit(7)"),2));requirements.start({id:failed});value=await wait(failed);
  assert.equal(value.status,'failed');assert.equal(value.attempts.filter(item=>item.nodeId==='script_check').length,2);assert(!value.artifacts.some(item=>item.nodeId==='script_check'));assert(!value.attempts.some(item=>item.nodeId==='review'));assert(value.workspace.runs.filter(item=>item.kind==='script').every(run=>run.exitCode===7));
  const timeout=create(template(script("setInterval(()=>{},100)",{timeoutSeconds:1})));requirements.start({id:timeout});value=await wait(timeout);assert.equal(value.status,'failed');assert.match(value.error,/超时/);assert(value.workspace.runs.some(run=>run.timedOut&&run.status==='failed'));
  const stopId=create(template(script("console.log('等待停止');setInterval(()=>{},100)")));requirements.start({id:stopId});value=await wait(stopId,value=>value.workspace?.runs.some(run=>run.kind==='script'&&run.status==='running'));
  requirements.stop({id:stopId});value=await wait(stopId,value=>!value.workspace.runs.some(run=>['running','stopping'].includes(run.status)));
  assert.equal(value.status,'stopped');assert(value.workspace.runs.some(run=>run.kind==='script'&&run.status==='stopped'));assert(!value.attempts.some(item=>item.nodeId==='review'));
  // Source-file mode runs a real file under a Chinese path and records its hash.
  const node={id:'script_file',name:'文件脚本',type:'script',script:{runner:'node',file:'source/中文检查.cjs',args:['空格 参数'],timeoutSeconds:5},artifactOutputs:[{path:'file-check.md'}]};
  const project=await projects.sop.prepare(require('node:crypto').randomUUID());fs.writeFileSync(path.join(project.root,'source','中文检查.cjs'),"console.log(process.argv[2])",'utf8');projects.sop.acquire(project.id,'file-owner');
  const fileRun=projects.sop.startScript({id:project.id,owner:'file-owner',node});run=await projects.sop.waitRun(project.id,fileRun);assert.equal(run.status,'passed');assert.match(run.output,/空格 参数/);
  projects.sop.writeScriptReport({id:project.id,owner:'file-owner',node,runId:fileRun});assert.match(projects.readFile({id:project.id,file:'file-check.md'}).content,/退出码：0/);projects.sop.release(project.id,'file-owner');
  projects.sop.acquire(project.id,'runtime-owner');
  for(const [runner,code] of [['python',"import sys; print('PYTHON_TRUE ' + sys.argv[1])"],['shell',"printf 'BASH_TRUE %s\\n' \"$1\""]]){
   const extra={...node,script:script(code,{runner,args:['中文 空格']})};const runId=projects.sop.startScript({id:project.id,owner:'runtime-owner',node:extra});const actual=await projects.sop.waitRun(project.id,runId);assert.equal(actual.status,'passed',actual.error);assert.match(actual.output,/TRUE 中文 空格/);
  }
  const childCode="process.on('SIGTERM',()=>{});setInterval(()=>require('node:fs').writeFileSync('child-counter.txt',String(Date.now()),'utf8'),30)";
  const tree={...node,script:script("require('node:child_process').spawn(process.execPath,['-e',"+JSON.stringify(childCode)+"],{stdio:'ignore'});setInterval(()=>{},100)")};
  const treeId=projects.sop.startScript({id:project.id,owner:'runtime-owner',node:tree});const marker=path.join(project.root,'source','child-counter.txt');
  for(let n=0;n<100&&!fs.existsSync(marker);n++)await delay(20);assert(fs.existsSync(marker));projects.stop({id:project.id,runId:treeId});await projects.sop.waitRun(project.id,treeId);await delay(80);const markerValue=fs.readFileSync(marker,'utf8');await delay(150);assert.equal(fs.readFileSync(marker,'utf8'),markerValue,'停止同时终止忽略SIGTERM的子进程');
  const noisy={...node,script:script("console.log('x'.repeat(300000))")};const noisyId=projects.sop.startScript({id:project.id,owner:'runtime-owner',node:noisy});const noisyRun=await projects.sop.waitRun(project.id,noisyId);assert(noisyRun.truncated);projects.sop.writeScriptReport({id:project.id,owner:'runtime-owner',node:noisy,runId:noisyId});assert(projects.readFile({id:project.id,file:'file-check.md'}).content.length<40000);
  assert.throws(()=>projects.sop.startScript({id:project.id,owner:'runtime-owner',node:{...node,script:{...node.script,file:'source/missing.cjs'}}}),/ENOENT/);
  fs.symlinkSync(path.join(project.root,'source','中文检查.cjs'),path.join(project.root,'source','link.cjs'));assert.throws(()=>projects.sop.startScript({id:project.id,owner:'runtime-owner',node:{...node,script:{...node.script,file:'source/link.cjs'}}}),/符号链接/);
  projects.sop.release(project.id,'runtime-owner');
  for(const file of ['../secret.cjs','source/../secret.cjs','source/.env/check.cjs','source/archive/check.cjs'])assert.throws(()=>validateScript({...node.script,file}),/路径/);
  assert.throws(()=>validateScript(script('x',{timeoutSeconds:0})),/超时/);assert.throws(()=>validateScript(script('x',{args:['\0']})),/参数/);
  assert.throws(()=>template(script('')),/内容/);
  // No accidental model-role association or parallel scripts.
  const bad=templates.get(sopId);bad.draft.workflow.nodes.find(node=>node.type==='script').agentId=bad.draft.roles[0].id;assert.throws(()=>templates.save({id:sopId,expectedRevision:bad.revision,draft:bad.draft}),/不绑定角色/);
  const restart=projects.get(project.id);restart.runs.push({id:'old-script',kind:'script',status:'running'});fs.writeFileSync(path.join(root,'workspace','factory-projects',project.id+'.json'),JSON.stringify(restart),'utf8');assert.equal(createFactoryProjects({app}).get(project.id).runs.at(-1).status,'interrupted');
  console.log('Script节点通过：真实子进程、中文路径与参数、密钥环境过滤、版本冻结、运行日志/哈希/产物、失败重试、超时、停止、返工、继续交付、重启失效及配置校验。');
 }finally{delete process.env.FACTORY_FAKE_SECRET;fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
