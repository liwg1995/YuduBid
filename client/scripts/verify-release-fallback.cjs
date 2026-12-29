'use strict';

// 离线模拟未提供签名清单的发布。每个场景独立加载服务，避免沿用上一轮的限流缓存。
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const servicePath = require.resolve('../electron/services/releaseCatalogService.cjs');
const github = 'https://github.com/liwg1995/YuduBid/releases/download/v0.14.0/';
const mirror = 'https://gitcode.com/oleime/YuduBid/releases/download/';
const prefix = 'YuDuBid-0.14.0-';
const installer = prefix + 'win-x64.exe';
const windows = prefix + 'Windows-sha256.txt';
const mac = prefix + 'macOS-sha256.txt';
const linux = prefix + 'Linux-sha256.txt';
const hash = data => createHash('sha256').update(data).digest('hex');

function fixture(failure, linuxInstaller) {
  const calls = [];
  const manifests = { [windows]: '', [mac]: '' };
  const assets = [];
  function add(name, bytes) {
    assets.push({
      name, size: Buffer.byteLength(bytes), digest: 'sha256:' + hash(bytes),
      browser_download_url: github + name, state: 'uploaded',
    });
  }
  for (const suffix of ['win-x64.exe', 'win-x64.zip', 'mac-arm64.dmg', 'mac-x64.dmg',
    'mac-arm64-manual-package.zip', 'mac-x64-manual-package.zip']) {
    const name = prefix + suffix;
    add(name, name);
    manifests[suffix.startsWith('win') ? windows : mac] += hash(name) + '  ' + name + '\n';
  }
  if (linuxInstaller) {
    manifests[linux] = '';
    for (const suffix of ['amd64.deb', 'arm64.deb', 'x86_64.rpm', 'aarch64.rpm']) {
      const name = prefix + 'linux-' + suffix;
      if (failure === 'linux-incomplete' && suffix === 'amd64.deb') continue;
      add(name, name);
      manifests[linux] += hash(failure === 'linux-hash' ? 'other' : name) + '  ' + name + '\n';
    }
  }
  // 错误清单的字节与 GitHub 摘要一致，只有解析清单内容才能发现。
  if (failure === 'conflict') manifests[windows] = hash('other') + '  ' + installer + '\n' + manifests[windows];
  if (failure === 'package') manifests[mac] = manifests[mac].replace(/^[a-f0-9]{64}/, hash('other'));
  for (const [name, bytes] of Object.entries(manifests)) add(name, bytes);
  if (failure === 'bytes') manifests[mac] = manifests[mac].replace('  ', ' *');
  if (failure === 'digest') delete assets.at(-1).digest;
  if (failure === 'installer-digest') delete assets[0].digest;
  if (failure === 'incomplete') assets[0].state = 'starter';
  if (failure === 'url') assets[0].browser_download_url = github.replace('v0.14.0', 'latest') + installer;
  const release = {
    tag_name: 'v0.14.0', name: 'v0.14.0', draft: false, prerelease: false,
    published_at: '2026-12-28T14:02:01Z', body: '正式版说明', assets,
  };
  const releases = failure === 'preview' ? [{ ...release, prerelease: true }] : [
    { ...release, tag_name: 'v0.17.0', draft: true },
    { ...release, tag_name: 'v0.16.0', prerelease: true },
    { ...release, tag_name: 'v0.15.0-rc.1' },
    release,
  ];
  if (failure === 'file-limit') {
    // 文件站限流后不应继续回查旧版本。
    releases.push(JSON.parse(JSON.stringify(release).replaceAll('0.14.0', '0.13.0')));
  }
  global.fetch = async (input, { method = 'GET' } = {}) => {
    const url = String(input);
    // 历史发布没有签名清单，仅统计兼容路径的请求。
    if (url.endsWith('/latest.json')) return new Response(null, { status: 404 });
    calls.push(method + ' ' + url);
    if (url.startsWith('https://api.github.com/repos/liwg1995/YuduBid/releases?')) {
      return failure === 'github-limit' ? new Response(null, { status: 429 }) : Response.json(releases);
    }
    if (url === github + installer) return new Response(installer);
    if (url.startsWith('https://api.gitcode.com/api/v5/repos/oleime/YuduBid/releases?')) {
      if (failure === 'file-limit' || failure === 'behind' || failure === 'ready') {
        const available = failure === 'behind' ? [JSON.parse(JSON.stringify(release).replaceAll('0.14.0', '0.13.0'))] : releases;
        return Response.json(available.map(item => ({
          ...item, assets: item.assets.map(asset => ({
            ...asset, browser_download_url: mirror + item.tag_name + '/' + asset.name,
          })),
        })));
      }
      return new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
    }
    if (failure === 'file-limit' && url.startsWith(mirror)) return new Response(null, { status: 429 });
    // latest 通常会跳转到官方 CDN，未知站点不应收到请求。
    const cdn = 'https://file-cdn.gitcode.com/release/windows';
    if (url === cdn) return new Response(manifests[windows]);
    for (const name of Object.keys(manifests)) {
      const ref = failure === 'ready' ? 'v0.14.0/' : 'latest/';
      if (method !== 'GET' || url !== mirror + ref + name) continue;
      if (name === windows) return Response.redirect(failure === 'redirect' ? 'https://invalid.example/' : cdn, 302);
      if (failure === 'missing') return new Response(null, { status: 404 });
      if (failure === 'limited') return new Response(null, { status: 429 });
      return new Response(manifests[name], { headers: { 'Content-Length': String(manifests[name].length) } });
    }
    const selected = process.platform === 'linux' ? linuxInstaller : installer;
    if (method === 'HEAD' && url === mirror + 'v0.14.0/' + selected) {
      return new Response(null, {
        status: failure === 'head' ? 404 : 200,
        headers: { 'Content-Length': String(failure === 'size' ? 1 : selected.length) },
      });
    }
    assert.fail('非预期请求 ' + method + ' ' + url);
  };
  delete require.cache[servicePath];
  return { ...require(servicePath), calls };
}

