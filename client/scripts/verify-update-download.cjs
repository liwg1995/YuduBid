'use strict';

// 使用子进程自己的临时目录与模拟 HTTP 响应，不连接发布服务、不启动安装程序。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { pickReleaseDownloadAsset, fetchLatestReleaseInfo } = require('../electron/services/releaseCatalogService.cjs');
const { createReleaseJsonFetcher } = require('../electron/services/releaseMetadataService.cjs');
const {
  downloadReleaseInstaller, cancelReleaseInstallerDownload, getDownloadedReleasePath, installDownloadedRelease,
} = require('../electron/services/updateService.cjs');

const data = Buffer.from('离线安装包校验样本');
const sha = crypto.createHash('sha256').update(data).digest('hex');
const prefix = 'YuDuBid-1.2.3-';
const mac = prefix + 'mac-arm64.dmg';
const intel = prefix + 'mac-x64.dmg';
const zip = prefix + 'mac-x64.zip';
const win = prefix + 'win-x64.exe';
const names = [mac, intel, win, zip];
function asset(name, github = true) {
  return {
    name, size: data.length, digest: 'sha256:' + sha,
    browser_download_url: 'https://' + (github ? 'github.com/liwg1995' : 'gitcode.com/oleime') + '/YuduBid/releases/download/v1.2.3/' + name,
  };
}

function checkAssets() {
  const pick = (arch, files) => pickReleaseDownloadAsset(files.map(name => asset(name)), { platform: 'darwin', arch })?.name;
  assert.equal(pick('x64', [mac, win]), undefined);
  assert.equal(pick('arm64', [intel, zip]), undefined);
  assert.equal(pick('x64', [mac, zip]), zip);
  assert.equal(pick('x64', [mac, zip, intel]), intel);
  assert.equal(pick('arm64', [intel, mac]), mac);
  assert.equal(pick('arm64', ['Mac-universal.dmg']), 'Mac-universal.dmg');
  assert.equal(pick('x64', ['Mac-universal2.zip']), 'Mac-universal2.zip');
  assert.equal(pick('x64', ['win-x64.zip', 'app.dmg', 'app-arm64.dmg']), undefined);
  assert.equal(pick('arm64', ['client-darwin-arm64-manual-package.zip']), 'client-darwin-arm64-manual-package.zip');
  assert.equal(pickReleaseDownloadAsset(names.map(n => asset(n)), { platform: 'win32', arch: 'x64' }).name, win);
}

async function checkSharedRequest() {
  const gate = Promise.withResolvers();
  let calls = 0;
  let network;
  const read = createReleaseJsonFetcher({ fetchImpl: async (_url, { signal }) => {
    network = signal;
    calls++;
    await gate.promise;
    return Response.json([]);
  } });
  const owner = new AbortController();
  const download = read('releases', owner.signal);
  const history = read('releases', new AbortController().signal);
  owner.abort();
  await assert.rejects(download, { name: 'AbortError' });
  assert(!network.aborted);
  gate.resolve();
  assert.deepEqual(await history, []);
  assert.equal(calls, 1);
}

