const fs = require('node:fs'); const path = require('node:path'); const { randomUUID } = require('node:crypto');
const baseline = require('./factoryWorkflowCatalog.cjs').catalog; const baselineRoles = require('./factoryWorkflowCatalog.cjs').roles;
const clone = value => JSON.parse(JSON.stringify(value));
function ordered(workflow) {
  if (!workflow || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges) || workflow.nodes.length < 2 || workflow.nodes.length > 30) throw Error('标准流程需包含2～30个节点。');
  const ids = new Set(workflow.nodes.map(node => node.id)); if (ids.size !== workflow.nodes.length || [...ids].some(id => typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,79}$/i.test(id))) throw Error('节点编号无效或重复。');
  if (workflow.edges.length !== workflow.nodes.length - 1) throw Error('当前执行器要求一条连续的顺序主线。');
  const incoming = new Set(); const next = new Map();
  for (const edge of workflow.edges) { if (edge.when !== 'success' || !ids.has(edge.source) || !ids.has(edge.target) || incoming.has(edge.target) || next.has(edge.source)) throw Error('连线存在分叉、重复或无效目标。'); incoming.add(edge.target); next.set(edge.source, edge.target); }
  const starts = workflow.nodes.filter(node => !incoming.has(node.id)); if (starts.length !== 1) throw Error('流程必须有且只有一个起点。');
  const result = []; let id = starts[0].id; const seen = new Set(); while (id) { if (seen.has(id)) throw Error('主线不能循环；返工请设置复核退回目标。'); seen.add(id); result.push(workflow.nodes.find(node => node.id === id)); id = next.get(id); }
  if (result.length !== workflow.nodes.length) throw Error('存在未连接的节点。'); return result;
}
function validate(draft, base, strict = false) {
  const workflow = draft.workflow; if (!workflow || typeof workflow.name !== 'string' || !workflow.name.trim() || workflow.name.length > 80 || typeof workflow.description !== 'string' || workflow.description.length > 2000) throw Error('请填写80字以内名称和2000字以内说明。');
  const nodes = ordered(workflow); const original = ordered(base); const originalIds = new Set(original.map(node => node.id));
  if (nodes.filter(node => originalIds.has(node.id)).map(node => node.id).join(',') !== original.map(node => node.id).join(',')) throw Error('须保留LoopForge原始节点及先后顺序。');
  if (nodes[0].id !== 'clarify' || nodes.at(-1).id !== 'deliver') throw Error('需求定型必须在第一步，交付汇总必须在最后。');
  const roles = new Map(); if (!Array.isArray(draft.roles) || draft.roles.length > 30) throw Error('角色定义无效。');
  for (const role of draft.roles) { if (typeof role.id !== 'string' || roles.has(role.id) || typeof role.prompt !== 'string' || role.prompt.length > 16000) throw Error('角色编号重复或指令过长。'); if(role.executor&&!['inherit','model','codex','claude','gemini','opencode','qwen'].includes(role.executor))throw Error('角色执行方式无效。');if(role.model&&(!/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(role.model)||['inherit','model',undefined].includes(role.executor)))throw Error('角色模型配置无效。');if(role.textModelSelection&&(role.executor!=='model'||role.textModelSelection.mode!=='custom'||!Number.isInteger(role.textModelSelection.revision)||!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(role.textModelSelection.profileId)))throw Error('角色独立模型快照无效。');roles.set(role.id, role); }
  const outputs = new Set();
  for (const [index, node] of nodes.entries()) {
    if (typeof node.name !== 'string' || !node.name.trim() || node.name.length > 80 || !Number.isInteger(node.maxAttempts) || node.maxAttempts < 1 || node.maxAttempts > 3) throw Error('节点名称或重试次数无效。');
    if (!node.position || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) || node.position.x < 0 || node.position.x > 6000 || node.position.y < 0 || node.position.y > 6000) throw Error('节点位置超出画布范围。');
    if(node.type!=='sop'&&node.subflow!==undefined)throw Error('只有子流程节点可配置子流程。');
    if(node.type!=='script'&&node.script!==undefined)throw Error('只有脚本节点可配置脚本。');
    if(node.type!=='preview'&&node.preview!==undefined)throw Error('只有预览节点可以设置预览目录。');
    const assignedRole=roles.get(node.agentId);if(assignedRole?.executor&&!['inherit','model'].includes(assignedRole.executor)&&(node.id!=='implement'||assignedRole.kind==='text'))throw Error('仅开发实现节点可以使用本地CLI。');
    if (node.id === 'mr' && (node.agentId !== base.nodes.find(item=>item.id==='mr')?.agentId || roles.get(node.agentId)?.prompt !== baselineRoles[base.id]?.find(role=>role.id===node.agentId)?.prompt)) throw Error('仓库交付节点由系统处理，不能改写其执行指令。');
    const core = base.nodes.find(item => item.id === node.id);
    if (core && (node.type !== core.type || JSON.stringify(node.artifactOutputs) !== JSON.stringify(core.artifactOutputs))) throw Error('原始节点类型和产物路径需要保持一致。');
    if (node.type === 'approval') { if (!core || !nodes.slice(0,index).some(item => item.id === node.rejectTo && ['agent','script','sop','preview'].includes(item.type))) throw Error('个人复核必须退回到前序处理节点。'); }
    else if (['agent','script','sop','preview'].includes(node.type)) {
      if (!core && index >= nodes.findIndex(item => item.id === 'review')) throw Error('新增辅助节点需放在独立评审之前，以便后续检查覆盖其结果。');
      if(node.type==='preview'){if(node.maxAttempts!==1)throw Error('预览失败后请明确重试。');if(core||node.agentId||node.parallelGroup)throw Error('预览节点不绑定角色或并行组。');require('./factoryStaticPreview.cjs').validatePreview(node.preview);}
      if(node.type==='sop'){if(node.maxAttempts!==1)throw Error('子流程失败后须从父流程明确重试，执行次数只能为1。');if(core||node.agentId||node.parallelGroup)throw Error('子流程节点不绑定角色，也不加入模型并行组。');require('./factorySubSop.cjs').validateSubSop(node.subflow,strict);}
      if (node.type === 'script') { if(core || node.agentId || node.parallelGroup) throw Error('脚本节点不绑定角色，也不加入模型并行组。'); require('./factorySopScript.cjs').validateScript(node.script,strict); }
      const role = roles.get(node.agentId);if(node.parallelGroup&&role?.executor&&!['inherit','model'].includes(role.executor))throw Error('并行辅助组仅支持文本模型角色。'); if (node.type === 'agent' && (!role || (strict && !role.prompt.trim()))) throw Error('请为每个处理节点填写执行指令。');
      if (!Array.isArray(node.artifactOutputs) || node.artifactOutputs.length !== 1) throw Error('每个节点需指定一个Markdown产物。');
      const output = node.artifactOutputs[0].path; if (!/^[a-z][a-z0-9_-]{0,79}\.md$/i.test(output) || outputs.has(output)) throw Error('产物需为不重复的工作区根目录Markdown文件名。'); outputs.add(output);
    } else throw Error('节点类型无效。');
  }
  const groups = new Map();
  nodes.forEach((node,index)=>{if(node.parallelGroup!==undefined){if(typeof node.parallelGroup!=='string'||!/^parallel_[a-z0-9_-]{1,60}$/i.test(node.parallelGroup)||originalIds.has(node.id)||node.type!=='agent')throw Error('并行组只能包含个人辅助节点。');const entries=groups.get(node.parallelGroup)||[];entries.push(index);groups.set(node.parallelGroup,entries);}});
  for(const indices of groups.values())if(indices.length<2||indices.length>4||indices.some((value,index)=>index>0&&value!==indices[index-1]+1))throw Error('并行组必须由连续的2～4个辅助节点组成。');
  if (JSON.stringify(draft).length > 600000) throw Error('标准流程配置过大。'); return true;
}
function createFactorySopTemplates({ app }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-sop-templates');
  const file = id => { if (!/^custom-[a-f\d-]{36}$/i.test(id)) throw Error('自定义标准流程编号无效。'); return path.join(root,id+'.json'); };
  const read = id => JSON.parse(fs.readFileSync(file(id),'utf8'));
  const write = value => { fs.mkdirSync(root,{recursive:true}); fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value),'utf8'); fs.renameSync(file(value.id)+'.tmp',file(value.id)); };
  function get(id) { const source = baseline.workflows.find(item=>item.id===id); if(source)return {id,builtin:true,baseId:id,revision:0,draft:{workflow:clone(source),roles:clone(baselineRoles[id])},versions:[{version:source.version,publishedAt:source.updatedAt}]}; return read(id); }
  function resolve(id, version) { const builtin=baseline.workflows.find(item=>item.id===id); if(builtin){if(version!==undefined&&version!==builtin.version)throw Error('内置标准流程版本不存在。');return {workflow:clone(builtin),roles:clone(baselineRoles[id]),source:baseline.source};} const value=read(id);const latest=version===undefined?value.versions.at(-1):value.versions.find(item=>item.version===version);if(!latest)throw Error('自定义标准流程尚未发布，不能启动需求。');return {workflow:clone(latest.workflow),roles:clone(latest.roles),source:{...baseline.source,derivedFrom:value.baseId,custom:true}}; }
  function list() { if(!fs.existsSync(root))return [];return fs.readdirSync(root).filter(name=>/^custom-[a-f\d-]{36}\.json$/i.test(name)).map(name=>read(name.slice(0,-5))); }
  function copy({ id }) { const source=get(id);const nextId='custom-'+randomUUID();const draft=clone(source.draft);draft.workflow.id=nextId;draft.workflow.name+=' · 我的副本';draft.workflow.name=draft.workflow.name.slice(0,80);draft.workflow.version=0;ordered(draft.workflow).forEach((node,index)=>{node.position={x:40+(index%3)*250,y:40+Math.floor(index/3)*140};});draft.workflow.owner='personal';draft.workflow.status='draft';write({id:nextId,baseId:source.baseId,revision:0,draft,versions:[],updatedAt:new Date().toISOString()});return nextId; }
  function save({ id, expectedRevision, draft }) {const value=read(id);if(value.revision!==expectedRevision)throw Error('标准流程已在其他窗口修改，请重新加载后保存。');const next=clone(draft);next.workflow.id=id;validate(next,baseline.workflows.find(item=>item.id===value.baseId));value.draft=next;value.revision++;value.updatedAt=new Date().toISOString();write(value);return value;}
  function publish({ id, expectedRevision }) {const value=read(id);if(value.revision!==expectedRevision)throw Error('标准流程已变化，请重新加载。');validate(value.draft,baseline.workflows.find(item=>item.id===value.baseId),true);const inspected=require('./factorySubSop.cjs').freezeSubSops({workflow:value.draft.workflow,roles:value.draft.roles},resolve);for(const node of value.draft.workflow.nodes)if(node.type==='sop')node.subflow.name=inspected.workflow.nodes.find(item=>item.id===node.id).subflow.name;const version=(value.versions.at(-1)?.version||0)+1;const workflow={...clone(value.draft.workflow),version,status:'published',revision:value.revision};value.versions.push({version,publishedAt:new Date().toISOString(),workflow,roles:clone(value.draft.roles)});value.revision++;write(value);return get(id);}
  function remove(payload) {
    const id = payload?.id;
    if (baseline.workflows.some(item => item.id === id)) throw Error('内置流程模板不能删除。');
    if (typeof id !== 'string' || !/^custom-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id)) throw Error('个人流程模板编号无效。');
    const target = file(id);
    if (!fs.lstatSync(target, { throwIfNoEntry: false })?.isFile()) throw Error('个人流程模板不存在或已删除，请刷新列表。');
    const record = read(id);
    if (record.id !== id || record.builtin || record.draft?.workflow?.id !== id) throw Error('个人流程模板信息不一致，无法删除。');

    // Existing tasks freeze their entire workflow tree. Templates resolve children by ID and version when starting a new task.
    const usesTemplate = workflow => workflow?.nodes.some(node => node.type === 'sop' && node.subflow?.workflowId === id);
    for (const owner of list()) {
      if (owner.id === id) continue;
      if (usesTemplate(owner.draft.workflow)) {
        throw Error('「' + owner.draft.workflow.name + '」的草稿仍在引用这个子流程，请先移除引用并保存。');
      }
      const version = owner.versions.find(item => usesTemplate(item.workflow));
      if (version) throw Error('「' + version.workflow.name + '」的已发布版本 v' + version.version + ' 仍在引用这个子流程，无法删除。');
    }
    const schedule = require('./factorySchedules.cjs').findSopSchedule(app, id);
    if (schedule) throw Error('定时任务「' + schedule.name + '」仍在使用这个流程，请先更换任务模板或删除定时任务。');
    fs.unlinkSync(target);
  }
  return {get,list,resolve,snapshot:(id,version)=>require('./factorySubSop.cjs').freezeSubSops(resolve(id,version),resolve),copy,save,publish,remove};
}
module.exports={createFactorySopTemplates,ordered,validate};
