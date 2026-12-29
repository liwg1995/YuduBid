'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseReleaseVersion } = require('../../src/shared/utils/releaseVersion.mjs');

const launcherName = 'YuDuBid-Setup.exe';
const busyCodes = new Set(['EBUSY', 'EPERM', 'EACCES']);
const retryDelays = [1000, 3000, 8000];

async function inspect(file) {
  try {
    return await fs.lstat(file, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function sameFile(a, b) {
  return a?.isFile() && b?.isFile() && a.ino !== 0n && a.ino === b.ino && a.dev === b.dev;
}

// 仅识别应用下载的官方包。版本中的 + 在缓存目录名中被替换为 _。
function packageVersion(file) {
  const match = /^YuDuBid-([0-9][0-9a-zA-Z.+-]*)-win-x64\.exe$/.exec(path.basename(file));
  if (!match || path.basename(path.dirname(file)) !== match[1].replace('+', '_')) return null;
  return parseReleaseVersion(match[1]);
}

// 同一个安装包使用固定的启动路径，减少虚拟机按版本记录的应用入口。
// 硬链接不复制安装包，不覆盖已有文件，不支持时仍可从原路径安装。
async function prepareWindowsLauncher(app, installer, logger) {
  const root = path.join(app.getPath('userData'), 'updates');
  if (!app.isPackaged || !packageVersion(installer) || path.dirname(path.dirname(installer)) !== root) return installer;
  const launcher = path.join(root, launcherName);
  try {
    if (!(await inspect(root))?.isDirectory() || !(await inspect(path.dirname(installer)))?.isDirectory()) return installer;
    const source = await inspect(installer);
    if (!source?.isFile()) return installer;
    try {
      await fs.link(installer, launcher);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (sameFile(source, await inspect(launcher))) return launcher;
    logger?.warning('update-launcher-occupied');
  } catch (error) {
    logger?.warning('update-launcher-unavailable', { code: error.code });
  }
  return installer;
}

async function cleanVersion(root, directory, current, logger) {
  const folder = path.join(root, directory);
  const launcher = path.join(root, launcherName);
  const installer = path.join(folder, 'YuDuBid-' + directory.replace('_', '+') + '-win-x64.exe');
  const version = packageVersion(installer);
  if (!version) return;
  // “立即启动”时 NSIS 可能还没有退出。每次重试重新检查目录及文件身份。
  for (let attempt = 0; ; attempt++) {
    try {
      if (!(await inspect(root))?.isDirectory() || !(await inspect(folder))?.isDirectory()) return;
      const source = await inspect(installer);
      if (!source?.isFile()) return;
      // 取消或失败后也可移除同一文件的启动别名，版本目录中的新版原包保留供重试。
      if (sameFile(source, await inspect(launcher))) await fs.unlink(launcher);
      if (version.compare(current) > 0) return;
      await fs.unlink(installer);
      logger?.info('update-installer-removed', { version: version.version });
      try {
        await fs.rmdir(folder);
      } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(error.code)) throw error;
      }
      return;
    } catch (error) {
      if (error.code === 'ENOENT') return;
      if (!busyCodes.has(error.code) || attempt === retryDelays.length) throw error;
      await delay(retryDelays[attempt], undefined, { ref: false });
    }
  }
}

async function cleanupWindowsUpdateCache(app, logger) {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const current = parseReleaseVersion(app.getVersion());
    if (!current) return;
    // 便携 ZIP 也属于打包应用，只有安装版启动才确认升级完成。
    const exe = app.getPath('exe');
    const uninstaller = path.join(path.dirname(exe), 'Uninstall ' + path.basename(exe));
    if (!(await inspect(uninstaller))?.isFile()) return;
    const root = path.join(app.getPath('userData'), 'updates');
    if (!(await inspect(root))?.isDirectory()) return;
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        await cleanVersion(root, entry.name, current, logger);
      } catch (error) {
        logger?.warning('update-installer-cleanup-deferred', { code: error.code });
      }
    }
  } catch (error) {
    logger?.warning('update-cache-scan-failed', { code: error.code });
  }
}

module.exports = { cleanupWindowsUpdateCache, prepareWindowsLauncher };
