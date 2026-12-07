import FactoryWorkflowQuestion from './FactoryWorkflowQuestion';
import {useState} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
import {factoryExecutionFailureSummary} from './factoryWorkflowStatus';
import FactoryChatWorkflowReview from './FactoryChatWorkflowReview';

export default function FactoryChatWorkflowActions({task,onUpdated,onOpen}:{task:FactoryRequirement;onUpdated:(task:FactoryRequirement)=>void;onOpen:()=>void}) {
 const [target,setTarget]=useState(''),[busy,setBusy]=useState(false);
 const {showToast}=useToast(),{confirm}=useAppDialog();
 const recoverable=['ready','failed','interrupted','stopped','paused'].includes(task.status),node=task.nodes[task.cursor];
 if(!recoverable&&task.status!=='waiting')return null;
 const last=task.attempts.at(-1),run=task.workspace?.runs.find(item=>item.id===last?.runId);
 if(recoverable&&task.pendingDecision&&run?.status==='waiting'&&run.question)return <FactoryWorkflowQuestion key={run.question.id} task={task} run={run} onUpdated={onUpdated}/>;
 if(task.developmentPlan&&!task.pendingDecision&&node?.id==='implement'&&(task.status==='running'||['ready','review'].includes(task.developmentPlan.status)))return null;
 const recoveryRunId=task.reportRecoveryRunId,plan=task.developmentPlan;
 const canRecoverReport=Boolean(recoveryRunId&&plan&&!target);
 const label=task.status==='ready'?'启动流程':task.status==='paused'?'继续流程':'重试当前阶段';
 async function start(){
  if(busy)return;
  if(canRecoverReport&&recoveryRunId&&plan){
   setBusy(true);
   try{
    onUpdated(await window.yibiao!.factory.requirementDevelopmentUpdate({id:task.id,expectedRevision:plan.revision,expectedRunId:recoveryRunId,action:'recover-report'}));
    showToast('本批产物已核对，可以预览并确认。','success');
   }catch(error){showToast(String(error),'error');}finally{setBusy(false);}
   return;
  }
  const stage=task.nodes.find(item=>item.id===target)||node;
  if((target||task.status==='ready')&&!await confirm({title:label+'？',description:'将从“'+(stage?.name||'起始阶段')+'”继续执行，保留历史记录；重新执行的阶段会更新产物，在复核关卡暂停。',confirmLabel:'确认执行'}))return;
  setBusy(true);
  try{await window.yibiao!.factory.requirementStart({id:task.id,target:target||undefined});onUpdated(await window.yibiao!.factory.requirementGet(task.id));showToast('已提交执行，可在对话中查看进展。','success');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}
 }
 return <section className="factory-chat-task-action" data-workflow-action={task.id} aria-label="待你处理的流程"><strong>{task.status==='waiting'?'待你复核':task.status==='failed'?'阶段未完成':'待你处理'} · {node?.name||task.title}</strong><p>{task.status==='waiting'?'请核对已生成的阶段文档是否符合需求和验收条件。点击“在对话中复核”查看具体文档、填写意见；通过进入下一阶段，退回则修改当前产物。':canRecoverReport?'执行器已结束。可核对本轮保存的报告，核对通过后进入本批成果复核。':(task.error&&factoryExecutionFailureSummary(task.error))||({'ready':'执行方案已创建，确认后启动。','paused':'流程已暂停，可继续当前阶段。','stopped':'流程已停止，可选择阶段重新执行。','interrupted':'上次执行中断，可从当前阶段恢复。'} as Record<string,string>)[task.status]||'本阶段未完成，请检查上方执行记录后重试。'}</p><div className="factory-actions">{recoverable&&!task.parentRequirementId&&<>{task.status!=='ready'&&<select aria-label="对话任务重试起点" value={target} disabled={busy} onChange={event=>setTarget(event.target.value)}><option value="">当前阶段</option>{task.nodes.slice(0,task.cursor+1).filter(item=>item.type!=='approval').map(item=><option key={item.id} value={item.id}>从{item.name}重新执行</option>)}</select>}<button type="button" className="factory-primary" disabled={busy} onClick={()=>void start()}>{busy?'正在提交…':canRecoverReport?'核对本批产物':label}</button></>}{task.status==='waiting'&&<FactoryChatWorkflowReview task={task} onUpdated={onUpdated} onOpen={onOpen}/>}<button type="button" onClick={onOpen}>查看完整记录</button></div>{task.parentRequirementId&&recoverable&&<p>此任务由父流程调度，请在父流程中恢复执行。</p>}</section>;
}
