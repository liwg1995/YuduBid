function factorySopModelReply(messages) {
 const namespace=messages[0].content.match(/(sop_[a-f0-9]{12}_)[a-z][a-z0-9_-]*_[a-f0-9]{6}\.md/)?.[1];
 if(namespace){const mapping=new Map();for(const message of messages)for(const match of message.content.matchAll(new RegExp(namespace+'([a-z][a-z0-9_-]*)_[a-f0-9]{6}\\.md','g')))mapping.set(match[1]+'.md',match[0]);const normalized=messages.map(message=>({...message,content:[...mapping].reduce((text,[original,namespaced])=>text.split(namespaced).join(original),message.content)}));const result=factorySopModelReply(normalized);if(result?.path&&mapping.has(result.path))result.path=mapping.get(result.path);return result;}

 const catalog=messages[0].content.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)?.[1];if(catalog){const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const missing=JSON.parse(catalog).find(skill=>!actions.some(action=>action.action==='skill'&&action.id===skill.id&&action.revision===skill.revision));if(missing)return {action:'skill',id:missing.id,revision:missing.revision};}
 const skillUsage=fixtureSkillUsage(messages[0].content);
 const task=JSON.parse(messages[1].content).task;
 if(task.includes('制定分批开发计划')){const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content)),file='development-plan.md';if(actions.some(item=>item.action==='write'&&item.path===file))return {action:'finish',summary:'开发计划已保存'};if(actions.at(-1)?.action!=='read')return {action:'read',path:file};const last=JSON.parse(messages.at(-1).content);return {action:'write',path:file,expectedHash:last.toolResult.hash||null,content:'```json\n'+JSON.stringify({modules:[{id:'api',name:'后端接口',scope:'完成加法实现与接口用例',acceptance:'核对源码及调用示例',dependencies:[]},{id:'ui',name:'前端预览',scope:'完成操作页面',acceptance:'打开HTML预览并操作',dependencies:['api']},...(process.env.FACTORY_VERIFY_PLAN_COMPACT?Array.from({length:10},(_,index)=>({id:'extra'+index,name:'扩展业务模块 '+(index+1),scope:'核对并实现此业务模块的页面与接口',acceptance:'验证对应页面与接口结果',dependencies:['api']})):[])]})+'\n```'};}
const rawPhase=task.match(/当前节点：([^。]+)/)?.[1];const phase=({'需求规格说明':'需求定型','软件设计说明':'方案设计'}[rawPhase]||rawPhase);if(!phase)return undefined;
 const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const lastTurn=messages.at(-1).content;const last=lastTurn.startsWith('{')?JSON.parse(lastTurn):{};
 if(process.env.FACTORY_VERIFY_LIVE_DIFF_ONLY&&phase==='开发实现'){
  const commands=actions.filter(item=>item.action==='command');
  if(!commands.length)return {action:'command',skillUsage,command:"printf '%s\\n' 'const value = 1;' > source/live-diff.js; printf '%s\\n' 'const oldValue = 0;' > source/live-deleted.js"};
  if(commands.length===1)return {action:'command',skillUsage,command:"printf '%s\\n' 'const value = 2;' > source/live-diff.js; rm source/live-deleted.js; printf '%s\\n' '# 本批报告' > implementation.md"};
  return {action:'finish',summary:'本批产物已保存'};
 }
 const docs={测试方案与用例设计:[['test-cases.md','# 测试用例\nTC-001 对应 REQ-001：输入2和3，预期5。状态：未执行。']],需求定型:[['requirement.md','# 需求\n实现并验证加法函数。']],方案设计:[['design.md','# 设计\n在source目录实现CommonJS加法函数与测试。']],开发实现:[['source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"],['implementation.md','# 实现\n加法代码和用例已写入，等待真实检查。']],独立评审:[['review.md','# 评审\n加法实现与测试一致，没有阻塞问题。']],测试验证:[['test-report.md','# 测试\n真实npm测试执行成功。']],交付汇总:[['delivery.md','# 交付\n交付source目录源码、阶段文档和测试结果。']]}[phase]||(phase==='补充接口契约'?[['spec.md','# 契约\n辅助接口契约已形成，供独立评审。']]:phase==='辅助处理'?[[task.match(/step_[a-z0-9_]+\.md/)?.[0]||'auxiliary.md','# 辅助检查\n已核对需求与设计，供后续独立评审核对。']]:[]);
 if(phase==='测试方案与用例设计'&&task.includes('另须保存两份独立的编码前文档')){
  docs.push(['unit-test-plan.md','# 单元测试计划\n范围为加法函数。使用 Node test，执行前确认输入；退出条件为所有断言通过。'],['unit-test-description.md','# 单元测试说明\nUT-001 对应 REQ-001。输入 2、3，调用 sum 并断言返回 5。状态为未执行。']);
 }
 if(phase==='独立评审'&&!actions.some(item=>item.action==='read'&&item.path==='requirement.md'))return {action:'read',path:'requirement.md'};
 if(phase==='独立评审'&&task.includes('本次代码评审')&&!actions.some(item=>item.action==='read_many'))return {action:'read_many',files:[{path:'source/sum.cjs'},{path:'source/sum.test.cjs'}]};
 if(phase==='测试验证'&&!actions.some(item=>item.action==='run'))return {action:'run',script:'test'};
 for(const [file,content]of docs){if(actions.some(item=>item.action==='write'&&item.path===file))continue;if(actions.at(-1)?.action==='read'&&actions.at(-1).path===file)return {action:'write',skillUsage,path:file,content,expectedHash:last.toolResult.hash||null};return {action:'read',path:file};}
 return {action:'finish',summary:'本节点产物已保存',decision:'approve',issues:[]};
}
function advanceDevelopmentFixture(runtime, task) {
 if(task.status!=='paused'||task.pendingDecision||!task.developmentPlan)return false;
 const plan=task.developmentPlan;
 if(plan.status==='ready')runtime.developmentUpdate({id:task.id,expectedRevision:plan.revision,action:'start',mode:'all'});
 else if(plan.status==='review')runtime.developmentUpdate({id:task.id,expectedRevision:plan.revision,action:'approve'});
 else return false;
 return true;
}

function fixtureSkillUsage(prompt) {
 const catalog=JSON.parse(prompt.match(/本轮引用技能目录：(\[[^\n]*?\])。使用/)?.[1]||'[]');
 return catalog.filter(item=>item.requiresApplication).map(({id,defaultRole})=>({id,
  purpose:defaultRole==='design-taste-frontend'?'核对页面布局与表单反馈':'核对接口契约及异常输出'}));
}
module.exports={factorySopModelReply,advanceDevelopmentFixture,fixtureSkillUsage};
