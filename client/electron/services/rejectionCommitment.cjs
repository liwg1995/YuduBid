const { verifyQuote } = require('./rejectionEvidence.cjs');
const compact = text => String(text || '').replace(/[\s\u200b\ufeff]/gu, '');

function prepareCommitment(req) {
  // “承诺工期”“承诺报价”本身是履约指标。只有材料、固定正文或明确要求才启动逐字核验。
  const values = req.commitmentTexts;
  const required = req.commitmentRequired === true || req.commitmentHasVariables === true ||
    (values !== undefined && (!Array.isArray(values) || values.length > 0)) ||
    /(?:承诺|声明|保证)(?:书|函|原文|正文|模板)|(?:书面|郑重)(?:承诺|声明)|(?:承诺|声明)[：:]|(?:提交|提供|出具).{0,12}(?:承诺|声明)/u.test(compact(req.quote));
  if (!required || !['format', 'mandatory', 'qualification', 'scoring'].includes(req.kind)) return { required: false, expected: [] };
  const expected = [];
  let invalid = values !== undefined && !Array.isArray(values);
  for (const text of Array.isArray(values) ? values : []) {
    const verified = typeof text === 'string' && text.trim() ? verifyQuote(req.quote, text) : null;
    if (!verified) invalid = true;
    else if (!expected.includes(verified)) expected.push(verified);
  }
  return { required, expected, invalid, variables: req.commitmentHasVariables === true || expected.some(text => /_{2,}|（[^）]*(?:填写|单位名称|投标人名称|日期)[^）]*）|\([^)]*(?:填写|单位名称|投标人名称|日期)[^)]*\)/.test(text)) };
}

function checkCommitment({ req, row, records, bidContent, unverified }) {
  const spec = req.commitment;
  if (!spec?.required) return;
  const substantiveGap = row.status === 'partial' && !unverified && records.some(record => record.quotes?.length);
  const actual = [...new Set(records.flatMap(record => record.commitmentQuotes || []))];
  const manual = req.kind === 'qualification' ? 'manual' : 'unclear';
  // A quoted fixed substring is not a complete promise if the same paragraph
  // continues with additional conditions. Do not silently approve a clipped quote.
  const clipped = actual.some(text => {
    const verified = verifyQuote(bidContent, text);
    if (!verified) return true;
    const start = bidContent.indexOf(verified), end = start + verified.length;
    const before = bidContent.slice(bidContent.lastIndexOf('\n', start - 1) + 1, start).trim();
    const after = bidContent.slice(end, bidContent.indexOf('\n', end) < 0 ? undefined : bidContent.indexOf('\n', end)).trim();
    return Boolean(before || after);
  });
  let status = 'unverifiable', message;
  const missing = spec.expected.filter(text => !actual.some(value => compact(value).includes(compact(text))));
  const exact = compact(actual.join('')) === compact(spec.expected.join('')) || (spec.expected.every(text => actual.some(value => compact(value) === compact(text))) && actual.every(value => spec.expected.some(text => compact(value) === compact(text))));
  if (!unverified && !spec.invalid && !records.length && row.status === 'missing' && !spec.expected.some(text => verifyQuote(bidContent, text))) {
    status = 'missing';
    message = '承诺内容缺失：已检索投标全文，未取得应提交的承诺正文或提交线索，存在废标风险。';
  } else if (unverified || clipped || spec.invalid || spec.variables || !spec.expected.length) {
    message = '承诺逐字核验未完成：模板含可填写变量、固定正文未明确提取或原文证据不完整，须人工核对，不能判为一致。';
    row.status = manual;
  } else if (exact && actual.length) {
    status = 'exact';
    message = '已核对全部固定承诺正文，逐字一致（仅忽略排版空白，不以同义改写放宽标准）。';
    // Exact text does not establish applicability, signatures or other conditions.
  } else if (actual.length) {
    status = 'mismatch';
    row.status = 'partial';
    const expected = compact(missing[0] || spec.expected[0]);
    const candidate = actual.map(compact).find(value => value.startsWith(expected.slice(0, Math.min(6, expected.length)))) || compact(actual[0]);
    let index = 0;
    while (index < expected.length && index < candidate.length && expected[index] === candidate[index]) index += 1;
    message = `承诺固定正文不一致或不完整：${missing.length || 1}/${spec.expected.length}段存在增删或改写。首个差异参考第${index + 1}字，要求“${expected.slice(index, index + 18) || '（正文结束）'}”，投标“${candidate.slice(index, index + 18) || '（正文缺失）'}”。须恢复完整承诺内容，存在废标风险。`;
  } else {
    row.status = manual;
    message = '未取得可逐字核验的承诺正文；标题、目录或附件线索不能代替承诺内容，须人工核对。';
  }
  if (req.kind === 'scoring' && status !== 'exact') row.estimatedScore = undefined;
  row.commitmentCheck = { status, expected: spec.expected, actual, message };
  // 逐字校验有独立的详情与导出列，不能用它覆盖已由原文支持的异常、原因和整改建议。
  if (substantiveGap) {
    row.status = 'partial';
    return;
  }
  if (status !== 'exact') {
    row.risk = message;
    if (req.kind === 'scoring') { row.gap = message; row.response = message; row.suggestion = '逐字核对并补齐招标要求的完整承诺正文，修改后重新检查。'; }
    else if (req.kind !== 'qualification') row.response = message;
    else row.suggestion = '逐字核对并补齐招标要求的完整承诺正文，修改后重新检查。';
  }
}
module.exports = { prepareCommitment, checkCommitment };
