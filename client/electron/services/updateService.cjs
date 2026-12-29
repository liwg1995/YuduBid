const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { compareReleaseVersions } = require('../../src/shared/utils/releaseVersion.mjs');
const { shouldIncludePrerelease } = require('./releaseMetadataService.cjs');
const { fetchLatestReleaseInfo, normalizeUpdateSource } = require('./releaseCatalogService.cjs');
const { normalizeVersion } = require('../../src/shared/utils/releaseChannel.mjs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { prepareWindowsLauncher } = require('./windowsUpdateCache.cjs');
const { isOfficialReleaseDownloadUrl, parseSha256Digest, hashFile, fetchReleaseFile } = require('../utils/updateIntegrity.cjs');
const { isLinuxPackageName, isLinuxPackageUrl } = require('../utils/linuxPackage.cjs');

const updateState = {
  releaseDownloadPromise: null,
  downloadKey: '',
  releaseDownloadAbortController: null,
  releaseInstallerPath: '',
  releaseInstallerVersion: '',
  releaseInstallerName: '',
  releaseInstallerDigest: '',
};

function setProgressBar(mainWindow, progress) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(progress);
}

function sanitizeInstallerName(value, fallbackName) {
  const rawName = path.basename(String(value || fallbackName || '').replace(/\\/g, '/'));
  const normalized = rawName.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  return normalized || 'client-update-installer.exe';
}

function getManualUpdateDir(app, version) {
  const safeVersion = normalizeVersion(version).replace(/[^a-zA-Z0-9._-]/g, '_') || 'latest';
  return path.join(app.getPath('userData'), 'updates', safeVersion);
}

function createReleaseDownloadResult(version, installerPath, installerName, message = '安装包已下载完成') {
  return { success: true, downloaded: true, version: normalizeVersion(version), path: installerPath, fileName: installerName, message };
}

function createReleaseDownloadCanceledResult(message = '已取消更新下载') {
  return { success: false, downloaded: false, canceled: true, message };
}

function emitReleaseDownloadProgress(options, payload) {
  try {
    options.onProgress?.(payload);
  } catch (error) {
    // 进度接收方可能随窗口关闭而销毁，文件校验和清理仍须完成。
    options.logger?.warning('update-progress-unavailable', { message: error.message });
  }
}

function getErrorMessage(error, fallbackMessage) {
  const message = error?.message || String(error || fallbackMessage || '');
  const causeCode = error?.cause?.code ? String(error.cause.code) : '';
  const causeMessage = error?.cause?.message ? String(error.cause.message) : '';
  return [message, causeCode, causeMessage].filter(Boolean).join(' ');
}

function normalizeUpdateErrorMessage(value) {
  const message = String(value || '').trim();
  if (!message) return '更新失败，请稍后重试；也可以在关于页面手动下载安装。';
  if (/timeout|timed out|etimedout|econnreset|econnaborted|enotfound|eai_again|fetch failed|network|socket hang up/i.test(message)) {
    return '连接更新服务器超时或网络中断，请稍后重试，或在关于页面切换更新渠道。';
  }
  return message;
}

function downloadFailure(message) {
  return { success: false, downloaded: false, message };
}

function pendingDownload(release) {
  return {
    ...downloadFailure(release.syncMessage),
    ...(release.retryAt && { retryAt: release.retryAt, version: release.version }),
  };
}

function localWriteFailure(error) {
  if (error.code === 'ENOSPC' || error.code === 'EDQUOT') return '磁盘空间不足，请清理空间后重新下载。';
  if (['EACCES', 'EPERM', 'EROFS', 'EBUSY'].includes(error.code)) return '安装包无法写入，请检查目录权限或关闭占用文件的程序。';
  if (error.path || ['EIO', 'EMFILE', 'ENFILE', 'EFBIG'].includes(error.code)) return '保存安装包失败，请检查磁盘后重试。';
}

