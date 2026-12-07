const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
const artifacts=require('../electron/services/factoryArtifactIndex.cjs');
const plans=require('../electron/services/factoryTaskPlan.cjs');
const delay=()=>new Promise(resolve=>setTimeout(resolve,10));
async function settled(chat,id,status){for(let i=0;i<500;i++){const value=chat.get(id);if(value.status!=='running'){assert.equal(value.status,status,value.error);return value;}await delay();}throw Error('任务等待超时');}

(async()=>{
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'文档增量与任务清单 中文-')),app={getPath:()=>temporary};
 let phase=1,commands=0;
 const names=['需求规格','软件设计','测试用例'];
 function command(){const generate="const fs=require('node:fs'),Zip=require("+JSON.stringify(require.resolve('adm-zip'))+");"+(phase===1?"fs.mkdirSync('inputs');for(const name of ['req','design','test'])fs.writeFileSync('inputs/'+name+'.json','{}');":"")+"for(const name of "+JSON.stringify(phase===1?names:names.slice(1))+"){const z=new Zip();z.addFile('[Content_Types].xml',Buffer.from('<Types/>'));z.addFile('word/document.xml',Buffer.from('<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>宝宝成长记录 '+name+' 版本"+phase+"</w:t></w:r></w:p></w:body></w:document>'));z.writeZip(name+'.docx');}";return JSON.stringify(process.execPath)+' -e '+JSON.stringify(generate);}
 const dependencies=[['inputs/req.json'],['inputs/design.json','需求规格.docx'],['inputs/test.json','软件设计.docx']];
 const model={chat:async({messages})=>{
  if(messages[0].content.startsWith('你是个人软件工程工作台'))return JSON.stringify({action:'workspace',task:'生成需求、设计、测试Word文档',content:'核对影响范围后更新文档。'});
  const input=JSON.parse(messages[1].content),actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
  assert(input.taskPlan.items.length===3);
  if(phase===2){assert.equal(input.artifactImpact.find(item=>item.file==='需求规格.docx').status,'current');assert.equal(input.artifactImpact.find(item=>item.file==='软件设计.docx').status,'stale');assert.equal(input.artifactImpact.find(item=>item.file==='测试用例.docx').status,'stale');}
  if(!actions.some(item=>item.action==='command')){commands++;return JSON.stringify({action:'command',command:command(),cwd:'.'});}
  for(let index=phase===1?0:1;index<3;index++)if(!actions.some(item=>item.action==='artifact_register'&&item.path===names[index]+'.docx'))return JSON.stringify({action:'artifact_register',path:names[index]+'.docx',dependencies:dependencies[index]});
  return JSON.stringify({action:'finish',summary:'按影响范围更新文档，保留未变化原件。'});
 }};
 try{
  const projects=createFactoryProjects({app,aiService:model});let chat=createFactoryConversations({app,projects});const id=chat.create();
  chat.draft({id,projectContext:{name:'宝宝成长记录',goal:'记录成长',stack:'JavaScript',conventions:'保留已有文档',references:[]}});
  chat.send({id,text:'生成需求、设计、测试Word文档'});let value=await settled(chat,id,'idle');assert(value.executionTask.plan.items.every(item=>item.status==='completed'));assert.equal(value.executionTask.outputs.length,3);
  const workspace=value.workspace,oldHash=artifacts.hash(workspace.root,'需求规格.docx');
  fs.writeFileSync(path.join(workspace.root,'inputs/design.json'),'{"changed":true}','utf8');value=chat.get(id);assert.equal(value.executionTask.artifactImpact.filter(item=>item.status==='stale').length,2,'变化向下游文档传播');
  phase=2;chat.send({id,text:'更新需求、设计、测试Word文档'});value=await settled(chat,id,'idle');assert.equal(commands,2);assert.equal(artifacts.hash(workspace.root,'需求规格.docx'),oldHash,'未变化的原件不重生成');assert.equal(value.executionTask.validation.artifacts.filter(item=>item.reused).length,1);assert(value.executionTask.validation.passed);assert(value.executionTask.plan.items.every(item=>item.status==='completed'));
  chat=createFactoryConversations({app,projects});assert(chat.get(id).executionTask.artifactImpact.every(item=>item.status==='current'),'文档依据与任务清单跨服务重建保留');
  const index=projects.artifacts(workspace.id);assert.throws(()=>index.register({file:'需求规格.docx',dependencies:['测试用例.docx']}),/循环/);assert.throws(()=>index.register({file:'需求规格.docx',dependencies:['../outside']}),/相对路径/);
  fs.symlinkSync(temporary,path.join(workspace.root,'link'));assert.throws(()=>index.register({file:'需求规格.docx',dependencies:['link/secret.md']}),/符号链接/);
  const defaultIndex=artifacts.createFactoryArtifactIndex({app,projectId:randomUUID(),root:workspace.root});defaultIndex.register({file:'需求规格.docx'});fs.writeFileSync(path.join(workspace.root,'inputs/new.json'),'{}','utf8');assert.equal(defaultIndex.list().items[0].status,'stale','保守依赖发现新输入文件');
  const planApp={getPath:()=>path.join(temporary,'plan')};let didWrite=false;
  const planModel={chat:async({messages})=>{if(messages[0].content.startsWith('你是个人软件工程工作台'))return JSON.stringify(messages.some(item=>item.content.includes('补充信息：'))?{action:'workspace',task:'修复功能并补充变更记录'}:{action:'ask',mode:'workspace',task:'修复功能并补充变更记录',questions:[{id:'choice',question:'采用哪种记录方式？',options:[{label:'保留记录',value:'record'},{label:'简要记录',value:'brief'}]}]});
   const input=JSON.parse(messages[1].content),actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));assert.equal(input.taskPlan.items[0].title,'修复并核对已有功能');const custom=input.taskPlan.items.find(item=>item.kind==='custom');assert(custom);
   if(!didWrite){didWrite=true;return JSON.stringify({action:'write',path:'source/change.md',content:'已记录本轮变更。',expectedHash:null});}
   if(!actions.some(item=>item.action==='task_update'))return JSON.stringify({action:'task_update',id:custom.id,status:'completed',evidencePaths:['source/change.md']});return JSON.stringify({action:'finish',summary:'完成修复与变更记录。'});
  }};
  const planProjects=createFactoryProjects({app:planApp,aiService:planModel});let planChat=createFactoryConversations({app:planApp,projects:planProjects});const planId=planChat.create();planChat.send({id:planId,text:'修复功能并补充变更记录'});let waiting=await settled(planChat,planId,'waiting');const task=waiting.executionTask;
  assert.throws(()=>planChat.planSave({id:planId,taskId:task.id,expectedRevision:99,items:[]}),/已变化/);
  planChat.planSave({id:planId,taskId:task.id,expectedRevision:task.plan.revision,items:[{...task.plan.items[0],title:'修复并核对已有功能'},{kind:'custom',title:'补充变更记录'}]});
  assert.throws(()=>planChat.planSave({id:planId,taskId:task.id,expectedRevision:task.plan.revision,items:task.plan.items}),/已变化/);
  planChat=createFactoryConversations({app:planApp,projects:planProjects});waiting=planChat.get(planId);assert.equal(waiting.executionTask.plan.items.length,2);planChat.answerQuestion({id:planId,questionId:waiting.pendingQuestion.id,answers:[{id:'choice',value:'record'}]});const completed=await settled(planChat,planId,'idle');assert.equal(completed.executionTask.id,task.id);assert(completed.executionTask.plan.items.every(item=>item.status==='completed'));assert(completed.executionTask.plan.items[1].evidence[0].hash);
  const checkProject=completed.workspace;fs.writeFileSync(path.join(checkProject.root,'source/package.json'),JSON.stringify({scripts:{test:'node -e "process.exit(0)"'}}),'utf8');
  planProjects.sop.acquire(checkProject.id,planId);try{await assert.rejects(()=>planProjects.sop.runTaskChecks({id:checkProject.id,owner:randomUUID(),permissions:'workspace',request:'执行测试'}),/执行权/);const checks=await planProjects.sop.runTaskChecks({id:checkProject.id,owner:planId,permissions:'workspace',request:'执行测试'});assert.equal(checks.length,1);assert(checks[0].sourceHashBefore===checks[0].sourceHashAfter);assert.equal(planProjects.get(checkProject.id).runs.find(item=>item.id===checks[0].runId).exitCode,0);}finally{planProjects.sop.release(checkProject.id,planId);}
  fs.writeFileSync(path.join(checkProject.root,'source/change.md'),'变更记录已修改。','utf8');assert.equal(plans.refresh(completed.executionTask.plan,checkProject.root).items.find(item=>item.kind==='custom').status,'pending','自定义事项依据变化后不能保留已完成');
  const proofApp={getPath:()=>path.join(temporary,'source-proof')};let checksStarted=0;
  const proofModel={chat:async({messages})=>{if(messages[0].content.startsWith('你是个人软件工程工作台'))return JSON.stringify({action:'workspace',task:'修复功能并执行测试'});const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const documents=[['source/package.json',JSON.stringify({scripts:{test:'node --test'}})],['source/sum.test.cjs',"require('node:test')('fixture',()=>require('node:assert/strict').equal(1+1,2));"]];for(const [file,content]of documents)if(!actions.some(item=>item.action==='write'&&item.path===file))return JSON.stringify({action:'write',path:file,content,expectedHash:null});if(!actions.some(item=>item.action==='run')){checksStarted++;return JSON.stringify({action:'run',script:'test'});}if(!actions.some(item=>item.action==='write'&&item.path==='source/change.txt'))return JSON.stringify({action:'write',path:'source/change.txt',content:'检查之后发生的源码变更。',expectedHash:null});if(actions.some(item=>item.action==='finish')&&actions.filter(item=>item.action==='run').length<2){checksStarted++;return JSON.stringify({action:'run',script:'test'});}return JSON.stringify({action:'finish',summary:'已重新核对修改后的源码。'});}};
  const proofProjects=createFactoryProjects({app:proofApp,aiService:proofModel}),proofChat=createFactoryConversations({app:proofApp,projects:proofProjects}),proofId=proofChat.create();proofChat.send({id:proofId,text:'修复功能并执行测试'});const proof=await settled(proofChat,proofId,'idle');assert.equal(checksStarted,2,'检查后的源码变化必须重新运行检查');assert(proof.executionTask.plan.items.every(item=>item.status==='completed'),'最终完成状态保留实际检查证据');
  assert.throws(()=>plans.edit({revision:1,items:[{id:'required',kind:'requirement',title:'需求',status:'pending'}]},[{kind:'custom',title:'替换检查'}]),/保留交付/);
  console.log('任务清单与文档增量通过：真实文件生成、单个输入变更向下游传播、原件复用、重启保留、任务编辑冲突、问答续接自定义事项、文件依据、循环依赖及越界链接拒绝。');
 }finally{fs.rmSync(temporary,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
