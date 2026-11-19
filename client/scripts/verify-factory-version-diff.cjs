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
  const { factoryVersionDiff } = require('../src/features/factory/factoryVersionDiff.ts');
  function check(before, after) {
    const result = factoryVersionDiff(before, after);
    const lines = (text) => text ? text.replace(/\r\n?/g, '\n').split('\n') : [];
    assert.deepEqual(result.rows.filter((row) => row.kind !== 'added').map((row) => row.text), lines(before));
    assert.deepEqual(result.rows.filter((row) => row.kind !== 'removed').map((row) => row.text), lines(after));
    assert.deepEqual(result.rows.filter((row) => row.oldLine).map((row) => row.oldLine), lines(before).map((_, i) => i + 1));
    assert.deepEqual(result.rows.filter((row) => row.newLine).map((row) => row.newLine), lines(after).map((_, i) => i + 1));
    return result;
  }
  assert.equal(check('', '').rows.length, 0);
  assert(check('第一行\r\n第二行', '第一行\n第二行').rows.every((row) => row.kind === 'same'));
  assert.deepEqual(check('范围\n旧正文\n结论', '范围\n新正文\n结论').rows.map((row) => row.kind), ['same', 'removed', 'added', 'same']);
  check('重复\n重复\n尾行\n', '重复\n新增\n重复\n尾行');
  check('<script>alert(1)</script>', '# 新版');
  const texts = ['', '甲', '甲\n乙', '乙\n甲\n乙', '\n', '甲\n甲\n'];
  for (const before of texts) for (const after of texts) check(before, after);
  const large = Array.from({ length: 1600 }, (_, i) => '旧' + i).join('\n');
  assert.equal(check(large, large.replaceAll('旧', '新')).coarse, true);
  assert.equal(check(large, large + '\n新增').coarse, false);
  console.log('版本对比：增删、重复行、空内容、换行、行号和长文档降级验证通过。');
} finally {
  if (originalLoader) require.extensions['.ts'] = originalLoader;
  else delete require.extensions['.ts'];
}
