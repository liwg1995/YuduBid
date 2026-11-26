const { randomUUID } = require('node:crypto');
const operations=['pause','resume','retry','takeover','inspect'];
function createFactoryConversationControls({read,save,requirements,takeover,isConversationBusy}) {
 const pending=new Map(),now=()=>new Date().toISOString(),key=(id,messageId)=>id+':'+messageId;
 function linked(value,taskId){const summary=requirements?.list().find(item=>item.id===taskId&&(item.originConversation?.id===value.id||item.id===value.takeoverRequirementId));if(!summary)throw Error('该流程不属于当前对话，请先打开其来源对话。');const task=requirements.get(taskId);if(task.parentRequirementId)throw Error('请从父流程查看或控制此任务。');return task;}
 function allowed(task){if(task.parentRequirementId)return ['inspect'];const list=['inspect'];if(['running','waiting'].includes(task.status))list.push('pause');if(['ready','paused','stopped','interrupted'].includes(task.status))list.push('resume');if(['failed','stopped','interrupted'].includes(task.status))list.push('retry');if(task.workspace&&['running','waiting','paused','stopped','failed','interrupted'].includes(task.status))list.push('takeover');return list;}
 function snapshot(task){return JSON.stringify([task.status,task.cursor,task.round||0,task.updatedAt]);}
 function catalog(value){return (requirements?.list()||[]).filter(item=>item.originConversation?.id===value.id||item.id===value.takeoverRequirementId).map(item=>{const task=requirements.get(item.id);return {id:task.id,title:task.title,status:task.status,stage:task.nodes[task.cursor]?.name,allowed:allowed(task)};});}
 function propose(value,{requirementId,operation}){if(!operations.includes(operation))throw Error('不支持此流程操作。');const task=linked(value,requirementId);if(!allowed(task).includes(operation))throw Error('任务状态已变化，目前不能执行该操作，请查看当前流程后重试。');return {id:randomUUID(),requirementId:task.id,title:task.title,operation,status:task.status,stage:task.nodes[task.cursor]?.name,snapshot:snapshot(task),createdAt:now()};}
 function store(id,messageId,receipt){const value=read(id),message=value.messages.find(item=>item.id===messageId);if(!message?.workflowControl)throw Error('流程操作卡片已不存在。');message.workflowControl.receipt=receipt;save(value);}
 function recover(value){let changed=false;for(const message of value.messages){const control=message.workflowControl;if(control?.receipt?.state==='executing'&&!pending.has(key(value.id,message.id))){control.receipt={...control.receipt,state:'interrupted',error:'上次流程操作的结果尚未确认，请先查看当前任务状态。',at:now()};changed=true;}}if(changed)save(value);}
 function execute({id,messageId}){
  const token=key(id,messageId);if(pending.has(token))return pending.get(token);
  const value=read(id),control=value.messages.find(item=>item.id===messageId)?.workflowControl;if(!control)throw Error('没有找到可确认的流程操作。');
  if(control.receipt?.state==='completed')return Promise.resolve(control.receipt);
  if(control.receipt)throw Error('这次操作已处理或中断，请查看当前任务，再提出新的操作。');
  if(isConversationBusy(id)||busy(id))throw Error('请等待当前回复或流程操作结束后再确认。');
  const task=linked(value,control.requirementId);
  if(!operations.includes(control.operation)||!allowed(task).includes(control.operation))throw Error('任务状态已变化，目前不能执行该操作，请查看当前流程。');
  if(['resume','retry'].includes(control.operation)&&task.workspace&&(task.workspace.runs.some(run=>['running','stopping'].includes(run.status))||task.workspace.sopOwner&&task.workspace.sopOwner!==task.id))throw Error('工作区仍被代码任务使用，请等待代码任务结束后继续流程。');
  if(['resume','retry'].includes(control.operation)&&control.snapshot!==snapshot(task))throw Error('任务阶段或轮次已变化，请查看当前流程，再提出新的操作。');
  const run=Promise.resolve().then(async()=>{
   store(id,messageId,{state:'executing',at:now()});console.info('[factory-flow-control]',{conversationId:id,requirementId:task.id,operation:control.operation,phase:'confirmed'});
   try{
    let checkpointId,conversationId;
    if(control.operation==='pause')checkpointId=(await requirements.pause({id:task.id})).id;
    else if(control.operation==='resume'||control.operation==='retry')requirements.start({id:task.id});
    else if(control.operation==='takeover'){if(['running','waiting'].includes(task.status))checkpointId=(await requirements.pause({id:task.id})).id;conversationId=takeover({requirementId:task.id});}
    const current=requirements.get(task.id),receipt={state:'completed',status:current.status,...(current.nodes[current.cursor]?.name?{stage:current.nodes[current.cursor].name}:{}),...(conversationId?{conversationId}:{}),...(checkpointId?{checkpointId}:{}),at:now()};store(id,messageId,receipt);console.info('[factory-flow-control]',{conversationId:id,requirementId:task.id,operation:control.operation,phase:'completed',status:current.status});return receipt;
   }catch(error){let status;try{status=requirements.get(task.id).status;}catch{}const receipt={state:'failed',status,error:String(error.message||error).slice(0,1000),at:now()};store(id,messageId,receipt);console.warn('[factory-flow-control]',{conversationId:id,requirementId:task.id,operation:control.operation,phase:'failed',status});throw error;}
  }).finally(()=>pending.delete(token));pending.set(token,run);return run;
 }
 function busy(id){return [...pending.keys()].some(item=>item.startsWith(id+':'));}
 return {catalog,propose,execute,recover,busy};
}
module.exports={createFactoryConversationControls};
