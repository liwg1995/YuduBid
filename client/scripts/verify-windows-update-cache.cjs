'use strict';

// 仅在临时目录创建文本样本。模拟已有安装、取消、升级与“立即启动”时的文件占用。
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

async function verify(root) {
  const modulePath = require.resolve('../electron/services/windowsUpdateCache.cjs');
  const localRequire = createRequire(modulePath);
  const service = { exports: {} };
  const platform = { platform: 'win32' };
  const files = { ...fs };
  const waits = [];
  const mocks = {
    'node:fs/promises': files,
    'node:timers/promises': { setTimeout: async ms => { waits.push(ms); } },
  };
  vm.runInNewContext(await fs.readFile(modulePath, 'utf8'), {
    module: service, process: platform, require: name => mocks[name] || localRequire(name),
  }, { filename: modulePath });
  const { prepareWindowsLauncher, cleanupWindowsUpdateCache } = service.exports;
  const updates = path.join(root, 'updates');
  const launcher = path.join(updates, 'YuDuBid-Setup.exe');
  const exe = path.join(root, '禹都AI解决方案助手.exe');
  const uninstaller = path.join(root, 'Uninstall 禹都AI解决方案助手.exe');
  let version = '0.14.1';
  const app = { isPackaged: true, getVersion: () => version, getPath: key => key === 'exe' ? exe : root };
  const warnings = [];
  const logger = { info() {}, warning: event => warnings.push(event) };
  const clean = () => cleanupWindowsUpdateCache(app, logger);
  const prepare = file => prepareWindowsLauncher(app, file, logger);
  const missing = file => assert.rejects(fs.lstat(file), { code: 'ENOENT' });
  const create = async (v, folder = path.join(updates, v.replace('+', '_'))) => {
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, 'YuDuBid-' + v + '-win-x64.exe');
    await fs.writeFile(file, v, 'utf8');
    return file;
  };
  const older = await create('0.11.1');
  const current = await create('0.14.1');
  const next = await create('0.14.2');
  const metadata = await create('0.14.1+abc.1');
  const prerelease = await create('0.14.1-rc.1');
  const other = path.join(path.dirname(older), '其他.exe');
  await fs.writeFile(other, 'keep', 'utf8');
  const unrelated = [
    other, await create('0.14'), await create('0.1.0', path.dirname(older)),
    await create('0.14.0', path.join(root, 'Downloads')),
  ];
  const outside = path.join(root, 'outside');
  const external = await create('0.12.0', outside);
  await fs.symlink(outside, path.join(updates, '0.12.0'), 'junction');
  unrelated.push(external);
  await clean(); // ZIP 便携版
  await fs.access(current);
  await fs.writeFile(uninstaller, 'installed', 'utf8');
  platform.platform = 'darwin';
  await clean();
  await fs.access(current);
  platform.platform = 'win32';
  app.isPackaged = false;
  await clean();
  await fs.access(current);
  app.isPackaged = true;
  version = 'invalid';
  await clean();
  await fs.access(current);

  version = '0.14.1';
  assert.equal(await prepare(next), launcher);
  assert.equal(await prepare(next), launcher);
  assert.equal(await fs.readFile(launcher, 'utf8'), '0.14.2');
  await clean();
  for (const file of [current, older, metadata, prerelease, launcher, path.dirname(current)]) await missing(file);
  for (const file of [...unrelated, next]) await fs.access(file);
  assert.equal(await prepare(next), launcher);
  assert.deepEqual(warnings, []);

  version = '0.14.2';
  files.unlink = async file => {
    if (file === launcher && waits.length < 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return fs.unlink(file);
  };
  await clean();
  assert.deepEqual(waits, [1000, 3000]);
  await missing(next);
  await missing(launcher);
  const newer = await create('0.14.3');
  assert.equal(await prepare(newer), launcher, '跨版本复用同一安装器路径');
  version = '0.14.3';
  files.unlink = async () => { throw Object.assign(new Error('busy'), { code: 'EPERM' }); };
  await clean();
  assert.deepEqual(warnings, ['update-installer-cleanup-deferred']);
  await fs.access(newer);
  files.unlink = fs.unlink;
  await clean();
  await missing(newer);
  await missing(launcher);

  const last = await create('0.14.4');
  await fs.writeFile(launcher, 'foreign', 'utf8');
  assert.equal(await prepare(last), last, '同名文件不得覆盖或执行');
  version = '0.14.4';
  await clean();
  assert.equal(await fs.readFile(launcher, 'utf8'), 'foreign');
  await missing(last);
  await fs.unlink(launcher);
  const fallback = await create('0.14.5');
  files.link = async () => { throw Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }); };
  assert.equal(await prepare(fallback), fallback);
  await missing(launcher);
  for (const file of unrelated) await fs.access(file);

  await fs.rename(updates, path.join(root, 'old'));
  await fs.symlink(outside, updates, 'junction');
  // 不通过以根目录联接方式映射的更新目录删除外部文件。
  const linked = await create('0.10.0', path.join(outside, '0.10.0'));
  await clean();
  await fs.access(linked);
  await fs.unlink(updates);
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '安装包缓存测试-'));
  try {
    await verify(root);
    console.log('[windows-update-cache] 固定路径、版本比较、取消保留、占用重试、便携版和目录联接保护通过');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
