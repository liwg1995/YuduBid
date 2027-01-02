// 离线验收边界。完整任务与真实浏览器分别由 requirement-evidence 和 acceptance-desktop 覆盖。
const assert = require('node:assert/strict');
const { criteria, acceptanceBrief, assertAcceptance } = require('../electron/services/factoryAcceptance.cjs');
const { browserPlan } = require('../electron/services/factoryBrowserCheck.cjs');
const { taskMetrics, tokenBudget } = require('../electron/services/factoryTaskMetrics.cjs');
const { checkParallelTargets } = require('../electron/services/factoryDevelopmentPilot.cjs');

const task = { criteria: criteria([' 选择负责人 ', '清空筛选', '清空筛选']) };
assert.equal(task.criteria.length, 2);
assert.match(acceptanceBrief(task), /AC-2 清空筛选/);
assert.throws(()=>criteria(['   ']));
assert.throws(()=>criteria(['a'.repeat(241)]));
assert.throws(()=>criteria(Array(21).fill('x')));
assertAcceptance({}, 'hash', 'r1');
const result = { passed:true, sourceHash:'hash', reviewId:'r1' };
task.criteria[0].history.push(result);
assert.throws(()=>assertAcceptance(task, 'hash', 'r1'), /AC-2/);
task.criteria[1].history.push(result);
assertAcceptance(task, 'hash', 'r1');
assert.throws(()=>assertAcceptance(task, 'changed', 'r1'), /AC-1、AC-2/);
assert.throws(()=>assertAcceptance(task, 'hash', 'r2'), /AC-1、AC-2/);
task.criteria[1].history.push({...result, passed:false});
assert.throws(()=>assertAcceptance(task, 'hash', 'r1'), /AC-2/);

const plan = { route:'/tickets', expected:'全部工单', actions:'选择 #owner li\n输入 #term 示例 工单\n点击 #clear' };
assert.equal(browserPlan(plan).steps[1].value,'示例 工单');
for (const route of ['https://example.invalid', '//example.invalid', '/\\example.invalid', 'javascript:alert(1)']) {
  assert.throws(()=>browserPlan({...plan,route}));
}
for (const actions of ['执行 #app', '点击 #clear test', '输入 #field', '点击 #clear\n'.repeat(9)]) {
  assert.throws(()=>browserPlan({...plan,actions}));
}
assert.throws(()=>browserPlan({...plan,expected:''}));

const runs = [
  {id:'a', modelUsage:{requests:2,promptTokens:20,completionTokens:18,cachedTokens:10}},
  {id:'b', modelUsage:{requests:1,promptTokens:9,totalTokens:30}},
  {id:'unknown',kind:'coding'}, {id:'other',modelUsage:{requests:1,totalTokens:3000}},
];
const attempts = ['a','a','b','unknown'].map(runId=>({runId,nodeId:runId==='a'?'design':'implement'}));
const usage = taskMetrics({attempts},runs);
assert.equal(usage.total,68);
assert.equal(usage.stages[0].requests,2);
assert.equal(usage.unknown,2);
assert.equal(tokenBudget(0),undefined);
for (const value of [-1,1.1,1e10,'1',NaN]) assert.throws(()=>tokenBudget(value));
checkParallelTargets(['source/a.js','source/b.js']);
for(const names of [['source/ABC.ts','source/abc.ts'], ['source/a','source/a/b'], ['source/é','source/e\u0301'],['source/../other'],['other/app.ts']]) {
  assert.throws(()=>checkParallelTargets(names));
}
console.log('分项验收检查通过，覆盖证据失效、浏览器操作边界、运行去重、预算及并行文件冲突。');
