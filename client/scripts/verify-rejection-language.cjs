const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { __test__: { runTypoCheck, runLogicCheck, languagePlan } } = require('../electron/services/rejectionCheckTask.cjs');
const { createReviewRequester } = require('../electron/services/rejectionReviewPerformance.cjs');

const cacheRows = new Map();
const cache = {
  set(kind,key,rows) { cacheRows.set(kind+key,rows); },
  get(kind,key) { return cacheRows.get(kind+key); },
};
const bid = Array.from({length:5},(_,i)=>{
  const header = '# 文件：文件' + i + '.md\n本章第' + i + '项：配制清单。' + (i===4 ? '承诺30天，承诺40天。' : '');
  return header.padEnd(i===4?52824:59999,'甲')+'\n';
}).join('');
async function run(text, joint, store, fallback) {
  const plan = languagePlan(text,joint,3);
  assert.equal(plan.parts.map(p=>p.segment).join(''),text);
  const calls = [], progress = [];
  let active=0,peak=0;
  const service = createReviewRequester({async collectJsonResponse({schemaName:s,messages}) {
    const body=messages[0].content;
    calls.push({s,body,chars:messages.reduce((n,m)=>n+m.content.length,0)});
    peak=Math.max(peak,++active);
    const index=Number(body.match(/本章第(\d)项/)[1]);
    await delay(index===0 ? 15 : 2);
    active--;
    const typos=[{wrongText:'配制',correctText:'配置',originalExcerpt:'配制清单。',reason:'录入错误'}];
    const logic=index===4 ? [{id:'dates',title:'交付时间矛盾',originalText:'承诺30天，承诺40天。',fallacyReason:'两次承诺的工期不一致'}] : [];
    if (s==='BidLanguageFindings') {
      assert.match(messages[1].content,/形近|同一位置/);
      assert.match(messages[1].content,/金额/);
      if (index===1 && fallback==='missing') return {typos};
      if (index===1 && fallback==='invalid') return {typos:[{}],logic};
      if (index===1 && fallback==='truncated') throw Object.assign(Error(),{code:'JSON_OUTPUT_TRUNCATED'});
      if (index===1 && fallback==='network') throw Error('请求失败');
      return {typos,logic};
    }
    if (s==='TypoCheckFindings') return {findings:typos};
    if (s==='LogicCheckFindings') return {findings:logic};
    assert.equal(s,'LogicCheckReview');
    assert.match(body,/承诺30天，承诺40天/);
    return {verdicts:[{id:'dates',verdict:'keep',reason:'同一工期分别承诺30天和40天。',suggestion:'请统一工期。'}]};
  }},undefined,3);
  const args=[service,{bidContent:text},()=>{},undefined,store,plan];
  const results=await Promise.allSettled([runTypoCheck(...args.slice(0,3),s=>progress.push(s.findings.length),store,plan),runLogicCheck(...args)]);
  if (fallback==='network') {
    assert(results.every(r=>r.status==='rejected' && /请求失败/.test(r.reason.message)));
    return;
  }
  for (const r of results) if(r.status==='rejected') throw r.reason;
  assert.deepEqual(progress,[1,2,3,4,5]);
  const [typos,logic]=results.map(r=>r.value);
  assert.deepEqual(typos.map(t=>t.startOffset),Array.from(text.matchAll(/配制/g),m=>m.index));
  assert.deepEqual(typos.map(t=>t.sourceFile),['文件0.md','文件1.md','文件2.md','文件3.md','文件4.md']);
  assert.equal(logic.length,1);
  assert.equal(logic[0].id,'dates');
  assert(peak<=3);
  return calls;
}

(async()=>{
  const before=await run(bid,false);
  const after=await run(bid,true,cache);
  assert.equal(before.length,11);
  assert.equal(after.length,6);
  assert.equal(after.filter(c=>c.s==='BidLanguageFindings').length,5);
  for(const p of languagePlan(bid,true,3).parts) assert.equal(after.filter(c=>c.body.includes(p.text)).length,1);
  const size=rows=>rows.reduce((n,row)=>n+row.chars,0);
  console.log('模拟 5 段、1 次独立复核，含提示词输入字符',size(before),'→',size(after),'，请求',before.length,'→',after.length);
  assert.equal((await run(bid,true,cache)).length,0);
  const changed=await run(bid.replace('甲','乙'),true,cache);
  assert.equal(changed.length,1);
  assert.match(changed[0].body,/乙/);
  cacheRows.clear();
  await run(bid,true,cache);
  for(const key of cacheRows.keys()) if(key.startsWith('logic')) cacheRows.delete(key);
  assert((await run(bid,true,cache)).every(row=>row.s.startsWith('LogicCheck')));
  for(const scenario of ['missing','invalid','truncated']) {
    const fallback=await run(bid,true,undefined,scenario);
    assert.equal(fallback.filter(r=>r.s==='LogicCheckFindings').length, Number(scenario!=='invalid'));
    assert.equal(fallback.filter(r=>r.s==='TypoCheckFindings').length, Number(scenario!=='missing'));
  }
  await run(bid,true,undefined,'network');
  console.log('通过：分段原文覆盖、并发上限、错字跨文件定位、乱序返回、增量复用、逻辑独立复核、缺失字段补查、截断和网络失败。');
})().catch(error=>{console.error(error);process.exitCode=1;});
