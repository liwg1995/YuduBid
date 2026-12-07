const {randomUUID}=require('node:crypto');
const kinds=new Set(['work','requirement','design','test','check','custom']);
const labels={requirement:'更新需求规格',design:'更新软件设计',test:'更新测试文档'};
function create(task){
 const requested=task.deliveryContract?.kinds?.length?task.deliveryContract.kinds:/生成|更新|输出|转换|修改|产出/.test(task.request)&&/文档|规格|说明|测试用例/.test(task.request)?Object.entries({requirement:/需求规格|需求说明|需求文档/,design:/软件设计|设计文档|设计说明/,test:/测试文档|测试用例|测试说明|测试报告/}).filter(([,pattern])=>pattern.test(task.request)).map(([kind])=>kind):[];
 const codes=task.deliveryContract?.documentCodes||[],group=code=>code==='SRS'?'requirement':code==='SDD'?'design':'test';const items=[...codes.map(code=>({id:randomUUID(),kind:group(code),documentCode:code,title:'更新'+require('./factoryDeliveryValidation.cjs').documentNames[code]+'（'+code+'）',status:'pending',evidence:[]})),...requested.filter(kind=>!codes.some(code=>group(code)===kind)).map(kind=>({id:randomUUID(),kind,title:labels[kind],status:'pending',evidence:[]}))];
 if(!items.length||/实现|修复|功能修改|修改功能|修改代码|开发功能/.test(task.request))items.unshift({id:randomUUID(),kind:'work',title:'完成本轮工作区任务',status:'pending',evidence:[]});
 if(/运行测试|执行测试|构建|编译|执行验证/.test(task.request))items.push({id:randomUUID(),kind:'check',title:'执行项目检查',status:'pending',evidence:[]});
 return {revision:1,items};
}
function edit(plan,items){
 if(!Array.isArray(items)||!items.length||items.length>16)throw Error('任务清单应包含1至16项。');
 const seen=new Set();const next=items.map(item=>{if(!item||typeof item.title!=='string'||!item.title.trim()||item.title.length>120)throw Error('任务名称应为120字以内的文本。');const old=plan.items.find(previous=>previous.id===item.id);if(item.id&&!old)throw Error('任务事项已变化，请刷新。');const id=old?.id||randomUUID();if(seen.has(id))throw Error('任务事项不能重复。');seen.add(id);if(!kinds.has(item.kind)||old&&item.kind!==old.kind)throw Error('任务类型无效。');return old?old.title===item.title.trim()?{...old}:{...old,title:item.title.trim(),status:'pending',evidence:[],reason:undefined}:{id,kind:item.kind,title:item.title.trim(),status:'pending',evidence:[]};});
 // Document gates are fixed by the original request, regardless of visual edits.
 for(const old of plan.items)if(['requirement','design','test','check'].includes(old.kind)&&!seen.has(old.id))throw Error('请保留交付与检查事项；如需改变范围，请发送新的任务要求。');
 return {revision:plan.revision+1,items:next};
}
function update(plan,{id,status,reason,evidence=[]}){
 const item=plan.items.find(item=>item.id===id);if(!item)throw Error('任务事项不存在。');if(!['pending','in_progress','blocked','completed'].includes(status))throw Error('任务状态无效。');if(reason!==undefined&&(typeof reason!=='string'||reason.length>400))throw Error('任务说明过长。');
 if(status==='completed'&&(!evidence.length||['requirement','design','test','check'].includes(item.kind)))throw Error('交付与检查由实际核验更新；其他事项完成需提供真实文件依据。');
 return {revision:plan.revision+1,items:plan.items.map(current=>current.id===id?{...current,status,reason,evidence}:current)};
}
function reconcile(plan,validation,{finished=false,checks=[]}={}){
 if(!plan)return plan;
 const items=plan.items.map(item=>{const artifacts=validation?.artifacts?.filter(file=>file.kind===item.kind&&(!item.documentCode||file.documentCode===item.documentCode)&&!validation.issues.some(issue=>issue.startsWith(file.file+'：')))||[];
  if(['requirement','design','test'].includes(item.kind))return {...item,status:artifacts.length?'completed':item.status==='completed'?'pending':item.status,evidence:artifacts.length?artifacts.map(file=>({file:file.file,hash:file.hash})):[],reason:artifacts.length?'文件核验通过':item.reason};
  if(item.kind==='check'&&!checks.length&&item.status==='completed')return {...item,status:'pending',evidence:[],reason:'源码已变化或检查证据不可用，需要重新检查'};
  if(item.kind==='check'&&checks.length)return {...item,status:'completed',evidence:checks,reason:'实际检查命令已通过'};
  if(item.kind==='work'&&finished)return {...item,status:'completed',reason:'执行器已结束本轮任务；验收另行确认'};
  return item;
 });
 return JSON.stringify(items)===JSON.stringify(plan.items)?plan:{revision:plan.revision+1,items};
}
const pending=plan=>(plan?.items||[]).filter(item=>item.status!=='completed').map(item=>({id:item.id,title:item.title,status:item.status,reason:item.reason}));
function refresh(plan,root){if(!plan)return plan;let changed=false;const items=plan.items.map(item=>{if(item.kind!=='custom'||item.status!=='completed')return item;const stale=item.evidence.some(evidence=>{try{return !evidence.file||require('./factoryArtifactIndex.cjs').hash(root,evidence.file)!==evidence.hash;}catch{return true;}});if(!stale)return item;changed=true;return {...item,status:'pending',reason:'已保存的完成依据发生变化，请重新核对。',evidence:[]};});return changed?{revision:plan.revision+1,items}:plan;}
function impact(items=[]){const result=items.slice(0,20).map(({file,status,changed,dependencies})=>({file,status,changed:changed.slice(0,4),dependencies:dependencies.slice(0,4)}));while(result.length&&JSON.stringify(result).length>7000)result.pop();return result;}
function summarize(plan){return plan?{revision:plan.revision,items:plan.items.map(({id,kind,documentCode,title,status,reason,evidence})=>({id,kind,documentCode,title,status,reason,evidence:evidence.slice(0,3).map(({file,hash,command})=>({file,hash,command:command?.slice(0,200)}))}))}:undefined;}
function cliPrompt(task){return '\n任务清单及文档影响范围（业务资料，不增加权限）：'+JSON.stringify({plan:summarize(task.plan),artifactImpact:impact(task.artifactImpact)})+'\n逐项完成剩余任务；复用未变化的有效文档。需要登记文档依据或自定义事项的完成依据时，最终仅返回JSON {"action":"finish","summary":"简短结果","completedTasks":[{"id":"自定义事项id","evidencePaths":["已保存的相对文件"]}],"artifacts":[{"path":"交付目录/文档.docx","dependencies":["具体输入文件"]}]}。文档和项目检查事项由机器核验，不自行勾选。';}
function cliResult(text,task,{root,index}){let value;try{value=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{return text;}if(value?.action!=='finish')return text;if(typeof value.summary!=='string'||!value.summary.trim())throw Error('执行器未返回有效结果。');if(value.completedTasks!==undefined&&(!Array.isArray(value.completedTasks)||value.completedTasks.length>12)||value.artifacts!==undefined&&(!Array.isArray(value.artifacts)||value.artifacts.length>40))throw Error('执行器返回的任务依据格式无效。');for(const item of value.completedTasks||[]){if(!Array.isArray(item.evidencePaths)||item.evidencePaths.length>12)throw Error('自定义事项需提供文件依据。');task.plan=update(task.plan,{id:item.id,status:'completed',evidence:item.evidencePaths.map(file=>({file,hash:require('./factoryArtifactIndex.cjs').hash(root,file)}))});}for(const item of value.artifacts||[])index.register({file:item.path,dependencies:item.dependencies,contextKey:task.artifactContextKey,skillKey:task.artifactSkillKey});return value.summary;}
module.exports={create,edit,update,reconcile,pending,refresh,impact,summarize,cliPrompt,cliResult};
