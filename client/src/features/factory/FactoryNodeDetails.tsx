import {useCollectionPage} from '../../shared/ui/CollectionPagination';
import './factoryNodeDetails.css';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import {factoryRequirementNodeState} from './factoryRequirementNodeState';
import FactoryRunHistory from './FactoryRunHistory';
export default function FactoryNodeDetails({task,nodeId,busy,canRetry,onRetry,onArtifact,onChild}:{task:FactoryRequirement;nodeId:string;busy:boolean;canRetry:boolean;onRetry:()=>void;onArtifact:(id:string)=>void;onChild:(id:string)=>void}) {
 const index=task.nodes.findIndex(item=>item.id===nodeId),node=task.nodes[index];
 const attempts=task.attempts.filter(item=>item.nodeId===nodeId);
 const versions=new Map<string,number>();
 const artifacts=task.artifacts.map(item=>{
   const version=(versions.get(item.path)||0)+1;
   versions.set(item.path,version);
   return {item,version};
 }).filter(({item})=>item.nodeId===nodeId).reverse();
 const reviews=(task.reviews||[]).filter(item=>item.nodeId===nodeId).reverse();
 const options={resetKey:task.id+':'+nodeId,compact:true,scrollListIntoView:true};
 const outputs=useCollectionPage(artifacts,{...options,label:'阶段产物'});
 const decisions=useCollectionPage(reviews,{...options,label:'复核记录'});
 if(!node)return null;
 const state=factoryRequirementNodeState(task,index);
 const types:Record<string,string>={approval:'个人复核',agent:'自动处理',script:'脚本检查',sop:'子流程',preview:'应用预览'};
 return <section className="factory-node-details" aria-label="节点详情"><header><div><small>第 {index+1} 阶段 · {types[node.type]||'处理节点'}{node.parallelGroup?' · 并行阶段':''}</small><h3>{node.name}</h3></div><span className="factory-req-status" data-status={state.key==='current'?task.status:state.key==='done'?'completed':'ready'}>{state.label}</span></header>
 <p>{node.roleName?'执行角色：'+node.roleName+(node.roleExecutor?' · '+(node.roleExecutor==='inherit'?'沿用默认配置':node.roleExecutor==='model'?'文本模型':node.roleExecutor):'')+(node.roleModel?' · '+node.roleModel:''):'本节点依据已保存的标准流程执行。'}</p>{node.rejectTo&&<p>复核退回至：{task.nodes.find(item=>item.id===node.rejectTo)?.name}</p>}
 {canRetry&&index<=task.cursor&&node.type!=='approval'&&<button disabled={busy} onClick={onRetry}>从此阶段重新执行</button>}
 <h4>阶段产物 · {artifacts.length}</h4>
 {artifacts.length?<div className="factory-node-records">
   {outputs.items.map(({item,version})=>{
     const status=task.invalidatedArtifactIds?.includes(item.id)?'历史产物 · 待重新生成'
       :versions.get(item.path)===version?'本阶段最新产物':'历史版本';
     return <button type="button" className="factory-node-artifact" key={item.id} onClick={()=>onArtifact(item.id)}>
       <span>{item.path}</span><small>v{version} · {status} · {new Date(item.at).toLocaleString('zh-CN')}</small>
     </button>;
   })}
 </div>:<p className="factory-field-hint">{node.type==='approval'?'此节点记录复核意见，不生成阶段文档。':'此节点尚未保存产物，可先查看下方执行记录。'}</p>}
 {outputs.pagination}
 <h4>节点执行 · {attempts.length}</h4>
 {!!attempts.length && <FactoryRunHistory key={task.id + ':' + nodeId} task={task} nodeId={nodeId} onChild={onChild}/>}
 {!attempts.length&&<p className="factory-field-hint">{node.type==='approval'?'复核结果记录在下方。':'尚未执行到此节点。'}</p>}
 {node.type==='approval'&&<>
   <h4>复核记录 · {reviews.length}</h4>
   {reviews.length?<div className="factory-node-records">
     {decisions.items.map(item=><div className="factory-node-review" key={item.id}>
       <strong>{item.decision==='approve'?'复核通过':'退回修改'}</strong>
       <small>{new Date(item.at).toLocaleString('zh-CN')}</small>
       <p>{item.note||'未填写补充意见'}</p>
     </div>)}
   </div>:<p className="factory-field-hint">{state.key==='current'&&task.status==='waiting'?'等待你在“进行复核”中处理。':'尚无可追溯的复核记录。'}</p>}
   {decisions.pagination}
 </>}
 </section>;
}
