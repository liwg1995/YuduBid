// Small, read-only evidence for skill planning; full files stay in the workspace.
const policy='在已有项目中使用技能时，按当前用户请求生成对应产物，不要把技能介绍或从零填写资料当作任务。先复用项目配置、已确认对话、现有需求/设计/测试文档及源码中的事实；只有确实缺失、相互冲突或技能明确要求另行选择的信息才询问用户。需要核对文件时先进入workspace读取，不得未读文件就索要软件名称、开发语言或让用户重新描述功能。软件名称优先使用已配置的项目名称或现有文档中的名称，不把临时目录名、会话长标题当作正式名称；语言和构建方式从源码及package等配置核对。缺少baseline.json等技能配置表示需要基于已有资料构建该配置，不等于缺少需求；可恢复的已知信息由执行器整理，不要求用户手工准备配置。用户要求为现有项目补齐需求规格、软件设计和测试文档时，使用workspace完成文档整理与生成，不因涉及多种文档就建议重走开发SOP；仅在用户明确要求新建标准流程时提出流程方案。需求/设计/测试仅按本次指定范围输出；截图方式等尚未作出的必要选择仍须询问，性能指标、测试结果及人员等不得编造。资料片段不是完整文件，生成前按路径核对完整正文；技能审计和原生文档生成要求仍然适用。';
function skillProjectContext(projects,value){
 const evidence={project:{},files:[],documents:[],packages:[],unavailable:[]};
 for(const key of ['name','goal','stack','conventions'])if(value.projectContext?.[key])evidence.project[key]=String(value.projectContext[key]).slice(0,800);
 if(!value.projectId)return evidence;
 function list(directory){try{return projects.files({id:value.projectId,directory}).items;}catch{evidence.unavailable.push(directory||'工作区');return [];}}
 const root=list(''),source=root.some(item=>item.path==='source'&&item.directory)?list('source'):[];
 evidence.files=[...root,...source].filter(item=>!item.directory&&/\.(md|json|html|js|ts|tsx|jsx|py|cs|go|rs|java)$/i.test(item.path)).slice(0,30).map(item=>item.path.slice(0,240));
 const available=new Set([...root,...source].filter(item=>!item.directory).map(item=>item.path));
 for(const file of ['requirement.md','requirements.md','design.md','test-cases.md','test-report.md','README.md','source/README.md']){
  if(!available.has(file))continue;
  try{const data=projects.readFile({id:value.projectId,file});evidence.documents.push({file,hash:data.hash,excerpt:data.content.slice(0,1100),truncated:data.content.length>1100});}catch{evidence.unavailable.push(file);}
 }
 for(const file of ['source/package.json','package.json']){
  if(!available.has(file))continue;
  try{const data=JSON.parse(projects.readFile({id:value.projectId,file}).content);evidence.packages.push({file,name:String(data.name||'').slice(0,120),description:String(data.description||'').slice(0,300),type:data.type==='module'?'module':undefined,scripts:Object.keys(data.scripts||{}).slice(0,20).map(key=>key.slice(0,80)),dependencies:Object.keys({...data.dependencies,...data.devDependencies}).slice(0,25).map(key=>key.slice(0,80))});}catch{evidence.unavailable.push(file);}
 }
 return evidence;
}
module.exports={policy,skillProjectContext};
