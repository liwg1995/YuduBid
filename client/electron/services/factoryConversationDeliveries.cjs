const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {factorySourceFingerprint}=require('./factorySourceFingerprint.cjs');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i,now=()=>new Date().toISOString();
// 自动登记只认角色产出，或能关联到本次对话的编码记录。手动提交的文字成果单独保留。
function canRegisterDelivery(value) {
 return Boolean(value.roleCalls?.some(item=>item.output) ||
   value.projectId && (value.runId || value.messages.some(item=>item.runId) || value.roleCalls?.some(item=>item.runId)));
}
function createFactoryConversationDeliveries({app,projects,conversations}){
 const root=path.join(app.getPath('userData'),'workspace','factory-conversation-deliveries'),locks=new Set(),summaries=new Map();
 function location(id){if(!uuid.test(String(id)))throw Error('对话成果编号无效。');return path.join(root,id+'.json');}
 function read(id){const file=location(id);return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{id,revision:0,submissions:[]};}
 function remember(value){const stat=fs.statSync(location(value.id));const {submissions,...metadata}=value;const summary={...metadata,submissions:submissions.map(({id,status,at,stamp,reviewedAt})=>({id,status,at,stamp,reviewedAt}))};summaries.set(value.id,{mtime:stat.mtimeMs,size:stat.size,ino:stat.ino,value:summary});return summary;}
 function summary(id){const file=location(id);if(!fs.existsSync(file))return read(id);const stat=fs.statSync(file),cached=summaries.get(id);return cached&&cached.mtime===stat.mtimeMs&&cached.size===stat.size&&cached.ino===stat.ino?cached.value:remember(read(id));}
 function save(value){fs.mkdirSync(root,{recursive:true});fs.writeFileSync(location(value.id)+'.tmp',JSON.stringify(value,null,2),'utf8');fs.renameSync(location(value.id)+'.tmp',location(value.id));remember(value);}
 function session(id){location(id);if(!fs.existsSync(path.join(app.getPath('userData'),'workspace','factory-conversations',id+'.json')))return undefined;try{return conversations.get(id);}catch(error){if(!read(id).submissions.length)throw error;const value=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'workspace','factory-conversations',id+'.json'),'utf8'));return {...value,workspaceError:'当前工作区不可用，已提交的成果快照仍可查看。'};}}
 function runIds(value){return new Set([value.runId,...value.messages.map(item=>item.runId),...(value.roleCalls||[]).map(item=>item.runId)].filter(Boolean));}
 function register(value,workspace){
  if(fs.existsSync(location(value.id)))return;
  if(!value.roleCalls?.some(item=>item.output)){
   const linked=runIds(value);
   if(!workspace?.runs.some(run=>run.kind==='coding'&&linked.has(run.id)))return;
  }
  save({id:value.id,title:(value.chatProjectId?value.title:value.projectContext?.name||value.title),projectId:workspace?.id||value.projectId,revision:0,submissions:[],updatedAt:value.updatedAt});
 }
 const unsubscribe=conversations.subscribe(event=>{
  if(!event.state&&!event.workspace)return;
  if(event.state&&!canRegisterDelivery(event.state))return;
  if(!event.state&&event.workspaceDelta&&!event.workspace.runs.some(run=>run.kind==='coding'))return;
  if(fs.existsSync(location(event.id)))return;
  const value=event.state||session(event.id);
  if(value)register(value,event.workspace||(value.projectId?projects.get(value.projectId):undefined));
 });
 app.once?.('will-quit',unsubscribe);
 function stamp(value){return createHash('sha256').update(JSON.stringify({project:value.workspace?.id,commit:value.workspace?.autoVersion?.commit,runs:value.workspace?.runs.map(run=>[run.id,run.status,run.versionAfter]),message:value.messages.at(-1)?.id,roles:(value.roleCalls||[]).map(item=>[item.id,item.status,createHash('sha256').update(item.output||'').digest('hex')])})).digest('hex');}
 function describe(id,sources){const record=sources?summary(id):read(id),value=sources?sources.get(id):session(id),last=record.submissions.at(-1);if(!value&&!record.title)throw Error('对话及成果记录不存在。');const changed=Boolean(value&&last&&stamp(value)!==last.stamp),running=value?.status==='running'||value?.workspace?.runs.some(run=>['running','stopping'].includes(run.status));return {...record,title:(value?.chatProjectId?value.title:value?.projectContext?.name||value?.title)||record.title,projectId:value?.workspace?.id||record.projectId,deleted:!value,sourceUnavailable:!value||Boolean(value.workspaceError),evidenceError:value?.workspaceError,linkedRequirements:value?.requirements||record.linkedRequirements||[],status:running?'running':last?.status==='retained'?'retained':last?.status==='pending'?(changed?'changed':'waiting'):last?.status==='accepted'&&!changed?'accepted':last?.status==='rejected'&&!changed?'rejected':(value?.executionTask?.status==='pending'||['failed','interrupted','stopped'].includes(value?.status))?'attention':'editing',changed,updatedAt:[value?.updatedAt,record.updatedAt,last?.reviewedAt,last?.at].filter(Boolean).sort().at(-1),submissions:record.submissions};}
 function list(){
  const ids=new Set(fs.existsSync(root)?fs.readdirSync(root).filter(file=>uuid.test(file.slice(0,-5))&&file.endsWith('.json')).map(file=>file.slice(0,-5)):[]);
  const sources=new Map(conversations.deliverySources(ids).map(value=>[value.id,value]));
  for(const value of sources.values()){
   if(ids.has(value.id))continue;
   register(value,value.workspace);
   if(fs.existsSync(location(value.id)))ids.add(value.id);
  }
  return [...ids].map(id=>describe(id,sources)).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).map(item=>({id:item.id,title:item.title,status:item.status,deleted:item.deleted,updatedAt:item.updatedAt,acceptedCount:item.submissions.filter(s=>s.status==='accepted').length,retained:Boolean(item.retained),submissionCount:item.submissions.length}));}
 function idle(value){if(!value)throw Error('来源对话已删除，不能提交新的成果。');if(value.workspaceError)throw Error(value.workspaceError);if(value.status==='running'||value.queue?.some(item=>item.status==='pending')||value.workspace?.sopOwner||value.workspace?.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('请先结束当前回复、待发队列及占用工作区的流程。');}
 async function get(id){const result=describe(id),value=session(id),last=result.submissions.at(-1);if(last?.sourceHash&&value?.workspace){try{result.changed ||=last.sourceHash!==await factorySourceFingerprint(value.workspace.root);if(result.changed&&result.status!=='running')result.status=last.status==='pending'?'changed':'editing';}catch(error){result.evidenceError=error.message;}}return result;}
 function revision(record,expected){if(record.revision!==expected)throw Error('成果记录已更新，请刷新后重试。');}
 async function submit({id,expectedRevision,note=''}){if(locks.has(id))throw Error('此对话成果正在处理。');locks.add(id);try{
  const record=read(id);revision(record,expectedRevision);const value=session(id);idle(value);if(typeof note!=='string'||note.length>4000)throw Error('成果说明不能超过4000字。');const messages=value.messages.filter(item=>item.role==='assistant'&&item.content.trim());if(!messages.length&&!value.roleCalls?.some(item=>item.output))throw Error('当前对话尚无可提交的成果。');
  const previous=record.submissions.at(-1),currentStamp=stamp(value);
  const sourceHash=value.workspace?await factorySourceFingerprint(value.workspace.root):undefined,sourceCodeHash=value.workspace?await factorySourceFingerprint(path.join(value.workspace.root,value.workspace.scriptDirectory||'')):undefined;
  if(previous&&['pending','accepted'].includes(previous.status)&&previous.stamp===currentStamp&&previous.sourceHash===sourceHash)throw Error('此版本已提交或验收，请修改后再提交。');
  const checkpoint=value.workspace?await projects.checkpoints.capture({projectId:value.workspace.id,owner:'conversation-delivery:'+id,name:'成果复核 · '+value.title.slice(0,60),context:{kind:'conversation-delivery',conversationId:id}}):undefined;
  if(value.workspace&&sourceHash!==await factorySourceFingerprint(value.workspace.root))throw Error('保存成果期间文件已变化，请重新提交。');const latest=session(id);idle(latest);if(stamp(latest)!==currentStamp)throw Error('保存期间对话或执行记录已更新，请重新提交。');
  const checks=[...new Map((value.workspace?.runs||[]).filter(run=>run.kind!=='coding'&&!run.script.startsWith('开发预览')).map(run=>[run.script,run])).values()].map(run=>({id:run.id,script:run.script,status:run.status,exitCode:run.exitCode,command:run.command,output:run.output.slice(-12000),current:run.status==='passed'&&Boolean(sourceCodeHash)&&run.sourceHashBefore===sourceCodeHash&&run.sourceHashAfter===sourceCodeHash&&!run.evidenceError}));
  if(previous?.status==='pending'){previous.status='superseded';previous.reviewedAt=now();}
  record.title=(value.chatProjectId?value.title:value.projectContext?.name||value.title);record.projectId=value.workspace?.id;record.linkedRequirements=value.requirements||[];record.updatedAt=now();record.revision++;record.submissions.push({id:randomUUID(),at:now(),status:'pending',note:note.trim(),stamp:currentStamp,sourceHash,checkpoint,messages:messages.slice(-20).map(({id,content,at,runId})=>({id,content,at,runId})),incomplete:Boolean(value.executionTask&&value.executionTask.status!=='completed')||value.workspace?.runs.filter(run=>run.kind==='coding'&&runIds(value).has(run.id)).at(-1)?.status!=='passed'&&Boolean(value.workspace?.runs.some(run=>run.kind==='coding'&&runIds(value).has(run.id))),roles:(value.roleCalls||[]).filter(item=>item.output||item.error).map(({id,roleName,task,status,output,error})=>({id,roleName,task,status,output,error})),runIds:value.workspace?.runs.filter(run=>run.kind==='coding'&&runIds(value).has(run.id)).map(run=>run.id)||[],checks});save(record);return get(id);
 }finally{locks.delete(id);}}
 function references(ignoredId,projectIds,workflowIds){
  if(!fs.existsSync(root))return false;
  return fs.readdirSync(root).filter(name=>name.endsWith('.json')&&uuid.test(name.slice(0,-5)))
   .map(name=>name.slice(0,-5)).filter(id=>id!==ignoredId)
   .some(id=>{
    const record=summary(id);
    return record.retained && (projectIds.has(record.projectId) || record.linkedRequirements?.some(task=>workflowIds.has(task.id)));
   });
 }
 async function retain({id}){
  if(locks.has(id))throw Error('成果正在处理，请稍后删除。');
  locks.add(id);
  try{
   const value=session(id);
   if(!value)throw Error('来源对话已不存在。');
   if(value.status==='running'||value.workspace?.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('请先结束执行再保留产物。');
   const record=read(id);
   let checkpoint,workspaceOnly=false;
   if(value.workspace){
    try{
     checkpoint=await projects.checkpoints.capture({projectId:value.workspace.id,owner:'conversation-delivery:'+id,
      name:'删除对话时保留产物',context:{kind:'retained-delivery',conversationId:id}});
    }catch(error){
     // 仅保留模式允许引用原目录。权限、写入、文件变动等错误仍中止删除。
     if(error.code!=='FACTORY_CHECKPOINT_LIMIT')throw error;
     if(projects.get(value.workspace.id).root!==value.workspace.root)throw Error('工作区位置已变化，请重新核对。');
     workspaceOnly=true;
    }
   }
   const last=value.messages.filter(item=>item.role==='assistant'&&item.content.trim()).at(-1);
   if(!value.workspace&&!last&&!record.submissions.length)return;
   record.title=value.projectContext?.name||value.title;
   record.projectId=value.workspace?.id;
   record.retainedRoot=value.workspace?.root;
   record.linkedRequirements=value.requirements||record.linkedRequirements||[];
   record.retained=true;
   record.updatedAt=now();
   record.revision++;
   record.submissions.push({id:randomUUID(),at:now(),status:'retained',
    note:workspaceOnly?'文件数量或大小超过快照上限。已保留原工作区，打开文件夹可查看当前文件。':'删除对话时保留的产物，尚未验收。',
    workspaceOnly,stamp:stamp(value),checkpoint,messages:last?[{id:last.id,content:last.content,at:last.at}]:[],roles:[],checks:[],runIds:[]});
   save(record);
   return record;
  }finally{locks.delete(id);}
 }
 async function review({id,submissionId,expectedRevision,decision,note='',acceptUnverified=false}){if(locks.has(id))throw Error('此对话成果正在处理。');locks.add(id);try{const record=read(id);revision(record,expectedRevision);const item=record.submissions.at(-1);if(!item||item.id!==submissionId||item.status!=='pending')throw Error('所选成果已不再等待复核。');if(!['accept','reject'].includes(decision)||typeof note!=='string'||note.length>4000)throw Error('复核意见或操作无效。');const value=session(id),snapshotOnly=!value||Boolean(value.workspaceError);if(!snapshotOnly)idle(value);if(!snapshotOnly&&stamp(value)!==item.stamp)throw Error('对话已产生后续内容，请重新提交当前成果。');if(!snapshotOnly&&item.sourceHash&&item.sourceHash!==await factorySourceFingerprint(value.workspace.root))throw Error('源码或文档已变化，请重新提交当前成果。');if(!snapshotOnly)idle(session(id));if(!snapshotOnly&&stamp(session(id))!==item.stamp)throw Error('复核期间对话已更新，请重试。');const unverified=snapshotOnly||item.incomplete||!item.checks.length||item.checks.some(check=>!check.current);if(decision==='reject'&&!note.trim())throw Error('请填写退回修改意见。');if(decision==='accept'&&unverified&&(acceptUnverified!==true||!note.trim()))throw Error('存在未通过或未验证项，请明确确认并填写验收说明。');if(decision==='accept'&&item.checkpoint){await projects.checkpoints.verify({id:item.checkpoint.id,owner:'conversation-delivery:'+id});if(!snapshotOnly&&item.sourceHash!==await factorySourceFingerprint(value.workspace.root))throw Error('验收期间源码已变化，请重新提交。');if(!snapshotOnly)idle(session(id));if(!snapshotOnly&&stamp(session(id))!==item.stamp)throw Error('验收期间对话已更新，请重试。');}item.status=decision==='accept'?'accepted':'rejected';item.snapshotOnlyAccepted=decision==='accept'&&snapshotOnly;item.reviewNote=note.trim();item.unverifiedAccepted=decision==='accept'&&unverified;item.reviewedAt=now();record.revision++;record.updatedAt=now();save(record);return get(id);}finally{locks.delete(id);}}
 async function files({id,submissionId}){const item=read(id).submissions.find(item=>item.id===submissionId);if(!item)throw Error('成果版本不存在。');return item.checkpoint?projects.checkpoints.inspect({id:item.checkpoint.id,owner:'conversation-delivery:'+id}):[];}
 async function readFile({id,submissionId,file}){const item=read(id).submissions.find(item=>item.id===submissionId);if(!item?.checkpoint)throw Error('此成果没有文件快照。');return projects.checkpoints.readFile({id:item.checkpoint.id,owner:'conversation-delivery:'+id,file});}
 function context(id){const value=read(id);return value.submissions.length?value.submissions.slice(-3).map(({id,status,note,reviewNote,reviewedAt,unverifiedAccepted})=>({id,status,note,reviewNote,reviewedAt,unverifiedAccepted})):undefined;}
 conversations.setDeliveryContextResolver(context);
 return {retain,references,busy:id=>locks.has(id),readDocument:async({id,submissionId,file})=>{const item=read(id).submissions.find(item=>item.id===submissionId);if(!item?.checkpoint)throw Error('此成果没有文件快照。');return projects.checkpoints.readDocument({id:item.checkpoint.id,owner:'conversation-delivery:'+id,file});},list,get,submit,review,files,readFile};
}
module.exports={createFactoryConversationDeliveries,canRegisterDelivery};