async function checkDownload(root) {
  const app = { getVersion: () => '1.0.0', getPath: () => root };
  const requests = [];
  const progress = [];
  const options = { app, source: 'auto', onProgress: event => progress.push(event.percent) };
  let hold, failure, active;
  const holdAt = phase => {
    active = Promise.withResolvers();
    hold = phase;
    requests.length = progress.length = 0;
  };
  const waitForCancel = signal => new Promise((_, reject) => {
    active.resolve();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  global.fetch = async (url, { signal }) => {
    if (url.endsWith('/latest.json')) return new Response(null, { status: 404 });
    if (url.startsWith('https://api.')) {
      if (hold === 'metadata') return waitForCancel(signal);
      const github = url.includes('github.com');
      const files = [...names, prefix + 'Windows-sha256.txt', prefix + 'macOS-sha256.txt'];
      if (!github) files.unshift('mirror-extra-mac-universal.dmg');
      return Response.json([{ tag_name: 'v1.2.3', assets: files.map(n => asset(n, github)) }]);
    }
    if (url.endsWith('.txt')) {
      if (hold === 'checksum') return waitForCancel(signal);
      return new Response(names.map(name => sha + '  ' + name).join('\n'));
    }
    const source = url.startsWith('https://gitcode.com/') ? 'gitcode' : 'github';
    requests.push(source);
    if (source === 'gitcode' && (hold === 'fallback' || failure === 'mirror')) return new Response('', { status: 503 });
    if (hold === 'fallback' && source === 'github') return waitForCancel(signal);
    if (hold === 'body') {
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(data.subarray(0, 4)); active.resolve(); },
      }));
    }
    if (failure === 'digest') return new Response(Buffer.alloc(data.length));
    if (failure === 'short') return new Response(data.subarray(0, 5));
    return new Response(data);
  };
  function assertClean() {
    assert(!getDownloadedReleasePath().success);
    assert(!fs.readdirSync(root, { recursive: true }).some(name => /\.(download|dmg|zip|exe)$/.test(name)));
    assert(!progress.includes(100));
  }
  for (const phase of ['metadata', 'checksum', 'body', 'fallback']) {
    holdAt(phase);
    const task = downloadReleaseInstaller(options);
    await active.promise;
    const result = await cancelReleaseInstallerDownload();
    assert(result.canceled, phase);
    assert((await task).canceled, phase);
    assert.deepEqual(requests, ['metadata','checksum'].includes(phase) ? [] : phase === 'fallback' ? ['gitcode', 'github'] : ['gitcode']);
    assertClean();
  }
  holdAt('last');
  let canceled;
  const last = await downloadReleaseInstaller({ ...options, onProgress: event => {
    progress.push(event.percent);
    if (!canceled) canceled = cancelReleaseInstallerDownload();
  } });
  assert(last.canceled && (await canceled).canceled);
  assertClean();

  hold = '';
  const write = fs.createWriteStream;
  for (const code of ['ENOSPC','EACCES']) {
    requests.length = progress.length = 0;
    fs.createWriteStream = file => write(file, { fs: {
      open: code === 'EACCES' ? (...args) => setImmediate(() => args.at(-1)(Object.assign(Error(code), { code }))) : fs.open,
      write: (...args) => setImmediate(() => args.at(-1)(Object.assign(Error(code), { code }))),
      close: fs.close,
    } });
    try {
      const failed = await downloadReleaseInstaller(options);
      assert(!failed.success);
      assert.match(failed.message, code === 'ENOSPC' ? /空间不足/ : /权限/);
      await nextTurn(); // 不拦截 uncaughtException，未处理的文件流错误会直接使测试失败。
      assert.deepEqual(requests, ['gitcode']);
      assertClean();
    } finally { fs.createWriteStream = write; }
  }
  for (failure of ['digest','short']) {
    progress.length = 0;
    const result = await downloadReleaseInstaller({ ...options, source: 'github' });
    assert(!result.success);
    assert.match(result.message, failure === 'digest' ? /SHA-256/ : /不完整/);
    assertClean();
  }
  failure = 'mirror';
  requests.length = progress.length = 0;
  const selected = await fetchLatestReleaseInfo({ source: 'auto' });
  assert(names.includes(selected.download_name));
  const result = await downloadReleaseInstaller(options);
  assert(result.success && result.source === 'github');
  assert.deepEqual(requests, ['gitcode','github']);
  assert.equal(progress.at(-1), 100);
  assert.equal(progress.filter(n => n === 100).length, 1);
  assert.deepEqual(fs.readFileSync(result.path), data);
  assert.equal((await cancelReleaseInstallerDownload()).canceled, false);
  assert((await downloadReleaseInstaller(options)).success);
  assert.equal(requests.length, 2);
}

