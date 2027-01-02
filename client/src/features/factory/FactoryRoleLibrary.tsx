import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';
import { ArchiveIcon, TargetIcon, ListBulletIcon, GearIcon, ReaderIcon, EyeOpenIcon, CheckIcon, ChevronRightIcon, MagnifyingGlassIcon, PlusIcon, CopyIcon, FileTextIcon, CodeIcon, Component1Icon, Pencil2Icon } from '@radix-ui/react-icons';
import { factoryDisplayName, factorySkillDisplayName } from './factoryDisplayName';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import FactoryRoleAssets from './FactoryRoleAssets';
import type {FactoryRoleAssets as RoleAssets} from '../../shared/types/factoryRoleAssets';
import {useCallback,useEffect,useState,useId,useRef} from 'react';
import type {FactoryRole,FactoryExecutionResource} from '../../shared/types/factoryRequirements';
import FactoryResourceSurface from './FactoryResourceSurface';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
import FactoryExecutionSettings from './FactoryExecutionSettings';

const roleIcons: Record<string, typeof FileTextIcon> = {
 'requirement.md': TargetIcon, 'design.md': Pencil2Icon, 'test-cases.md': ListBulletIcon,
 'implementation.md': CodeIcon, 'review.md': MagnifyingGlassIcon, 'test-report.md': GearIcon, 'delivery.md': ArchiveIcon,
};

function RoleIcon({role}: {role: FactoryRole}) {
 const Icon = role.kind === 'development' ? CodeIcon : roleIcons[role.artifactPath] || FileTextIcon;
 const tone = role.kind === 'development' || role.artifactPath === 'delivery.md' ? 'success'
   : ['review.md', 'test-report.md', 'test-cases.md'].includes(role.artifactPath) ? 'warning' : 'accent';
 return <Icon aria-hidden="true" data-tone={tone}/>;
}