// 从版本校验开始管理整次下载。备用源、已有缓存的复核以及文件写入共用取消信号。
function downloadReleaseInstaller(options = {}) {
  const key = JSON.stringify([normalizeUpdateSource(options.source), options.expectedVersion, options.url, options.digest]);
  if (updateState.releaseDownloadPromise) {
    if (key === updateState.downloadKey) return updateState.releaseDownloadPromise;
    return Promise.resolve(downloadFailure('另一项更新正在下载，请等待完成或取消后再试。'));
  }
  updateState.downloadKey = key;
  const controller = new AbortController();
  const { signal } = controller;
  updateState.releaseDownloadAbortController = controller;
  updateState.releaseDownloadPromise = Promise.resolve().then(() => {
    signal.throwIfAborted();
    return options.url ? downloadAsset(options, signal) : downloadLatest(options, signal);
  }).catch(error => {
    if (signal.aborted) return createReleaseDownloadCanceledResult();
    options.logger?.error('update-download-failed', { code: error.code, message: error.message });
    return downloadFailure(localWriteFailure(error) || normalizeUpdateErrorMessage(getErrorMessage(error)));
  }).finally(() => {
    updateState.releaseDownloadPromise = null;
    updateState.downloadKey = '';
    updateState.releaseDownloadAbortController = null;
    setProgressBar(options.mainWindow, -1);
  });
  return updateState.releaseDownloadPromise;
}

async function downloadLatest(options, signal) {
  const { app, logger } = options;
  const source = normalizeUpdateSource(options.source);
  const checked = await fetchLatestReleaseInfo({
    currentVersion: app.getVersion(), includePrerelease: shouldIncludePrerelease(app), logger, source, signal,
  });
  signal.throwIfAborted();
  if (checked.syncPending) return pendingDownload(checked);
  if (options.expectedVersion !== undefined && options.expectedVersion !== checked.version) {
    return downloadFailure('最新版本已变化，请重新检测版本后下载。');
  }
  if (compareReleaseVersions(checked.version, app.getVersion()) <= 0) {
    return downloadFailure('当前没有可升级的版本，请刷新更新状态。');
  }
  const verified = checked.assets.find(item => item.browser_download_url === checked.download_url && item.name === checked.download_name);
  if (!verified) return downloadFailure('未找到当前系统的官方安装包');
  // 同一份已验证清单锁定两个地址。下载期间即使发布新版也不切换版本。
  const sources = [[checked.source, verified]];
  if (source === 'auto' && checked.source === 'gitcode' && checked.backup) sources.push(['github', checked.backup]);
  let failure;
  for (const [candidate, asset] of sources) {
    signal.throwIfAborted();
    try {
      const result = await downloadAsset({
        ...options, url: asset.browser_download_url, fileName: asset.name, version: checked.version,
        size: asset.size, digest: asset.digest,
      }, signal);
      if (result.success) return { ...result, source: candidate };
      failure = result;
    } catch (error) {
      if (signal.aborted || localWriteFailure(error)) throw error;
      failure = downloadFailure(normalizeUpdateErrorMessage(getErrorMessage(error)));
    }
    logger?.warning('update-download-source-failed', { source: candidate, message: failure.message });
  }
  return failure;
}

