'use strict';

// 使用一次性密钥、内存响应和临时下载目录，不读取签名节点私钥、不联网、不打开安装包。
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildPayload, signManifest, checkPublishedManifest } = require('../../.github/scripts/update-manifest.mjs');
const { manifestUrls, maxManifestBytes, packageUrls, verifyManifest } = require('../electron/utils/updateManifest.cjs');
const service = require('../electron/services/releaseManifestService.cjs');
const { createManifestReader } = service;
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const sha = data => 'sha256:' + createHash('sha256').update(data).digest('hex');
const tag = 'v1.2.3';
const prefix = 'YuDuBid-1.2.3-';
const app = { getVersion: () => '1.0.0', getPath: () => dir };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '清单更新测试-'));
const release = {
  tag_name: tag, draft: false, prerelease: false, name: tag, body: '新版说明',
  published_at: '2026-01-10T00:00:00Z', assets: [],
};
const checksums = new Map();
function add(name, bytes) {
  release.assets.push({
    name, size: bytes.length, digest: sha(bytes), state: 'uploaded',
    browser_download_url: packageUrls(tag, name).github,
  });
}
function addPackages(platform, files) {
  let text = '';
  for (const file of files) {
    const name = prefix + file;
    add(name, Buffer.from(name));
    text += sha(name).slice(7) + '  ' + name + '\n';
  }
  const name = prefix + platform + '-sha256.txt';
  checksums.set(name, Buffer.from(text));
  add(name, checksums.get(name));
}
addPackages('Windows', ['win-x64.exe', 'win-x64.zip']);
addPackages('macOS', ['mac-arm64.dmg', 'mac-x64.dmg', 'mac-x64-manual-package.zip', 'mac-arm64-manual-package.zip']);
const legacy = buildPayload(release, checksums);
const legacyBytes = signManifest(legacy, [], privateKey);
const linuxFiles = ['linux-amd64.deb', 'linux-arm64.deb', 'linux-x86_64.rpm', 'linux-aarch64.rpm'];
addPackages('Linux', linuxFiles);
const payload = buildPayload(release, checksums);
const bytes = signManifest(payload, [
  { ...release, tag_name: 'v1.2.0', published_at: '2026-01-01T00:00:00Z' },
  { ...release, tag_name: 'v1.1.0', draft: true },
  { ...release, tag_name: 'v1.2.3-rc.2', published_at: '2026-01-02T00:00:00Z' },
], privateKey);
const corrupt = Buffer.from(bytes.toString().replace('新版说明', '已被篡改'));
function checkSigning() {
  assert(!Object.hasOwn(legacy, 'linuxAssets'));
  assert.equal(legacy.assets.length, 3);
  assert.deepEqual(payload.assets, legacy.assets);
  assert.deepEqual(payload.linuxAssets.map(asset => asset.name), linuxFiles.map(file => prefix + file));
  checkPublishedManifest(legacyBytes, legacy, publicKey);
  assert.throws(() => checkPublishedManifest(legacyBytes, payload, publicKey), /不符/);
  assert.throws(() => checkPublishedManifest(bytes, legacy, publicKey), /不符/);
  const changed = structuredClone(payload);
  changed.linuxAssets[0].size++;
  assert.throws(() => checkPublishedManifest(bytes, changed, publicKey), /不符/);
  for (const file of [...linuxFiles, 'Linux-sha256.txt']) {
    const assets = release.assets.filter(asset => asset.name !== prefix + file);
    assert.throws(() => buildPayload({ ...release, assets }, checksums), /Linux/);
  }
  const wrongLinuxHash = structuredClone(release);
  wrongLinuxHash.assets.find(asset => asset.name.endsWith('.rpm')).digest = sha('mismatch');
  assert.throws(() => buildPayload(wrongLinuxHash, checksums), /不一致/);
  const tampered = JSON.parse(bytes);
  delete tampered.payload.linuxAssets;
  assert.throws(() => verifyManifest(Buffer.from(JSON.stringify(tampered)), publicKey), /签名/);
  for (const linuxAssets of [null, [], payload.linuxAssets.slice(1), Array(4).fill(payload.linuxAssets[0])]) {
    assert.throws(() => verifyManifest(signManifest({ ...payload, linuxAssets }, [], privateKey), publicKey), /无效/);
  }
  assert.deepEqual(verifyManifest(bytes, publicKey).history.map(item => item.version), ['1.2.0']);
  checkPublishedManifest(bytes, payload, publicKey);
  assert.throws(() => verifyManifest(corrupt, publicKey), /签名/);
  assert.throws(() => verifyManifest(bytes), /签名/);
  assert.throws(() => verifyManifest(Buffer.alloc(maxManifestBytes + 1), publicKey), /大小/);
  assert.throws(() => checkPublishedManifest(bytes, { ...payload, assets: [] }, publicKey), /不符/);
  assert.throws(() => buildPayload({ ...release, prerelease: true }, checksums));
  assert.throws(() => buildPayload(release, new Map()));
  const badRelease = structuredClone(release);
  badRelease.assets[0].digest = sha('mismatch');
  assert.throws(() => buildPayload(badRelease, checksums), /不一致/);
  for (const change of [{ size: -1 }, { github: 'https://invalid.example/installer.exe' },
    { gitcode: payload.assets[0].gitcode.replace('v1.2.3', 'latest') }, { sha256: 'invalid' },
    { sha256: [payload.assets[0].sha256] }]) {
    for (const field of ['assets', 'linuxAssets']) {
      const invalid = structuredClone(payload);
      Object.assign(invalid[field][0], change);
      assert.throws(() => verifyManifest(signManifest(invalid, [], privateKey), publicKey), /无效/);
    }
  }
}

