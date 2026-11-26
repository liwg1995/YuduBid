import type {FactoryConversation} from '../../shared/types/factoryConversations';
import {conversationRun,turnState} from './factoryWorkbenchState';
export default function FactoryTurnOutcome({session,onResults,onContinue,onTask}:{session:FactoryConversation;onResults:()=>void;onContinue:()=>void;onTask:()=>void}) {
 const run=conversationRun(session),state=turnState(session,run);
 if(!session.messages.length||!session.workspace&&!session.error&&session.status!=='running')return null;
 const changed=new Set(run?.writtenFiles || run?.events?.filter(item=>item.action==='write'&&item.phase==='completed'&&item.success!==false).map(item=>item.path).filter(Boolean));
 const scripts=session.workspace?.runs.filter(item=>item.parentRunId===run?.id&&item.parentRunId)||[];
 const running=session.status==='running';
 return <section className="factory-turn-outcome" aria-label="本轮状态与下一步" data-active={running}>
  <div className="factory-turn-summary"><strong role="status">{state.label}</strong><span>{state.detail}</span>{run&&<small>已记录修改 {changed.size} 个文件 · 关联脚本 {scripts.length} 次 · {run.finishedAt?'结束于 '+new Date(run.finishedAt).toLocaleTimeString('zh-CN'):'执行中'}</small>}</div>
  <div className="factory-actions">{session.workspace&&<button type="button" onClick={onResults}>查看成果与验证</button>}{!running&&<button type="button" title="填写下一步要求，确认后发送" onClick={onContinue}>{session.error||run&&run.status!=='passed'?'继续处理未完成事项':'继续修改'}</button>}{!running&&!session.queue?.some(item=>item.status==='pending')&&<button type="button" onClick={onTask}>交给标准流程</button>}</div>
 </section>;
}
