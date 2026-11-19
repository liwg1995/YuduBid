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
  console.log('步骤排序：关键步骤保护、并行组整体移动、汇合边界、条件依赖与原草稿保护通过。');
} finally {
  if (originalLoader) require.extensions['.ts'] = originalLoader;
  else delete require.extensions['.ts'];
}
