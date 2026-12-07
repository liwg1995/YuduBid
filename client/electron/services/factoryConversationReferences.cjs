function safeAddress(value){if(!value)return '';try{const url=new URL(value);url.username='';url.password='';url.search='';url.hash='';return url.toString();}catch{return String(value).split(/[?#]/)[0];}}
function createConversationReferences({requirements,projects,attachments}){
 function catalog(){if(!requirements)return [];return [
 ...requirements.roleLibrary.list().filter(item=>!item.archived).map(item=>({kind:'role',roleKind:item.kind,id:item.id,name:item.name,revision:item.revision,description:item.description})),
 ...requirements.assets.list().skills.filter(item=>item.enabled!==false).map(item=>({kind:'skill',id:item.id,name:item.name,revision:item.revision,description:item.description,hasScripts:item.hasScripts,fileCount:item.fileCount})),
 ...requirements.list().filter(item=>!item.parentRequirementId).map(item=>({kind:'requirement',id:item.id,name:item.title,description:item.status})),
 ...requirements.workflows().filter(item=>item.published).map(item=>({kind:'sop',id:item.id,name:item.name,revision:item.version,description:item.description})),
 ...requirements.repository.managedConnections().map(item=>({kind:'repository',id:'git:'+item.id,name:safeAddress(item.repository)||safeAddress(item.remote)||'Git连接',description:'统一Git连接资料（不联网读取远端源码）'})),
 ...projects.list().map(item=>({kind:'repository',id:item.id,name:item.name,description:'本地工作区／仓库'}))];}
 function capture(refs=[]){if(!Array.isArray(refs)||refs.length>1000||new Set(refs.map(item=>item.kind+':'+item.id)).size!==refs.length)throw Error('引用资源格式无效或存在重复项。');if(refs.filter(item=>item.kind==='attachment').length>10)throw Error('每轮最多添加10个文件。');if(!refs.length)return [];const available=catalog();const result=refs.map(ref=>{
 if(ref.kind==='attachment')return attachments.capture(ref);
 const meta=available.find(item=>item.kind===ref.kind&&item.id===ref.id);if(!meta)throw Error('引用已失效，请重新选择。');if(ref.revision!==undefined&&ref.revision!==meta.revision)throw Error('引用资源版本已变化，请重新选择。');let data;
 if(ref.kind==='role'){const role=requirements.roleLibrary.get(ref.id);data={...role};requirements.assets.verify(role);}
 else if(ref.kind==='skill')data=requirements.assets.get({kind:'skill',id:ref.id,revision:meta.revision});
 else if(ref.kind==='sop'){const selected=requirements.sopTemplates.resolve(ref.id,meta.revision);data={workflow:selected.workflow,roles:selected.roles};}
 else if(ref.kind==='requirement'){const task=requirements.get(ref.id);data={title:task.title,description:task.description,status:task.status,nodes:task.nodes,artifacts:task.artifacts.map(item=>({path:item.path,content:item.content,hash:item.hash}))};}
 else if(ref.id.startsWith('git:')){const item=requirements.repository.managedConnections().find(item=>'git:'+item.id===ref.id);data={provider:item.provider,repository:safeAddress(item.repository),remote:safeAddress(item.remote),webUrl:safeAddress(item.webUrl),localOnly:item.localOnly};}
 else {const project=projects.get(ref.id);data={name:project.name,scripts:project.scripts,files:projects.files({id:ref.id}),readme:[]};for(const file of ['README.md','source/README.md'])try{data.readme.push(projects.readFile({id:ref.id,file}));}catch{}}
 return {...meta,data};});if(JSON.stringify(result).length>60000)throw Error('所选资料总量超过本轮6万字符预算，请缩小参考范围；项目配置和原资料仍保留。');return result;}
 function context(refs,allowDevelopment=false){return refs.map(item=>{if(item.kind==='role')return {kind:item.kind,id:item.id,name:item.name,revision:item.revision,canDelegate:item.data.kind==='development'?allowDevelopment:['inherit','model',undefined].includes(item.data.executor),roleKind:item.data.kind,prompt:item.data.prompt};if(item.kind==='skill'){const {files,...data}=item.data;return {...item,data:{...data,files:(files||[]).map(file=>file.blob?{path:file.path,format:file.format,bytes:file.bytes}:file),directory:'.factory-skills/'+item.id+'-v'+item.revision+'/',execution:'执行器按本轮操作权限执行脚本，引用不自动执行'}};}return item;});}
 return {catalog,capture,context};
}
module.exports={createConversationReferences};
