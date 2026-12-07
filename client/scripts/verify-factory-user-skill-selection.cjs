const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
const {namedSelection}=require('../electron/services/factoryDevelopmentSkills.cjs');

(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'用户指定技能-'));
 const app={getPath:()=>root};
 let expected=[];
 const aiService={chat:async({messages})=>{
  const prompt=messages[0].content;
  if(prompt.startsWith('你是个人软件工程工作台')){
   if(messages.at(-1).content.startsWith('先确认'))return JSON.stringify({action:'reply',content:'已确认技能选择。'});
   return JSON.stringify({action:'workspace',content:'按指定规范实现。',task:'实现约定的页面及接口',layers:['frontend','backend']});
  }
  const catalog=JSON.parse(prompt.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)[1]);
  assert.deepEqual(catalog.map(skill=>skill.name).sort(),expected.slice().sort());
  assert(catalog.every(skill=>skill.preload&&skill.requiresApplication));
  const steps=messages.filter(message=>message.role==='assistant').map(message=>JSON.parse(message.content));
  if(!steps.length)return JSON.stringify({action:'finish',summary:'刚加载技能'});
  if(!steps.some(step=>step.action==='write'))return JSON.stringify({action:'write',path:'source/delivery.md',expectedHash:null,content:'已核对页面布局、接口契约和交付检查。',skillUsage:catalog.map(skill=>({id:skill.id,purpose:'在本轮交付文件中落实 '+skill.name}))});
  return JSON.stringify({action:'finish',summary:'验证完成'});
 }};
 try{
  const projects=createFactoryProjects({app,aiService});
  const requirements=createFactoryRequirements({app,projects});
  const chat=createFactoryConversations({app,projects,requirements});
  const save=(name,description)=>requirements.assets.skillSave({name,description,content:'# '+name});
  const frontend=save('Atlas','产品基础规范');
  const backend=save('星河后端规范','后端开发和接口错误处理');
  const extra=save('交付核对清单','通用交付核对');
  const meta=skill=>chat.referenceCatalog().find(item=>item.kind==='skill'&&item.id===skill.id);
  assert.equal(namedSelection('不用 Atlas，改用交付核对清单',[frontend,extra]).length,1);
  assert.deepEqual(namedSelection('前端用 Atlas',[frontend])[0].developmentLayers,['frontend']);
  async function run(text,references,names,id=chat.create()){
   expected=names;
   chat.send({id,text,references});
   for(let n=0;n<300;n++){
    const value=chat.get(id);
    if(value.status==='running'){await delay(10);continue;}
    assert.equal(value.status,'idle',value.error);
    const run=value.workspace.runs.at(-1);
    assert.equal(run.status,'passed',run.error);
    assert(run.events.some(event=>event.action==='delivery-check'&&!event.success&&event.output.includes('缺少技能应用记录')));
    assert.deepEqual(run.loadedSkills.map(skill=>skill.name).sort(),names.slice().sort());
    assert.deepEqual(run.skillUsage.map(skill=>skill.name).sort(),names.slice().sort());
    return {id,value};
   }
   throw Error('等待技能执行超时');
  }
  const named=await run('开发前后端。前端用 Atlas。',[meta(extra)],[frontend.name,'backend-development',extra.name]);
  const savedRef=named.value.messages.find(message=>message.role==='user').references.find(ref=>ref.id===frontend.id);
  assert.deepEqual(savedRef.data.developmentLayers,['frontend']);
  await run('开发前后端。',[meta(backend),meta(extra)],['Design Taste Frontend',backend.name,extra.name]);
  const discussed=chat.create();
  chat.send({id:discussed,text:'先确认规范，前端用 Atlas。',references:[meta(extra)]});
  for(let n=0;n<200&&chat.get(discussed).status==='running';n++)await delay(10);
  await run('开始开发',[],[frontend.name,'backend-development',extra.name],discussed);
  const taskId=await chat.createRequirement({id:named.id,title:'选择流程示例',description:'开发前后端',workflowId:'personal-full-delivery',expectedMessageId:named.value.messages.at(-1).id,requestId:require('node:crypto').randomUUID()});
  const task=requirements.get(taskId);
  const role=task.roles.find(item=>item.id===task.workflow.nodes.find(node=>node.id==='implement').agentId);
  assert.deepEqual(role.skills.map(skill=>skill.name).sort(),[frontend.name,'backend-development',extra.name].sort());
  console.log('用户指定技能通过：自然语言指派、@ 引用、同类替换、另一端默认保留、附加技能核验及转流程继承。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
