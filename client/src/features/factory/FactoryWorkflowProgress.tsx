import FactoryDevelopmentPlan from './FactoryDevelopmentPlan';
import FactoryChatWorkflowActions from './FactoryChatWorkflowActions';
import FactoryWorkflowMeter from './FactoryWorkflowMeter';
import {deliveryLabel} from './factoryTaskState';
import FactoryWorkflowStatusLabel from './FactoryWorkflowStatusLabel';
import FactoryChatWorkflowReview from './FactoryChatWorkflowReview';
import {useEffect,useState} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import FactoryWorkflowRunHistory from './FactoryWorkflowRunHistory';
import {toChineseErrorMessage} from '../../shared/utils/userFacingError';
import {factoryDevelopmentActionLabels,factoryWorkflowProgressUpdated,factoryWorkflowStatus,isFactoryOutputLimit} from './factoryWorkflowStatus';
// The transcript and dock share one short-lived request instead of polling the same task twice.
const progressRequests=new Map<string,Promise<FactoryRequirement>>();
function fetchProgress(id:string){const current=progressRequests.get(id);if(current)return current;const api=window.yibiao!.factory;const request=typeof api.requirementProgress==='function'?api.requirementProgress(id):api.requirementGet(id).then(task=>({...task,progressCompatibility:true}));progressRequests.set(id,request);void request.then(()=>{window.setTimeout(()=>{if(progressRequests.get(id)===request)progressRequests.delete(id);},1000);},()=>{if(progressRequests.get(id)===request)progressRequests.delete(id);});return request;}
export default function FactoryWorkflowProgress({id,onOpen,docked=false,onQuote}:{id:string;onOpen:()=>void;docked?:boolean;onQuote?:(content:string)=>void}){
 const [task,setTask]=useState<FactoryRequirement>(),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  let disposed=false,timer:number,interval=2000,updateCount=0;
  let status: FactoryRequirement['status'] | undefined;
  let developmentAction: FactoryRequirement['developmentAction'];
  const poll=async()=>{
   const startedAtUpdate=updateCount;
   try{
    const next=await fetchProgress(id);
    interval=next.progressCompatibility?10000:2000;
    if (!disposed && startedAtUpdate === updateCount) {
      // Publish transitions once so the dock, transcript and linked task title
      // agree even when the state changed in the background.
      if (next.status !== status || next.developmentAction !== developmentAction) {
        window.dispatchEvent(new CustomEvent(factoryWorkflowProgressUpdated,{detail:next}));
      } else {
        setTask(next);
        setError('');
      }
    }
   }catch(error){
    if(!disposed&&startedAtUpdate===updateCount){
     console.error('[factory-progress-read-failed]',{taskId:id,name:error instanceof Error?error.name:'unknown'});
     setError(toChineseErrorMessage(error,'暂时无法读取任务进度'));
    }
   }finally{if(!disposed)timer=window.setTimeout(poll,interval);}
  };
  function onUpdated(event:Event){
   const next=(event as CustomEvent<FactoryRequirement>).detail;
   if(next.id!==id)return;
   updateCount++;
   status=next.status;
   developmentAction=next.developmentAction;
   setTask(next);
   setError('');
  }
  window.addEventListener(factoryWorkflowProgressUpdated,onUpdated);
  void poll();
  return()=>{disposed=true;window.clearTimeout(timer);window.removeEventListener(factoryWorkflowProgressUpdated,onUpdated);};
 },[id,refresh]);
 function updateTask(next:FactoryRequirement){
  progressRequests.delete(next.id);
  window.dispatchEvent(new CustomEvent(factoryWorkflowProgressUpdated,{detail:next}));
 }
 function retryRead(){progressRequests.delete(id);setRefresh(value=>value+1);}
 const readError=<div className="factory-workflow-read-error" role="alert"><span>{task?'进度刷新失败，当前显示上次读取的状态。':'暂时无法读取当前任务进度。'}{error&&' '+error}</span><button type="button" onClick={retryRead}>重新读取进度</button><button type="button" onClick={onOpen}>查看当前任务</button></div>;
 if(!task)return error?readError:<p role="status">正在读取流程进度…</p>;
 const node=task.nodes[task.cursor];
 const attempt=task.attempts.at(-1),lastRun=task.workspace?.runs.find(item=>item.id===attempt?.runId);
 const decisionLabel=task.developmentBaseline?'构建核验待继续':isFactoryOutputLimit(lastRun?.question?.recovery)?'输出受限':lastRun?.question?.recovery?.failureKind==='stalled'?'执行受阻':'待你判定';
 const hasDevelopment=Boolean(task.developmentPlan&&!task.pendingDecision&&node?.id==='implement'&&(task.status==='running'||['ready','review'].includes(task.developmentPlan.status)));
 const plan=task.developmentPlan;
 const canSelectNextBatch=task.developmentAction==='select'&&plan?.batches.at(-1)?.status==='completed';
 const developmentLabel=task.developmentAction?factoryDevelopmentActionLabels[task.developmentAction]:undefined;
 if(docked)return <section className="factory-workflow-docked" aria-label="当前流程操作">{error&&readError}<span className="factory-workflow-dock-stage" title={task.title}>
  <FactoryWorkflowStatusLabel status={task.status} repository={task.repository} developmentAction={task.developmentAction} decisionLabel={task.pendingDecision?decisionLabel:undefined}/>
  {' · '}{node?.name||'流程结束'}
 </span><FactoryWorkflowMeter task={task}/>{hasDevelopment?<FactoryDevelopmentPlan key={task.id+':'+task.developmentPlan!.revision} entry="dock" task={task} onUpdated={updateTask}/>:['ready','failed','interrupted','stopped','paused'].includes(task.status)?<button type="button" onClick={()=>{if(task.developmentPlan&&!task.pendingDecision){const trigger=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-development-open]')).find(item=>item.dataset.developmentOpen===task.id);if(trigger){trigger.click();return;}}const card=Array.from(document.querySelectorAll<HTMLElement>('[data-workflow-action]')).find(item=>item.dataset.workflowAction===task.id);card?.scrollIntoView({block:'end',behavior:'smooth'});}}>{task.pendingDecision?(task.developmentBaseline?'查看构建核验':'查看处理建议'):developmentLabel?'查看开发计划':'处理当前任务'}</button>:<FactoryChatWorkflowReview task={task} onUpdated={setTask} onOpen={onOpen}/>}</section>;
 return <section className="factory-workflow-live" aria-label="流程实时进展"><header><strong data-active={task.status==='running'}>{task.status==='completed'?deliveryLabel(task.repository):task.pendingDecision?decisionLabel:developmentLabel||factoryWorkflowStatus[task.status]||task.status} · {node?.name||'流程结束'}</strong><button onClick={onOpen}>查看流程详情</button></header>{error&&readError}<FactoryWorkflowRunHistory task={task} onQuote={onQuote}/>{hasDevelopment&&plan&&(plan.status==='review'||canSelectNextBatch||task.developmentAction==='revise'||task.developmentAction==='blocked')&&<FactoryDevelopmentPlan key={task.id+':'+plan.revision} entry="chat" task={task} onUpdated={updateTask}/>}<FactoryChatWorkflowActions task={task} onUpdated={updateTask} onOpen={onOpen}/></section>;
}
