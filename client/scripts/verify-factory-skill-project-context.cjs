const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {skillProjectContext}=require('../electron/services/factorySkillProjectContext.cjs');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'技能复用项目-')),app={getPath:()=>root};let planned=false,executed=false,skillLoaded=false;
 const aiService={chat:async input=>{
  if(input.messages[0].content.startsWith('你是个人软件工程工作台')){
   const context=input.messages.find(item=>item.role==='user'&&item.content.includes('本轮运行资料'));
   assert(context,'规划获得现有项目依据');assert(context.content.includes('宝宝成长记录'));assert(context.content.includes('REQ-01'));assert(context.content.includes('test-cases.md'));assert(context.content.includes('vite'));assert(!context.content.includes('SECRET_MARKER'));assert(input.messages[0].content.includes('不得未读文件就索要软件名称'));
   planned=true;return JSON.stringify({action:'workspace',content:'复用现有需求和源码生成文档。',task:'将需求、设计、测试按技能格式转换输出'});
  }
  const task=JSON.parse(input.messages[1].content).task;assert(task.includes('宝宝成长记录'));assert(task.includes('REQ-01'));assert(task.includes('缺少baseline.json'));executed=true;
  if(!skillLoaded){skillLoaded=true;const catalog=JSON.parse(input.messages[1].content).task.match(/可用技能目录[^：]*：([^\n]+)/);const skill=JSON.parse(catalog[1])[0];return JSON.stringify({action:'skill',id:skill.id,revision:skill.revision});}
  return JSON.stringify({action:'finish',summary:'已检查目录。'});
 }};
 try{
  const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects}),chat=createFactoryConversations({app,projects,requirements}),id=chat.create(),workspace=await projects.sop.prepare(id);
  fs.writeFileSync(path.join(workspace.root,'requirement.md'),'# 宝宝成长记录\nREQ-01 保存每日奶量。\n'+('正文'.repeat(5000)),'utf8');fs.writeFileSync(path.join(workspace.root,'design.md'),'# 设计\n本地存储与统计模块','utf8');fs.writeFileSync(path.join(workspace.root,'test-cases.md'),'# 测试用例\nTC-01 保存记录','utf8');fs.mkdirSync(path.join(workspace.root,'source'),{recursive:true});fs.writeFileSync(path.join(workspace.root,'source/package.json'),JSON.stringify({name:'baby-growth',description:'宝宝成长记录',scripts:{test:'SECRET_MARKER'},devDependencies:{vite:'x'},secret:'SECRET_MARKER'}),'utf8');fs.writeFileSync(path.join(workspace.root,'source/.env'),'SECRET_MARKER','utf8');
  const file=path.join(root,'workspace/factory-conversations',id+'.json'),value=JSON.parse(fs.readFileSync(file,'utf8'));value.projectId=workspace.id;fs.writeFileSync(file,JSON.stringify(value),'utf8');
  const skill=requirements.assets.skillSave({name:'文档技能',description:'生成规范文档',content:'使用 Python 生成 DOCX 文档，含目录与追踪关系。'}),meta=chat.referenceCatalog().find(item=>item.id===skill.id);
  chat.draft({id,projectContext:{name:'宝宝成长记录',goal:'记录每日喂养与成长',stack:'JavaScript',conventions:'复用现有功能',references:[]}});
  const evidence=skillProjectContext(projects,chat.get(id));assert(JSON.stringify(evidence).length<12000);assert(evidence.documents.find(item=>item.file==='requirement.md').truncated);assert(!JSON.stringify(evidence).includes('SECRET_MARKER'));
  chat.send({id,text:'将需求、设计、测试按技能格式转换并输出文档',references:[meta]});let result;
  for(let n=0;n<500;n++){result=chat.get(id);if(result.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert(planned&&executed,result.error);
  assert(['failed','waiting'].includes(result.status),result.error);
  const execution=result.workspace.runs.at(-1);
  assert.equal(execution.deliveryValidation?.passed,false,'仅检查现有资料不能冒充技能生成');
  assert.match(execution.deliveryValidation.issues.join(' '),/至少3份有效Word/);
  assert.equal(result.executionTask.requiredWordDocuments,3);
  const missing=skillProjectContext({files(){throw Error('missing');}},{projectId:'fixture'});assert(missing.unavailable.includes('工作区'),'资料读取失败如实标记，不伪造为空项目');
  console.log('技能项目上下文通过：规划与执行复用现有项目/需求/设计/测试依据、短摘要有界、完整文件按需核对、不携带环境密钥、不要求重填配置、无原生Word不能误判完成。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