async function check() {
  const behind = fixture('behind');
  const waiting = await behind.fetchLatestReleaseInfo({ currentVersion: '0.13.0' });
  assert(waiting.syncPending && waiting.version === '0.14.0' && !waiting.download_url);
  assert(!behind.calls.some(url => url.endsWith('.txt')));
  for (const source of ['auto', 'gitcode']) {
    const { fetchLatestReleaseInfo, fetchReleaseHistory, calls } = fixture();
    const info = await fetchLatestReleaseInfo({ source, currentVersion: '0.12.0' });
    assert.equal(info.version, '0.14.0');
    assert.equal(info.source, 'gitcode');
    assert.equal(info.download_url, mirror + 'v0.14.0/' + installer);
    assert.equal(info.assets.find(asset => asset.name === installer).digest, 'sha256:' + hash(installer));
    assert.deepEqual(calls.filter(call => call.endsWith('.txt')).sort(),
      [windows, mac].map(name => 'GET ' + mirror + 'latest/' + name).sort());
    assert.equal(calls.at(-1), 'HEAD ' + mirror + 'v0.14.0/' + installer);
    const history = await fetchReleaseHistory('gitcode', false);
    assert.deepEqual(history.map(item => item.version), ['0.14.0']);
    assert.equal(calls.filter(call => call.includes('api.gitcode.com')).length, 1);
  }
  for (const failure of ['missing', 'bytes', 'digest', 'url', 'package', 'conflict', 'head', 'size', 'redirect', 'limited']) {
    const { fetchLatestReleaseInfo, calls } = fixture(failure);
    const options = { source: 'auto', currentVersion: '0.12.0' };
    const info = await fetchLatestReleaseInfo(options);
    assert(info.syncPending && info.retryAt > Date.now() && !info.download_url && !info.assets, failure);
    assert(!calls.some(call => call.includes('invalid.example')));
    if (failure === 'limited') {
      const count = calls.length;
      assert((await fetchLatestReleaseInfo(options)).syncPending);
      assert.equal(calls.length, count);
    }
  }
  // 即使当前渠道允许预发布，也不能凭 latest 公开清单放行预发布安装包。
  const preview = fixture('preview');
  const pending = await preview.fetchLatestReleaseInfo({ currentVersion: '0.12.0', includePrerelease: true });
  assert(pending.syncPending && !pending.download_url && !pending.assets);
  assert(!preview.calls.some(call => call.includes(mirror)));
  for (const currentVersion of ['0.14.0', '0.14.1']) {
    const { fetchLatestReleaseInfo, calls } = fixture();
    const info = await fetchLatestReleaseInfo({ source: 'auto', currentVersion });
    assert(!info.syncPending && !info.download_url);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /^GET https:\/\/api\.github\.com\//);
  }
}

