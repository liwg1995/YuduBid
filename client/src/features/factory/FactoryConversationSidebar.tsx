import {useEffect,useState} from 'react';
import {PlusIcon,TrashIcon,ChevronRightIcon,ChevronDownIcon,DotsHorizontalIcon,ArrowRightIcon} from '@radix-ui/react-icons';
import type {FactoryConversationSummary,FactoryChatProject} from '../../shared/types/factoryConversations';
import {factoryDevelopmentActionLabels} from './factoryWorkflowStatus';

function ProjectFolderIcon(){return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M1.5 5V3.8a1 1 0 0 1 1-1h3.4l1.6 1.7h6a1 1 0 0 1 1 1v1M1.5 6.2h13L13 12.7a1 1 0 0 1-1 .8H2.5a1 1 0 0 1-1-1V6.2Z"/></svg>;}
type Props={items:FactoryConversationSummary[];projects:FactoryChatProject[];id?:string;busy:boolean;onCreate:(projectId?:string)=>void;onSelect:(id:string)=>void;onRemove:(item:FactoryConversationSummary)=>void;onProjectCreate:()=>void;onProjectEdit:(project:FactoryChatProject)=>void;onMove:(item:FactoryConversationSummary)=>void};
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
export default function FactoryConversationSidebar({items,projects,id,busy,onCreate,onSelect,onRemove,onProjectCreate,onProjectEdit,onMove}:Props){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[collapsed,setCollapsed]=useState<Record<string,boolean>>({});
 const selectedGroup=items.find(item=>item.id===id)?.chatProjectId;
 useEffect(()=>{if(selectedGroup)setCollapsed(value=>({...value,[selectedGroup]:false}));},[id,selectedGroup]);
 const search=query.trim().toLocaleLowerCase();
 const matches=(item:FactoryConversationSummary,project?:FactoryChatProject)=>(item.title.toLocaleLowerCase().includes(search)||Boolean(project?.name.toLocaleLowerCase().includes(search)))&&(filter==='all'||filter==='running'&&(item.status==='running'||Boolean(item.linkedTasks?.running))||filter==='attention'&&(Boolean(item.queuedCount)||Boolean(item.linkedTasks?.waiting)||Boolean(item.linkedTasks?.decisions)||Boolean(item.linkedTasks?.attention)||Boolean(item.linkedTasks?.blocked)||Boolean(item.linkedTasks?.selection)||Boolean(item.linkedTasks?.batchReview)||Boolean(item.linkedTasks?.batchRevision)||['failed','interrupted','stopped','waiting'].includes(item.status)));
 function row(item:FactoryConversationSummary){const {state,label}=conversationStatus(item);return <div className="factory-chat-list-row" key={item.id} data-selected={id===item.id}><button className="factory-chat-select" aria-current={id===item.id?'true':undefined} disabled={busy} onClick={()=>onSelect(item.id)}><strong title={item.title}>{item.title}</strong><small className="factory-sidebar-status" data-state={state}><i aria-hidden="true"/><span>{label}</span></small></button><button className="factory-chat-move" type="button" aria-label={'移动对话 '+item.title} title="移动到项目或独立对话" disabled={busy||item.status==='running'} onClick={()=>onMove(item)}><ArrowRightIcon/></button><button className="factory-chat-delete" type="button" aria-label={'删除对话 '+item.title} title="删除对话" disabled={busy||item.status==='running'} onClick={()=>onRemove(item)}><TrashIcon/></button></div>;}
 const standalone=items.filter(item=>!item.chatProjectId&&matches(item));
 const groups=projects.map(project=>({project,children:items.filter(item=>item.chatProjectId===project.id&&matches(item,project))})).filter(({project,children})=>!search&&filter==='all'||children.length>0||Boolean(search)&&project.name.toLocaleLowerCase().includes(search)&&filter==='all');
 return <aside className="factory-chat-sidebar"><button disabled={busy} onClick={()=>onCreate()}><PlusIcon/>新建对话</button><button className="factory-chat-new-project" disabled={busy} onClick={onProjectCreate}><ProjectFolderIcon/>新建项目</button><div className="factory-conversation-filters"><input type="search" aria-label="搜索对话" placeholder="搜索项目或对话" value={query} onChange={event=>setQuery(event.target.value)}/><select aria-label="筛选对话状态" value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">全部对话</option><option value="running">正在执行</option><option value="attention">需要处理</option></select></div><nav aria-label="开发对话">{groups.map(({project,children})=>{const expanded=Boolean(search)||!collapsed[project.id];return <section className="factory-chat-project-group" key={project.id} aria-label={'项目 '+project.name}><div className="factory-chat-project-heading"><button className="factory-chat-project-toggle" aria-expanded={expanded} onClick={()=>setCollapsed(value=>({...value,[project.id]:!collapsed[project.id]}))}>{expanded?<ChevronDownIcon/>:<ChevronRightIcon/>}<ProjectFolderIcon/><span title={project.name}>{project.name}</span><small>{project.conversationCount}</small></button><button aria-label={'在项目 '+project.name+' 中新建对话'} title="项目内新建对话" disabled={busy} onClick={()=>onCreate(project.id)}><PlusIcon/></button><button aria-label={'管理项目 '+project.name} title="项目设置" disabled={busy} onClick={()=>onProjectEdit(project)}><DotsHorizontalIcon/></button></div>{expanded&&<div className="factory-chat-project-children">{children.map(row)}{!children.length&&<button className="factory-chat-project-empty" disabled={busy} onClick={()=>onCreate(project.id)}>添加第一条对话</button>}</div>}</section>;})}{(standalone.length>0||!groups.length)&&<section className="factory-chat-standalone" aria-label="独立对话"><div className="factory-chat-section-label">独立对话</div>{standalone.map(row)}</section>}{!groups.length&&!standalone.length&&<div className="factory-conversation-empty"><p>{search||filter!=='all'?'没有匹配的项目或对话。':'暂无对话，从新需求开始。'}</p>{items.length>0&&<button type="button" onClick={()=>{setQuery('');setFilter('all');}}>清除筛选</button>}</div>}</nav></aside>;
}