function loadServices() {
  for (const name of ['releaseCatalogService', 'updateService']) {
    delete require.cache[require.resolve('../electron/services/' + name + '.cjs')];
  }
  return {
    ...require('../electron/services/releaseCatalogService.cjs'),
    ...require('../electron/services/updateService.cjs'),
  };
}

async function checkClient() {
  service.createManifestReader = () => createManifestReader(publicKey);
  const calls = [];
  const options = { currentVersion: app.getVersion(), source: 'auto' };
  const win = payload.assets[0];
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  global.fetch = async url => {
    calls.push(url);
    if (url === manifestUrls.github || url === manifestUrls.gitcode) return new Response(bytes);
    if (url === win.gitcode) { started.resolve(); await gate.promise; return new Response(null, { status: 429 }); }
    if (url === win.github) return new Response(win.name);
    throw Error('unexpected ' + url);
  };
  const client = loadServices();
  for (const [platform, arch, name] of [
    ['linux', 'arm64', 'linux-aarch64.rpm'], ['linux', 'x64', 'linux-x86_64.rpm'],
    ['linux', 'arm64', 'linux-arm64.deb'], ['linux', 'x64', 'linux-amd64.deb'],
    ['darwin', 'arm64', 'mac-arm64.dmg'], ['darwin', 'x64', 'mac-x64.dmg'], ['win32', 'x64', 'win-x64.exe'],
  ]) {
    Object.defineProperty(process, 'platform', { value: platform });
    Object.defineProperty(process, 'arch', { value: arch });
    if (platform === 'linux') fs.writeFileSync(path.join(dir, 'package-type'), name.slice(-3) + '\n', 'utf8');
    const checks = await Promise.all(Array.from({ length: 5 }, () => client.fetchLatestReleaseInfo(options)));
    assert(checks.every(item => item.manifest && item.download_name === prefix + name && item.source === 'gitcode'));
  }
  assert.deepEqual(calls, [manifestUrls.gitcode]);
  const changed = await client.downloadReleaseInstaller({ app, expectedVersion: '1.2.1' });
  assert(!changed.success && changed.message.includes('版本已变化'));
  const task = client.downloadReleaseInstaller({ app, expectedVersion: '1.2.3' });
  await started.promise;
  const busy = await client.downloadReleaseInstaller({ app, source: 'github', expectedVersion: '1.2.3' });
  assert(!busy.success && !busy.retryAt && busy.message.includes('正在下载'));
  gate.resolve();
  const downloaded = await task;
  assert.equal(downloaded.source, 'github');
  assert.deepEqual(calls, [manifestUrls.gitcode, win.gitcode, win.github]);
  assert.equal(fs.readFileSync(downloaded.path, 'utf8'), win.name);
  fs.appendFileSync(downloaded.path, 'bad');
  const failed = await client.installDownloadedRelease({ app });
  assert(!failed.success && failed.redownload);

  calls.length = 0;
  const only = loadServices();
  assert.equal((await only.fetchLatestReleaseInfo({ ...options, source: 'github' })).source, 'github');
  assert((await only.downloadReleaseInstaller({ app, source: 'github' })).success);
  assert.deepEqual(calls, [manifestUrls.github, win.github]);

  for (const error of ['rate', 'bad', 'offline']) {
    const other = loadServices();
    calls.length = 0;
    global.fetch = async url => {
      calls.push(url);
      if (url === manifestUrls.github) return new Response(bytes);
      if (error === 'rate') return new Response(null, { status: 429 });
      if (error === 'bad') return new Response(corrupt);
      throw new Error('offline');
    };
    const latest = await other.fetchLatestReleaseInfo(options);
    assert(latest.manifest && latest.source === 'github');
    assert.deepEqual(calls, [manifestUrls.gitcode, manifestUrls.github]);
  }
  calls.length = 0;
  global.fetch = async url => { calls.push(url); return new Response(corrupt); };
  await assert.rejects(loadServices().fetchLatestReleaseInfo(options), /清单验证失败/);
  assert.deepEqual(calls, [manifestUrls.gitcode, manifestUrls.github]);
  calls.length = 0;
  global.fetch = async url => { calls.push(url); return Response.redirect('https://invalid.example/update'); };
  await assert.rejects(require('../electron/utils/updateIntegrity.cjs').fetchReleaseFile(win.github, new AbortController().signal));
  assert.deepEqual(calls, [win.github]);

  // 已签名但缺 Linux 包的历史版本不能退回 Release API，也不能误选其他平台附件。
  Object.defineProperty(process, 'platform', { value: 'linux' });
  calls.length = 0;
  global.fetch = async url => { calls.push(url); return new Response(legacyBytes); };
  const previous = loadServices();
  const waiting = await previous.fetchLatestReleaseInfo(options);
  assert(waiting.manifest && waiting.syncPending && !waiting.download_url && !waiting.backup);
  const installed = await previous.fetchLatestReleaseInfo({ ...options, currentVersion: legacy.version });
  assert(installed.manifest && !installed.syncPending && !installed.download_url);
  assert.deepEqual(calls, [manifestUrls.gitcode]);
}

async function main() {
  const original = global.fetch;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const arch = Object.getOwnPropertyDescriptor(process, 'arch');
  const resources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  const timeout = setTimeout(() => { throw new Error('签名清单测试超时'); }, 10000);
  try {
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: dir });
    checkSigning();
    await checkClient();
    console.log('[update-manifest] 新旧清单、验签、七种安装包、渠道隔离、429 回退、下载与安装前复核通过');
  } finally {
    clearTimeout(timeout);
    fs.rmSync(dir, { recursive: true, force: true });
    global.fetch = original;
    service.createManifestReader = createManifestReader;
    Object.defineProperty(process, 'platform', platform);
    Object.defineProperty(process, 'arch', arch);
    if (resources) Object.defineProperty(process, 'resourcesPath', resources);
    else delete process.resourcesPath;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
