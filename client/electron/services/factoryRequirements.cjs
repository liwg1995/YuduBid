const {assertCliMcp}=require('./factoryCliMcpPolicy.cjs');
const {factoryExecutionError,factoryModelBlocked}=require('../utils/factoryExecutionError.cjs');
const fs=require('node:fs');const path=require('node:path');const {randomUUID,createHash}=require('node:crypto');
const baseline=require('./factoryWorkflowCatalog.cjs').catalog;const {factorySourceFingerprint}=require('./factorySourceFingerprint.cjs');
const now=()=>new Date().toISOString();
const {createFactorySopDocker}=require('./factorySopDocker.cjs');
const {namespaceSubSop,subSopContext}=require('./factorySubSop.cjs');
const sourceRoles=require('./factoryWorkflowCatalog.cjs').roles;
const {nodeExecutor}=require('./factoryRolePolicy.cjs');
function createFactoryRequirements({app,projects,staticPreviews}){
 const developmentPreviews=require('./factoryDevelopmentPreview.cjs').createFactoryDevelopmentPreview({app,projects});
 const previews=staticPreviews||require('./factoryStaticPreview.cjs').createFactoryStaticPreview({app});
 const assets=projects.roleAssets;
 const resources=require('./factoryExecutionResources.cjs').createFactoryExecutionResources({app,projects});
 const roleLibrary=require('./factoryRoles.cjs').createFactoryRoles({app,codingModel:projects.codingModel,resources,assets});
 const docker=createFactorySopDocker({app,projects});
 const sopTemplates=require('./factorySopTemplates.cjs').createFactorySopTemplates({app});
 const repository=require('./factoryRepositoryDelivery.cjs').createFactoryRepositoryDelivery({app,projects,requirement:id=>{const task=read(id);if(task.parentRequirementId)throw Error('子流程不能独立进行仓库交付，请完成父流程后统一交付。');return task;}});
 const root=path.join(app.getPath('userData'),'workspace','factory-requirements');const active=new Set(),pausing=new Set();
 const file=(id)=>{if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))throw Error('需求编号无效。');return path.join(root,id+'.json');};
 const save=(value)=>{fs.mkdirSync(root,{recursive:true});value.updatedAt=now();fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value,null,2),'utf8');fs.renameSync(file(value.id)+'.tmp',file(value.id));};
 function read(id){const value=JSON.parse(fs.readFileSync(file(id),'utf8'));if(['running','pausing'].includes(value.status)&&!active.has(id)&&!pausing.has(id)){value.status='interrupted';value.error='上次流程已中断，请核对工作区后重试当前节点。';save(value);}return value;}
 function ordered(workflow){const result=[];let node=workflow.nodes.find(item=>!workflow.edges.some(edge=>edge.target===item.id));while(node){result.push(node);const next=workflow.edges.find(edge=>edge.source===node.id&&edge.when==='success');node=next?workflow.nodes.find(item=>item.id===next.target):undefined;if(result.length>workflow.nodes.length)throw Error('流程图存在循环。');}return result;}
 function workflows(){const entries=[...baseline.workflows.map(workflow=>({workflow,source:baseline.source,published:true,builtin:true})),...sopTemplates.list().map(value=>({workflow:(value.versions.at(-1)||value.draft).workflow,source:{...baseline.source,derivedFrom:value.baseId,custom:true},published:value.versions.length>0,builtin:false}))];return entries.map(({workflow:w,source,published,builtin})=>({id:w.id,name:w.name,description:w.description,version:w.version,published,builtin,source,nodes:ordered(w).map(n=>({id:n.id,name:n.id==='accept'?'交付复核':n.name,type:n.type,parallelGroup:n.parallelGroup,artifact:n.artifactOutputs?.[0]?.path,rejectTo:n.rejectTo}))}));}
 function reviewToken(value){return value.reviewId||[ordered(value.workflow)[value.cursor]?.id,value.round||0,value.sourceHash||''].join(':');}
 function get(id){const value=read(id);if(value.originConversation){const source=value.originConversation.id;value.originConversation={...value.originConversation,deleted:!(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(source)&&fs.existsSync(path.join(app.getPath('userData'),'workspace','factory-conversations',source+'.json')))};}const workspace=value.projectId?projects.get(value.projectId):undefined;if(workspace){for(const projectId of new Set(value.attempts.map(item=>item.projectId).filter(Boolean)))workspace.runs.push(...projects.get(projectId).runs);}return {...value,reviewId:value.status==='waiting'?reviewToken(value):undefined,previews:value.previews?.map(item=>({...item,status:item.kind==='development'?developmentPreviews.status(item.id).status:previews.state(item),development:item.kind==='development'?developmentPreviews.status(item.id):undefined})),children:value.attempts.filter(item=>item.childRequirementId).map(item=>{const child=read(item.childRequirementId);return {id:child.id,nodeId:item.nodeId,title:child.title,workflowName:child.workflow.name,status:child.status,stage:ordered(child.workflow)[child.cursor]?.id==='accept'?'交付复核':ordered(child.workflow)[child.cursor]?.name,error:child.error,version:child.workflow.version};}),nodes:ordered(value.workflow).map(n=>({id:n.id,name:n.id==='accept'?'交付复核':n.name,type:n.type,parallelGroup:n.parallelGroup,roleName:value.roles?.find(role=>role.id===n.agentId)?.name,roleExecutor:value.roles?.find(role=>role.id===n.agentId)?.executor,roleModel:value.roles?.find(role=>role.id===n.agentId)?.textModelName||value.roles?.find(role=>role.id===n.agentId)?.model,artifact:n.artifactOutputs?.[0]?.path,rejectTo:n.rejectTo})),workspace,repositoryDelivery:repository.get(id),repositoryTargets:repository.targets(id)};}
 function list(){if(!fs.existsSync(root))return [];return fs.readdirSync(root).filter(name=>/^[a-f\d-]+\.json$/i.test(name)).map(name=>read(name.slice(0,-5))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(({id,title,status,updatedAt,workflow,cursor,parentRequirementId,originConversation})=>({id,title,status,updatedAt,parentRequirementId,originConversation,workflowName:workflow.name,repository:status==='completed'?repository.summary(id):undefined,stage:ordered(workflow)[cursor]?.id==='accept'?'交付复核':ordered(workflow)[cursor]?.name}));}
 function create({title,description,workflowId,sourceMode,sourceProjectId,executor,model,runtime,dockerImage},context,linked){
  const selected=context?.snapshot||sopTemplates.snapshot(workflowId);const workflow=selected.workflow;
  if(assets?.developmentSkills)selected.roles=selected.roles.map(role=>({...role,skills:workflow.nodes.some(node=>node.id==='implement'&&node.agentId===role.id)?assets.developmentSkills(role.skills||[]):assets.activeSkills(role.skills||[])}));
  const developmentNode=workflow.nodes.find(node=>node.id==='implement');const developmentRole=selected.roles.find(role=>role.id===developmentNode?.agentId);
  const explicitDevelopment=developmentRole?.executor&&developmentRole.executor!=='inherit';
  const defaultDevelopment=!executor&&!explicitDevelopment&&developmentNode&&developmentRole?.kind!=='text'?resources.developmentDefault():undefined;
  executor ||= defaultDevelopment?.executor||'model';model ||= defaultDevelopment?.model;runtime ||= defaultDevelopment?.runtime||'native';dockerImage ||= defaultDevelopment?.dockerImageId||defaultDevelopment?.dockerImage;
  if(explicitDevelopment){executor=developmentRole.executor;model=developmentRole.model;runtime=developmentRole.runtime||'native';dockerImage=developmentRole.dockerImageId||developmentRole.dockerImage;}
  if(!developmentNode||developmentRole?.kind==='text'){executor='model';model=undefined;runtime='native';dockerImage=undefined;}
  if(typeof title!=='string'||!title.trim()||title.length>100||typeof description!=='string'||!description.trim()||description.length>12000)throw Error('请填写需求标题和需求描述。');
  if(!['new','existing'].includes(sourceMode))throw Error('请选择从零创建或已有源码。');
  if((workflowId==='issue-fix-production'||selected.source.derivedFrom==='issue-fix-production')&&sourceMode!=='existing')throw Error('缺陷修复必须提供待修复源码。');
  if(sourceMode==='existing')projects.get(sourceProjectId);
  for(const node of workflow.nodes){const role=selected.roles.find(role=>role.id===node.agentId);const effective=nodeExecutor(node,role,executor);if(role)assets?.verify(role);assertCliMcp({executor:effective,runtime:node.id==='implement'?runtime:'native',bindings:role?.mcpBindings});if(role?.textModelSelection){if(effective!=='model')throw Error('独立文本模型角色执行方式无效。');projects.codingModel.assertTested(role.textModelSelection);}if(node.parallelGroup&&effective!=='model')throw Error('并行辅助组的角色必须使用文本模型。');if(runtime==='docker'&&node.id==='implement'&&effective!=='codex')throw Error('Docker 标准流程不支持非Codex角色。');}

  if(executor!=='model'&&!projects.executors().some(item=>item.id===executor))throw Error('执行器无效。');
  if(!['native','docker'].includes(runtime)||(runtime==='docker'&&executor!=='codex'))throw Error('当前标准流程执行方式不支持所选运行环境。');
  function record(extra={}){const id=randomUUID();const frozen=context?namespaceSubSop(selected,id):selected;save({id,title:title.trim(),description:description.trim(),sourceMode,sourceProjectId:sourceMode==='existing'?sourceProjectId:undefined,executor,model,developmentModelSelection:defaultDevelopment?.textModelSelection||context?.developmentModelSelection,developmentResourceName:defaultDevelopment?.resourceName,runtime,codingModelSelection:context?.codingModelSelection||projects.codingModel.capture(),...extra,...linked,...(context?{parentRequirementId:context.parentRequirementId,parentNodeId:context.parentNodeId,rootRequirementId:context.rootRequirementId,projectId:context.projectId,artifactMapping:frozen.artifactMapping,parentHandoff:context.parentHandoff}:{}),workflow:JSON.parse(JSON.stringify(frozen.workflow)),roles:JSON.parse(JSON.stringify(frozen.roles)),source:selected.source,status:'ready',cursor:0,attempts:[],artifacts:[],createdAt:now()});return id;}
  if(runtime==='docker')return docker.status(dockerImage).then(detected=>{if(!detected.available)throw Error(detected.reason);return record({dockerImage,dockerImageId:detected.isolation.imageId,dockerEndpoint:detected.isolation.endpoint});});
  return record();
 }
 function artifact(value,node,run){const project=projects.get(value.projectId);const relative=node.artifactOutputs[0].path;const output=projects.readFile({id:project.id,file:relative});if(output.content.trim().length<4)throw Error('节点产物为空：'+relative);const stat=fs.statSync(path.join(project.root,relative));if((run.executor==='model'&&!run.writtenFiles?.includes(relative))||stat.mtimeMs<Date.parse(run.startedAt))throw Error('节点没有更新本轮产物：'+relative);return {id:randomUUID(),nodeId:node.id,path:relative,content:output.content,hash:output.hash,runId:run.id,at:now()};}
 async function execute(id){
  let owner=id;
  try{
   let value=read(id);owner=value.rootRequirementId||id;
   if(value.pausedSourceHash&&value.projectId){if(value.pausedSourceHash!==await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source'))){value.cursor=Math.max(0,ordered(value.workflow).findIndex(node=>node.id==='implement'));delete value.resumeChildNode;value.round=(value.round||0)+1;}delete value.pausedSourceHash;save(value);}
   const sequence=ordered(value.workflow),development=sequence.find(node=>node.id==='implement');
   if(development&&value.cursor<=sequence.indexOf(development)){
    const executor=nodeExecutor(development,value.roles?.find(role=>role.id===development.agentId),value.executor);
    if(executor!=='model'){
     const detected=value.runtime==='docker'?await docker.status(value.dockerImageId):await projects.codingStatus(executor);
     if(!detected.available)throw Error(detected.reason||'开发执行器自动检测未通过，请检查统一配置。');
     if(value.runtime==='docker'&&(detected.isolation.imageId!==value.dockerImageId||detected.isolation.endpoint!==value.dockerEndpoint))throw Error('开发容器环境已变化，请恢复原环境或重新创建需求。');
    }
   }
   value=read(id);if(value.status!=='running')return;
   if(!value.projectId){const project=await projects.sop.prepare(id,value.sourceProjectId);value=read(id);if(value.status!=='running')return;value.projectId=project.id;save(value);}
   for(const role of value.roles||[])assets?.materialize(projects.get(value.projectId).root,role.skills||[]);
   if(!value.parentRequirementId)projects.sop.acquire(value.projectId,owner);else if(projects.get(value.projectId).sopOwner!==owner)throw Error('父流程未取得工作区执行权。');
   while(true){value=read(id);if(value.status!=='running')return;const node=ordered(value.workflow)[value.cursor];
    if(!node){value.status='completed';value.finishedAt=now();save(value);!value.parentRequirementId&&projects.sop.release(value.projectId,owner);return;}
    if(node.parallelGroup){
     const all=ordered(value.workflow);const group=all.slice(value.cursor).filter((item,index,items)=>item.parallelGroup===node.parallelGroup&&items.slice(0,index).every(previous=>previous.parallelGroup===node.parallelGroup));
     if(group.length<2)throw Error('并行组起点不完整，请返回组内第一个节点重试。');
     for(const item of group)if(value.attempts.filter(attempt=>attempt.nodeId===item.id&&attempt.round===value.round).length>=item.maxAttempts)throw Error('并行组已达到重试上限，请明确重试。');
     const beforeCounts=group.map(item=>value.attempts.filter(attempt=>attempt.nodeId===item.id&&attempt.round===value.round).length);
     try{
      const result=await projects.sop.runParallelAuxiliary({projectId:value.projectId,owner,codingModelSelection:value.codingModelSelection,nodes:group.map(item=>{const role=value.roles.find(role=>role.id===item.agentId);return {codingModelSelection:role.textModelSelection||value.codingModelSelection,id:item.id,artifactPath:item.artifactOutputs[0].path,mcpBindings:role.mcpBindings||[],request:'当前节点：'+item.name+'。任务：'+value.description+'\n'+role.prompt.replace(/\{\{artifact\}\}/g,item.artifactOutputs[0].path).replace(/\{\{input\}\}/g,()=>value.description).replace(/\{\{repository\}\}/g,'源码目录source/，仅供读取。')+(assets?.instructions(role.skills)||'')+subSopContext(value)+'\n并行辅助节点：仅生成声明的Markdown产物；读取前序阶段资料，不得依赖同组产物，不得修改源码。'+(value.note?'\n复核返工意见：'+value.note:'')};}),onBranchStart:attempt=>{const latest=read(id);latest.attempts.push({...attempt,round:latest.round,at:now()});save(latest);}});
      value=read(id);if(value.status!=='running')return;
      value.artifacts.push(...result.artifacts.map(item=>({...item,id:randomUUID(),at:now()})));value.cursor+=group.length;delete value.error;save(value);continue;
     }catch(error){value=read(id);if(value.status!=='running')return;if(factoryModelBlocked(error))throw error;if(group.every((item,index)=>{const count=value.attempts.filter(attempt=>attempt.nodeId===item.id&&attempt.round===value.round).length;return count>beforeCounts[index]&&count<item.maxAttempts;}))continue;throw error;}
    }
    if(node.type==='approval'){value.sourceHash=await factorySourceFingerprint(projects.get(value.projectId).root);value.status='waiting';value.reviewId=randomUUID();save(value);return;}
    if(node.id==='mr'){
     // 本地源码不是远程仓库交付绑定；按上游无仓库分支保留源码与说明。
     const content='# 代码交付\n未绑定远程代码仓库交付目标；未推送、未创建MR/PR。源码保留在本任务工作区source/。\n';
     const relative=node.artifactOutputs[0].path;projects.sop.writeArtifact({id:value.projectId,owner,file:relative,content});value.artifacts.push({id:randomUUID(),nodeId:'mr',path:relative,content,hash:createHash('sha256').update(content).digest('hex'),at:now()});value.cursor++;save(value);continue;
    }
    if(node.type==='preview'&&node.preview.kind==='development'){
     value.previews ||= [];value.previews.push({id:randomUUID(),nodeId:node.id,kind:'development',config:node.preview,createdAt:now(),entry:'npm run '+node.preview.script,bytes:0});
     const content='# '+node.name+'\n\n开发服务配置已保存：npm run '+node.preview.script+'。\n\n服务类型：'+node.preview.preset+'。请在流程结束或停止后，从运行详情启动。运行时锁定工作区，停止或退出客户端后释放。';
     projects.sop.writeArtifact({id:value.projectId,owner,file:node.artifactOutputs[0].path,content});value.artifacts.push({id:randomUUID(),nodeId:node.id,path:node.artifactOutputs[0].path,content,hash:createHash('sha256').update(content).digest('hex'),at:now()});value.cursor++;save(value);continue;
    }
    if(node.type==='preview'){
     const snapshot=await previews.capture(projects.get(value.projectId).root,node.preview);value=read(id);if(value.status!=='running')return;
     value.previews ||= [];value.previews.push({...snapshot,nodeId:node.id});
     const content='# '+node.name+'\n\n静态构建快照已保存。\n\n目录：'+node.preview.directory+'\n\n入口：'+snapshot.entry+'\n\n文件数：'+Object.keys(snapshot.files).length+'；大小：'+snapshot.bytes+' 字节。\n\n此预览不启动后端服务或访问外部接口。';
     projects.sop.writeArtifact({id:value.projectId,owner,file:node.artifactOutputs[0].path,content});value.artifacts.push({id:randomUUID(),nodeId:node.id,path:node.artifactOutputs[0].path,content,hash:createHash('sha256').update(content).digest('hex'),at:now()});value.cursor++;save(value);continue;
    }
    if(node.type==='sop'){
     if(!node.sopSnapshot)throw Error('子流程缺少冻结快照，请重新创建需求。');
     const previous=value.attempts.filter(item=>item.nodeId===node.id&&item.childRequirementId).at(-1);
     let child=previous&&value.resumeChildNode===node.id?read(previous.childRequirementId):undefined;
     if(!child){
      const prior=new Set(ordered(value.workflow).slice(0,value.cursor).map(item=>item.id));const latest=new Map(value.artifacts.filter(item=>prior.has(item.nodeId)).map(item=>[item.path,item]));
      const protectedArtifacts=[...latest.values()].map(item=>{if(projects.readFile({id:value.projectId,file:item.path}).hash!==item.hash)throw Error('父流程前序产物已变化：'+item.path);return {path:item.path,hash:item.hash};});
      const description=value.description;
      const childId=await create({title:(node.name+' · '+value.title).slice(0,100),description,workflowId:node.subflow.workflowId,sourceMode:'existing',sourceProjectId:value.projectId,executor:value.executor,model:value.model,runtime:value.runtime,dockerImage:value.dockerImageId||value.dockerImage},{snapshot:node.sopSnapshot,parentHandoff:{input:node.subflow.input,artifacts:[...latest.keys()]},parentRequirementId:id,parentNodeId:node.id,rootRequirementId:owner,projectId:value.projectId,codingModelSelection:value.codingModelSelection,developmentModelSelection:value.developmentModelSelection});
      value=read(id);if(value.status!=='running'){const cancelled=read(childId);cancelled.status='stopped';save(cancelled);return;}
      child=read(childId);value.attempts.push({nodeId:node.id,runId:childId,childRequirementId:childId,round:value.round,at:now(),protectedArtifacts});save(value);
     }
     delete value.resumeChildNode;save(value);
     if(['ready','interrupted','paused','stopped'].includes(child.status))start({id:child.id},true);
     while(true){value=read(id);if(value.status!=='running')return;child=read(child.id);if(!['ready','running','waiting'].includes(child.status))break;await new Promise(resolve=>setTimeout(resolve,150));}
     if(child.status!=='completed')throw Error('子流程未完成：'+(child.error||child.status)+'。请查看子流程，并从父流程重试。');
     const attempt=value.attempts.filter(item=>item.childRequirementId===child.id).at(-1);
     for(const item of attempt.protectedArtifacts||[])if(projects.readFile({id:value.projectId,file:item.path}).hash!==item.hash)throw Error('子流程修改了父流程前序产物：'+item.path+'，请核对后重试。');
     const childPath=child.artifactMapping[node.subflow.output];const output=child.artifacts.filter(item=>item.path===childPath).at(-1);
     if(!output||projects.readFile({id:value.projectId,file:childPath}).hash!==output.hash)throw Error('子流程缺少本轮声明产物，或产物已被修改。');
     projects.sop.writeArtifact({id:value.projectId,owner,file:node.artifactOutputs[0].path,content:output.content});
     value.artifacts.push({...output,id:randomUUID(),nodeId:node.id,path:node.artifactOutputs[0].path,childRequirementId:child.id,childArtifactPath:childPath,at:now()});value.cursor++;delete value.error;save(value);continue;
    }
    const count=value.attempts.filter(item=>item.nodeId===node.id&&item.round===value.round).length;
    if(count>=(node.maxAttempts||1))throw Error('当前节点已达到重试上限，请明确重试或返回上游节点。');
    if(node.type==='script'){
     const runId=projects.sop.startScript({id:value.projectId,owner,node});
     value.attempts.push({nodeId:node.id,runId,round:value.round,at:now()});save(value);
     const run=await projects.sop.waitRun(value.projectId,runId);
     value=read(id);if(value.status!=='running')return;
     if(run.status!=='passed'){if(count+1<node.maxAttempts)continue;throw Error(run.error||'脚本执行失败，退出码：'+run.exitCode);}
     projects.sop.writeScriptReport({id:value.projectId,owner,node,runId});
     value.artifacts.push(artifact(value,node,run));value.cursor++;delete value.error;save(value);continue;
    }
    const before=['clarify','design','review'].includes(node.id)?await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source')):undefined;
    const role=(value.roles||sourceRoles[value.workflow.id]||[]).find(item=>item.id===node.agentId);
    if(!role?.prompt)throw Error('源模板角色定义缺失，不能运行该节点。');
    const instruction=role.prompt.replace(/\{\{artifact\}\}/g,node.artifactOutputs[0].path).replace(/\{\{input\}\}/g,()=>value.description).replace(/\{\{repository\}\}/g,'本任务源码目录source/；未绑定远程仓库交付目标。');
    const request='当前节点：'+node.name+'。任务：'+value.description+'\n'+instruction+(assets?.instructions(role.skills)||'')+(value.note?'\n个人复核返工意见：'+value.note:'')+subSopContext(value)+'\n源码目录为source/，阶段文档保存在工作区根目录；必须读取本任务前序文档作为依据。'+(node.id==='review'?'\n文件评审完成后，最后给出JSON结论decision=approve/changes/blocked与issues；有阻塞问题不能approve。':'');
    const effectiveExecutor=nodeExecutor(node,role,value.executor);
    const nodeModel=role.executor&&role.executor!=='inherit'?role.model:value.model;
    if(value.runtime==='docker'&&node.id==='implement'&&effectiveExecutor!=='codex')throw Error('Docker角色仅支持Codex；请使用本机环境或调整角色。');
    if(!(value.runtime==='docker'&&node.id==='implement')&&effectiveExecutor!=='model'){const detected=await projects.codingStatus(effectiveExecutor);if(!detected.available)throw Error(detected.reason||'角色CLI检测未通过');}
    let run;
    if(value.runtime==='docker'&&node.id==='implement'){
     const {runId,promise}=docker.runNode({...value,executor:effectiveExecutor,model:nodeModel,mcpBindings:role.mcpBindings||[]},node,request);
     value.attempts.push({nodeId:node.id,runId,round:value.round,at:now()});save(value);
     run=await promise;
    }else{
    const runId=projects.sop.startCoding({id:value.projectId,sopOwner:owner,sopDevelopment:node.id==='implement',request,executor:effectiveExecutor,model:nodeModel,mcpBindings:role.mcpBindings||[],codingModelSelection:role.textModelSelection||(node.id==='implement'&&(!role.executor||role.executor==='inherit')?value.developmentModelSelection:undefined)||value.codingModelSelection,review:node.id==='review'&&effectiveExecutor==='model',artifactPath:node.artifactOutputs[0].path,artifactOnly:['clarify','design','test_design'].includes(node.id),allowScripts:node.id==='test'});
    value.attempts.push({nodeId:node.id,runId,round:value.round,at:now()});save(value);
    run=await projects.sop.waitRun(value.projectId,runId);

    }
    value=read(id);if(value.status!=='running')return;
    if(run.status!=='passed'){if(factoryModelBlocked(run.error))throw Error(run.error);if(count+1<(node.maxAttempts||1))continue;throw Error(run.error||'节点执行未完成。');}
    if(before&&before!==await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source')))throw Error('当前非开发节点修改了源码，流程已停止，请核对。');
    if(node.id==='review'){
     if(before!==await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source')))throw Error('独立评审期间源码发生变化。');
     let result;try{result=JSON.parse(run.result);}catch{throw Error('独立评审未返回有效结构化结论。');}
     if(result.decision!=='approve'||!Array.isArray(result.issues)||result.issues.length)throw Error('独立评审未通过，请查看review.md并返回开发节点修订。');
    }
    value.artifacts.push(artifact(value,node,run));value.cursor++;delete value.error;save(value);
   }
  }catch(error){const value=read(id);if(value.status==='running'){value.status='failed';value.error=factoryExecutionError(error);save(value);}if(value.projectId)!value.parentRequirementId&&projects.sop.release(value.projectId,owner);}
  finally{active.delete(id);}
 }
 function start({id,target},fromParent=false){const value=read(id);if(value.parentRequirementId&&!fromParent)throw Error('请从父流程重试子流程。');if(['interrupted','paused'].includes(value.status)&&!target)value.resumeChildNode=ordered(value.workflow)[value.cursor]?.id;else delete value.resumeChildNode;if(!['ready','failed','interrupted','stopped','paused'].includes(value.status)||active.has(id)||pausing.has(id))throw Error('当前需求不能重复启动。');
  if(value.recheckAfterHandoff){const nodes=ordered(value.workflow),implementation=nodes.findIndex(node=>node.id==='implement');target=nodes[implementation<0?0:Math.min(implementation,value.cursor)]?.id;console.info('[factory-requirement-resume]',{requirementId:id,target,reason:'handoff-recheck'});delete value.recheckAfterHandoff;}
  if(target){delete value.resumeChildNode;const nodes=ordered(value.workflow);const index=nodes.findIndex(item=>item.id===target);if(index<0||index>value.cursor)throw Error('只能重试当前或前序节点。');value.cursor=nodes[index].parallelGroup?nodes.findIndex(item=>item.parallelGroup===nodes[index].parallelGroup):index;value.invalidatedArtifactIds=[...new Set([...(value.invalidatedArtifactIds||[]),...value.artifacts.filter(item=>nodes.findIndex(node=>node.id===item.nodeId)>=value.cursor).map(item=>item.id)])];}
  for(const node of ordered(value.workflow)){const role=value.roles?.find(role=>role.id===node.agentId);const executor=nodeExecutor(node,role,value.executor);if(role)assets?.verify(role);assertCliMcp({executor,runtime:node.id==='implement'?value.runtime:'native',bindings:role?.mcpBindings});}
  value.round=(value.round||0)+1;value.status='running';value.codingModelSelection ||= projects.codingModel.capture();delete value.error;active.add(id);save(value);void execute(id);
 }
 function stop({id},retainLock=false){const value=read(id);if(!['running','waiting'].includes(value.status))throw Error('当前需求没有运行中的流程。');value.status='stopped';save(value);if(value.projectId)developmentPreviews.stopProject(value.projectId);for(const attempt of value.attempts.filter(item=>item.childRequirementId)){const child=read(attempt.childRequirementId);if(['running','waiting'].includes(child.status))stop({id:child.id},true);}if(value.projectId){try{projects.sop.stopParallelAuxiliary(value.projectId);}catch{}for(const run of projects.get(value.projectId).runs.filter(item=>item.sopOwner===(value.rootRequirementId||id)&&['running','stopping'].includes(item.status)))projects.stop({id:value.projectId,runId:run.id});if(!value.parentRequirementId&&!retainLock)projects.sop.release(value.projectId,id);}}

 function taskTree(id){const values=[],seen=new Set();function visit(current){if(seen.has(current))return;seen.add(current);const value=read(current);values.push(value);for(const attempt of value.attempts||[])if(attempt.childRequirementId)visit(attempt.childRequirementId);}visit(id);return values;}
 async function checkpoint({id,name}){const value=read(id);if(value.parentRequirementId||active.has(id)||pausing.has(id)||!value.projectId)throw Error('请先从父流程暂停，或等待当前任务结束。');return projects.checkpoints.capture({projectId:value.projectId,owner:id,name:name||'SOP · '+value.title,context:{kind:'requirement',tasks:taskTree(id)}});}
 async function pause({id}){
  let value=read(id);if(value.parentRequirementId||pausing.has(id)||!['running','waiting'].includes(value.status)||!value.projectId)throw Error('当前父流程没有可暂停的工作区。');
  pausing.add(id);try{
   const tree=taskTree(id);stop({id},true);value=read(id);value.status='pausing';save(value);
   for(const run of projects.get(value.projectId).runs.filter(run=>['running','stopping'].includes(run.status)))await projects.sop.waitRun(value.projectId,run.id);
   while(tree.some(task=>active.has(task.id)))await new Promise(resolve=>setTimeout(resolve,20));
   value=read(id);value.status='paused';value.pausedSourceHash=await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source'));save(value);
   const saved=await projects.checkpoints.capture({projectId:value.projectId,owner:id,name:'暂停 · '+value.title,context:{kind:'requirement',tasks:taskTree(id)}});value=read(id);value.lastCheckpointId=saved.id;delete value.error;save(value);return saved;
  }catch(error){value=read(id);value.status='paused';value.error='任务已暂停，但检查点未保存：'+error.message;save(value);throw error;}finally{pausing.delete(id);projects.sop.release(value.projectId,id);}
 }
 async function restoreCheckpoint({id,checkpointId}){
  const original=read(id);if(original.parentRequirementId)throw Error('请从父流程恢复检查点。');
  const restored=await projects.checkpoints.restore({id:checkpointId,owner:id});if(restored.context.kind!=='requirement')throw Error('检查点类型不匹配。');
  const mapping=new Map(restored.context.tasks.map(task=>[task.id,randomUUID()]));
  function remap(value){if(typeof value==='string')return mapping.get(value)||value;if(Array.isArray(value))return value.map(remap);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,remap(item)]));return value;}
  for(const item of restored.context.tasks){const copy=remap(item);copy.projectId=restored.project.id;if(copy.originConversation){delete copy.originConversation.requestId;delete copy.originConversation.key;}copy.status=copy.status==='completed'?'completed':'paused';copy.title=(copy.title+' · 检查点恢复').slice(0,100);copy.checkpointOrigin={id:checkpointId,taskId:item.id};delete copy.previews;delete copy.error;save(copy);}return mapping.get(id);
 }
 function handoff({id}){const value=read(id);if(value.parentRequirementId||!['paused','stopped','failed','interrupted'].includes(value.status)||active.has(id)||pausing.has(id)||!value.projectId)throw Error('请先暂停父流程，再从对话接管。');const project=projects.get(value.projectId);if(project.sopOwner||project.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('工作区仍在使用，请等待进程退出。');value.handoffCount=(value.handoffCount||0)+1;value.recheckAfterHandoff=true;save(value);return {projectId:value.projectId,title:value.title,description:value.description};}
 async function review({id,decision,note='',expectedReviewId}){const value=read(id);if(value.parentRequirementId&&read(value.parentRequirementId).status!=='running')throw Error('父流程未运行，请从父流程恢复。');if(value.projectId){const owner=projects.get(value.projectId).sopOwner;if(developmentPreviews.hasProject(value.projectId)||(owner&&owner!==(value.rootRequirementId||id)))throw Error('请先停止开发预览服务，再进行个人复核。');if(!owner&&value.status==='waiting'&&!value.parentRequirementId)projects.sop.acquire(value.projectId,id);}if(value.status!=='waiting'||active.has(id))throw Error('当前没有待复核节点。');if(typeof note!=='string'||note.length>4000)throw Error('复核意见不能超过4000字。');const node=ordered(value.workflow)[value.cursor];if(expectedReviewId!==undefined&&expectedReviewId!==reviewToken(value))throw Error('复核阶段已更新，请重新打开当前成果后提交。');const record={id:randomUUID(),reviewId:reviewToken(value),nodeId:node.id,round:value.round||0,decision,note:note.trim(),at:now(),artifactIds:value.artifacts.map(item=>item.id)};
  if(decision==='approve'){if(value.sourceHash!==await factorySourceFingerprint(projects.get(value.projectId).root))throw Error('工作区已变化，请返回上游重新检查。');value.reviewedSourceHash=await factorySourceFingerprint(path.join(projects.get(value.projectId).root,'source'));if(read(id).status!=='waiting'||reviewToken(read(id))!==record.reviewId||active.has(id))throw Error('复核状态已变化，请刷新。');value.cursor++;}
  else if(decision==='return'){if(!note.trim())throw Error('请填写返工意见。');value.cursor=ordered(value.workflow).findIndex(item=>item.id===node.rejectTo);if(value.cursor<0)throw Error('模板未配置返工目标。');const target=ordered(value.workflow)[value.cursor];if(target.parallelGroup)value.cursor=ordered(value.workflow).findIndex(item=>item.parallelGroup===target.parallelGroup);value.note=note.trim();record.targetNodeId=ordered(value.workflow)[value.cursor].id;value.invalidatedArtifactIds=[...new Set([...(value.invalidatedArtifactIds||[]),...value.artifacts.filter(item=>ordered(value.workflow).findIndex(n=>n.id===item.nodeId)>=value.cursor).map(item=>item.id)])];value.round++;}
  else throw Error('复核操作无效。');(value.reviews ||= []).push(record);value.status='running';delete value.reviewId;delete value.sourceHash;active.add(id);save(value);void execute(id);
 }
 return {deliverableSource:id=>read(id),developmentPreviewStart:({id,previewId})=>{const task=read(id),item=task.previews?.find(item=>item.id===previewId&&item.kind==='development');if(!item||!task.projectId)throw Error('开发预览配置不存在。');if(active.has(id)||!['waiting','completed','stopped','failed','interrupted','paused'].includes(task.status)||(task.parentRequirementId&&!['completed','stopped','failed','interrupted','paused'].includes(read(task.rootRequirementId||task.parentRequirementId).status)))throw Error('请先暂停、完成或停止父流程，再启动开发服务。');if(task.status==='waiting'&&!task.parentRequirementId&&!projects.get(task.projectId).sopOwner)projects.sop.acquire(task.projectId,id);return developmentPreviews.start({id:previewId,projectId:task.projectId,config:item.config,resumeOwner:task.status==='waiting'&&!task.parentRequirementId?id:undefined,canResume:()=>read(id).status==='waiting'});},developmentPreviewStop:({id,previewId})=>{const task=read(id);if(!task.previews?.some(item=>item.id===previewId&&item.kind==='development'))throw Error('开发预览不属于此任务。');return developmentPreviews.stop(previewId);},previewRemove:({id,previewId})=>{const task=read(id);if(!task.previews?.some(item=>item.id===previewId&&item.kind!=='development'))throw Error('静态预览不属于此任务。');previews.remove(previewId);},previewOpen:({id,previewId})=>{const task=read(id);if(!task.previews?.some(item=>item.id===previewId))throw Error('预览不属于此任务。');return task.previews.find(item=>item.id===previewId).kind==='development'?developmentPreviews.open(previewId):previews.open(previewId);},checkpoint,checkpointList:id=>projects.checkpoints.list(id),restoreCheckpoint,pause,handoff,createLinked:(input,originConversation,projectId)=>create(input,undefined,{originConversation,...(projectId?{projectId}:{})}),assets,resources,roleLibrary,list,get,create,start,stop,review,workflows,repository,sopTemplates};
}
module.exports={createFactoryRequirements};
