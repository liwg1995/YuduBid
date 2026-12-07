import {useState} from 'react';
import type {FactoryConversation,FactoryTaskPlanItem} from '../../shared/types/factoryConversations';
import {useToast} from '../../shared/ui/ToastProvider';

const statusLabels={pending:'待处理',in_progress:'进行中',completed:'已完成',blocked:'受阻'};
export default function FactoryConversationPlan({session,onChanged}:{session:FactoryConversation;onChanged:(value:FactoryConversation)=>void}){
 const task=session.executionTask,plan=task?.plan;
 const [editing,setEditing]=useState(false),[items,setItems]=useState<{id?:string;kind:FactoryTaskPlanItem['kind'];title:string}[]>([]),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
 const {showToast}=useToast();if(!task||!plan)return null;
 const impact=task.artifactImpact||[],remaining=plan.items.filter(item=>item.status!=='completed').length;
 const editable=session.status!=='running'&&task.status!=='completed';
 async function save(){setBusy(true);try{const next=await window.yibiao!.factory.conversationPlanSave({id:session.id,taskId:task!.id,expectedRevision:revision,items});onChanged(next);setEditing(false);}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 return <details className="factory-task-plan"><summary>任务清单 <small>{remaining?`${remaining} 项待处理`:'已完成'}{impact.some(item=>item.status!=='current')?' · 有文档待更新':''}</small></summary><div className="factory-task-plan-body"><p className="factory-task-original">{task.request}</p>
  {editing?<form onSubmit={event=>{event.preventDefault();void save();}}><div className="factory-task-edit-list">{items.map((item,index)=><div key={item.id||'new-'+index}><input aria-label={'任务事项'+(index+1)} value={item.title} maxLength={120} disabled={busy} onChange={event=>setItems(current=>current.map((value,i)=>i===index?{...value,title:event.target.value}:value))}/>{['work','custom'].includes(item.kind)&&<button type="button" disabled={busy||items.length===1} onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>移除</button>}</div>)}</div><footer><button type="button" disabled={busy||items.length>=16} onClick={()=>setItems(current=>[...current,{kind:'custom',title:''}])}>添加事项</button><button type="button" disabled={busy} onClick={()=>setEditing(false)}>取消</button><button type="submit" disabled={busy||items.some(item=>!item.title.trim())}>保存清单</button></footer></form>:<><ol>{plan.items.map(item=><li key={item.id} data-status={item.status}><div><span>{statusLabels[item.status]}</span><strong>{item.title}</strong></div>{item.reason&&<small>{item.reason}</small>}{item.evidence.length>0&&<small>{item.evidence.map(evidence=>evidence.file||evidence.command).filter(Boolean).join('、')}</small>}</li>)}</ol>{editable&&<button type="button" onClick={()=>{setItems(plan.items.map(({id,kind,title})=>({id,kind,title})));setRevision(plan.revision);setEditing(true);}}>编辑清单</button>}</>}
  {impact.length>0&&<section className="factory-artifact-impact"><h3>文档更新范围</h3><ul>{impact.map(item=><li key={item.file}><div><strong>{item.file}</strong><span>{item.status==='current'?'依据未变化':item.status==='stale'?'需要更新':'待核对'}</span></div><small>{item.changed.length?item.changed.join('、'):'已登记依据：'+item.dependencies.join('、')}</small></li>)}</ul><small>依据未变化可供执行器复用；不代表已完成人工验收。</small></section>}
 </div></details>;
}
