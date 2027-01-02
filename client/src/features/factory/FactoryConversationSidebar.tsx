import {useEffect,useMemo,useRef,useState} from 'react';
import {PlusIcon,TrashIcon,ChevronRightIcon,ChevronDownIcon,DotsHorizontalIcon,ArrowRightIcon} from '@radix-ui/react-icons';
import type {FactoryConversationSummary,FactoryChatProject} from '../../shared/types/factoryConversations';
import {factoryDevelopmentActionLabels} from './factoryWorkflowStatus';

function ProjectFolderIcon(){return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M1.5 5V3.8a1 1 0 0 1 1-1h3.4l1.6 1.7h6a1 1 0 0 1 1 1v1M1.5 6.2h13L13 12.7a1 1 0 0 1-1 .8H2.5a1 1 0 0 1-1-1V6.2Z"/></svg>;}
type Props={createdProject?:{id:string;entered:boolean};items:FactoryConversationSummary[];projects:FactoryChatProject[];id?:string;busy:boolean;onCreate:(projectId?:string)=>void;onSelect:(id:string)=>void;onRemove:(item:FactoryConversationSummary)=>void;onProjectCreate:()=>void;onProjectEdit:(project:FactoryChatProject)=>void;onMove:(item:FactoryConversationSummary)=>void};
function conversationStatus(item:FactoryConversationSummary){
 const linked=item.linkedTasks;
 if(item.status==='running')return {state:'running',label:'正在处理'+(item.queuedCount?' · 待发 '+item.queuedCount+' 条':'')};
 if(item.status==='waiting')return {state:'input',label:'待你补充'};
 if(item.queuedCount)return {state:'paused',label:'待继续 · '+item.queuedCount+' 条消息'};
 if(linked?.decisions)return {state:'review',label:linked.decisions+' 项待你判定'};
 if(linked?.waiting)return {state:'review',label:linked.waiting+' 项待复核'};
 if(linked?.batchReview)return {state:'review',label:linked.batchReview+' 项开发成果待确认'};
 if(linked?.running)return {state:'running',label:linked.running+' 项流程执行中'};
 if(linked?.batchRevision)return {state:'review',label:linked.batchRevision===1?factoryDevelopmentActionLabels.revise:linked.batchRevision+' 批待修复'};
 if(linked?.blocked)return {state:'error',label:linked.blocked===1?factoryDevelopmentActionLabels.blocked:linked.blocked+' 项流程的模块受阻'};
 if(linked?.attention)return {state:'error',label:linked.attention+' 项流程需处理'};
 if(item.status==='failed'||item.status==='interrupted')return {state:'error',label:'上次回复未完成'};
 if(linked?.selection)return {state:'selection',label:linked.selection===1?factoryDevelopmentActionLabels.select:linked.selection+' 项流程待选模块'};
 if(item.status==='stopped')return {state:'paused',label:'本轮已停止'};
 if(item.status==='completed')return {state:'done',label:'本轮已完成'};
 return {state:'idle',label:new Date(item.updatedAt).toLocaleDateString('zh-CN')};
}
export default function FactoryConversationSidebar({items,projects,createdProject,id,busy,onCreate,onSelect,onRemove,onProjectCreate,onProjectEdit,onMove}:Props){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[collapsed,setCollapsed]=useState<Record<string,boolean>>({});
 const [collapsedMatches, setCollapsedMatches] = useState<Record<string, boolean>>({});
 const [showThreads,setShowThreads] = useState(false);
 useEffect(()=>setShowThreads(false),[id]);
 const threads = useRef<HTMLElement>(null);
 useEffect(() => {
   if (!createdProject) return;
   setQuery('');
   setFilter('all');
   setCollapsedMatches({});
   setShowThreads(!createdProject.entered);
   setCollapsed(value => ({ ...value, [createdProject.id]: false }));
   threads.current?.scrollTo({ top: 0, left: 0 });
 }, [createdProject]);
 const selectedGroup = items.find(item=>item.id===id)?.chatProjectId;
 useEffect(()=>{
   if (selectedGroup) setCollapsed(value=>({...value,[selectedGroup]:false}));
 }, [id, selectedGroup]);

 const search = query.trim().toLocaleLowerCase();
 const {groups, standalone} = useMemo(() => {
   const grouped = new Map(projects.map(project=>[project.id, {project, children:[] as FactoryConversationSummary[]}]));
   const standalone: FactoryConversationSummary[] = [];
   for (const item of items) {
     const group = item.chatProjectId ? grouped.get(item.chatProjectId) : undefined;
     if (search && !item.title.toLocaleLowerCase().includes(search) && !group?.project.name.toLocaleLowerCase().includes(search)) continue;
     if (filter === 'running' && item.status !== 'running' && !item.linkedTasks?.running) continue;
     if (filter === 'attention') {
       const linked = item.linkedTasks;
       if (!item.queuedCount && !linked?.waiting && !linked?.decisions && !linked?.attention && !linked?.blocked
         && !linked?.selection && !linked?.batchReview && !linked?.batchRevision
         && !['failed','interrupted','stopped','waiting'].includes(item.status)) continue;
     }
     (group?.children ?? standalone).push(item);
   }
   const groups = [...grouped.values()].filter(({project,children}) =>
     children.length || (filter === 'all' && project.name.toLocaleLowerCase().includes(search)));
   return {groups, standalone};
 }, [items, projects, search, filter]);

 function row(item:FactoryConversationSummary){const {state,label}=conversationStatus(item);return <div className="factory-chat-list-row" key={item.id} data-selected={id===item.id}><button className="factory-chat-select" aria-current={id===item.id?'true':undefined} disabled={busy} onClick={()=>{setShowThreads(false);onSelect(item.id);}}><strong title={item.title}>{item.title}</strong><small className="factory-sidebar-status" data-state={state}><i aria-hidden="true"/><span>{label}</span></small></button><button className="factory-chat-move" type="button" aria-label={'移动对话 '+item.title} title="移动到项目或独立对话" disabled={busy||item.status==='running'} onClick={()=>onMove(item)}><ArrowRightIcon/></button><button className="factory-chat-delete" type="button" aria-label={'删除对话 '+item.title} title="删除对话" disabled={busy||item.status==='running'} onClick={()=>onRemove(item)}><TrashIcon/></button></div>;}
 const filtered = Boolean(search) || filter!=='all';
 const folders = filtered ? collapsedMatches : collapsed;
 const updateFolders = filtered ? setCollapsedMatches : setCollapsed;
 return <aside className="factory-chat-sidebar" data-show-threads={showThreads}>
   <button disabled={busy} onClick={()=>onCreate()}><PlusIcon/>新建对话</button>
   <button className="factory-chat-new-project" disabled={busy} onClick={onProjectCreate}><ProjectFolderIcon/>新建项目</button>
   <button className="factory-chat-threads-toggle" aria-expanded={showThreads} aria-controls="factory-chat-threads" onClick={()=>setShowThreads(value=>!value)}>
     {showThreads?'收起':'切换对话'}{showThreads?<ChevronDownIcon/>:<ChevronRightIcon/>}
   </button>
   <div className="factory-conversation-filters">
     <input type="search" aria-label="搜索对话" placeholder="搜索项目或对话" value={query} onChange={event=>{setQuery(event.target.value);setCollapsedMatches({});}}/>
     <select aria-label="筛选对话状态" value={filter} onChange={event=>{setFilter(event.target.value);setCollapsedMatches({});}}>
       <option value="all">全部对话</option><option value="running">正在执行</option><option value="attention">需要处理</option>
     </select>
   </div>
   <nav ref={threads} id="factory-chat-threads" aria-label="开发对话">
     {groups.map(({project,children})=>{
       const expanded=!folders[project.id];
       return <section className="factory-chat-project-group" key={project.id} aria-label={'项目 '+project.name}>
         <div className="factory-chat-project-heading">
           <button className="factory-chat-project-toggle" aria-expanded={expanded} onClick={()=>updateFolders(value=>({...value,[project.id]:!value[project.id]}))}>
             {expanded?<ChevronDownIcon/>:<ChevronRightIcon/>}<ProjectFolderIcon/>
             <span title={project.name}>{project.name}</span><small className="yb-figure">{children.length}</small>
           </button>
           <button aria-label={'在项目 '+project.name+' 中新建对话'} title="项目内新建对话" disabled={busy} onClick={()=>onCreate(project.id)}><PlusIcon/></button>
           <button aria-label={'管理项目 '+project.name} title="项目设置" disabled={busy} onClick={()=>onProjectEdit(project)}><DotsHorizontalIcon/></button>
         </div>
         {expanded&&<div className="factory-chat-project-children">
           {children.map(row)}
           {!children.length&&<button className="factory-chat-project-empty" disabled={busy} onClick={()=>onCreate(project.id)}>添加第一条对话</button>}
         </div>}
       </section>;
     })}
     {standalone.length>0&&<section className="factory-chat-standalone" aria-label="独立对话">
       <div className="factory-chat-section-label">独立对话</div>
       {standalone.map(row)}
     </section>}
     {!groups.length&&!standalone.length&&<div className="factory-conversation-empty">
       <p>{filtered?'没有匹配的项目或对话。':'开始对话后，记录会显示在这里。'}</p>
       {filtered&&<button type="button" onClick={()=>{setQuery('');setFilter('all');}}>清除筛选</button>}
     </div>}
   </nav>
 </aside>;
}
