const operators = new Set(['has-output', 'contains', 'not-contains']);

function normalizeRule(input, preceding) {
  const source = preceding.get(input?.sourceStepId);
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

function normalizeCondition(input, preceding) {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'object' || !('match' in input || 'rules' in input)) return normalizeRule(input, preceding);
  if (!['all', 'any'].includes(input.match) || !Array.isArray(input.rules) || !input.rules.length) {
    throw new Error('请选择条件组合方式并至少配置一条条件。');
  }
  return { match: input.match, rules: input.rules.map((rule) => normalizeRule(rule, preceding)) };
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

function checkConditionSet(condition, evaluate) {
  if (!('rules' in condition)) return evaluate(condition);
  const rules = condition.rules.map(evaluate);
  const count = rules.filter((rule) => rule.passed).length;
  const passed = condition.match === 'all' ? count === rules.length : count > 0;
  return {
    match: condition.match, rules, passed,
    reason: (condition.match === 'all' ? '需全部满足' : '需任一满足') + '，实际满足 ' + count + ' / ' + rules.length + ' 条。',
  };
}

module.exports = { normalizeCondition, checkCondition, checkConditionSet };
