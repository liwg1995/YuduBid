const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck, normalizeScoringMatrix } } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');

async function scenario({ hallucination = false, omit = false, noEvidence = false, invalidQuote = false } = {}) {
  const tenderContent = '资格要求：提交营业执照。格式要求：保留承诺备注。评分要求：每份报告得2分，最高4分。';
  const bidContent = '第一部分：目录\n' + '背景内容。\n'.repeat(5000) + '\n第二部分：营业执照正文，执照编号123。';
  let evidenceCalls = 0;
  let finalCalls = 0;
  let ids;
  const logs = [];
  const service = { collectJsonResponse: async ({ messages, logTitle }) => {
    const prompt = messages[0].content;
    if (logTitle === '建立招标要求清单') return { requirements: [
      { kind: 'qualification', title: '营业执照', requirement: '提交营业执照', quote: '资格要求：提交营业执照。', source: '资格表' },
      { kind: 'format', title: '保留承诺备注', requirement: '保留承诺备注', quote: '格式要求：保留承诺备注。', source: '模板备注' },
      { kind: 'scoring', title: '报告', requirement: '每份报告得2分，最高4分', quote: hallucination ? '不存在的条款' : '评分要求：每份报告得2分，最高4分。', maxScore: 4 },
    ] };
    if (logTitle === '检索投标全文证据' || logTitle === '重取未匹配的投标证据') {
      evidenceCalls++;
      ids = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
      const segment = prompt.split(/【投标原文段\d+】\n/)[1];
      return { evidence: ids.slice(0, omit ? 1 : undefined).map((req) => ({ id: req.id, quotes: !noEvidence && req.kind === 'qualification' && segment.includes('执照编号123') ? (invalidQuote === 'empty' && logTitle === '重取未匹配的投标证据' ? [] : [invalidQuote && (logTitle === '检索投标全文证据' || invalidQuote === 'persistent') ? '营业执照正文，执照编号999。' : '营业执照正文，执照编号123。']) : [], location: '资格材料', note: '正文证据' })) };
    }
    if (logTitle === '缺项复核与评分定稿') {
      finalCalls++;
      const req = JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
      const evidence = JSON.parse(prompt.split('【全文证据】')[1]);
      if (req.kind === 'qualification') {
        if (!noEvidence && !['persistent', 'empty'].includes(invalidQuote)) assert(evidence.some((row) => row.quotes.includes('营业执照正文，执照编号123。')), '后续段的证据须汇总再判定');
        return { requirementId: req.id, qualificationChecks: [{ requirement: req.requirement, status: 'met', evidence: '第二部分执照编号123', certificate: '营业执照' }] };
      }
      if (req.kind === 'format') return { requirementId: req.id, complianceMatrix: [{ requirement: req.requirement, status: 'missing', evidence: '全文未检索到', response: '缺少模板承诺备注' }] };
      return { requirementId: req.id, scoringMatrix: [{ scoringItem: '报告', scoringRule: '每份2分最高4分', status: 'missing', estimatedScore: null, scoreBasis: '材料不足', evidence: '全文无报告', gap: '缺报告', suggestion: '补入真实报告' }] };
    }
    throw Error('unexpected ' + logTitle);
  } };
  const result = await runRejectionItemCheck(service, { tenderContent, bidContent }, (message) => logs.push(message));
  assert(evidenceCalls >= 2, '确实覆盖多段文件');
  assert.equal(finalCalls, hallucination ? 2 : 3);
  assert.equal(result.qualificationChecks.length, 1, '多段仅保留一个资格结论');
  assert.equal(result.qualificationChecks[0].status, noEvidence || ['persistent', 'empty'].includes(invalidQuote) ? 'manual' : 'met');
  assert(result.complianceMatrix.some((item) => item.kind === 'format'));
  if (!noEvidence && !['persistent', 'empty'].includes(invalidQuote)) assert(result.qualificationChecks[0].evidence.includes('营业执照正文，执照编号123。'), '展示证据必须来自已验证的原文摘录');
  assert.equal(result.scoringMatrix[0].estimatedScore, undefined, 'null不能转为零分');
  assert.equal(result.scoringMatrix[0].maxScore, hallucination ? undefined : 4);
  if (hallucination) { assert.equal(result.scoringMatrix[0].status, 'unclear'); assert.equal(result.scoringMatrix[0].requirementSource, '招标文件未找到相关内容，请手动查验'); }
  assert(logs.some((message) => message.includes('要求清单已建立')));
  return result;
}
(async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const storeSource = fs.readFileSync(path.join(__dirname, '../electron/services/rejectionCheckStore.cjs'), 'utf8');
  const signatureSource = storeSource.slice(storeSource.indexOf('function contentFingerprint'), storeSource.indexOf('function getTechnicalPlanDiscardedBids'));
  const { createDocumentSignature, createRejectionCheckInputSignature } = new Function(signatureSource + ';return {createDocumentSignature,createRejectionCheckInputSignature}')();
  const before = { source: 'upload', fileName: '投标.md', content: '甲'.repeat(1000) + '旧' + '乙'.repeat(1000) };
  const after = { ...before, content: before.content.replace('旧', '新') };
  assert.notEqual(createDocumentSignature(before), createDocumentSignature(after), '长度和首尾不变的正文修改仍应失效');
  assert.notEqual(createRejectionCheckInputSignature(before, '要求', '', '招标原文甲'), createRejectionCheckInputSignature(before, '要求', '', '招标原文乙'), '招标全文变化必须失效');
  const result = await scenario();
  await scenario({ noEvidence: true });
  await scenario({ invalidQuote: 'once' });
  await scenario({ invalidQuote: 'persistent' });
  await scenario({ invalidQuote: 'empty' });
  const { verifyQuote } = require('../electron/services/rejectionEvidence.cjs');
  assert.equal(verifyQuote('执照编号\n  123', '执照编号123'), '执照编号\n  123');
  assert.equal(verifyQuote('执照编号123', '执照编号999'), null, '不能模糊匹配不同编号');
  assert.equal(verifyQuote('材料甲。其他内容。材料乙', '材料甲…材料乙'), null, '不接受拼接引文');
  await scenario({ hallucination: true });
  const unsupported = await runRejectionItemCheck({ collectJsonResponse: async ({ logTitle }) => {
    assert.equal(logTitle, '建立招标要求清单', '没有招标依据不得进入投标缺项判定');
    return { requirements: [{ kind: 'qualification', title: 'ISO证书', requirement: '必须提供ISO9001证书', quote: '必须提供ISO9001证书' }] };
  } }, { tenderContent: '公告仅说明报名时间。', customCheckItems: '必须提供ISO9001证书', bidContent: 'ISO9001证书。' }, () => {});
  assert(unsupported.qualificationChecks.every((row) => row.status === 'manual'));
  assert(unsupported.qualificationChecks.every((row) => row.risk === '招标文件未找到相关内容，请手动查验'));
  const empty = await runRejectionItemCheck({ collectJsonResponse: async () => ({ requirements: [] }) }, { tenderContent: '只有报名时间。', bidContent: '方案正文' }, () => {});
  assert(empty.complianceMatrix.every((row) => row.status === 'unclear'));
  assert(empty.qualificationChecks.every((row) => row.status === 'manual'));
  const omitted = await scenario({ omit: true });
  assert.equal(omitted.complianceMatrix.find((row) => row.kind === 'format').status, 'unclear');
  assert.equal(omitted.scoringMatrix[0].status, 'unclear');
  const scores = normalizeScoringMatrix({ scoringMatrix: [
    { scoringItem: '主观方案', scoringRule: '优得10分', estimatedScore: 9, objective: false, status: '未覆盖' },
    { scoringItem: '报告', scoringRule: '每份2分', estimatedScore: 2, objective: true, scoreBasis: '一份合格报告×2分', status: 'covered' },
  ] });
  assert.equal(scores[0].estimatedScore, undefined);
  assert.equal(scores[0].status, 'missing', '未覆盖不能被覆盖关键字误判');
  assert.equal(scores[1].estimatedScore, 2);
  const sheets = rejectionSheets({ rejectionCheckResult: { ...result, status: 'success' } });
  assert.equal(sheets.find((item) => item.name === '资格条件').rows.length, 1, '正常项不导出');
  assert.equal(sheets.find((item) => item.name === '格式与框架异常').rows.length, 2);
  assert.equal(sheets.find((item) => item.name === '评分项覆盖').rows.length, 2);
  console.log('通过：全文跨段证据、格式缺备注、逐项完整性、原文引用校验、无证据不通过、主观分与未知分、异常导出。');
})().catch((error) => { console.error(error); process.exitCode = 1; });
