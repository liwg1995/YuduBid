const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { compareQuantity } = require('../electron/services/rejectionFocusedEvidence.cjs');

const questions = ['按部门和用户授权','支持自动离线同步','支持国产操作系统部署'];
const answers = ['部门和用户均可授权','离线后只能手动同步','兼容性尚无测试结论'];
const input = {
  mode:'special', tenderContent:questions.map(q=>'★'+q+'。').join('\n'),
  bidContent:'# 文件：方案.md\n## 技术应答\n|招标要求|实际响应|备注|\n|---|---|---|\n' +
    questions.map((q,i)=>'|'+q+'。|'+answers[i]+'| |').join('\n')
};
const storage = new Map();
const cache = {
  get:(stage,key)=>structuredClone(storage.get(stage + key)),
  set:(stage,key,value)=>storage.set(stage + key,structuredClone(value))
};
const calls = [];
let defect = '';
const service = {async collectJsonResponse({ logTitle, messages }) {
  const text = messages[0].content;
  if (logTitle !== '同类要求合并定稿') {
    assert(defect);
    throw new SyntaxError('缺少有效 JSON');
  }
  const items = JSON.parse(text.split('【逐项材料】')[1]);
  calls.push(items.map(item=>item.quote));
  return {verdicts:items.map((item,i)=>{
    const first = item.records[0];
    const id = answers.indexOf(first.quotes[0]);
    const status = id === 0 ? 'met' : id === 2 ? 'unclear' : 'partial';
    const result = { requirementId:item.id, ref:item.ref, status, evidence:first.code };
    if (status !== 'met') result.gap = status==='partial' ? '仅支持部分功能' : '缺少承诺';
    if (!i && defect === 'wrong-code') result.evidence = 'R900-P1';
    if (!i && defect === 'wrong-ref') result.ref = 'Q0';
    if (!i && defect === 'conflict') result.gap = '实际不支持';
    return result;
  })};
}};
const run = (extra={})=>runRejectionItemCheck(service,{ ...input,...extra },()=>{},undefined,{cache});
(async()=>{
  for (const [std,actual,expected] of [
    ['恢复时间不少于1001毫秒','恢复时间为1.001秒',true],
    ['恢复时间小于1001毫秒','恢复时间为1.001秒',false],
    ['恢复时间不超过60分钟','恢复时间为1小时',true],
    ['恢复时间不超过60分钟','恢复时间为3601秒',false],
    ['恢复时间不超过60分钟','恢复时间为1天',undefined],
    ['容量不低于8GB','容量为8Gb',undefined],
  ]) assert.equal(compareQuantity(std,actual),expected);

  const initial = (await run()).complianceMatrix;
  assert.deepEqual(initial.map(r=>r.status),['met','partial','unclear']);
  assert(initial[0].response.includes(answers[0]));
  assert.match(initial[0].evidence,/响应表第5行/);
  assert.equal(calls.length,1);
  input.bidContent='无关说明。\n'+input.bidContent;
  const shifted = (await run()).complianceMatrix;
  assert.match(shifted[0].evidence,/响应表第6行/);
  assert.deepEqual(shifted.map(r=>r.status),['met','partial','unclear']);
  assert.equal(calls.length,1,'只变行号时不重新发送');
  input.bidContent=input.bidContent.replace(answers[0],'仅支持按部门授权');
  assert.equal((await run()).complianceMatrix[0].status,'partial');
  assert.deepEqual(calls.at(-1),['★'+questions[0]+'。']);
  input.bidContent=input.bidContent.replace('方案.md','修订.md');
  await run();
  assert.equal(calls.at(-1).length,3,'不能跨文件复用');
  await run({recheckId:shifted[2].id});
  assert.deepEqual(calls.at(-1),['★'+questions[2]+'。']);
  input.bidContent=input.bidContent.replace('仅支持按部门授权',answers[0]);
  for (defect of ['wrong-code','wrong-ref','conflict']) {
    storage.clear();
    const before = calls.length;
    assert.equal((await run()).complianceMatrix[0].status,'unclear');
    assert.equal((await run()).complianceMatrix[0].status,'unclear');
    assert.equal(calls.length,before+2,'错误引文或失败重试不能进入缓存');
  }
  console.log('通过精确单位换算、行号变更、单项修改、跨文件失效、强制复核及错误证据保护。');
})().catch(error=>{ console.error(error); process.exitCode=1; });

