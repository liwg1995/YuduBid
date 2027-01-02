// 只汇总这个任务确实发起的运行。共享项目、重试与并行分支按 runId 去重。
function taskMetrics(value,runs) {
  const byId=new Map(runs.map(run=>[run.id,run]));
  const seen=new Set(), groups=new Map();
  let total=0, unknown=0;
  for(const attempt of value.attempts) {
    const run=byId.get(attempt.runId);
    if(!run||seen.has(run.id))continue;
    seen.add(run.id);
    const nodeId=attempt.nodeId;
    if(!groups.has(nodeId))groups.set(nodeId,{nodeId,requests:0,input:0,output:0,cached:0,tokens:0,duration:0,unknown:0});
    const row=groups.get(nodeId);
    const duration=Date.parse(run.finishedAt||new Date().toISOString())-Date.parse(run.startedAt);
    if(duration>0)row.duration+=duration;
    const usage=run.modelUsage;
    if(!usage?.requests) {
      if(run.kind==='coding'||run.executor){unknown++;row.unknown++;}
      continue;
    }
    const tokens=usage.totalTokens??(usage.promptTokens||0)+(usage.completionTokens||0);
    row.requests+=usage.requests;
    row.input+=usage.promptTokens||0;
    row.output+=usage.completionTokens||0;
    row.cached+=usage.cachedTokens||0;
    if(usage.completionTokens===undefined){unknown++; row.unknown++;}
    row.tokens+=tokens;
    total+=tokens;
  }
  return {total,unknown,stages:[...groups.values()]};
}
function tokenBudget(input) {
  if(input===undefined||input===0)return undefined;
  if(!Number.isSafeInteger(input)||input<1||input>1e9)throw Error('Token 预算须为 1 至 10 亿之间的整数。');
  return input;
}
module.exports={taskMetrics,tokenBudget};