async function checkGithubOnly() {
  const options = { source: 'github', currentVersion: '0.12.0' };
  for (const failure of ['installer-digest', 'incomplete', 'url', 'github-limit']) {
    const { fetchLatestReleaseInfo, calls } = fixture(failure);
    const info = await fetchLatestReleaseInfo(options);
    assert(info.syncPending && !info.download_url && !info.assets);
    if (failure === 'github-limit') assert(info.retryAt > Date.now() && info.syncMessage.includes('GitHub'));
    assert.equal(calls.length, 1);
  }

  const fileLimit = fixture('file-limit');
  const retry = { source: 'auto', currentVersion: '0.12.0' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const pending = await fileLimit.fetchLatestReleaseInfo(retry);
    assert(pending.syncPending && pending.retryAt > Date.now() && !pending.download_url);
  }
  assert.equal(fileLimit.calls.filter(url => url.endsWith('.txt')).length, 2);
  assert(!fileLimit.calls.some(url => url.includes('0.13.0')));

  const { fetchLatestReleaseInfo, fetchReleaseHistory, calls } = fixture('limited');
  const blocked = await fetchLatestReleaseInfo({ ...options, source: 'auto' });
  assert(blocked.syncPending && blocked.retryAt > Date.now());
  calls.length = 0;
  const release = await fetchLatestReleaseInfo(options);
  assert.equal(release.source, 'github');
  assert.equal(release.download_url, github + installer);
  assert.deepEqual((await fetchReleaseHistory('github', false)).map(r => r.version), ['0.14.0']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '独立更新-'));
  try {
    const app = { getVersion: () => options.currentVersion, getPath: () => dir };
    const { downloadReleaseInstaller } = require('../electron/services/updateService.cjs');
    const result = await downloadReleaseInstaller({ source: 'github', app });
    assert(result.success && result.source === 'github', result.message);
    assert.equal(fs.readFileSync(result.path, 'utf8'), installer);
    assert.deepEqual(calls, ['GET ' + github + installer]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function checkLinux() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Linux-选包-'));
  const resources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  try {
    Object.defineProperty(process, 'resourcesPath', { value: root, configurable: true });
    const options = { currentVersion: '0.13.0' };
    const rpm = prefix + 'linux-aarch64.rpm';
    // 旧客户端无需获取 Linux 校验表，镜像上的 Linux 附件不能影响 Windows。
    const win = fixture('linux-hash', rpm);
    assert.equal((await win.fetchLatestReleaseInfo(options)).download_name, installer);
    assert(!win.calls.some(url => url.endsWith(linux)));
    Object.defineProperty(process, 'platform', { value: 'linux' });
    Object.defineProperty(process, 'arch', { value: 'arm64' });
    const githubOnly = fixture('ready', rpm);
    const githubOptions = { ...options, source: 'github' };
    assert((await githubOnly.fetchLatestReleaseInfo(githubOptions)).syncPending);
    fs.writeFileSync(path.join(root, 'package-type'), 'rpm\n', 'utf8');
    assert.equal((await githubOnly.fetchLatestReleaseInfo(githubOptions)).download_url, github + rpm);
    assert(!githubOnly.calls.some(url => url.includes('gitcode.com')));
    for (const scenario of ['ready', 'limited-api']) {
      const api = fixture(scenario, rpm);
      const result = await api.fetchLatestReleaseInfo(options);
      assert.equal(result.download_url, mirror + 'v0.14.0/' + rpm);
      assert.equal(result.backup.browser_download_url, github + rpm);
      assert.equal(result.backup.digest, 'sha256:' + hash(rpm));
      assert.equal(api.calls.filter(url => url.endsWith('.txt')).length, 3);
    }
    for (const failure of ['linux-hash', 'linux-incomplete', 'size']) {
      const result = await fixture(failure, rpm).fetchLatestReleaseInfo(options);
      assert(result.syncPending && !result.download_url, failure);
    }
    const legacy = await fixture().fetchLatestReleaseInfo(githubOptions);
    assert(legacy.syncPending && !legacy.download_url);
    const deb = prefix + 'linux-arm64.deb';
    fs.writeFileSync(path.join(root, 'package-type'), 'deb', 'utf8');
    const preview = await fixture('preview', deb).fetchLatestReleaseInfo({ ...githubOptions, includePrerelease: true });
    assert.equal(preview.download_url, github + deb);
    Object.defineProperty(process, 'arch', { value: 'ia32' });
    assert((await githubOnly.fetchLatestReleaseInfo(githubOptions)).syncPending);
  } finally {
    if (resources) Object.defineProperty(process, 'resourcesPath', resources);
    else delete process.resourcesPath;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const original = global.fetch;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const arch = Object.getOwnPropertyDescriptor(process, 'arch');
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    Object.defineProperty(process, 'arch', { value: 'x64' });
    await check();
    await checkGithubOnly();
    await checkLinux();
    console.log('[release-fallback] 限流时的双端校验、Windows 和 Linux 选包、版本筛选和历史记录通过');
  } finally {
    global.fetch = original;
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
