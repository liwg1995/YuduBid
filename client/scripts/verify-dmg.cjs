'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Arch } = require('electron-builder');
const { loadImage } = require('@napi-rs/canvas');
const { build, version } = require('../package.json');
const afterPack = require(path.resolve(__dirname, '..', build.afterPack));

async function main() {
  const { productName, dmg } = build;
  assert.equal(productName, '禹都AI解决方案助手');
  assert.equal(dmg.contents.length, 2);
  const [app, folder] = dmg.contents;
  assert.equal(app.type, 'file');
  assert.equal(app.path, undefined);
  assert.equal(folder.type, 'link');
  assert.equal(folder.path, '/Applications');
  assert.equal(app.y, folder.y);
  assert.equal(app.x + folder.x, 720);
  assert(app.x + dmg.iconSize / 2 < 269 && folder.x - dmg.iconSize / 2 > 444, '图标与拖拽箭头重叠');

  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dmg-星轨-'));
  try {
    const packager = { appInfo: { productName, version } };
    const context = { electronPlatformName: 'darwin', packager, outDir };
    const zip = { name: 'zip', options: {} };
    await afterPack({ ...context, arch: Arch.arm64, targets: [zip] });
    assert.deepEqual(await fs.readdir(outDir), [], '非 DMG 目标不应生成背景');

    async function generate(arch) {
      const target = { name: 'dmg', options: { ...dmg } };
      await afterPack({ ...context, arch, targets: [zip, target] });
      const file = target.options.background;
      const standard = await fs.readFile(file);
      const retina = await fs.readFile(path.join(path.dirname(file), 'background@2x.png'));
      for (const [scale, data] of [[1, standard], [2, retina]]) {
        const image = await loadImage(data);
        assert.equal(image.width, 720 * scale);
        assert.equal(image.height, 424 * scale);
      }
      return { file, standard };
    }
    const arm = await generate(Arch.arm64);
    const intel = await generate(Arch.x64);
    assert.notEqual(arm.file, intel.file);
    assert(!arm.standard.equals(intel.standard), '两种芯片的标注应有区别');
    assert(arm.standard.equals(await fs.readFile(arm.file)), '双架构打包不能相互覆盖');
    packager.appInfo.version = version + '-test.1';
    const preview = await generate(Arch.arm64);
    assert(!arm.standard.equals(preview.standard), '版本号应随打包版本更新');
    assert.deepEqual(zip.options, {});
    console.log('DMG 产品全称、拖拽布局、普通屏与 Retina 背景、双架构及版本切换验证通过');
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
