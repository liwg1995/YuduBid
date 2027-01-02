import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import {useEffect,useState} from 'react';
import FactoryMessageActions from './FactoryMessageActions';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import type {FactoryCommandRun} from '../../shared/types/factoryProjects';
import FactoryExecutionActivity from './FactoryExecutionActivity';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import {factoryDevelopmentModuleStatus} from './factoryDevelopmentProgress';
import {factoryExecutionFailureSummary,factoryExecutionFailureLabel,isFactoryOutputLimit} from './factoryWorkflowStatus';
export function workflowRunDuration(start?:string,end?:string){const ms=Date.parse(end||'')-Date.parse(start||'');if(!Number.isFinite(ms)||ms<0)return '用时未记录';const seconds=Math.floor(ms/1000),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);return '用时 '+(hours?hours+'小时 ':'')+(minutes?minutes+'分 ':'')+seconds%60+'秒';}
function RunEntry({task,attempt,nodeId,onQuote}:{task:FactoryRequirement;attempt:FactoryRequirement['attempts'][number];nodeId?:string;onQuote?:(content:string)=>void}){
 const latest=task.workspace?.runs.find(item=>item.id===attempt.runId),node=task.nodes.find(item=>item.id===attempt.nodeId),active=Boolean(latest&&['running','stopping'].includes(latest.status));
 const [expanded,setExpanded]=useState(active),[detail,setDetail]=useState<{run:FactoryCommandRun;related:FactoryCommandRun[]}>(),[error,setError]=useState('');
 useEffect(()=>{setExpanded(active);},[active]);
 useEffect(()=>{if(!expanded||!task.progressSnapshot||active||detail)return;let disposed=false;void window.yibiao!.factory.requirementRunDetails({id:task.id,runId:attempt.runId}).then(value=>{if(!disposed){setDetail(value);setError('');}}).catch(error=>{if(!disposed)setError(String(error));});return()=>{disposed=true;};},[expanded,task.id,attempt.runId,task.progressSnapshot,active]);
 const batch=task.developmentPlan?.batches.find(item=>item.runId===attempt.runId);
 const batchScope=batch||task.developmentPlan?.batches.find(item=>item.id===attempt.batchId);
 const batchTitle=task.developmentPlan?.modules.filter(item=>batchScope?.moduleIds.includes(item.id)).map(item=>item.name).join('、');
 const batchLabel=batch?.decision==='verified'?'自动核验通过':batch?.status==='review'||batch?.status==='completed'?factoryDevelopmentModuleStatus[batch.status]:batch?.status==='revision'?'已退回修改':undefined;
 const run=detail?.run||latest,status=latest?.status||'unknown';
 const currentAttempt=task.attempts.at(-1)?.runId===attempt.runId&&task.nodes[task.cursor]?.id===attempt.nodeId;
 const artifactError=attempt.artifactError||(currentAttempt&&status==='passed'&&task.status==='failed'?task.error:undefined);
 const checking=currentAttempt&&status==='passed'&&task.status==='running'&&!batch;
 const tone=active?'active':artifactError||batch?.status==='revision'?'attention':checking||batch?.status==='review'?'waiting':batch?.status==='completed'||status==='passed'?'success':status==='waiting'?'waiting':'attention';
 const label=({running:'执行中',passed:artifactError?'阶段校验未通过':checking?'正在核对产物':'已完成',failed:factoryExecutionFailureLabel(run?.error,run?.recovery),stopped:'已停止',interrupted:'执行中断',waiting:isFactoryOutputLimit(run?.question?.recovery)?'输出受限':run?.question?.recovery?.failureKind==='stalled'?'执行受阻':run?.question?.recovery?'待你判定':'待补充信息',stopping:'正在停止'} as Record<string,string>)[status]||'记录待同步';
 const check=attempt.kind==='revision-check';
 const checkLabel=({passed:'检查通过',failed:'检查未通过',running:'正在检查'} as Record<string,string>)[status]||label;
 const heading=check?(batchTitle||node?.name||'执行阶段')+' · '+(attempt.script||run?.script||'项目检查')+' · '+checkLabel:
  (batchTitle||node?.name||'执行阶段')+' · '+(batchLabel||label);
 const reply=[heading,artifactError,run?.result,run?.question?.questions.map(item=>item.question).join('\n'),run?.error].filter(Boolean).join('\n\n');
 return <section className="factory-workflow-run-receipt" data-tone={tone} data-batch-state={batch?.status}><details open={expanded} onToggle={event=>{if(event.target===event.currentTarget)setExpanded(event.currentTarget.open);}}><summary><span className="factory-workflow-run-dot" aria-hidden="true"/><span>{heading}</span><time>{workflowRunDuration(run?.startedAt,active?new Date().toISOString():run?.finishedAt)}</time><span className="factory-workflow-run-chevron" aria-hidden="true">›</span></summary>{expanded&&<div className="factory-workflow-run-details"><small>开始于 {new Date(run?.startedAt||attempt.at).toLocaleString('zh-CN')} · 第 {attempt.round} 轮</small>{error&&<p role="alert">{error}</p>}{run?.error&&<pre className="factory-project-log">{run.error}</pre>}{run?<FactoryExecutionActivity showRaw={false} previewLimit={12} run={run} projectId={attempt.projectId||task.workspace?.id} runs={detail?.related||task.workspace?.runs}/>:<p>执行记录尚未同步。</p>}{run?.eventsTruncated&&<p className="factory-field-hint">实时显示最近60条操作，完整历史可在任务详情查看。</p>}{run?.kind==='script'&&<pre className="factory-project-log">{run.output||run.error||'暂无输出'}</pre>}</div>}</details>{run?.result&&<div className="factory-workflow-run-summary">{artifactError&&<small className="factory-field-hint">执行器摘要</small>}<MarkdownPreview>{run.result}</MarkdownPreview></div>}{run?.status==='waiting'&&!run.question?.recovery&&<div className="factory-workflow-run-note">{run.question?<><strong>本次提出的问题：</strong><ul>{run.question.questions.map(item=><li key={item.id}>{item.question}</li>)}</ul></>:<p>这次执行等待补充信息，但旧记录未保留问题正文。可重试当前阶段重新提出问题；这不是阶段复核。</p>}</div>}{run?.error&&<p className="factory-workflow-run-note">{factoryExecutionFailureSummary(run.error,run.recovery)}</p>}{run&&!active&&!nodeId&&onQuote&&<FactoryMessageActions subject="执行摘要" content={reply} disabled={false} onQuote={onQuote}/>}</section>;
}
export default function FactoryWorkflowRunHistory({task,nodeId,onQuote}:{task:FactoryRequirement;nodeId?:string;onQuote?:(content:string)=>void}){
 const attempts=task.attempts.filter(item=>!nodeId||item.nodeId===nodeId).reverse();
 const page=useCollectionPage(attempts, { label: '流程执行记录', resetKey: JSON.stringify([task.id,nodeId]), compact:true });
 return <div className="factory-workflow-history">
   {page.pagination}
   {page.items.reverse().map(attempt=><RunEntry key={attempt.runId} task={task} attempt={attempt} nodeId={nodeId} onQuote={onQuote}/>)}
   {!attempts.length&&<p className="factory-field-hint">尚无执行记录。</p>}
 </div>;
}