async function downloadAsset(options, signal) {
  const { app, logger } = options;
  const url = String(options.url || '').trim();
  const version = normalizeVersion(options.version);
  const installerName = sanitizeInstallerName(options.fileName, 'client-update.exe');
  const expectedSize = Number(options.size || 0);
  const expectedDigest = parseSha256Digest(options.digest);
  if (!app?.getPath) return downloadFailure('客户端更新服务未初始化');
  if (!isOfficialReleaseDownloadUrl(url)) return downloadFailure('不支持的安装包下载链接');
  if (!expectedDigest) return downloadFailure('官方安装包缺少有效的 SHA-256 摘要，已停止下载');
  if (process.platform === 'linux' && (options.fileName !== installerName
    || !isLinuxPackageName(installerName, version) || !isLinuxPackageUrl(url, installerName, version))) {
    return downloadFailure('安装包与当前 Linux 包类型、处理器架构或更新版本不匹配，请重新检查更新。');
  }
  if ((process.platform === 'darwin' && !/\.(dmg|zip)$/i.test(installerName))
    || (process.platform === 'win32' && !/\.exe$/i.test(installerName))) return downloadFailure('当前系统安装包格式不匹配');

  const cached = updateState.releaseInstallerPath;
  if (cached && updateState.releaseInstallerVersion === version && fs.existsSync(cached)
    && (process.platform !== 'linux' || updateState.releaseInstallerName === installerName)) {
    if (updateState.releaseInstallerDigest === expectedDigest && await hashFile(cached, signal) === expectedDigest) {
      signal.throwIfAborted();
      updateState.releaseDownloadAbortController = null;
      return createReleaseDownloadResult(version, cached, updateState.releaseInstallerName);
    }
    updateState.releaseInstallerPath = '';
    updateState.releaseInstallerDigest = '';
  }

  signal.throwIfAborted();
  logger?.info('update-download-started', { version, fileName: installerName });
  const updateDir = getManualUpdateDir(app, version);
  const installerPath = path.join(updateDir, installerName);
  const tempPath = installerPath + '.download';
  fs.mkdirSync(updateDir, { recursive: true });
  setProgressBar(options.mainWindow, 0);
  // 仅限制连接和连续无数据的时间，慢速但仍在传输的大文件可以继续。
  const idle = new AbortController();
  const transferSignal = AbortSignal.any([signal, idle.signal]);
  const timer = setTimeout(() => idle.abort(), 30000);
  try {
    const response = await fetchReleaseFile(url, transferSignal);
    timer.refresh();
    signal.throwIfAborted();
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      return downloadFailure('下载安装包失败，服务器返回 ' + response.status);
    }
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (expectedSize > 0 && contentLength > 0 && expectedSize !== contentLength) {
      await response.body.cancel().catch(() => {});
      return downloadFailure('安装包下载不完整，文件长度与版本记录不符');
    }
    const total = contentLength || expectedSize;
    const hash = crypto.createHash('sha256');
    let transferred = 0, lastEmitAt = 0, lastBytes = 0, lastSpeedAt = Date.now();
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        timer.refresh();
        if (total > 0 && transferred + chunk.length > total) return callback(new Error('安装包长度超出预期'));
        hash.update(chunk);
        transferred += chunk.length;
        const now = Date.now();
        if (now - lastEmitAt >= 250) {
          const bytesPerSecond = Math.round((transferred - lastBytes) * 1000 / Math.max(1, now - lastSpeedAt));
          lastBytes = transferred;
          lastSpeedAt = lastEmitAt = now;
          // 完成写入并核对摘要后才报告 100%。
          const percent = total > 0 ? Math.min(99, transferred / total * 100) : 0;
          setProgressBar(options.mainWindow, total > 0 ? percent / 100 : 2);
          emitReleaseDownloadProgress(options, { percent, transferred, total, bytesPerSecond, fileName: installerName, version });
        }
        callback(null, chunk);
      },
    });
    // pipeline 同时接管打开、写入、关闭和网络错误，等待文件句柄关闭后再清理或改名。
    await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(tempPath), { signal: transferSignal });
    signal.throwIfAborted();
    if ((expectedSize > 0 && transferred !== expectedSize) || (contentLength > 0 && transferred !== contentLength)) {
      return downloadFailure('安装包下载不完整，请重新下载');
    }
    if (hash.digest('hex') !== expectedDigest) return downloadFailure('安装包 SHA-256 校验失败，已删除下载文件');
    fs.renameSync(tempPath, installerPath);
    updateState.releaseDownloadAbortController = null;
    updateState.releaseInstallerPath = installerPath;
    updateState.releaseInstallerVersion = version;
    updateState.releaseInstallerName = installerName;
    updateState.releaseInstallerDigest = expectedDigest;
    logger?.info('update-download-succeeded', { version, fileName: installerName, bytes: transferred });
    emitReleaseDownloadProgress(options, {
      percent: 100, transferred, total: total || transferred, bytesPerSecond: 0, fileName: installerName, version,
    });
    return createReleaseDownloadResult(version, installerPath, installerName);
  } catch (error) {
    if (idle.signal.aborted && !signal.aborted) return downloadFailure('安装包下载超时，请切换渠道或稍后重试。');
    throw error;
  } finally {
    clearTimeout(timer);
    try {
      fs.rmSync(tempPath, { force: true });
    } catch (error) {
      logger?.warning('update-download-cleanup-failed', { code: error.code, version });
    }
  }
}

