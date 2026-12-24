const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { indexEvidence, resolveEvidenceRefs, verifyEntries } = require('../electron/services/rejectionEvidence.cjs');
const { runReviewPipeline, mapLimited } = require('../electron/services/rejectionReviewPerformance.cjs');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');

async function benchmark(pipelined) {
  let active = 0, peak = 0, count = 0;
  async function work(ms) {
    count++;
    peak = Math.max(peak, ++active);
    await delay(ms);
    active--;
  }
  const completed = [0, 0, 0];
  let overlap = false;
  const groups = completed.map((_, i) => ({
    async search(part) {
      if (i > 0 && completed[i - 1] < 5) overlap = true;
      await work(part === 0 ? 95 : 15);
      completed[i]++;
    },
    verdicts() {
      assert.equal(completed[i], 5);
      return Array.from({ length: 5 }, () => () => work(18));
    },
  }));
  const start = performance.now();
  if (pipelined) await runReviewPipeline(groups, 5, 6);
  else for (const group of groups) {
    await mapLimited([0,1,2,3,4], 6, part => group.search(part));
    await mapLimited(group.verdicts(), 6, job => job());
  }
  assert.equal(overlap, pipelined);
  assert.equal(count, 30);
  assert.equal(peak, pipelined ? 6 : 5);
  assert.equal(active, 0);
  return Math.round(performance.now() - start);
}

async function fullReview() {
  const requirements = Array.from({length:48}, (_,i) => ({kind:'mandatory',quote:`第${i+1}项指标须达到${i+1}%。`}));
  const tenderContent = requirements.map(item=>item.quote).join('\n');
  const bidContent = '按要求交付，详见附件。\n'.repeat(8800);
  const coverage = new Map();
  let searches = 0, retries = 0, calls = 0;
  const service = { async collectJsonResponse({logTitle,messages}) {
    const prompt = messages[0].content;
    if (logTitle === '建立招标要求清单') return {requirements};
    if (logTitle === '同类要求合并定稿') {
      calls++;
      const items = JSON.parse(prompt.split('【逐项材料】')[1]);
      return {verdicts:items.map(item=>{
        assert.equal(coverage.get(item.id).size, 5);
        assert.equal(item.records.length, 1);
        const excerpt = item.records[0].quotes[0];
        assert(bidContent.includes(excerpt));
        assert(!excerpt.includes('【1】'));
        return {requirementId:item.id,complianceMatrix:[{requirement:item.quote,evidence:item.records[0].code,response:'材料待补',status:'partial'}]};
      }).reverse()};
    }
    const items = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文段')[0]);
    if (logTitle === '重取未匹配的投标证据') {
      retries++;
      assert.deepEqual(items.map(r=>r.id), ['R1']);
      assert(!prompt.includes('【1】'));
      return {evidence:[{id:'R1',quotes:['按要求交付，详见附件。']}]};
    }
    assert.equal(logTitle, '检索投标全文证据');
    const part = Number(prompt.match(/【投标原文段(\d+)】/)[1]);
    assert(prompt.includes('【1】'));
    searches++;
    await delay(items[0].id==='R1' && part===1 ? 40 : 2);
    for (const item of items) {
      const parts = coverage.get(item.id) || new Set();
      parts.add(part);
      coverage.set(item.id, parts);
    }
    if (part!==1) return {emptyIds:items.map(item=>item.id)};
    return {evidence:items.map(item=>({id:item.id,refs:item.id==='R1'?[99999]:[1]}))};
  }};
  const snapshots = [];
  const result = await runRejectionItemCheck(service, { mode: 'full', tenderContent, bidContent }, () => {},
    state => snapshots.push(state.complianceMatrix.filter(r=>r.kind==='mandatory').length), {concurrency:6});
  assert.equal(searches, 15);
  assert.equal(coverage.size, 48);
  assert.equal(retries, 1);
  assert(calls > 0);
  const rows = result.complianceMatrix.filter(r=>r.kind==='mandatory');
  assert.deepEqual(rows.map(r=>r.requirement), requirements.map(r=>r.quote));
  assert(rows.every(r=>r.status==='partial' && r.evidence.includes('按要求交付') && !r.evidence.includes('-P1')));
  assert.equal(new Set(snapshots).size,49);
}

(async () => {
  const original = '正文\n<table><tr><td>网络折损≤10%</td></tr></table>\n'.repeat(180);
  const index = indexEvidence(original);
  assert.equal(index.blocks.join(''), original);
  assert.equal(indexEvidence('超'.repeat(6000)), null);
  for (const refs of [[], [0], ['1'], [1, -1], [1.5], [99999], null]) {
    const payload = resolveEvidenceRefs({evidence:[{id:'R1',refs}]},index);
    assert(verifyEntries(payload,[{id:'R1'}],original,true)[0].invalid);
  }
  const before = await benchmark(false);
  const after = await benchmark(true);
  let calls = 0;
  await assert.rejects(runReviewPipeline([{async search(){calls++;throw Error('network');}, verdicts(){throw Error('unexpected');}}],5,1),/network/);
  assert.equal(calls,1);
  await assert.rejects(runReviewPipeline([{async search(){},verdicts(){return [async()=>{throw Error('last failure');}];}}],1,1),/last failure/);
  await fullReview();
  console.log(JSON.stringify({passed:true,serialGroupsMs:before,pipelinedMs:after,requestsPerRun:30,coveredPairs:48*5}));
})().catch(e=>{console.error(e);process.exitCode=1;});