function RoleInstructions({ prompt }: { prompt: string }) {
 const [source, setSource] = useState(false);
 // 按内置模板拆出职责。未采用这一结构的版本直接显示完整指令。
 const parts = prompt.split(/\n+完成本节点约定的工作并交付产物。\s*### 输入\s*/);
 const summary = parts[0].match(/^工作领域：([^。]+)。([\s\S]+)$/);
 const compact = parts.length === 2 && !!summary && parts[1].trim() === '- 任务需求：{{input}}\n- 仓库上下文：{{repository}}';
 return <div className="factory-role-prompt">
   <header><h4><ReaderIcon aria-hidden="true"/>{source ? '角色指令' : '工作职责'}</h4>
     <button type="button" aria-pressed={source} onClick={() => setSource(!source)}>
       {source ? <EyeOpenIcon aria-hidden="true"/> : <CodeIcon aria-hidden="true"/>}
       {source ? '阅读预览' : '查看原文'}
     </button>
   </header>
   {source ? <pre tabIndex={0} aria-label="角色指令原文">{prompt}</pre> :
     <div className="factory-role-instructions" tabIndex={0} aria-label="角色指令">
       {compact ? <>
         <p>{summary[2].split(/([\w-]+\.md\b)/i).map((part, index) =>
           index % 2 ? <code key={index}>{part}</code> : part)}</p>
         <dl className="factory-role-context">
           <div><dt>工作领域</dt><dd>{summary[1]}</dd></div>
           <div><dt>执行时读取</dt><dd><span>任务需求</span><span>仓库上下文</span></dd></div>
         </dl>
       </> : <MarkdownPreview>{prompt}</MarkdownPreview>}
     </div>}
 </div>;
}

function roleGroupKey(role: FactoryRole) {
 return role.builtin ? `builtin:${role.description || '内置角色'}` : 'personal';
}

export default function FactoryRoleLibrary({onDirty}:{onDirty:(dirty:boolean)=>void}){
 const library=useRef<HTMLDivElement>(null);
 const addButton = useRef<HTMLButtonElement>(null);
 const roleName = useRef<HTMLInputElement>(null);
 const draftOrigin = useRef<string | undefined>(undefined);
 const formId=useId(),{showToast}=useToast(),{confirm}=useAppDialog(),api=window.yibiao!.factory;
 const [items,setItems]=useState<FactoryRole[]>([]),[resources,setResources]=useState<FactoryExecutionResource[]>([]),[editing,setEditing]=useState<FactoryRole>();
 const [toolAssets,setToolAssets]=useState<RoleAssets>({skills:[],mcpServers:[]}),[assetsOpen,setAssetsOpen]=useState(false),[defaultDevelopment,setDefaultDevelopment]=useState('');
 const [relatedDirty,setRelatedDirty]=useState(false);
 const [dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[search,setSearch]=useState(''),[manager,setManager]=useState(false);
 const [expandedGroup, setExpandedGroup] = useState<string | null>();
 const [collapsedMatches, setCollapsedMatches] = useState<string[]>([]);
 const creating = Boolean(editing && !editing.id);
 useEffect(() => {
  if (creating) roleName.current?.focus({preventScroll: true});
 }, [creating]);
 const read = useCallback(() => Promise.all([api.rolesList(), api.executionResources(), api.roleAssetsList(), api.executionDefaults()]), [api]);
 const load = useFactoryResourceLoad(read, ([roles, values, tools, defaults]) => {
  setItems(roles);
  setEditing(current => current || roles.find(role => role.builtin) || roles[0]);
  setResources(values);
  setToolAssets(tools);
  setDefaultDevelopment(defaults.developmentResourceId);
 });
 useEffect(()=>{onDirty(dirty||relatedDirty);return()=>onDirty(false);},[dirty,relatedDirty,onDirty]);
 async function leave(){return !dirty||await confirm({title:'角色修改尚未保存',description:'放弃当前输入？已发布标准流程和已有需求不会变化。',confirmLabel:'放弃输入'});}
 function editable(role:FactoryRole):FactoryRole {
  return {...role,resourceId:role.resourceId||role.textModelScope||resources.find(item=>item.legacyRoleId===role.id)?.id};
 }
 async function choose(role?:FactoryRole){
  if(!await leave())return;
  if (!role && !creating) draftOrigin.current = editing?.id;
  setEditing(role?editable(role):{id:'',name:'',description:'',prompt:'',kind:'text',executor:'inherit',artifactPath:'*',revision:0});
  if (role) setExpandedGroup(roleGroupKey(role));
  setDirty(false);
  if(library.current&&getComputedStyle(library.current).gridTemplateColumns.split(' ').length===1){
   requestAnimationFrame(()=>library.current?.querySelector('[data-role-details]')?.scrollIntoView({block:'start'}));
  }
 }
 async function cancel() {
  if (!creating) {
   const saved = items.find(item => item.id === editing?.id);
   if (saved) await choose(saved);
   return;
  }
  if (!await leave()) return;
  const previous = items.find(item => item.id === draftOrigin.current) ?? items.find(item => item.builtin) ?? items[0];
  setEditing(previous ? editable(previous) : undefined);
  setDirty(false);
  draftOrigin.current = undefined;
  addButton.current?.focus();
 }
 function copyRole(role:FactoryRole){
  draftOrigin.current = role.id;
  setEditing({...editable(role),id:'',builtin:false,revision:0,name:(role.name+' · 我的副本').slice(0,80)});
  setDirty(true);
 }
 function update(patch:Partial<FactoryRole>){setEditing(value=>value?{...value,...patch}:value);setDirty(true);}
 function selectResource(id:string){const selected=resources.find(item=>item.id===id);update({runtime:undefined,dockerImage:undefined,dockerImageId:undefined,dockerEndpoint:undefined,resourceId:id||undefined,executor:selected?.executor||'inherit',model:undefined,textModelScope:undefined,textModelSelection:undefined,textModelName:undefined,resourceName:selected?.name,resourceRevision:selected?.revision});}
 async function save(event:React.FormEvent){event.preventDefault();if(!editing)return;setBusy(true);try{const value=await api.rolesSave({...editing,id:editing.id||undefined,expectedRevision:editing.revision});setEditing(value);setExpandedGroup(roleGroupKey(value));setDirty(false);setItems(await api.rolesList());showToast('角色已保存。需要在标准流程中重新应用并发布后，才影响新需求。','success');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 async function remove(){if(!editing?.id||!await confirm({title:'移出个人角色？',description:'已有标准流程和需求中的角色快照仍保留。',confirmLabel:'移出角色'}))return;setBusy(true);try{await api.rolesRemove({id:editing.id,expectedRevision:editing.revision});setEditing(undefined);setDirty(false);setItems(await api.rolesList());}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 const development=editing?.kind==='development';const available=resources.filter(item=>development||item.kind==='model');
 const execution=resources.find(item=>item.id===(editing?.resourceId||defaultDevelopment));
 const cliTools=Boolean(development&&execution?.kind==='cli');
 const cliMcpBlocked=Boolean(cliTools&&(!execution?.mcp?.available));
 const staleTools=Boolean(editing&&((editing.skillIds||[]).some(id=>!toolAssets.skills.some(item=>item.id===id))||(editing.mcpToolRefs||[]).some(ref=>!toolAssets.mcpServers.some(server=>server.id===ref.serverId&&server.tested&&ref.toolNames.every(name=>server.tools.some(tool=>tool.name===name))))));
 function selectTool(serverId:string,name:string,checked:boolean){const refs=structuredClone(editing?.mcpToolRefs||[]);let server=refs.find(item=>item.serverId===serverId);if(!server){server={serverId,toolNames:[]};refs.push(server);}server.toolNames=checked?[...server.toolNames,name]:server.toolNames.filter(item=>item!==name);update({mcpToolRefs:refs.filter(item=>item.toolNames.length)});}
 const writableCli=Boolean(cliTools&&(editing?.mcpToolRefs||[]).some(ref=>ref.toolNames.some(name=>toolAssets.mcpServers.find(server=>server.id===ref.serverId)?.tools.find(tool=>tool.name===name)?.readOnly===false)));
 const invalid=editing&&((editing.resourceId&&!available.some(item=>item.id===editing.resourceId&&item.tested))||(!editing.resourceId&&!['inherit','model'].includes(editing.executor)));
 if (load.loading || load.error) return <FactoryResourceSurface inline open title="角色库">
   <FactoryReadState label="角色库" {...load}/>
 </FactoryResourceSurface>;
 if(manager)return <FactoryExecutionSettings inline backLabel="返回角色库" onDirty={setRelatedDirty} onClose={()=>{
  setManager(false);setRelatedDirty(false);
  void Promise.all([api.executionResources(),api.executionDefaults()]).then(([values,defaults])=>{setResources(values);setDefaultDevelopment(defaults.developmentResourceId);}).catch(error=>showToast(String(error),'error'));
  if(editing?.resourceId)setDirty(true);
 }}/>;
 if(assetsOpen)return <FactoryRoleAssets inline onDirty={setRelatedDirty} onClose={()=>{
  setAssetsOpen(false);setRelatedDirty(false);
  void api.roleAssetsList().then(setToolAssets).catch(error=>showToast(String(error),'error'));
  if(editing?.skillIds?.length||editing?.mcpToolRefs?.length)setDirty(true);
 }}/>;
 const keyword = search.trim().toLocaleLowerCase();
 const groups = new Map<string, { title: string; roles: FactoryRole[] }>();
 for (const role of items) {
  if (![factoryDisplayName(role.name), role.description, factoryDisplayName(role.description)].join(' ').toLocaleLowerCase().includes(keyword)) continue;
  const key = roleGroupKey(role);
  const group = groups.get(key);
  if (group) group.roles.push(role);
  else groups.set(key, { title: role.builtin ? factoryDisplayName(role.description) || '内置角色' : '个人角色', roles: [role] });
 }
 const selectedGroup = editing?.id ? roleGroupKey(editing) : undefined;
 const openGroup = expandedGroup === undefined ? selectedGroup ?? groups.keys().next().value : expandedGroup;
 function toggleGroup(key: string, expanded: boolean) {
  if (keyword) {
   setCollapsedMatches(matches => expanded ? [...matches, key] : matches.filter(match => match !== key));
  } else {
   setExpandedGroup(expanded ? null : key);
  }
 }
 return <FactoryResourceSurface inline inlineClassName="factory-role-surface" open title="角色库"
  actions={editing&&!editing.builtin?<><small className="factory-req-foot-note">{dirty?'有未保存修改':editing.id?'已保存 · v'+editing.revision:'新建个人角色'}</small>
  {(creating || dirty) && <button type="button" disabled={busy} onClick={() => void cancel()}>{creating ? '取消' : '取消修改'}</button>}
  <button type="submit" form={formId} className="factory-primary" disabled={busy||!dirty||Boolean(invalid)||staleTools||(cliMcpBlocked&&Boolean(editing.mcpToolRefs?.length))}>保存角色</button></>:undefined}>
 <div ref={library} className="factory-role-library">
  <aside aria-label="角色列表">
   <div className="factory-role-catalog-title"><h3>流程角色</h3><span className="yb-indicator" data-tone="neutral">{items.length}</span></div>
   <div className="factory-role-list-toolbar">
    <div className="factory-resource-search">
     <MagnifyingGlassIcon aria-hidden="true"/>
     <input aria-label="查找角色" type="search" value={search} onChange={event=>{setSearch(event.target.value);setCollapsedMatches([]);}} placeholder="查找角色或流程"/>
    </div>
    <button ref={addButton} className="factory-role-add" type="button" aria-label="新建个人角色" title="新建个人角色" disabled={busy} onClick={()=>void choose()}>
     <PlusIcon aria-hidden="true"/><span>新建</span>
    </button>
   </div>
   <div className="factory-role-list">
    {[...groups].map(([key, { title, roles }], index) => {
     const expanded = keyword ? !collapsedMatches.includes(key) : openGroup === key;
     const groupId = `${formId}-role-group-${index}`;
     return <section key={key} className="factory-role-group" aria-label={title} data-current={selectedGroup === key}>
      <h4>
       <button type="button" className="factory-role-group-toggle" aria-expanded={expanded} aria-controls={groupId} onClick={()=>toggleGroup(key, expanded)}>
        <ChevronRightIcon aria-hidden="true"/>
        <span>{title}</span>
        <small className="yb-indicator" data-tone={expanded ? 'accent' : 'neutral'} aria-label={`${roles.length} 个角色`}>{roles.length}</small>
       </button>
      </h4>
      <ul id={groupId} hidden={!expanded}>{roles.map(role => {
       const selected = editing?.id === role.id;
       const name = factoryDisplayName(role.name);
       return <li key={role.id}>
        <button type="button" className="factory-role-row" aria-current={selected ? 'true' : undefined} disabled={busy} title={name} onClick={()=>void choose(role)}>
         <span className="factory-role-row-icon" aria-hidden="true"><RoleIcon role={role}/></span>
         <span className="factory-role-row-name">{name}</span>
         {selected && <CheckIcon aria-hidden="true"/>}
        </button>
       </li>;
      })}</ul>
     </section>;
    })}
    {!groups.size && keyword && <p className="factory-role-empty" role="status">没有匹配的角色</p>}
   </div>
  </aside>
 {editing?.builtin?<section className="factory-role-readonly" data-role-details>
  <header>
   <div className="factory-role-identity">
    <span className="factory-role-emblem"><RoleIcon role={editing}/></span>
    <div className="factory-role-title">
     <h3>{factoryDisplayName(editing.name)}</h3>
     <span className="yb-indicator" data-tone={development ? 'success' : 'accent'}>{development?'开发角色':'文本角色'}</span>
     <p>{factoryDisplayName(editing.description)}</p>
    </div>
   </div>
   <button className="factory-primary" type="button" onClick={()=>copyRole(editing)}><CopyIcon aria-hidden="true"/>创建个人副本</button>
  </header>
  <dl className="factory-role-facts">
   <div><dt><FileTextIcon aria-hidden="true"/>交付文件</dt><dd>{editing.artifactPath==='*'?'任意 Markdown 节点':<code>{editing.artifactPath}</code>}</dd></div>
   <div><dt><Component1Icon aria-hidden="true"/>绑定技能</dt><dd data-bound={!!editing.skills?.length}>{editing.skills?.map(skill=>factorySkillDisplayName(skill.name)).join('、') || '未绑定'}</dd></div>
  </dl>
  <RoleInstructions key={editing.id} prompt={editing.prompt}/>
 </section>:editing?<form id={formId} className="factory-role-editor" data-role-details data-creating={creating || undefined} onSubmit={event=>void save(event)}>
 <header><h3><Pencil2Icon aria-hidden="true"/>{editing.id?factoryDisplayName(editing.name):'新建个人角色'}</h3></header>
 <label>角色名称<input ref={roleName} aria-label="角色名称" required maxLength={80} disabled={busy} value={editing.name} onChange={event=>update({name:event.target.value})}/></label><label>用途说明<input aria-label="角色用途" maxLength={1000} disabled={busy} value={editing.description} onChange={event=>update({description:event.target.value})}/></label>
 <label>角色类型<select aria-label="角色类型" disabled={busy} value={editing.kind||'text'} onChange={event=>{const kind=event.target.value as 'text'|'development';update({kind,artifactPath:kind==='development'?'implementation.md':editing.artifactPath==='implementation.md'?'*':editing.artifactPath,runtime:undefined,dockerImage:undefined,dockerImageId:undefined,dockerEndpoint:undefined,resourceId:undefined,executor:'inherit',model:undefined,textModelScope:undefined,textModelSelection:undefined,textModelName:undefined,resourceName:undefined});}}><option value="text">文本角色（需求、设计、评审等）</option><option value="development">开发角色（开发实现）</option></select></label>
 <section className="factory-role-model"><label>执行配置<select aria-label="角色执行配置" disabled={busy} value={invalid&&!editing.resourceId?'legacy':editing.resourceId||''} onChange={event=>selectResource(event.target.value)}><option value="">{development?'使用软件工厂默认开发执行器':'使用软件工厂默认文本模型'}</option>{invalid&&(!editing.resourceId||!available.some(item=>item.id===editing.resourceId))&&<option value={editing.resourceId||'legacy'} disabled>原配置需调整或重新检测</option>}{available.map(item=><option key={item.id} value={item.id} disabled={!item.tested}>{factoryDisplayName(item.name)} · {item.kind==='cli'?'CLI':'文本模型'}{item.tested?'':'（待检测）'}</option>)}</select></label><p className="factory-field-hint">{development?'CLI仅能在开发实现节点运行，启动前会再次检测程序。':'此角色仅使用文本模型，不会启动本地CLI。'}</p>{invalid&&<p role="alert" className="factory-field-hint">请为此角色选择已检测的有效配置。原标准流程和已有任务快照仍保留。</p>}<button type="button" disabled={busy} onClick={()=>setManager(true)}>管理模型与开发执行器</button></section>
 <label>适用产物<input aria-label="角色适用产物" required disabled={busy||development} value={editing.artifactPath} onChange={event=>update({artifactPath:event.target.value})} placeholder="* 或 design.md"/><small>{development?'开发角色固定用于 implementation.md。':'* 表示可用于任意Markdown节点，指令中用 {{artifact}} 引用该节点产物。'}</small></label><label>角色指令<textarea aria-label="角色指令" rows={10} required maxLength={16000} disabled={busy} value={editing.prompt} onChange={event=>update({prompt:event.target.value})}/><small>可使用 {'{{input}}'}、{'{{repository}}'}、{'{{artifact}}'}。发布的标准流程保留角色指令与执行配置快照。</small></label>
 <details className="factory-role-bindings" key={editing.id} open={Boolean(staleTools || cliMcpBlocked && editing.mcpToolRefs?.length)}>
   <summary>技能与工具 <span>{editing.skillIds?.length || 0} 项技能 · {editing.mcpToolRefs?.reduce((total, ref) => total + ref.toolNames.length, 0) || 0} 个工具</span></summary>
   <fieldset className="factory-role-tools"><legend className="sr-only">技能与工具</legend><p className="factory-field-hint">保存角色时会固定所选版本。工具每次写入外部服务前都需要你确认。</p><button type="button" disabled={busy} onClick={()=>setAssetsOpen(true)}>管理技能与MCP</button>
 <strong>技能 · {editing.skillIds?.length||0} / 4</strong>{toolAssets.skills.filter(skill=>skill.enabled!==false).map(skill=>{const checked=Boolean(editing.skillIds?.includes(skill.id));return <label className="factory-role-tool-option" key={skill.id}><input type="checkbox" aria-label={'绑定Skill '+factorySkillDisplayName(skill.name)} checked={checked} disabled={busy||(!checked&&(editing.skillIds?.length||0)>=4)} onChange={event=>update({skillIds:event.target.checked?[...(editing.skillIds||[]),skill.id]:(editing.skillIds||[]).filter(id=>id!==skill.id)})}/><span>{factorySkillDisplayName(skill.name)}<small>目录v{skill.revision}{editing.skills?.find(item=>item.id===skill.id)?' · 已保存快照v'+editing.skills.find(item=>item.id===skill.id)!.revision:''} · {skill.description}</small></span></label>;})}{!toolAssets.skills.length&&<small>暂无技能，可在工具目录新建或导入SKILL.md。</small>}
 <strong>MCP工具与调用权限</strong>{writableCli&&<p role="alert">此开发角色绑定了可写工具，每次调用需在客户端个人复核；断线或停止会撤销待处理请求。</p>}{cliTools&&<p className="factory-field-hint">{cliMcpBlocked?(execution?.mcp?.reason||'请先重新检测执行配置。原生MCP支持本机Codex、Claude、Gemini、Qwen和OpenCode 2，Docker环境支持Codex。'):'已通过原生MCP参数检测。开发时注入角色工具，结束后撤销连接并清理临时配置；远端密钥保留在客户端。'}</p>}{toolAssets.mcpServers.map(server=><details key={server.id} className="factory-role-mcp-picker"><summary>{server.name} · {server.tested?'已检测':'待检测'}</summary>{server.tools.map(tool=>{const refs=editing.mcpToolRefs||[],selected=refs.find(ref=>ref.serverId===server.id),checked=Boolean(selected?.toolNames.includes(tool.name));return <label className="factory-role-tool-option" key={tool.name}><input type="checkbox" aria-label={'绑定MCP '+server.name+' '+tool.name} checked={checked} disabled={busy||(!checked&&(cliMcpBlocked||!server.tested||(!selected&&refs.length>=2)||(selected?.toolNames.length||0)>=12))} onChange={event=>selectTool(server.id,tool.name,event.target.checked)}/><span>{tool.name}{!tool.readOnly?' · 可写，每次需复核':' · 只读'}<small>{tool.description}</small></span></label>;})}{server.tested&&!server.tools.some(tool=>tool.readOnly)&&<p className="factory-field-hint">服务未声明只读工具。文本模型绑定后，每次调用都需个人复核。</p>}</details>)}{!toolAssets.mcpServers.length&&<small>暂无MCP服务。连接只在工具目录配置一次。</small>}{staleTools&&<p role="alert" className="factory-field-hint">部分已选资产已移出目录或工具定义变化，请在目录检测后重新选择。</p>}{(staleTools||(cliMcpBlocked&&Boolean(editing.mcpToolRefs?.length)))&&<button type="button" disabled={busy} onClick={()=>update({mcpToolRefs:[],skillIds:(editing.skillIds||[]).filter(id=>toolAssets.skills.some(skill=>skill.id===id))})}>清除失效MCP绑定</button>}
 </fieldset>
 </details>
 {editing.id&&<div className="factory-repository-actions"><button type="button" disabled={busy} onClick={()=>void remove()}>移出角色</button></div>}</form>:<p className="factory-field-hint">选择角色查看，或新建个人角色。</p>}</div></FactoryResourceSurface>;
}
