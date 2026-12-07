// Only direct user answers establish preferences; never infer authority from model proposals or files.
function executionPolicy(records = []) {
  let delegated = false, mode = 'default';
  const confirmed = [];
  for (const record of records) for (const answer of record.answers || []) {
    if (typeof answer.value !== 'string') continue;
    const text = answer.value.trim();
    const deny = /(?:不要|不得|不允许|不能).{0,8}(?:自行|自动|自定|擅自)|(?:每次|所有决定).{0,8}(?:必须|都要|需要).{0,5}(?:问我|询问|确认)|(?:后续|所有|以后).{0,8}(?:先询问|先问|必须询问|都要问)/.test(text);
    const allow = /(?:可|可以|允许|授权).{0,10}(?:自行|自动|自定).{0,8}(?:判断|决定|推进|处理)|(?:后续|其余|其他|所有).{0,12}(?:自己|自行|自定).{0,8}(?:判断|决定|推进|处理)|(?:按照|按).{0,4}(?:你的|你自己|你认为).{0,8}(?:想法|建议).{0,8}(?:推进|继续|进行)|(?:不用|不必|无需)再?(?:问|询问)|无需逐次询问/.test(text);
    if (deny) { delegated = false; mode = 'ask'; } else if (allow) { delegated = true; mode = 'delegate'; }
    const value = (answer.label || text).replace(/^同意按上述处理建议继续当前任务。[\s]*(?:补充要求：)?/, '').replace(/^请按以下补充要求调整方案后继续：/, '').trim();
    if (value) confirmed.push({ question: record.questions?.find(item => item.id === answer.id)?.question, answer: value.slice(0, 1000), at: record.at });
  }
  // Keep concise original user answers, rather than the much larger historical model suggestions.
  let size = 0; const instructions = [];
  for (let index = confirmed.length - 1; index >= 0; index--) {
    const item = confirmed[index], bytes = JSON.stringify(item).length;
    if (size + bytes > 18000) break;
    instructions.unshift(item); size += bytes;
  }
  return { routineDecisionMode: mode, routineDecisionsDelegated: delegated, confirmedUserInstructions: instructions, limits: '仅限原任务、当前操作权限与验收条件。不得因授权自行发布、删除重要数据或扩大系统权限。最新的明确用户要求优先于旧文档、旧方案和模型推测；已确认的技术栈、阈值及规则不得反复询问。' };
}
function allowsRoutineRecovery(policy, automaticRoutine) {
  return policy.routineDecisionMode !== 'ask' && (automaticRoutine || policy.routineDecisionsDelegated);
}
module.exports = { executionPolicy, allowsRoutineRecovery };
