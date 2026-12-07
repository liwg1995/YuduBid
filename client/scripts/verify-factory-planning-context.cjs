const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
const {conversationContext,summaryBatches}=require('../electron/services/factoryConversationContext.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'规划上下文-')),app={getPath:()=>root};let summaries=0,requests=[],corruptNext=false;
 const aiService={chat:async input=>{assert(JSON.stringify(input.messages).length<120000);if(input.messages[0].content.startsWith('你是对话上下文整理器')){summaries++;assert(JSON.stringify(input.messages).length<36000);return '较早回复内容已整理，保留用户目标及未完成状态。';}requests.push(input.messages);if(corruptNext){corruptNext=false;return '!'.repeat(100000);}return JSON.stringify({action:'reply',content:'已保留原目标。'});}};
 try{
  const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects}),chat=createFactoryConversations({app,projects,requirements});
  const body='SKILL_RULE '.repeat(1400)+'FULL_SKILL_END',script='print("fixture")\n#'+'x'.repeat(680),hash=createHash('sha256').update(script).digest('hex');
  const skill=requirements.assets.skillSave({name:'大型技能包',description:'规范与脚本',content:body,files:Array.from({length:32},(_,index)=>({path:'scripts/tool-'+index+'.py',content:script,hash}))});
  const meta=chat.referenceCatalog().find(item=>item.id===skill.id),ref=chat.referencePreview(meta),id=chat.create();
  const file=path.join(root,'workspace/factory-conversations',id+'.json'),value=JSON.parse(fs.readFileSync(file,'utf8'));
  value.messages=[{id:randomUUID(),role:'user',content:'只讨论技能规范',status:'completed',references:[ref],at:new Date().toISOString()},{id:randomUUID(),role:'assistant',content:'已保留资料。',at:new Date().toISOString()},...['继续','继续完成未完成的事宜'].map(content=>({id:randomUUID(),role:'user',content,status:'failed',references:[ref],at:new Date().toISOString()}))];
  const original=JSON.stringify(value.messages);assert(original.length>100000,'重现最后几条消息重复携带大型引用的真实失败条件');fs.writeFileSync(file,JSON.stringify(value),'utf8');
  async function wait(next){for(let n=0;n<500;n++){const state=chat.get(next);if(state.status!=='running')return state;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('等待超时');}
  chat.send({id,text:'继续呀',references:[meta]});let result=await wait(id);assert.equal(result.status,'idle',result.error);assert.equal(summaries,0,'引用去重后无需额外模型压缩调用');assert(JSON.stringify(requests[0]).length<25000);assert(!JSON.stringify(requests[0]).includes('FULL_SKILL_END'),'规划仅载目录，完整正文在执行时按需加载');assert(!JSON.stringify(requests[0]).includes('tool-0.py'),'规划阶段不注入附件清单');assert.equal(JSON.stringify(result.messages.slice(0,4)),original,'原始消息及完整引用快照不改写');assert.equal(result.messages.at(-2).references[0].data.content,body,'执行所需完整技能仍保留');
  const repairId=chat.create(),before=requests.length;corruptNext=true;chat.send({id:repairId,text:'必须保留的目标'.repeat(700),references:[meta]});result=await wait(repairId);assert.equal(result.status,'idle',result.error);assert.equal(requests.length,before+2);assert(requests.at(-1).some(item=>item.role==='assistant'&&item.content.length<4200),'格式修复只携带无效响应节选');
  const longId=chat.create(),longFile=path.join(root,'workspace/factory-conversations',longId+'.json'),long=JSON.parse(fs.readFileSync(longFile,'utf8'));long.messages=[{id:randomUUID(),role:'assistant',content:'长回复原文'.repeat(19200),at:new Date().toISOString()}];fs.writeFileSync(longFile,JSON.stringify(long),'utf8');const user='必须保留的最新目标'.repeat(500);chat.send({id:longId,text:user});result=await wait(longId);assert.equal(result.status,'idle',result.error);assert(summaries>0,'最近的超长回复也能分段整理');assert(requests.at(-1).at(-1).content.includes(user));assert.equal(result.messages[0].content,long.messages[0].content,'整理不修改原始正文');
  for(const batch of summaryBatches([{role:'assistant',content:'\\\n"'.repeat(30000)}]))assert(JSON.stringify(batch).length<24500,'按序列化大小限制摘要分段');
  assert(JSON.stringify(conversationContext([{role:'user',content:'分析需求',references:[{kind:'requirement',id:'fixture',data:{artifacts:[{path:'requirement.md',content:'REQUIREMENT_BODY'}]}}]}])).includes('REQUIREMENT_BODY'),'当前业务需求正文保留给分析');
  const frozen={role:'user',content:'目标',references:[ref]};conversationContext([frozen,frozen]);assert.equal(frozen.references[0].data.content,body);
  console.log('规划上下文通过：大型技能重复引用不超限、历史只用标识、本轮资料单份、原快照保留、长回复分段整理、最新用户目标完整保留。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
