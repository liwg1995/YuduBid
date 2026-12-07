const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function createFactoryConversationRemoval({app,projects,requirements,conversations,deliveries,shell}){
 const base=path.join(app.getPath('userData'),'workspace');
 function preview({id}){const value=conversations.get(id),project=value.workspace;let reason;
  if(value.status==='running'||project?.sopOwner||project?.runs.some(run=>['running','stopping'].includes(run.status)))reason='请先结束正在执行的任务。';
  else if(project){const expected=path.join(base,'factory-code',id);if(!project.requirementPrepared||!fs.existsSync(expected)||fs.lstatSync(path.join(base,'factory-code')).isSymbolicLink()||fs.lstatSync(expected).isSymbolicLink()||project.root!==fs.realpathSync(expected))reason='该工作区不是本对话专属目录，请保留产物后单独管理。';
   else if(conversations.deliverySources().some(item=>item.id!==id&&(item.projectId===project.id||item.sourceProjectId===project.id))||conversations.projectList().some(item=>item.sourceProjectId===project.id)||requirements?.list().some(summary=>{const item=(requirements.deliverableSource||requirements.get)(summary.id);return item.projectId===project.id||item.sourceProjectId===project.id;}))reason='该工作区被其他对话、项目或流程引用，不能整目录删除。';}
  return {id,title:value.title,updatedAt:value.updatedAt,workspacePath:project?.root,canDeleteAll:!reason,reason};
 }
 async function remove({id,mode='keep',expectedUpdatedAt}){if(!['keep','all'].includes(mode))throw Error('请选择产物保留方式。');return conversations.withRemoval(id,async()=>{
  const info=preview({id});if(expectedUpdatedAt&&expectedUpdatedAt!==info.updatedAt)throw Error('对话已更新，请重新核对删除范围。');if(mode==='all'&&!info.canDeleteAll)throw Error(info.reason);
  const value=conversations.get(id);if(value.status==='running'||value.workspace?.sopOwner||value.workspace?.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('请先结束当前执行，再删除对话。');
  const owner='conversation-delivery:'+id;if(value.workspace)projects.sop.acquire(value.workspace.id,owner);
  try{
   if(mode==='keep'){const retained=await deliveries.retain({id});conversations.remove({id});return {retained:true,retainedId:retained?.id,workspacePath:info.workspacePath};}
   const owned=[path.join(base,'factory-conversations',id+'.json'),path.join(base,'factory-conversation-deliveries',id+'.json'),path.join(base,'factory-conversation-cli',id),path.join(base,'factory-project-memory',id+'.json'),path.join(base,'factory-conversations','project-'+id+'.json')];
   if(value.workspace){owned.push(value.workspace.root,path.join(base,'factory-projects',value.workspace.id+'.json'),path.join(base,'factory-projects','run-history',value.workspace.id),path.join(base,'factory-artifact-index',value.workspace.id+'.json'),path.join(base,'factory-conversations','project-'+value.workspace.id+'.json'));for(const run of value.workspace.runs){if(!/^[a-f\d-]{36}$/i.test(run.id))continue;owned.push(path.join(base,'factory-tool-results',run.id),path.join(base,'factory-projects','command-runtime',run.id),path.join(base,'factory-script-runtime',run.id));}}
   for(const lease of [id,owner])for(const item of await projects.checkpoints.list(lease))owned.push(path.join(base,'factory-checkpoints',item.id));
   const staging=path.join(base,'factory-removal-staging',id+'-'+randomUUID()),moved=[];fs.mkdirSync(staging,{recursive:true});
   try{for(const file of owned){if(!fs.existsSync(file))continue;if(fs.lstatSync(file).isSymbolicLink())throw Error('删除范围中存在符号链接，请先核对目录。');const target=path.join(staging,String(moved.length));fs.renameSync(file,target);moved.push({file,target});}fs.writeFileSync(path.join(staging,'删除范围.json'),JSON.stringify(moved.map(item=>({originalPath:item.file,storedName:path.basename(item.target)})),null,2),'utf8');if(typeof shell?.trashItem!=='function')throw Error('系统废纸篓暂不可用，文件已保留。');await shell.trashItem(staging);conversations.forgetRemoved(id);return {retained:false};}
   catch(error){for(const item of moved.reverse())if(fs.existsSync(item.target)){fs.mkdirSync(path.dirname(item.file),{recursive:true});fs.renameSync(item.target,item.file);}fs.rmSync(staging,{recursive:true,force:true});throw error;}
  }finally{if(value.workspace)projects.sop.release(value.workspace.id,owner);}
 });}
 return {preview,remove};
}
module.exports={createFactoryConversationRemoval};
