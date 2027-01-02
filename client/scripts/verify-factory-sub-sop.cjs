const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {ordered}=require('../electron/services/factorySopTemplates.cjs');
const {freezeSubSops}=require('../electron/services/factorySubSop.cjs');
const {factorySopModelReply,advanceDevelopmentFixture}=require('./factory-sop-model-fixture.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'子流程 共享中文工作区-')),app={getPath:()=>root};
 const projects=createFactoryProjects({app,aiService:{chat:async({messages})=>JSON.stringify(factorySopModelReply(messages))}}),requirements=createFactoryRequirements({app,projects}),templates=requirements.sopTemplates;
 function add(draft,node){const nodes=ordered(draft.workflow);nodes.splice(nodes.findIndex(item=>item.id==='review'),0,node);draft.workflow.nodes=nodes;draft.workflow.edges=nodes.slice(1).map((item,i)=>({id:'e-'+i,source:nodes[i].id,target:item.id,when:'success'}));}
 function publish(id,draft){let record=templates.get(id);record=templates.save({id,expectedRevision:record.revision,draft});return templates.publish({id,expectedRevision:record.revision});}
 function child(code="require('node:fs').writeFileSync('child-marker.txt','子流程真实源码','utf8')"){
  const id=templates.copy({id:'generic-backend-delivery'}),draft=templates.get(id).draft;
  add(draft,{id:'child_script',name:'子流程脚本',type:'script',maxAttempts:1,position:{x:40,y:40},script:{mode:'inline',runner:'node',file:'',code,args:[],timeoutSeconds:10},artifactOutputs:[{name:'子报告',path:'child-script.md',required:true,mediaType:'text/markdown'}]});publish(id,draft);return id;
 }
 function parent(childId,output='delivery.md'){
  const id=templates.copy({id:'generic-backend-delivery'}),draft=templates.get(id).draft;
  add(draft,{id:'child_flow',name:'复用子流程',type:'sop',maxAttempts:1,position:{x:40,y:40},subflow:{workflowId:childId,version:1,input:'读取父流程前序资料并继续',output},artifactOutputs:[{name:'子流程交接',path:'child-handoff.md',required:true,mediaType:'text/markdown'}]});
  draft.workflow.nodes.find(node=>node.type==='approval').rejectTo='child_flow';publish(id,draft);return id;
 }
 const create=workflowId=>requirements.create({title:'父子流程验收',description:'从零实现加法，复用子流程并交接',workflowId,sourceMode:'new'});
 let testedDelay=false;
 async function advance(value){
  if(advanceDevelopmentFixture(requirements,value))return true;
  const child=value.children?.at(-1);
  if(value.status!=='running'||!child||!['paused','running'].includes(child.status))return false;
  if(!testedDelay&&child.status==='paused'){
   testedDelay=true;await delay(350);
   const parentTask=requirements.get(value.id);
   assert.equal(parentTask.status,'running',parentTask.error||'父流程须等待子流程开发计划确认');
  }
  return advance(requirements.get(child.id));
 }
 async function wait(id,test=value=>value.status!=='running'){
  for(let n=0;n<1200;n++){
   const value=requirements.get(id);
   if(!await advance(value)&&test(value))return value;
   if(value.status==='failed')throw Error(value.error);
   await delay(15);
  }
  throw Error('父子流程等待超时');
 }
 try{
  const childId=child(),parentId=parent(childId),id=create(parentId);
  // A new published child version cannot affect the frozen task or reference.
  let record=templates.get(childId);record.draft.workflow.nodes.find(node=>node.type==='script').script.code='process.exit(91)';publish(childId,record.draft);
  requirements.start({id});let rootValue=await wait(id,value=>value.children?.some(item=>item.status==='waiting'));
  let nested=requirements.get(rootValue.children[0].id);assert.equal(nested.workflow.version,1);assert.equal(nested.parentHandoff.input,'读取父流程前序资料并继续');assert(nested.parentHandoff.artifacts.includes('requirement.md'));assert(nested.workspace.runs.some(run=>run.request?.includes('父流程交接资料及补充要求')));assert.equal(nested.projectId,rootValue.projectId);assert.equal(nested.workspace.root,rootValue.workspace.root);
  assert.equal(projects.readFile({id:rootValue.projectId,file:'source/child-marker.txt'}).content,'子流程真实源码');
  const parentRequirement=rootValue.artifacts.find(item=>item.path==='requirement.md');assert.equal(projects.readFile({id:rootValue.projectId,file:'requirement.md'}).hash,parentRequirement.hash);
  assert(nested.artifacts.every(item=>item.path.startsWith('sop_')));assert.equal(projects.get(rootValue.projectId).sopOwner,id);
  assert(requirements.list().some(item=>item.parentRequirementId===id&&item.status==='waiting'));
  assert.throws(()=>requirements.start({id:nested.id}),/父流程/);await assert.rejects(()=>requirements.repository.inspect({id:nested.id,projectId:nested.projectId}),/子流程不能独立/);
  await requirements.review({id:nested.id,decision:'approve'});rootValue=await wait(id);assert.equal(rootValue.status,'waiting',rootValue.error);
  assert(rootValue.artifacts.some(item=>item.path==='child-handoff.md'&&item.childRequirementId===nested.id));
  assert.equal(requirements.get(nested.id).status,'completed');assert.equal(projects.get(rootValue.projectId).sopOwner,id);
  // Rework must create a new child, preserve previous history and namespaces.
  await requirements.review({id,decision:'return',note:'重新执行复用流程'});rootValue=await wait(id,value=>value.children?.length===2&&value.children.at(-1).status==='waiting');
  const nextChild=rootValue.children.at(-1);assert.notEqual(nextChild.id,nested.id);await requirements.review({id:nextChild.id,decision:'approve'});rootValue=await wait(id);assert.equal(rootValue.status,'waiting',rootValue.error);
  await requirements.review({id,decision:'approve'});rootValue=await wait(id);assert.equal(rootValue.status,'completed',rootValue.error);assert(!projects.get(rootValue.projectId).sopOwner);
  // An explicit parent stop cancels a child waiting for personal review.
  const stopped=create(parentId);requirements.start({id:stopped});let pending=await wait(stopped,value=>value.children?.some(item=>item.status==='waiting'));requirements.stop({id:stopped});
  await wait(stopped,value=>value.status==='stopped');assert.equal(requirements.get(pending.children.at(-1).id).status,'stopped');await delay(180);
  assert(!requirements.get(stopped).artifacts.some(item=>item.nodeId==='child_flow'));
  const failure=create(parent(child('process.exit(7)')));requirements.start({id:failure});const failed=await wait(failure);assert.equal(failed.status,'failed');assert.equal(failed.children.length,1);assert.equal(failed.children[0].status,'failed');assert(!failed.artifacts.some(item=>item.nodeId==='child_flow'));

  const runningStop=create(parent(child('setInterval(()=>{},100)')));requirements.start({id:runningStop});const activeChild=await wait(runningStop,value=>value.children?.length&&value.workspace.runs.some(run=>run.kind==='script'&&run.status==='running'));
  requirements.stop({id:runningStop});await wait(runningStop,value=>value.workspace.runs.every(run=>!['running','stopping'].includes(run.status)));assert.equal(requirements.get(activeChild.children[0].id).status,'stopped');assert.equal(requirements.get(runningStop).status,'stopped');
  const tampered=create(parent(child("require('node:fs').writeFileSync('../requirement.md','# 覆盖父文档','utf8')")));requirements.start({id:tampered});const waitingTampered=await wait(tampered,value=>value.children?.some(item=>item.status==='waiting'));await requirements.review({id:waitingTampered.children[0].id,decision:'approve'});const rejected=await wait(tampered);assert.equal(rejected.status,'failed');assert.match(rejected.error,/父流程前序产物/);assert(!rejected.artifacts.some(item=>item.nodeId==='child_flow'));
  // Restart follows an already waiting child, rather than duplicating it.
  const resumed=create(parentId);requirements.start({id:resumed});pending=await wait(resumed,value=>value.children?.some(item=>item.status==='waiting'));
  // Simulate a persisted parent crash using a separate service; stop the old loop first.
  requirements.stop({id:resumed});await delay(180);const parentFile=path.join(root,'workspace/factory-requirements',resumed+'.json'),childFile=path.join(root,'workspace/factory-requirements',pending.children[0].id+'.json');
  const savedParent=JSON.parse(fs.readFileSync(parentFile,'utf8')),savedChild=JSON.parse(fs.readFileSync(childFile,'utf8'));savedParent.status='running';savedChild.status='waiting';fs.writeFileSync(parentFile,JSON.stringify(savedParent),'utf8');fs.writeFileSync(childFile,JSON.stringify(savedChild),'utf8');
  const restored=createFactoryRequirements({app,projects});assert.equal(restored.get(resumed).status,'interrupted');restored.start({id:resumed});
  for(let n=0;n<100&&restored.get(resumed).status!=='running';n++)await delay(10);await delay(80);assert.equal(restored.get(resumed).children.length,1);assert.equal(restored.get(resumed).children[0].id,savedChild.id);
  restored.stop({id:resumed});await delay(180);

  const checkpointed=create(parentId);requirements.start({id:checkpointed});await wait(checkpointed,value=>value.children?.some(item=>item.status==='waiting'));const checkpoint=await requirements.pause({id:checkpointed}),copy=await requirements.restoreCheckpoint({id:checkpointed,checkpointId:checkpoint.id});const frozenChild=requirements.get(copy).children[0].id;requirements.start({id:copy});await wait(copy,value=>value.children?.some(item=>item.status==='waiting'));assert.equal(requirements.get(copy).children.length,1);assert.equal(requirements.get(copy).children[0].id,frozenChild);await requirements.pause({id:copy});requirements.handoff({id:copy});fs.writeFileSync(path.join(requirements.get(copy).workspace.root,'source/takeover.txt'),'接管后的新源码','utf8');requirements.start({id:copy});await wait(copy,value=>value.children?.length===2&&value.children.at(-1).status==='waiting');assert.notEqual(requirements.get(copy).children.at(-1).id,frozenChild,'接管返工不能续用旧子流程');requirements.stop({id:copy});await delay(180);
  const deep=create(parent(parentId));requirements.start({id:deep});
  for(let n=0;n<1200;n++){const current=requirements.get(deep);if(await advance(current))continue;if(current.status==='completed')break;if(current.status==='failed')throw Error(current.error);for(const waiting of requirements.list().filter(item=>item.status==='waiting'&&(item.id===deep||item.parentRequirementId))){await requirements.review({id:waiting.id,decision:'approve'});}await delay(15);}
  assert.equal(requirements.get(deep).status,'completed');assert.equal(requirements.get(deep).children.length,1);assert.equal(requirements.get(requirements.get(deep).children[0].id).children.length,1);
  const invalid=templates.get(parentId);invalid.draft.workflow.nodes.find(node=>node.type==='sop').subflow={workflowId:parentId,version:1,input:'',output:'delivery.md'};let bad=templates.save({id:parentId,expectedRevision:invalid.revision,draft:invalid.draft});assert.throws(()=>templates.publish({id:parentId,expectedRevision:bad.revision}),/循环/);
  invalid.draft.workflow.nodes.find(node=>node.type==='sop').subflow={workflowId:childId,version:999,input:'',output:'delivery.md'};bad=templates.save({id:parentId,expectedRevision:bad.revision,draft:invalid.draft});assert.throws(()=>templates.publish({id:parentId,expectedRevision:bad.revision}),/发布|版本/);
  invalid.draft.workflow.nodes.find(node=>node.type==='sop').subflow={workflowId:childId,version:1,input:'',output:'missing.md'};bad=templates.save({id:parentId,expectedRevision:bad.revision,draft:invalid.draft});assert.throws(()=>templates.publish({id:parentId,expectedRevision:bad.revision}),/没有声明/);
  const nestedDefinition=id=>({workflow:{id,nodes:[{type:'sop',subflow:{workflowId:'flow'+(Number(id.slice(4))+1),version:1,input:'',output:'delivery.md'},artifactOutputs:[{path:'delivery.md'}]}]},roles:[]});assert.throws(()=>freezeSubSops(nestedDefinition('flow0'),id=>nestedDefinition(id)),/6层/);
  console.log('子SOP通过：共享源码、文档命名空间、前序资料交接、版本冻结、真实脚本/npm、子流程复核、父流程等待/返工/交付、停止传播、失败不交接、重启接续、循环/深度/版本/产物校验。');
 }finally{for(const item of requirements.list())if(['running','waiting'].includes(item.status))try{requirements.stop({id:item.id});}catch{}await delay(180);fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
