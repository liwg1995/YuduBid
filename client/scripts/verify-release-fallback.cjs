'use strict';

// 离线模拟 Windows 旧版升级。每个场景独立加载服务，避免沿用上一轮的限流缓存。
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
const hash = data => createHash('sha256').update(data).digest('hex');

function fixture(failure) {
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
  // 这两种错误的清单字节与 GitHub 摘要一致，只有解析清单内容才能发现。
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
      if (failure === 'file-limit' || failure === 'behind') {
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
    for (const name of [windows, mac]) {
      if (method !== 'GET' || url !== mirror + 'latest/' + name) continue;
      if (name === windows) return Response.redirect(failure === 'redirect' ? 'https://invalid.example/' : cdn, 302);
      if (failure === 'missing') return new Response(null, { status: 404 });
      if (failure === 'limited') return new Response(null, { status: 429 });
      return new Response(manifests[name], { headers: { 'Content-Length': String(manifests[name].length) } });
    }
    if (method === 'HEAD' && url === mirror + 'v0.14.0/' + installer) {
      return new Response(null, {
        status: failure === 'head' ? 404 : 200,
        headers: { 'Content-Length': String(failure === 'size' ? 1 : installer.length) },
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

async function main() {
  const original = global.fetch;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const arch = Object.getOwnPropertyDescriptor(process, 'arch');
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    Object.defineProperty(process, 'arch', { value: 'x64' });
    await check();
    await checkGithubOnly();
    console.log('[release-fallback] 限流时的双端校验、选包、版本筛选和历史记录通过');
  } finally {
    global.fetch = original;
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
