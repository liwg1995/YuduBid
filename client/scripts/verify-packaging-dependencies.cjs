const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');

async function verify() {
  // 从实际调用方解析，避免测试通过但打包工具仍加载嵌套的旧依赖。
  const fromBuilder = createRequire(require.resolve('app-builder-lib'));
  const asar = fromBuilder('@electron/asar');
  const fromInstaller = createRequire(require.resolve('electron-winstaller'));
  const temp = fromInstaller('temp').track();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '禹都 打包-'));
  try {
    const source = path.join(root, '素材');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, '章节.txt'), '交付验收', 'utf8');
    fs.writeFileSync(path.join(source, '跳过.tmp'), '忽略', 'utf8');
    const output = path.join(root, '示例.asar');
    await asar.createPackageWithOptions(source, output, { globOptions: { ignore: '**/*.tmp' } });
    assert.equal(asar.extractFile(output, '章节.txt').toString('utf8'), '交付验收');
    assert(!asar.listPackage(output).some(name => name.endsWith('.tmp')));
    assert.equal(typeof fromBuilder('@electron/universal').makeUniversalApp, 'function');
    assert(fromBuilder('minimatch').minimatch('dist/章节.js', 'dist/**/*.js'));

    // temp 在主动清理和进程退出时分别使用回调与同步接口。
    for (const sync of [false, true]) {
      const dir = await temp.mkdir({ dir: root, prefix: '安装[1]-' });
      const sibling = dir.replace('[1]', '1');
      fs.mkdirSync(sibling);
      fs.writeFileSync(path.join(dir, '中文文件.txt'), '示例', 'utf8');
      if (sync) temp.cleanupSync();
      else await temp.cleanup();
      assert(!fs.existsSync(dir), '应清理已登记的非空目录');
      assert(fs.existsSync(sibling), '路径中的方括号不能作为通配符');
    }
    console.log('打包依赖验证通过，包含 ASAR 读写、文件筛选和临时目录清理。');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

verify().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
