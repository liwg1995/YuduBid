const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientDir = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(clientDir, 'package.json'), 'utf-8'));
const packagedFiles = packageJson.build?.files || [];
const runtimeAssets = { win: 'assets/icon.ico', mac: 'assets/icon_256.png', linux: 'assets/icon_256.png' };
const buildAssets = [packageJson.build?.win?.icon, packageJson.build?.mac?.icon];

assert.ok(!packagedFiles.includes('assets/**/*'), '不应将整个 assets 目录复制进应用');
for (const [platform, relativePath] of Object.entries(runtimeAssets)) {
  // electron-builder 里仅有排除规则的独立平台清单会隐式包含整个项目。
  const platformFiles = packageJson.build[platform].files;
  assert.ok(platformFiles.includes(relativePath), `${platform} 运行时资源未加入打包清单：${relativePath}`);
  assert(!platformFiles.includes('**/*') && !platformFiles.includes('assets/**/*'), '平台清单不应包含整个项目或素材目录');
  assert.ok(fs.existsSync(path.join(clientDir, relativePath)), `运行时资源不存在：${relativePath}`);
}
for (const relativePath of buildAssets) {
  assert.ok(relativePath, '平台构建图标未配置');
  assert.ok(fs.existsSync(path.join(clientDir, relativePath)), `平台构建图标不存在：${relativePath}`);
}

const mainSource = fs.readFileSync(path.join(clientDir, 'electron', 'main.cjs'), 'utf-8');
assert.match(mainSource, /assets\/icon\.ico/, 'Main 未引用 Windows 运行时图标');
assert.match(mainSource, /assets\/icon_256\.png/, 'Main 未引用 Linux 运行时图标');

console.log('[asset-packaging-verify] passed', JSON.stringify({
  runtimeAssets,
  buildAssets,
  excludedAssetGlob: 'assets/**/*',
}));
