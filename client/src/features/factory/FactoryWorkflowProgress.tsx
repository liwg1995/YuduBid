import FactoryWorkflowMeter from './FactoryWorkflowMeter';
import {useEffect,useState} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import FactoryExecutionActivity from './FactoryExecutionActivity';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import {factoryWorkflowStatus} from './factoryWorkflowStatus';
export default function FactoryWorkflowProgress({id,onOpen}:{id:string;onOpen:()=>void}){
 const [task,setTask]=useState<FactoryRequirement>(),[error,setError]=useState('');
 useEffect(()=>{let disposed=false,timer:number;const poll=async()=>{try{const next=await window.yibiao!.factory.requirementGet(id);if(!disposed){const box=document.querySelector<HTMLElement>('.factory-chat-messages'),follow=box&&box.scrollHeight-box.scrollTop-box.clientHeight<100;setTask(next);setError('');if(follow)requestAnimationFrame(()=>{if(!disposed&&box.isConnected)box.scrollTop=box.scrollHeight;});}}catch(error){if(!disposed)setError(String(error));}finally{if(!disposed)timer=window.setTimeout(poll,1200);}};void poll();return()=>{disposed=true;window.clearTimeout(timer);};},[id]);
 if(!task)return <p role="status">{error||'正在读取流程进度…'}</p>;
 const attempt=task.attempts.at(-1),run=task.workspace?.runs.find(run=>run.id===attempt?.runId),node=task.nodes[task.cursor],artifact=task.artifacts.at(-1);
 return <section className="factory-workflow-live" aria-label="流程实时进展"><header><strong data-active={task.status==='running'}>{factoryWorkflowStatus[task.status]||task.status} · {node?.name||'流程结束'}</strong><button onClick={onOpen}>{task.status==='waiting'?'核对并复核':'查看流程详情'}</button></header>{error&&<p role="alert">{error}</p>}{run?.result&&<div className="factory-workflow-run-output"><MarkdownRenderer allowRawHtml={false}>{run.result}</MarkdownRenderer></div>}{run&&<FactoryExecutionActivity run={run} projectId={attempt?.projectId||task.workspace?.id} runs={task.workspace?.runs}/>} {artifact&&<details open className="factory-workflow-output" key={artifact.id}><summary>阶段产物 · {artifact.path}</summary><MarkdownRenderer allowRawHtml={false}>{artifact.content}</MarkdownRenderer></details>}{task.status==='waiting'&&<p>此阶段已完成，等待你复核后继续。</p>}{task.error&&<p role="alert">{task.error}</p>}<FactoryWorkflowMeter task={task}/></section>;
}
