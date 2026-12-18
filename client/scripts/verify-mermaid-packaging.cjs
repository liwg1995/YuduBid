const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientDir = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(clientDir, 'package.json'), 'utf-8'));
const sourcePath = path.join(clientDir, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
const resourceEntry = packageJson.build?.extraResources?.find((entry) => (
  entry?.from === 'node_modules/mermaid/dist/mermaid.min.js'
));

assert.equal(packageJson.dependencies?.mermaid, undefined, 'Mermaid 不应作为生产依赖打入应用');
assert.ok(packageJson.devDependencies?.mermaid, 'Mermaid 必须保留为 Renderer 构建依赖');
assert.equal(resourceEntry?.to, 'mermaid/mermaid.min.js', 'Mermaid 独立资源目标路径不正确');
assert.ok(packageJson.build?.files?.includes('src/shared/utils/mermaidSource.mjs'), '打包应用必须包含 Main 与 Renderer 共用的 Mermaid 兼容规则');
assert.ok(fs.existsSync(sourcePath), `Mermaid 浏览器资源不存在：${sourcePath}`);

for (const file of ['src/shared/utils/expansionText.mjs','src/shared/prompts/bidFigure.cjs',
  'src/shared/utils/planChapters.mjs','src/shared/prompts/planOverviewPrompts.cjs']) {
  assert.ok(packageJson.build.files.includes(file) && fs.existsSync(path.join(clientDir,file)), '缺少方案生成依赖 ' + file);
}
assert.ok(packageJson.dependencies['@antv/infographic']);
assert.ok(require.resolve('@antv/infographic/ssr'));
const source = fs.readFileSync(sourcePath, 'utf-8');
assert.ok(source.length > 1_000_000, 'Mermaid 浏览器资源大小异常');
assert.match(source.slice(0, 500), /mermaid/i, 'Mermaid 浏览器资源内容异常');

console.log('[mermaid-packaging-verify] passed', JSON.stringify({
  version: require(path.join(clientDir, 'node_modules', 'mermaid', 'package.json')).version,
  sourceBytes: Buffer.byteLength(source),
  target: resourceEntry.to,
}));
