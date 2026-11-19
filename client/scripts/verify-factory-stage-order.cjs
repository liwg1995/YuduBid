const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

// 直接加载 Renderer 的纯排序逻辑，验证拖动与按钮共用的依赖约束。
const originalLoader = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf-8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(result.outputText, filename);
};
try {
  const { moveFactoryStages } = require('../src/features/factory/factoryStageOrder.ts');
  const fixed = (id) => ({ id, label: id });
  const optional = (id, extra = {}) => ({ id, label: id, optional: true, ...extra });
  const stages = [
    fixed('analysis'), fixed('outline'), fixed('review'),
    optional('source'), optional('left'), optional('right', { parallelWith: 'left' }),
    optional('dependent', { condition: { sourceStepId: 'source', operator: 'has-output' } }),
    fixed('check'), fixed('final-review'),
  ];
  const ids = (result) => result.steps.map((stage) => stage.id);
  const original = JSON.stringify(stages);
  assert.equal(moveFactoryStages(stages, 0, 3), undefined);
  assert.equal(moveFactoryStages(stages, 4, 6), undefined);
  assert.match(moveFactoryStages(stages, 3, 5).error, /并行组之前或之后/);
  assert.match(moveFactoryStages(stages, 3, 9).error, /最终验收之前/);
  assert.match(moveFactoryStages(stages, 3, 7).error, /dependent.*source.*先执行/);
  assert.match(moveFactoryStages(stages, 6, 3).error, /dependent.*source.*先执行/);
  const moved = moveFactoryStages(stages, 5, 2);
  assert.deepEqual(ids(moved), ['analysis', 'outline', 'left', 'right', 'review', 'source', 'dependent', 'check', 'final-review']);
  assert.equal(moved.steps[3].parallelWith, 'left');
  const restored = moveFactoryStages(moved.steps, 2, 6);
  assert.deepEqual(ids(restored), stages.map((stage) => stage.id));
  assert.equal(JSON.stringify(stages), original);
  const groupDependency = stages.map((stage) => stage.id === 'right'
    ? { ...stage, condition: { match: 'all', rules: [{ sourceStepId: 'source', operator: 'has-output' }] } } : stage);
  assert.match(moveFactoryStages(groupDependency, 5, 2).error, /right.*source.*先执行/);
  const { connectFactoryStages } = require('../src/features/factory/factoryStageConnections.ts');
  const linked = connectFactoryStages(stages, 'source', 'left', 'parallel');
  assert(!('error' in linked));
  assert.equal(linked.steps[4].parallelWith, 'source');
  assert.equal(linked.steps[5].parallelWith, 'left');
  assert.equal(JSON.stringify(stages), original);
  assert.match(connectFactoryStages(stages, 'source', 'dependent', 'parallel').error, /条件来源/);
  assert.match(connectFactoryStages(stages, 'left', 'right', 'parallel').error, /同一执行组/);
  assert.match(connectFactoryStages(stages, 'source', 'outline', 'after').error, /关键步骤/);
  assert.match(connectFactoryStages(stages, 'analysis', 'left', 'parallel').error, /两个可选/);
  const sequential = connectFactoryStages(stages, 'analysis', 'left', 'after');
  assert.deepEqual(sequential.steps.slice(0, 3).map((step) => step.id), ['analysis', 'left', 'right']);
  const { reduceDraftHistory } = require('../src/features/factory/useFactoryDraftHistory.ts');
  let history = { value: { name: '', stages }, past: [], future: [] };
  const edit = (value, group, at) => { history = reduceDraftHistory(history, { type: 'edit', update: value, selection: 'source', group, at }); };
  edit({ name: 'a', stages }, 'name', 1000);
  edit({ name: 'ab', stages }, 'name', 1100);
  assert.equal(history.past.length, 1);
  history = reduceDraftHistory(history, { type: 'undo', selection: 'left' });
  assert.equal(history.value.name, '');
  assert.equal(history.selection, 'source');
  history = reduceDraftHistory(history, { type: 'redo', selection: 'source' });
  assert.equal(history.value.name, 'ab');
  assert.equal(history.selection, 'left');
  edit({ name: 'ab', stages: linked.steps }, undefined, 1200);
  history = reduceDraftHistory(history, { type: 'undo', selection: 'source' });
  assert.deepEqual(history.value.stages, stages);
  edit({ name: 'new branch', stages }, 'name', 1300);
  assert.equal(history.future.length, 0);
  const unchanged = history;
  history = reduceDraftHistory(history, { type: 'edit', update: history.value, selection: 'source', at: 1400 });
  assert.equal(history, unchanged);
  for (let i = 0; i < 120; i += 1) edit({ name: String(i), stages }, undefined, 2000 + i);
  assert.equal(history.past.length, 100);
  const { planFactoryStageRemoval } = require('../src/features/factory/factoryStageRemoval.ts');
  assert.equal(planFactoryStageRemoval(stages, 'analysis'), undefined);
  const removedSource = planFactoryStageRemoval(stages, 'source');
  assert.equal(removedSource.steps.find((step) => step.id === 'dependent').condition, undefined);
  assert.deepEqual(removedSource.conditionChanges, [{ id: 'dependent', label: 'dependent', removedRules: 1, remainingRules: 0 }]);
  const removedHead = planFactoryStageRemoval(stages, 'left');
  assert.equal(removedHead.steps.find((step) => step.id === 'right').parallelWith, undefined);
  const triple = [optional('head'), optional('middle', { parallelWith: 'head' }), optional('tail', { parallelWith: 'middle' })];
  assert.equal(planFactoryStageRemoval(triple, 'middle').steps[1].parallelWith, 'head');
  assert.equal(planFactoryStageRemoval(triple, 'tail').steps[1].parallelWith, 'head');
  for (const match of ['all', 'any']) {
    const withConditions = [...stages, optional('conditions', { condition: { match, rules: [
      { sourceStepId: 'source', operator: 'has-output' }, { sourceStepId: 'analysis', operator: 'contains', keyword: '保留关键词' },
    ] } })];
    const plan = planFactoryStageRemoval(withConditions, 'source');
    const condition = plan.steps.at(-1).condition;
    assert.equal(condition.match, match);
    assert.equal(condition.rules.length, 1);
    assert.equal(condition.rules[0].keyword, '保留关键词');
  }
  assert.equal(JSON.stringify(stages), original);
  const { validateFactoryTemplate, factoryTemplateChanges } = require('../src/features/factory/factoryTemplateValidation.ts');
  const base = { name: '模板', description: '', instructions: '', steps: [
    { id: 'analysis', label: '分析', instruction: '分析内容' }, { id: 'final-review', label: '验收', review: true },
  ] };
  assert.equal(validateFactoryTemplate(base, base.steps).length, 0);
  const invalid = { ...base, name: '', steps: [base.steps[0], {
    id: 'optional_test_invalid', optional: true, label: '', instruction: '',
    condition: { sourceStepId: 'missing', operator: 'contains', keyword: '' },
  }, base.steps[1]] };
  const problems = validateFactoryTemplate(invalid, base.steps);
  assert.deepEqual(problems.map((issue) => issue.field), ['template-name','step-name','step-text','condition-source-0','condition-keyword-0']);
  const changeSummary = factoryTemplateChanges(base, invalid);
  assert.equal(changeSummary.added.length, 1);
  assert.equal(changeSummary.settingsChanged, true);
  assert.equal(changeSummary.orderChanged, false);
  assert.equal(factoryTemplateChanges(base, base).modified.length, 0);
  console.log('步骤排序：关键步骤保护、并行组整体移动、汇合边界、条件依赖、原草稿保护及撤销重做通过。');
} finally {
  if (originalLoader) require.extensions['.ts'] = originalLoader;
  else delete require.extensions['.ts'];
}
