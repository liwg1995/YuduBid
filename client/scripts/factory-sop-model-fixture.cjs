function factorySopModelReply(messages) {
 const namespace=messages[0].content.match(/本节点完成前必须实际保存产物文件：(sop_[a-f0-9]{12}_)/)?.[1];
 if(namespace){const mapping=new Map();for(const message of messages)for(const match of message.content.matchAll(new RegExp(namespace+'([a-z][a-z0-9_-]*)_[a-f0-9]{6}\\.md','g')))mapping.set(match[1]+'.md',match[0]);const normalized=messages.map(message=>({...message,content:[...mapping].reduce((text,[original,namespaced])=>text.split(namespaced).join(original),message.content)}));const result=factorySopModelReply(normalized);if(result?.path&&mapping.has(result.path))result.path=mapping.get(result.path);return result;}

 const task=JSON.parse(messages[1].content).task;const rawPhase=task.match(/当前节点：([^。]+)/)?.[1];const phase=({'需求规格说明':'需求定型','软件设计说明':'方案设计'}[rawPhase]||rawPhase);if(!phase)return undefined;
 const actions=messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(messages.at(-1).content);
 const docs={测试方案与用例设计:[['test-cases.md','# 测试用例\nTC-001 对应 REQ-001：输入2和3，预期5。状态：未执行。']],需求定型:[['requirement.md','# 需求\n实现并验证加法函数。']],方案设计:[['design.md','# 设计\n在source目录实现CommonJS加法函数与测试。']],开发实现:[['source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"],['implementation.md','# 实现\n加法代码和用例已写入，等待真实检查。']],独立评审:[['review.md','# 评审\n加法实现与测试一致，没有阻塞问题。']],测试验证:[['test-report.md','# 测试\n真实npm测试执行成功。']],交付汇总:[['delivery.md','# 交付\n交付source目录源码、阶段文档和测试结果。']]}[phase]||(phase==='补充接口契约'?[['spec.md','# 契约\n辅助接口契约已形成，供独立评审。']]:phase==='辅助处理'?[[task.match(/step_[a-z0-9_]+\.md/)?.[0]||'auxiliary.md','# 辅助检查\n已核对需求与设计，供后续独立评审核对。']]:[]);
 if(phase==='独立评审'&&!actions.some(item=>item.action==='read'&&item.path==='requirement.md'))return {action:'read',path:'requirement.md'};
 if(phase==='测试验证'&&!actions.some(item=>item.action==='run'))return {action:'run',script:'test'};
 for(const [file,content]of docs){if(actions.some(item=>item.action==='write'&&item.path===file))continue;if(actions.at(-1)?.action==='read'&&actions.at(-1).path===file)return {action:'write',path:file,content,expectedHash:last.toolResult.hash||null};return {action:'read',path:file};}
 return {action:'finish',summary:'本节点产物已保存',decision:'approve',issues:[]};
}
module.exports={factorySopModelReply};
