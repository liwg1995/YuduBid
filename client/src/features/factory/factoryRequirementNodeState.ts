import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
export function factoryRequirementNodeState(task:FactoryRequirement,index:number) {
 const node=task.nodes[index],current=task.nodes[task.cursor];
 if(task.status==='completed'||index<task.cursor||node.parallelGroup&&node.parallelGroup===current?.parallelGroup&&task.artifacts.some(item=>item.nodeId===node.id&&!task.invalidatedArtifactIds?.includes(item.id)))return {key:'done',tone:'done',label:'已完成'};
 if(index===task.cursor||node.parallelGroup&&node.parallelGroup===current?.parallelGroup){
  const labels:Record<string,string>={'needs-input':'待补充信息',ready:'待启动',running:'执行中',waiting:'待你复核',failed:'执行失败',interrupted:'执行中断',stopped:'已停止',paused:'已暂停',pausing:'正在暂停',stopping:'正在停止'};
  const tones:Record<string,string>={'needs-input':'input',waiting:'review',running:'running',pausing:'review',stopping:'review',failed:'error',interrupted:'error',paused:'review'};
  return {key:'current',tone:(task.developmentAction==='revise'||task.developmentAction==='blocked')?'error':task.developmentAction?'review':tones[task.status]||'neutral',label:labels[task.status]||task.status};
 }
 return {key:'next',tone:'neutral',label:task.attempts.some(item=>item.nodeId===node.id)||task.artifacts.some(item=>item.nodeId===node.id)?'等待重新执行':'等待前序完成'};
}
