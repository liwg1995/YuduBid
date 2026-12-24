const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { verdictGroups } = require('../electron/services/rejectionVerdict.cjs');
const { verifyEntries } = require('../electron/services/rejectionEvidence.cjs');

const requirements = Array.from({ length: 8 }, (_, i) => ({ kind: 'mandatory', quote: `★ 须提供第${i}项材料。` }));
const proof = requirements.map((_, i) => `第${i}项已提交。`);
const input = { mode: 'full', tenderContent: requirements.map(x => x.quote).join('\n'), bidContent: proof.join('\n') };
const rows = result => result.complianceMatrix.filter(item => item.id.startsWith('requirement_'));
const indexOf = item => requirements.findIndex(req => req.quote === item.quote);
const verdict = item => ({
  requirementId: item.id,
  complianceMatrix: [{ requirement: item.quote, response: '已提交', evidence: proof[indexOf(item)], status: 'met' }],
});

async function scenario(mode) {
  const retries = [], singles = [], saved = [], logs = [];
  let groups = 0;
  const service = { async collectJsonResponse({ logTitle, messages }) {
    const prompt = messages[0].content;
    if (logTitle === '建立招标要求清单') return { requirements };
    if (logTitle === '同类要求合并定稿') {
      groups++;
      const items = JSON.parse(prompt.split('【逐项材料】')[1]);
      const list = items.map(verdict);
      if (mode === 'abort') throw Object.assign(new Error('停止'), { name: 'AbortError' });
      if (mode === 'network') throw Object.assign(new Error('network'), { code: 'ECONNRESET' });
      if (mode === 'broken') throw new SyntaxError('bad json');
      if (groups === 1) {
        list[0].complianceMatrix[0].evidence = proof[1]; // 串项
        list[1].complianceMatrix[0].requirement = items[2].quote;
        list.push(list[2]); // 重复编号
      } else {
        list.splice(0, 1); // 漏项
        list[0].complianceMatrix[0].status = 'invalid';
        list[1].complianceMatrix[0].evidence = items[0].records[0].code;
        list.push({ requirementId: '不存在的编号' });
      }
      return { verdicts: list.reverse() };
    }
    const req = JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
    if (logTitle === '检索投标全文证据') {
      return { evidence: req.map(item => ({ id: item.id, quotes: [proof[indexOf(item)]] })).reverse() };
    }
    if (logTitle === '重试单项核验定稿') {
      if (mode === 'partial' && !retries.length) assert.equal(saved.at(-1), 1, '先保存组内有效项');
      retries.push(indexOf(req));
      if (indexOf(req) === 0) return {};
    } else {
      assert.equal(logTitle, '缺项复核与评分定稿');
      singles.push(indexOf(req));
    }
    return verdict(req);
  }};
  const run = runRejectionItemCheck(service, input, message => logs.push(message), state => saved.push(rows(state).length), { concurrency: 1 });
  if (['abort', 'network'].includes(mode)) {
    await assert.rejects(run, /停止|network/);
    assert.equal(groups, 1);
    assert.deepEqual(retries, []);
    return;
  }
  const result = rows(await run);
  assert.deepEqual(result.map(row => row.requirement), requirements.map(req => req.quote));
  assert.deepEqual(result.map(row => row.status), ['unclear', ...Array(7).fill('met')]);
  assert.equal(new Set(result.map(row => row.id)).size, 8);
  assert.deepEqual([...new Set(saved)], Array.from({ length: 9 }, (_, i) => i));
  assert(logs.some(message => message.includes('耗时诊断')));
  if (mode === 'broken') {
    assert.equal(groups, 1);
    assert.deepEqual(retries, [0, 1, 2, 3]);
    assert.deepEqual(singles, [4, 5, 6, 7]);
  } else {
    assert.deepEqual(retries, [0, 1, 2, 4, 5, 6]);
    assert.deepEqual(singles, []);
  }
}

(async () => {
  const jobs = ['mandatory', 'qualification', 'scoring', 'fact', 'mandatory', 'qualification', 'format', 'format', 'format', 'format']
    .map((kind, i) => ({ req: { kind, quote: '要求', commitment: { required: i === 8 } }, records: i === 9 ? [{ quotes: ['长'.repeat(1700)] }] : [], i }));
  assert.deepEqual(verdictGroups(jobs).map(group => group.map(j => j.i)), [[0, 4], [1, 5], [2], [3], [6, 7], [8], [9]]);
  const entries = verifyEntries({ evidence: [{ id: 'a', quotes: ['正文'] }], emptyIds: ['a', 'b', 'c', 'c'] },
    ['a', 'b', 'c', 'd'].map(id => ({ id })), '正文', true);
  assert.deepEqual(entries.map(row => !!row.invalid), [true, false, true, true], '只有明确无证据的编号可接受空结果');
  for (const mode of ['partial', 'broken', 'abort', 'network']) await scenario(mode);
  console.log('通过：同类分组、短编号、逐项保存、错引/漏答/重复项单独重试、坏 JSON 回退、停止与网络错误。');
})().catch(error => { console.error(error); process.exitCode = 1; });
