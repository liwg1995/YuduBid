const assert = require('node:assert/strict');
const { prepareCommitment, checkCommitment } = require('../electron/services/rejectionCommitment.cjs');
const { verifyEntries } = require('../electron/services/rejectionEvidence.cjs');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets, createXlsx } } = require('../electron/services/checkResultExportService.cjs');
const { requirementRisk } = require('../src/shared/utils/rejectionRisk.mjs');
const fixed = '本公司承诺提供三年免费保修服务。';
function compare(actual, { quote = fixed, expected = [fixed], records, unverified = false, variables = false, status = 'met' } = {}) {
 const req = { id: 'c', kind: 'format', quote, requirement: quote, commitmentRequired: true, commitmentTexts: expected, commitmentHasVariables: variables };
 req.commitment = prepareCommitment(req);
 const row = { kind: 'format', status, requirement: quote, response: '模型称满足' };
 checkCommitment({ req, row, records: records ?? (actual ? [{ quotes: [actual], commitmentQuotes: [actual] }] : []), bidContent: actual, unverified });
 return row;
}
assert.equal(compare(fixed).commitmentCheck.status, 'exact');
assert.equal(compare('本公司承诺\n提供三年免费保修服务。').commitmentCheck.status, 'exact');
for (const actual of [fixed.replace('三', '二'), fixed.replace('免费', ''), fixed.replace('。', '；'), fixed + '但仅提供一次服务。']) {
 const row = compare(actual);
 assert.equal(row.status, 'partial', actual);
 assert.equal(row.commitmentCheck.status, 'mismatch');
 assert(requirementRisk(row).rejectionRisk, '承诺格式项同样强调废标风险');
}
assert.equal(compare('', { status: 'missing' }).commitmentCheck.status, 'missing');
assert.equal(compare('', { quote:'须提供承诺函。', expected:[], status:'missing' }).commitmentCheck.status,'missing','无固定模板的承诺函也必须提交');
assert.equal(compare('承诺函目录', { records: [{ quotes: ['承诺函目录'], commitmentQuotes: [] }] }).status, 'unclear');
assert.equal(compare(fixed, { unverified: true }).status, 'unclear');
const clippedReq = { kind: 'format', quote: fixed, commitmentRequired: true, commitmentTexts: [fixed] };clippedReq.commitment=prepareCommitment(clippedReq);
const clippedRow={status:'met'};checkCommitment({req:clippedReq,row:clippedRow,records:[{commitmentQuotes:[fixed]}],bidContent:fixed+'但限于首年。'});assert.equal(clippedRow.status,'unclear','截断附加条件的引文不能通过');
assert.equal(compare(fixed, { expected: ['凭空编造的承诺'] }).status, 'unclear');
assert.equal(compare(fixed, { expected: [] }).status, 'unclear');
assert.equal(compare(fixed, { variables: true }).status, 'unclear');
const scoreReq={kind:'scoring',quote:fixed,commitmentRequired:true,commitmentTexts:[fixed]};scoreReq.commitment=prepareCommitment(scoreReq);const scoreRow={status:'covered',estimatedScore:2};const scoreActual=fixed.replace('三年','二年');checkCommitment({req:scoreReq,row:scoreRow,records:[{commitmentQuotes:[scoreActual]}],bidContent:scoreActual});assert.equal(scoreRow.status,'partial');assert.equal(scoreRow.estimatedScore,undefined,'承诺不符不能继续估分');
const first = fixed + '本公司承诺按期交付。';
assert.equal(compare(fixed, { quote: first, expected: [fixed, '本公司承诺按期交付。'] }).status, 'partial');
assert.equal(compare(first, { quote: first, expected: [fixed, '本公司承诺按期交付。'] }).commitmentCheck.status, 'exact');
const invalid = verifyEntries({ evidence: [{ id: 'c', quotes: ['投标正文'], commitmentQuotes: [fixed] }] }, [{ id: 'c' }], '投标正文', true);
assert(invalid[0].invalid, '承诺证据不得伪造或从招标原文挪用');
async function integration(actual, { invalidQuote = false } = {}) {
 const checkpoints = [];
 const result = await runRejectionItemCheck({ collectJsonResponse: async ({ messages, logTitle }) => {
  const prompt = messages[0].content;
  if (logTitle === '建立招标要求清单') return { requirements: [{ kind: 'format', requirement: fixed, quote: fixed, commitmentRequired: true, commitmentTexts: [fixed] }] };
  if (/投标.*证据/.test(logTitle)) {
   const [req] = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
   return { evidence: [{ id: req.id, quotes: actual ? [invalidQuote ? '不存在的文字' : actual] : [], commitmentQuotes: actual ? [invalidQuote ? '不存在的文字' : actual] : [], location: '承诺函正文' }] };
  }
  const req = JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
  return { requirementId: req.id, complianceMatrix: [{ requirement: fixed, response: '语义相同，满足要求', evidence: '承诺函正文', status: actual ? 'met' : 'missing' }] };
 } }, { mode: 'full', tenderContent: fixed, bidContent: actual || '只有其他方案正文。' }, () => {}, checkpoint => checkpoints.push(checkpoint));
 const row = result.complianceMatrix.find(row => row.commitmentCheck);
 assert(row, '逐字核验结果进入权威矩阵');
 return row;
}
async function checkDuration(commitmentRequired, quote = '承诺工期超过 90 个日历日，或技术文件出现投标人名称的，按无效投标处理。', bidContent = '示例乙方信息技术有限公司承诺在合同签订后 120 个日历日内完成部署和验收。', status = 'partial') {
 const result = await runRejectionItemCheck({ collectJsonResponse: async ({ messages, logTitle }) => {
  const prompt = messages[0].content;
  if (logTitle === '建立招标要求清单') return { requirements: [{ kind: 'mandatory', quote, requirement: quote, commitmentRequired, commitmentTexts: [] }] };
  if (/投标.*证据/.test(logTitle)) {
   const [req] = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
   return { evidence: [{ id: req.id, quotes: [bidContent], location: '应答正文' }] };
  }
  const req = JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
  return { requirementId: req.id, complianceMatrix: [{ requirement: quote, response: status === 'met' ? '满足' : '120 日超过上限 90 日', evidence: bidContent, status }] };
 } }, { mode: 'full', tenderContent: quote, bidContent }, () => {}, () => {});
 return result.complianceMatrix.find(row => row.requirement === quote);
}
(async () => {
 for (const required of [undefined, false, true]) {
  const row = await checkDuration(required);
  assert.equal(row.status, 'partial');
  assert.equal(row.commitmentCheck?.status, required ? 'unverifiable' : undefined);
  assert.equal(row.response, '120 日超过上限 90 日');
  assert(requirementRisk(row).rejectionRisk);
  const sheet = rejectionSheets({ rejectionCheckResult: { complianceMatrix: [row] } }).find(sheet => sheet.name === '强制响应异常');
  assert.equal(sheet.cellStyles['1,4'], 3);
  assert(sheet.rows[1].includes(row.response));
  assert(sheet.rows[1][sheet.rows[0].indexOf('风险提示')].includes('废标风险'));
  if (required) assert(sheet.rows[1].includes(row.commitmentCheck.message));
 }
 for (const [quote, actual] of [['承诺工期不得超过90个日历日。', '承诺工期为120个日历日。'], ['投标报价不超过100万元。', '投标报价为110万元。'], ['人员数量不少于5人。', '人员数量为3人。']]) {
  assert.equal((await checkDuration(false, quote, actual, 'met')).status, 'partial');
 }
 assert.equal((await checkDuration(false, '投标报价不超过100万元。', '投标报价为110元。', 'met')).status, 'met', '不比较不同单位');
 assert.equal((await checkDuration(false, '承诺工期不得超过90天。', '承诺工期为90天。', 'met')).status, 'met');

 const good = await integration(fixed);assert.equal(good.status, 'met');
 const changed = await integration(fixed.replace('三年', '二年'));assert.equal(changed.status, 'partial', '覆盖模型的语义满足结论');
 assert.equal((await integration('')).status, 'missing');
 assert.equal((await integration(fixed, { invalidQuote: true })).status, 'unclear');
 const sheets = rejectionSheets({ rejectionCheckResult: { complianceMatrix: [changed] } });
 const sheet = sheets.find(sheet => sheet.name === '格式与框架异常');
 assert(sheet.rows[1][sheet.rows[0].indexOf('招标承诺正文')].includes(fixed));
 assert(sheet.rows[1][sheet.rows[0].indexOf('投标承诺正文')].includes('二年'));
 assert.equal(sheet.cellStyles['1,4'], 4);
 assert(createXlsx(sheets).length > 1000);
 console.log('通过：承诺逐字一致、一字变更、漏字、标点、附加条件、多段缺漏、缺失、目录/扫描线索、填写变量、无效证据、模型误判拦截、矩阵与Excel完整原文及风险标记。');
})().catch(error => { console.error(error); process.exitCode = 1; });
