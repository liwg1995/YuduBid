const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { specialRequirements } = require('../electron/services/rejectionSpecialRequirements.cjs');
const { reviewVersion, resultMode } = require('../src/shared/utils/rejectionModes.mjs');

async function main() {
  const extracted = [
    '# 原文中明确提到的', '## 无效投标', '- **签署**：未签字则投标无效。',
    '- 未签字则投标无效。', '- 有效期：投标有效期短于120日历天的，投标无效。',
    '- 未提供不存在的证书则投标无效。', '## 废标项', '- 投标人不足3家，不进入解密程序。',
    '# 此类标书还可能涉及的', '## 无效投标', '- 重点补充：缺少经验材料则投标无效。',
    '- 经验补充中遗漏前缀则投标无效。',
  ].join('\n');
  const clauses = [
    '未签字则投标无效。', '|期限|投标有效期短于 120 日历<br>天的，投标无效。|',
    '提交联系人清单。', '7）★支持集群切换。',
  ];
  const tender = [
    '无关技术说明，不应上传。'.repeat(8500), ...clauses, '投标人不足3家，不进入解密程序。',
    '缺少经验材料则投标无效。', '经验补充中遗漏前缀则投标无效。', '未列入解析结果的材料缺失则投标无效。',
  ].join('\n');
  const input = { mode: 'special', tenderContent: tender, invalidBidAndRejectionItems: extracted,
    customCheckItems: '核对联系人\n没有依据的补充项', bidContent: '投标正文说明。\n'.repeat(8000) + '末段应答。' };
  const calls = [], logs = [];
  const service = { async collectJsonResponse({ logTitle, messages }) {
    calls.push(logTitle);
    const prompt = messages[0].content;
    assert.doesNotMatch(prompt, /无关技术说明|未列入解析结果|缺少经验材料|遗漏前缀|不存在的证书|没有依据|不足3家/);
    if (logTitle === '检索投标全文证据') {
      const batch = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
      assert.deepEqual(batch.map(item => item.quote).sort(), [...clauses].sort());
      return { emptyIds: batch.map(item => item.id) };
    }
    assert.equal(logTitle, '同类要求合并定稿');
    const items = JSON.parse(prompt.split('【逐项材料】')[1]);
    return { verdicts: items.map(item => ({ requirementId: item.id,
      complianceMatrix: [{ requirement: item.quote, response: '无应答', status: 'missing', evidence: '无' }] })) };
  }};
  const result = await runRejectionItemCheck(service, input, message => logs.push(message));
  const rows = result.complianceMatrix;
  assert.equal(rows.length, 7);
  assert.equal(rows.filter(row => row.status === 'unclear').length, 3);
  assert(rows.some(row => row.requirement.includes('不足3家') && row.response.includes('开标')));
  assert(rows.filter(row => row.status === 'missing').every(row => tender.includes(row.requirement)));
  assert.equal(calls.filter(title => title === '检索投标全文证据').length, 3);
  assert.equal(calls.filter(title => title === '同类要求合并定稿').length, 1);
  assert(logs.some(message => message.includes('复用已解析废标项')));
  assert(!logs.some(message => message.includes('建立招标要求清单')));

  // 同义转述只用来定位，定位到的原文不得被摘要替换。
  const original = '未在招标文件规定期限内提交保证金的，其投标无效。';
  const paraphrase = '- 保证金：未在规定期限内提交保证金的，投标无效。';
  assert.equal(specialRequirements(original, paraphrase, [])[0].quote, original);
  assert.equal(specialRequirements(original + '\n未在规定期限内提交保证金的，作无效投标处理。', paraphrase, [])[0].quote, null);
  const failIfCalled = { collectJsonResponse: async () => assert.fail('无可靠依据时禁止发起模型请求') };
  for (const content of ['- 有效期短于20日历天的，投标无效。', '- 原文未提及', '# 此类标书还可能涉及的\n- 经验风险']) {
    const check = await runRejectionItemCheck(failIfCalled, { ...input, customCheckItems: '',
      tenderContent: '有效期短于120日历天的，投标无效。', invalidBidAndRejectionItems: content }, () => {});
    assert.equal(check.complianceMatrix[0].status, 'unclear');
  }
  assert.notEqual(reviewVersion('special'), 'requirement-review-v4-special');
  for (const version of ['requirement-review-v4-special',reviewVersion('special')]) {
    assert.equal(resultMode(['bid', version, 'a','b','c'].join('\n---yibiao-rejection-check-input---\n')), 'special');
  }
  console.log('通过：专项本地复用、零招标清单请求、投标全文分段、去重、摘要定位、补充项、歧义与开标条件待核验。');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
