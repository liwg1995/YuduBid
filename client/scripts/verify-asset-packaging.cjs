const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadImage } = require('@napi-rs/canvas');
const { names, icoPng, icnsPng, macSizes, visibleBounds } = require('./update-app-icons.cjs');
const { getIconPath } = require('../electron/services/appIconService.cjs');

const clientDir = path.resolve(__dirname, '..');
const { build } = JSON.parse(fs.readFileSync(path.join(clientDir, 'package.json'), 'utf-8'));
const read = file => fs.readFileSync(path.join(clientDir, file));
const runtimeAssets = {
  win: ['assets/icon.ico', 'assets/icons/win/*.ico'],
  mac: ['assets/dock/*.png'],
  linux: ['assets/icon_256.png'],
};

assert.equal(build.win.icon, 'assets/icon.ico');
assert.equal(build.mac.icon, 'assets/icon.icns');
assert.ok(!build.files.includes('assets/**/*'), '不应将整个 assets 目录复制进应用');
for (const [platform, patterns] of Object.entries(runtimeAssets)) {
  // electron-builder 里仅有排除规则的独立平台清单会隐式包含整个项目。
  const files = build[platform].files;
  for (const pattern of patterns) assert.ok(files.includes(pattern), `${platform} 运行时资源未加入打包清单：${pattern}`);
  assert(!files.includes('**/*') && !files.includes('assets/**/*'), '平台清单不应包含整个项目或素材目录');
}

const main = read(build.win.icon);
assert(main.equals(read('assets/yibiao_256.ico')), '旧版入口未同步主图标');
for (const size of [16, 24, 32, 48, 64, 128, 256]) {
  assert(icoPng(main, size).equals(read(`assets/icon_${size}.png`)), `主图标 ${size}px 图层不一致`);
}
assert(icnsPng(read(build.mac.icon)).equals(read('assets/dock/main.png')), 'macOS 主图标与 Dock 图标不一致');
assert.equal(getIconPath('main', 'linux'), path.join(clientDir, 'assets/icon_256.png'));
assert.equal(getIconPath('../icon', 'win32'), null);
assert.equal(getIconPath('__proto__', 'darwin'), null);

for (const platform of ['win32', 'darwin']) {
  const seen = [];
  for (const name of names) {
    const file = getIconPath(name, platform);
    const expected = platform === 'darwin' ? `assets/dock/${name}.png`
      : name === 'main' ? build.win.icon : `assets/icons/win/${name}.ico`;
    assert.equal(file, path.join(clientDir, expected));
    const data = fs.readFileSync(file);
    if (platform === 'win32') {
      const png = name === 'main' ? 'assets/icon_128.png' : `assets/icons/win/${name}.png`;
      assert(icoPng(data, 128).equals(read(png)), `${name} 的 ICO 与界面图标不一致`);
    } else {
      assert.ok(!data.equals(read(`assets/icons/mac/${name}.png`)), '不能用界面图标替代带留白的 Dock 图标');
    }
    assert(!seen.some(other => other.equals(data)), `${platform} 的 ${name} 与其他图标重复`);
    seen.push(data);
  }
  assert.equal(seen.length, 6, `${platform} 应有六款不同图标`);
}
async function verifyMacIcons() {
  const icns = read(build.mac.icon);
  const frames = Object.entries(macSizes).map(([type, size]) => [type, size, icnsPng(icns, type)]);
  for (const name of names) frames.push([name, 256, read(`assets/dock/${name}.png`)]);
  for (const [label, size, png] of frames) {
    const image = await loadImage(png);
    assert.equal(image.width, size);
    assert.equal(image.height, size);
    const box = visibleBounds(image);
    assert(Math.abs(Math.max(box.width, box.height) - size * 840 / 1024) <= 1, `${label} 图标可见尺寸异常`);
    if (size === 256) {
      assert(Math.abs(box.height - 207) <= 2, `${label} Dock 图标主体高度异常`);
    }
    assert(Math.abs(box.centerX - size / 2) <= 1 && Math.abs(box.centerY - size / 2) <= 1, `${label} 图标未居中`);
  }
}
verifyMacIcons().then(() => console.log('[asset-packaging-verify] passed', runtimeAssets));
