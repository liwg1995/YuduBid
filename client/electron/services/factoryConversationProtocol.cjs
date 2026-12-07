// Strict JSON only: invalid responses are never interpreted as executable actions.
function parseConversationAction(raw) {
  if (typeof raw !== 'string' || raw.length > 100000) throw Error('模型回复为空或过长。');
  const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('回复必须是单个对象。');
  if(value.action==='ask'&&typeof value.task==='string'&&value.task.trim()&&value.task.length<=8000){require('./factoryQuestions.cjs').normalize(value.questions);return value;}
  if (value.action === 'reply' && typeof value.content === 'string' && value.content.trim()) return value;
  if (['workspace', 'delegate'].includes(value.action) && typeof value.task === 'string' && value.task.trim() && value.task.length <= 8000 && (value.action !== 'delegate' || typeof value.roleId === 'string')) return value;
  if(value.action==='workflow_control'&&typeof value.content==='string'&&value.content.trim()&&typeof value.requirementId==='string'&&['pause','resume','retry','takeover','inspect'].includes(value.operation))return value;
  if(value.action==='workflow'&&typeof value.content==='string'&&value.content.trim()&&typeof value.workflowId==='string'&&typeof value.title==='string'&&value.title.trim()&&value.title.length<=100&&typeof value.description==='string'&&value.description.trim()&&value.description.length<=4000)return value;
  throw Error('回复操作或字段无效。');
}
function previewReply(raw) {
  if (!/"action"\s*:\s*"(?:reply|workspace|delegate|workflow|workflow_control)"/.test(raw)) return '';
  const match = /"content"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw);
  if (!match) return '';
  let text = match[1];
  // A network chunk can end inside a JSON escape. Wait for the next chunk.
  for (let trim = 0; trim <= 6 && text.length; trim++, text = text.slice(0, -1)) {
    try { return JSON.parse('"' + text + '"'); } catch {}
  }
  return '';
}
const formatInstruction = '响应必须是严格JSON，所有属性名和字符串用双引号。合法示例：{"action":"reply","content":"中文回复"}、{"action":"workspace","content":"对用户需求的简短理解与本轮步骤","task":"本轮任务"}、{"action":"delegate","roleId":"已引用角色ID","content":"本轮目标与协作安排","task":"独立任务"}。多阶段流程建议使用{"action":"workflow","content":"建议说明，等待用户确认","workflowId":"目录中的流程ID","title":"任务标题","description":"范围与验收条件"}，这只生成建议，不启动执行。description用中文Markdown按范围、交付物、验收条件、待确认事项分段，段落之间用两个换行；角色和功能较多时使用列表，不能挤成一个长段落。已有任务操作使用{"action":"workflow_control","content":"准备操作的说明，等待确认","requirementId":"当前关联任务ID","operation":"pause"}；operation仅允许pause、resume、retry、takeover、inspect，只提出待确认操作，不能声称已执行。确实缺少必要选择时可返回{"action":"ask","task":"保留原始目标","mode":"workspace或discussion","questions":[{"id":"choice","question":"需要确认的具体问题","options":[{"label":"选项一","value":"one"},{"label":"选项二","value":"two"}]}]}。最多3题，先复用已有资料，不重复询问已回答的问题；用户选择由界面保存后继续。面向用户的content使用中文Markdown，多个主题按段落或列表展示，段落之间用两个换行。不要输出JavaScript对象、注释、解释或代码围栏。';
module.exports = { parseConversationAction, previewReply, formatInstruction };