async function checkLinuxInstall(root) {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  Object.defineProperty(process, 'resourcesPath', { value: root, configurable: true });
  const marker = path.join(root, 'package-type');
  const app = { getPath: () => root, getVersion: () => '1.0.0', quit: () => assert.fail('Linux 不应自动退出') };
  const requests = [];
  const opened = [];
  const shell = { openPath: async file => { opened.push(file); return ''; } };
  global.fetch = async url => { requests.push(url); return new Response(data); };
  const download = (fileName, url = asset(fileName).browser_download_url) => downloadReleaseInstaller({
    app, version: 'v1.2.3', fileName, url, digest: 'sha256:' + sha, size: data.length,
  });
  const amd64 = prefix + 'linux-amd64.deb';
  Object.defineProperty(process, 'arch', { value: 'x64' });
  assert(!(await download(amd64)).success);
  fs.writeFileSync(marker, 'unknown', 'utf8');
  assert(!(await download(amd64)).success);
  fs.writeFileSync(marker, 'deb\n', 'utf8');
  for (const name of [mac, win, prefix + 'linux-x86_64.rpm', prefix + 'linux-arm64.deb',
    prefix + 'test-linux-amd64.deb', amd64.replace('1.2.3', '2.0.0'), '../' + amd64]) {
    assert.equal((await download(name)).success, false, name);
  }
  assert(!(await download(amd64, asset(win).browser_download_url)).success);
  assert(!(await download(amd64, asset(amd64).browser_download_url.replace('/v1.2.3/', '/latest/'))).success);
  assert.equal(requests.length, 0);

  for (const [arch, type, suffix] of [
    ['x64', 'deb', 'amd64.deb'], ['arm64', 'deb', 'arm64.deb'],
    ['x64', 'rpm', 'x86_64.rpm'], ['arm64', 'rpm', 'aarch64.rpm'],
  ]) {
    Object.defineProperty(process, 'arch', { value: arch });
    fs.writeFileSync(marker, type, 'utf8');
    const name = prefix + 'linux-' + suffix;
    const result = await download(name, asset(name, type === 'deb').browser_download_url);
    assert(result.success, result.message);
    assert.equal(path.basename(result.path), name);
    assert((await installDownloadedRelease({ app, shell })).success);
    assert.equal(opened.at(-1), result.path);
  }
  assert.equal(requests.length, 4);
  const last = getDownloadedReleasePath();
  for (const openPath of [async () => '未找到关联程序', async () => { throw Error('打开失败'); }]) {
    const failed = await installDownloadedRelease({ app, shell: { openPath } });
    assert(!failed.success && !failed.redownload);
    assert.match(failed.message, /打开安装包位置/);
    assert.equal(getDownloadedReleasePath().path, last.path);
  }
  fs.writeFileSync(marker, 'deb', 'utf8');
  assert((await installDownloadedRelease({ app, shell })).redownload);
  fs.writeFileSync(marker, 'rpm', 'utf8');
  assert((await download(last.fileName)).success);
  fs.appendFileSync(last.path, '已修改', 'utf8');
  assert((await installDownloadedRelease({ app, shell })).redownload);
  assert.equal(opened.length, 4);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '更新回归-'));
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const arch = Object.getOwnPropertyDescriptor(process, 'arch');
  const resources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  const savedFetch = global.fetch;
  const timeout = setTimeout(() => { throw Error('更新回归等待超时'); }, 15000);
  try {
    checkAssets();
    await checkSharedRequest();
    // 旧版清单只有 Windows 和 macOS，Linux CI 先用 macOS 覆盖旧版下载场景。
    if (process.platform === 'linux') Object.defineProperty(process, 'platform', { value: 'darwin' });
    await checkDownload(root);
    await checkLinuxInstall(root);
    console.log('[update-download] 选包、共享请求、取消、磁盘错误、摘要和长度、备用源、清理与重试及 Linux 安装器交接通过');
  } finally {
    clearTimeout(timeout);
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
    if (resources) Object.defineProperty(process, 'resourcesPath', resources);
    else delete process.resourcesPath;
    global.fetch = savedFetch;
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
