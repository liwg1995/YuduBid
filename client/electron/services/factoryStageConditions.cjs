const operators = new Set(['has-output', 'contains', 'not-contains']);

function normalizeCondition(input, preceding) {
  if (input === undefined || input === null) return undefined;
  const source = preceding.get(input.sourceStepId);
  if (!source || source.review) throw new Error('执行条件须引用当前步骤之前的产物生成步骤。');
  if (!operators.has(input.operator)) throw new Error('执行条件的判断方式无效。');

  const rule = { sourceStepId: source.id, operator: input.operator };
  if (input.operator !== 'has-output') {
    const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : '';
    if (!keyword || keyword.length > 200) throw new Error('条件关键词须填写且不超过 200 字。');
    rule.keyword = keyword;
  }
  return rule;
}

function checkCondition(rule, source, outputId, content) {
  const label = '「' + source.label + '」';
  const check = { sourceStepId: source.id, sourceOutputId: outputId };
  if (!content.trim()) return { ...check, passed: false, reason: label + '未产生可用产物。' };
  if (rule.operator === 'has-output') return { ...check, passed: true, reason: label + '已产生可用产物。' };

  const contains = content.includes(rule.keyword);
  const passed = rule.operator === 'contains' ? contains : !contains;
  return {
    ...check,
    passed,
    reason: label + '的产物' + (contains ? '包含' : '未包含') + '「' + rule.keyword + '」。',
  };
}

module.exports = { normalizeCondition, checkCondition };
