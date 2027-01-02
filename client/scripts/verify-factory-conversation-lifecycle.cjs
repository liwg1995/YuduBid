const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const {createHash}=require('node:crypto');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
const tasks=require('../electron/services/factoryConversationTask.cjs');

// 仅在临时工作区生成测试夹具，核对对话是否真的沿用 Word 交付与审计门禁。
function wordFixture(){
 const zip=new (require('adm-zip'))();
 zip.addFile('[Content_Types].xml',Buffer.from('<Types/>'));
 zip.addFile('word/document.xml',Buffer.from('<w:document><w:body><w:p><w:r><w:t>SRS 软件需求规格说明书</w:t></w:r></w:p></w:body></w:document>'));
 const artifacts={
  'SRS.docx':zip.toBuffer(),
  'quality-report.json':Buffer.from(JSON.stringify({passed:true,run_id:'fixture'})),
  'traceability.json':Buffer.from(JSON.stringify({SRS:['REQ-01']})),
 };
 const hashes=Object.fromEntries(Object.entries(artifacts).map(([name,data])=>[name,createHash('sha256').update(data).digest('hex')]));
 artifacts['generation-status.json']=Buffer.from(JSON.stringify({current:{status:'succeeded',exit_code:0,run_id:'fixture',artifacts:hashes}}));
 return Object.entries(artifacts).map(([file,bytes])=>"require('node:fs').writeFileSync('"+file+"',Buffer.from('"+bytes.toString('base64')+"','base64'));").join('\n');
}

(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'对话文档技能-')),app={getPath:()=>root};
 let kind;
 const aiService={chat:async({messages})=>{
  const prompt=messages[0].content;
  if(prompt.startsWith('你是个人软件工程工作台'))return JSON.stringify(kind==='discussion'
   ?{action:'reply',content:'可以先核对范围。'}
   :{action:'workspace',task:'完成本次交付',content:'准备交付。',layers:[]});
  const catalog=JSON.parse(prompt.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)?.[1]||'[]');
  const skillUsage=catalog.map(skill=>({id:skill.id,purpose:'按需求与设计追踪规则核对文档编号'}));
  const steps=messages.filter(message=>message.role==='assistant').map(message=>JSON.parse(message.content));
  if(!steps.some(step=>step.action==='write'))return JSON.stringify({action:'write',expectedHash:null,skillUsage,
   path:kind==='word'?'source/fixture.cjs':'design.md',
   content:kind==='word'?wordFixture():'# SDD 软件设计说明\nDES-01 对应 REQ-01，调用合计函数。'});
  if(kind==='word'&&!steps.some(step=>step.action==='command'))return JSON.stringify({action:'command',command:'node source/fixture.cjs'});
  return JSON.stringify({action:'finish',summary:'交付记录已保存'});
 }};
 try{
  const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects});
  const chat=createFactoryConversations({app,projects,requirements}),assets=requirements.assets;
  const name='software-lifecycle-docs';
  const add=()=>assets.skillSave({name,description:'文档规范',content:'# 追踪规范\n正式 Word 文档使用 generate_docs.py，核对 generation-status.json 和 quality-report.json。'});
  const design='请生成软件设计说明书';
  const skill=add();
  const {namedSelection}=require('../electron/services/factoryDevelopmentSkills.cjs');
  for(const text of ['检查按钮 '+name+' 的颜色','应用需要展示 '+name+' 的帮助入口','请勿使用 '+name,'不启用 '+name,'停用 '+name,'需求规格、设计、测试','仅启用 '+name]){
   assert.deepEqual(namedSelection(text,[skill]),[],text);
  }
  for(const text of ['@'+name,'请使用技能 '+name,'不用其他技能，使用 '+name,'调用 '+name+' 编写需求']){
   assert.deepEqual(namedSelection(text,[skill]).map(x=>x.id),[skill.id],text);
  }
  async function send(text,mode='md',references=[]){
   kind=mode;
   const id=chat.create();
   chat.send({id,text,references});
   for(let i=0;i<500;i++){
    const current=chat.get(id);
    if(current.status==='running'){await delay(20);continue;}
    assert.equal(current.status,'idle',current.error||current.workspace?.runs.at(-1)?.error);
    return current;
   }
   throw Error('对话等待超时');
  }
  const discussion=await send('如何生成需求规格？','discussion');
  assert(!discussion.executionTask&&!discussion.workspace);
  const ordinary=await send(design);
  assert.deepEqual(ordinary.executionTask.skills,[]);
  assert(!ordinary.workspace.runs.some(run=>run.loadedSkills?.some(ref=>ref.id===skill.id)));
  const markdown=await send('请使用 software-lifecycle-docs，'+design+'，只交付 Markdown，不需要 Word。');
  assert.equal(markdown.executionTask.requiredWordDocuments,0);
  assert.deepEqual(markdown.executionTask.outputs,['design.md']);
  assert.deepEqual(markdown.workspace.runs.at(-1).skillUsage.map(item=>item.id),[skill.id]);
  const formal=await send('生成正式 Word 版软件需求规格说明书（SRS）','word',[chat.referenceCatalog().find(item=>item.id===skill.id)]);
  assert.deepEqual(formal.executionTask.outputs,['SRS.docx']);
  assert.equal(formal.executionTask.deliveryContract.lifecycle,true);
  assert.equal(formal.executionTask.requiredWordDocuments,1);
  assert.equal(formal.executionTask.validation.audits[0].passed,true);
  const run=formal.workspace.runs.find(item=>item.kind==='coding');
  assert.deepEqual(run.loadedSkills.map(item=>item.id),[skill.id]);
  assert.deepEqual(run.skillUsage.map(item=>item.id),[skill.id]);
  assert.equal(run.permissions,'workspace');
  fs.renameSync(path.join(formal.workspace.root,'quality-report.json'),path.join(formal.workspace.root,'backup.json'));
  assert.equal(tasks.assessDocuments(formal.executionTask,formal.workspace.root).passed,false,'不能用原件代替缺失的审计结果');
  const other=assets.skillSave({name:'自定规则',description:'其他规范',content:'按用户要求输出。'});
  const ref=chat.referenceCatalog().find(item=>item.id===other.id);
  assert.deepEqual((await send(design,'md',[ref])).executionTask.skills.map(item=>item.id),[other.id]);
  assert.deepEqual((await send('不使用 software-lifecycle-docs，'+design)).executionTask.skills,[]);
  const docRef=chat.referenceCatalog().find(item=>item.id===skill.id);
  const declined=await send('取消使用 software-lifecycle-docs，'+design,'md',[docRef,ref]);
  assert.deepEqual(declined.executionTask.skills.map(item=>item.id),[other.id]);
  assets.skillState({id:skill.id,expectedRevision:skill.revision,enabled:false});
  assert.deepEqual((await send(design)).executionTask.skills,[]);
  assets.skillState({id:skill.id,expectedRevision:skill.revision,enabled:true});
  add();
  assert.deepEqual((await send('使用 software-lifecycle-docs，'+design)).executionTask.skills,[],'同名技能不替用户选择版本');
  console.log('开发对话文档技能通过，覆盖默认不选、点名与手动选择、明确拒绝、停用和重名、Markdown 原件及 Word 审计。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
