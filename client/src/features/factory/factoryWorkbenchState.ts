import type { FactoryCommandRun } from '../../shared/types/factoryProjects';
import type { FactoryConversation } from '../../shared/types/factoryConversations';
export function conversationRun(session: FactoryConversation) {
  const message = [...session.messages].reverse().find(item => item.role === 'assistant' && item.replyToId === session.activeMessageId);
  const id = session.runId || message?.runId || session.messages.find(item=>item.id===session.activeMessageId)?.runId;
  return session.workspace?.runs.find(item => item.id === id);
}
export function scriptEvidence(run: FactoryCommandRun, sourceHash?: string) {
  if (['running','stopping'].includes(run.status)) return '执行中';
  if (run.status !== 'passed') return run.status === 'failed' ? '执行失败' : '未执行完';
  if (!run.sourceHashBefore || !run.sourceHashAfter || !sourceHash) return '执行通过 · 源码未核对';
  if (run.sourceHashBefore !== run.sourceHashAfter) return '执行通过 · 运行期间源码变化';
  return run.sourceHashAfter === sourceHash ? '当前源码检查通过' : '旧版本通过 · 需重新验证';
}
export function turnState(session: FactoryConversation, run?: FactoryCommandRun) {
  if (session.status === 'running') {
    const event = run?.events?.at(-1);
    const actions:Record<string,string> = {read:'正在查阅文件',list:'正在浏览目录',write:'正在修改文件',command:'正在执行命令',run:'正在运行项目脚本',mcp:'正在调用工具',model:'正在分析下一步','rate-limit-wait':'等待模型服务恢复','context-compact':'正在整理上下文','execution-continue':'正在续接当前任务'};
    return {label:session.queuePaused?'正在处理当前任务':event ? (actions[event.action]||'正在执行任务') : session.phase==='collaboration'?'正在协作处理':session.live?.status||'正在分析需求',detail:event?.path||event?.script||'执行完成后会保留结果；可以补充消息或停止当前回复。',active:true};
  }
  if(session.pendingQuestion)return {label:'待你补充',detail:'进度已保存，回答必要问题后继续原任务。',active:false};
  if(session.executionTask?.status==='pending')return {label:'原任务尚未完成',detail:session.executionTask.error||session.executionTask.request,active:false};
  if (session.error || ['failed','interrupted','stopped'].includes(session.status) || run && run.status !== 'passed') return {label:session.status==='stopped'?'已停止':session.status==='interrupted'?'执行中断':'本轮未完成',detail:session.error||run?.error||'当前回复已停止，已保存的文件保留。',active:false};
  return {label:run?'本轮执行结束':'回复已结束',detail:run?'代码和脚本记录已保留，请核对成果与验证结果；尚未代表项目已验收。':'可以继续讨论，或将明确的要求交给标准流程。',active:false};
}
