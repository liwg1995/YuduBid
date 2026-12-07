import {factoryExecutionFailureSummary} from './factoryWorkflowStatus';
import type {FactoryConversation} from '../../shared/types/factoryConversations';
import {conversationRun,turnState} from './factoryWorkbenchState';
export default function FactoryTurnOutcome({session,onContinue}:{session:FactoryConversation;onContinue:()=>void}) {
 const run=conversationRun(session),state=turnState(session,run);
 if(session.status==='running'||!run&&!session.error)return null;
 const changed=new Set(run?.writtenFiles || run?.events?.filter(item=>item.action==='write'&&item.phase==='completed'&&item.success!==false).map(item=>item.path).filter(Boolean));
 const scripts=session.workspace?.runs.filter(item=>item.parentRunId===run?.id&&item.parentRunId)||[];
 return <details onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))event.currentTarget.open=false;}} onKeyDown={event=>{if(event.key==='Escape'){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();event.stopPropagation();}}} className="factory-turn-record" aria-label="本轮执行记录"><summary title="展开查看本轮状态、文件和脚本统计">本轮记录{run?' · '+changed.size+' 个文件 · '+scripts.length+' 次脚本':''}</summary><div><strong>{state.label}</strong><p>{factoryExecutionFailureSummary(state.detail)}</p>{run?.finishedAt&&<small>结束于 {new Date(run.finishedAt).toLocaleTimeString('zh-CN')}</small>}<button type="button" onClick={onContinue}>{session.executionTask?.status==='pending'||session.error||run&&run.status!=='passed'?'继续处理未完成事项':'继续修改'}</button></div></details>;
}
