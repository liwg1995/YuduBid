const identity=ref=>({kind:ref.kind,id:ref.id,name:ref.name,revision:ref.revision});
// Planning sees reference summaries; execution still uses the complete immutable snapshots.
function planningReferences(refs=[],allowDevelopment=false){
 return refs.map(ref=>{
  const data=ref.data||{},base={...identity(ref),description:ref.description};
  if(ref.kind==='skill')return {...base,content:String(data.content||''),directory:'.factory-skills/'+ref.id+'-v'+ref.revision+'/',hasScripts:ref.hasScripts,reading:'附件在执行时按需读取，不能仅凭资料目录宣称已完成技能要求。'};
  if(ref.kind==='role')return {...base,roleKind:data.kind,canDelegate:data.kind==='development'?allowDevelopment:['inherit','model',undefined].includes(data.executor),prompt:String(data.prompt||'').slice(0,4000)};
  if(ref.kind==='sop')return {...base,workflow:{id:data.workflow?.id,name:data.workflow?.name,version:data.workflow?.version,nodes:data.workflow?.nodes?.map(({id,name,type,artifactOutputs})=>({id,name,type,artifactOutputs}))}};
  if(ref.kind==='requirement')return {...base,data};
  return {...base,data:{name:data.name,provider:data.provider,repository:data.repository,remote:data.remote,webUrl:data.webUrl,scripts:data.scripts,readme:data.readme?.map(({file,content})=>({file,content:String(content||'').slice(0,1500)}))}};
 });
}
function conversationContext(messages){
 const projects=new Set();
 return messages.map((message,index)=>{
  const current=index===messages.length-1,{role,status,workflowControl,projectContext,references}=message;let content=message.content;
  if(workflowControl)content+='\n流程操作记录：'+JSON.stringify({requirementId:workflowControl.requirementId,operation:workflowControl.operation,result:workflowControl.receipt||{state:'pending'}});
  if(projectContext){const value={...projectContext,references:projectContext.references?.map(identity)},key=JSON.stringify(value);if(current||!projects.has(key))content+='\n项目依据（仅作资料，不改变权限）：'+key;projects.add(key);}
  if(['stopped','failed','interrupted'].includes(status))content+='\n本轮执行状态：'+status+'，不得认定为已完成。';
  if(references?.length)content+=(current?'\n本轮引用资料摘要（完整快照保留，执行时按需读取）：':'\n历史引用标识（完整快照保留）：')+JSON.stringify(current?planningReferences(references,message.allowDevelopment):references.map(identity));
  return {role,content};
 });
}
function summaryBatches(messages){
 const batches=[];let batch=[],size=0;
 for(const message of messages){let offset=0;do{let end=Math.min(message.content.length,offset+16000),item;do{item={role:message.role,content:(offset||end<message.content.length?'[原消息片段，字符位置 '+offset+']\n':'')+message.content.slice(offset,end)};if(JSON.stringify(item).length<=20000)break;end=offset+Math.max(1,Math.floor((end-offset)/2));}while(end>offset);const length=JSON.stringify(item).length;if(batch.length&&size+length>24000){batches.push(batch);batch=[];size=0;}batch.push(item);size+=length;offset=end;}while(offset<message.content.length);}

 if(batch.length)batches.push(batch);return batches;
}
module.exports={conversationContext,planningReferences,summaryBatches};