async function cancelReleaseInstallerDownload() {
  const { releaseDownloadAbortController: controller, releaseDownloadPromise: pending } = updateState;
  if (!controller) return { success: true, canceled: false, message: '当前没有正在下载的更新' };
  controller.abort();
  await pending;
  return { success: true, canceled: true, message: '已取消更新下载' };
}

function openMacInstaller(installerPath, app, options = {}) {
  const launch = options.launch || spawn;
  const scheduleQuit = options.scheduleQuit || setTimeout;
  const isDmg = path.extname(installerPath).toLowerCase() === '.dmg';

  return new Promise((resolve) => {
    let child;
    let settled = false;
    try {
      child = launch('/usr/bin/open', [installerPath], { stdio: 'ignore' });
    } catch (error) {
      resolve({ success: false, message: error?.message || '打开安装包失败' });
      return;
    }

    child.once('error', (error) => {
      settled = true;
      resolve({ success: false, message: error?.message || '打开安装包失败' });
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        resolve({ success: false, message: `打开安装包失败（退出码 ${code}）` });
        return;
      }
      if (isDmg) {
        scheduleQuit(() => app?.quit?.(), 800);
        resolve({ success: true, message: '安装镜像已打开，应用即将退出；请在弹出的窗口中将应用拖入“应用程序”文件夹' });
        return;
      }
      resolve({ success: true, message: 'ZIP 安装包已打开，请解压后手动将应用拖入“应用程序”文件夹' });
    });
  });
}

async function installDownloadedRelease(options = {}) {
  const app = options.app;
  const installerPath = updateState.releaseInstallerPath;

  if (!installerPath || !fs.existsSync(installerPath)) {
    return { success: false, redownload: true, message: '未找到已下载的安装包，请重新下载' };
  }

  if (!updateState.releaseInstallerDigest || await hashFile(installerPath) !== updateState.releaseInstallerDigest) {
    updateState.releaseInstallerPath = '';
    updateState.releaseInstallerDigest = '';
    return { success: false, redownload: true, message: '安装包完整性校验失败，请重新下载' };
  }

  if (process.platform === 'win32') {
    try {
      const launchPath = await prepareWindowsLauncher(app, installerPath, options.logger);
      const child = spawn(launchPath, [], {
        detached: true,
        stdio: 'ignore',
      });
      await once(child, 'spawn');
      child.unref();
      setTimeout(() => {
        app?.quit?.();
      }, 800);
      return { success: true, message: '安装程序已启动' };
    } catch (error) {
      options.logger?.warning('update-installer-launch-failed', { code: error.code });
      return { success: false, message: error?.message || '启动安装程序失败' };
    }
  }

  if (process.platform === 'darwin') {
    return openMacInstaller(installerPath, app);
  }

  if (process.platform === 'linux') {
    if (!isLinuxPackageName(path.basename(installerPath), updateState.releaseInstallerVersion)) {
      updateState.releaseInstallerPath = '';
      updateState.releaseInstallerDigest = '';
      return { success: false, redownload: true, message: '安装包与当前 Linux 环境不匹配，请重新下载。' };
    }
    // 桌面环境只负责打开关联程序。升级确认和授权由系统安装器处理。
    try {
      const shell = options.shell || require('electron').shell;
      const error = await shell.openPath(installerPath);
      if (!error) return { success: true, message: '已请求打开安装包，请退出应用后在系统安装器中确认升级。' };
      options.logger?.warning('update-installer-launch-failed', { message: error });
    } catch (error) {
      options.logger?.warning('update-installer-launch-failed', { code: error.code });
    }
    return { success: false, message: '无法打开安装包，请点击“打开安装包位置”，再用系统软件安装器手动安装。' };
  }

  return { success: false, message: '当前系统暂不支持包内安装' };
}

function getDownloadedReleasePath() {
  const installerPath = updateState.releaseInstallerPath;
  if (!installerPath || !fs.existsSync(installerPath)) {
    return { success: false, message: '安装包尚未下载完成，请先下载更新' };
  }
  return {
    success: true,
    path: installerPath,
    fileName: updateState.releaseInstallerName || path.basename(installerPath),
    version: updateState.releaseInstallerVersion,
  };
}

module.exports = {
  downloadReleaseInstaller,
  cancelReleaseInstallerDownload,
  installDownloadedRelease,
  getDownloadedReleasePath,
  openMacInstaller,
};
