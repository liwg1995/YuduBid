import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
const status:Record<string,string>={ready:'待启动',running:'执行中',waiting:'待我复核',completed:'已完成',failed:'失败',stopped:'已停止',interrupted:'已中断'};
export default function FactorySubSopRuns({task,onOpen}:{task:FactoryRequirement;onOpen:(id:string)=>void}){
  if(!task.children?.length)return null;
  return <section className="factory-sub-sop-runs" aria-label="子流程进度"><header><strong>子流程</strong><small>完成子流程后，父流程自动继续</small></header>{task.children.map(child=><div key={child.id}><span><strong>{child.title}</strong><small>{child.workflowName} · v{child.version} · {status[child.status]||child.status}{child.stage?' · '+child.stage:''}</small>{child.error&&<small>{child.error}</small>}</span><button onClick={()=>onOpen(child.id)}>{child.status==='waiting'?'进入子流程复核':'查看子流程'}</button></div>)}</section>;
}
