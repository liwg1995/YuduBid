'use strict';

const { normalizeVersion } = require('../../src/shared/utils/releaseChannel.mjs');
const { createReleaseJsonFetcher, releaseHistory, selectSynchronizedReleases } = require('./releaseMetadataService.cjs');
const { isOfficialReleaseDownloadUrl } = require('../utils/updateIntegrity.cjs');

const releasesApiUrl = 'https://api.github.com/repos/liwg1995/YuduBid/releases';
const gitcodeReleasesApiUrl = 'https://api.gitcode.com/api/v5/repos/oleime/YuduBid/releases';
const updateSources = new Set(['auto', 'github', 'gitcode']);

function releaseSyncPending(message) {
  const error = new Error(message);
  error.syncPending = true;
  return error;
}

function normalizeUpdateSource(value) {
  return updateSources.has(value) ? value : 'auto';
}

function normalizeReleaseAsset(asset) {
  return {
    name: String(asset?.name || ''),
    browser_download_url: String(asset?.browser_download_url || ''),
    size: Number(asset?.size || 0),
    digest: String(asset?.digest || ''),
    type: String(asset?.type || ''),
  };
}

// 仅匹配明确标注的架构。兼容的 ZIP 优先于其他架构的磁盘镜像。
function isMacZip(name) {
  return /\.zip$/i.test(name) && /(?:^|[-_.])(?:mac|macos|darwin|osx)(?:[-_.]|$)/i.test(name);
}

function pickReleaseDownloadAsset(assets = [], { platform, arch } = process) {
  const candidates = assets.filter(asset => asset.type !== 'source' && isOfficialReleaseDownloadUrl(asset.browser_download_url));
  if (platform === 'win32') {
    const installers = candidates.filter(asset => /\.exe$/i.test(asset.name));
    return installers.find(asset => /win[-_.]x64/i.test(asset.name)) || installers[0];
  }
  if (platform !== 'darwin') return;
  const cpu = {
    x64: /(?:^|[-_.])(?:x64|amd64|x86[_-]64)(?:[-_.]|$)/i,
    arm64: /(?:^|[-_.])(?:arm64|aarch64)(?:[-_.]|$)/i,
  }[arch];
  const universal = /(?:^|[-_.])universal2?(?:[-_.]|$)/i;
  for (const format of [name => /\.dmg$/i.test(name), isMacZip]) {
    const mac = candidates.filter(asset => format(asset.name));
    const match = mac.find(asset => cpu?.test(asset.name)) || mac.find(asset => universal.test(asset.name));
    if (match) return match;
  }
}

const fetchReleaseJson = createReleaseJsonFetcher({ syncPending: releaseSyncPending });

function releaseAssets(release) {
  return (Array.isArray(release?.assets) ? release.assets : []).map(normalizeReleaseAsset);
}

function releasePackageAssets(release) {
  return releaseAssets(release).filter((asset) => /\.(exe|msi|dmg|zip)$/i.test(asset.name)
    && isOfficialReleaseDownloadUrl(asset.browser_download_url));
}

function checksumAsset(release, platform) {
  const name = `YuDuBid-${normalizeVersion(release.tag_name)}-${platform}-sha256.txt`;
  return releaseAssets(release).find((asset) => asset.name === name && isOfficialReleaseDownloadUrl(asset.browser_download_url));
}

function releaseIsSynchronized(githubRelease, gitcodeRelease) {
  const githubPackages = releasePackageAssets(githubRelease);
  const gitcodePackages = new Map(releasePackageAssets(gitcodeRelease).map((asset) => [asset.name, asset]));
  if (!githubPackages.some((asset) => /\.exe$/i.test(asset.name))
    || !githubPackages.some((asset) => /\.dmg$/i.test(asset.name) || isMacZip(asset.name))) return false;
  if (githubPackages.some((asset) => {
    const mirror = gitcodePackages.get(asset.name);
    return !mirror || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest);
  })) return false;

  if (['Windows', 'macOS'].some((platform) => !checksumAsset(githubRelease, platform)
    || !checksumAsset(gitcodeRelease, platform))) return false;
  return new Map(githubPackages.map((asset) => [asset.name, asset.digest]));
}

async function verifyGitcodeReleaseChecksums(release, verifiedDigests, signal) {
  const checksumFiles = ['Windows', 'macOS'].map((platform) => checksumAsset(release, platform));
  const contents = await Promise.all(checksumFiles.map(async (asset) => {
    const response = await fetch(asset.browser_download_url, {
      signal,
      headers: { 'User-Agent': 'YuDuBid-Client' },
    });
    if (!response.ok) return null;
    const body = await response.text();
    return body.length <= 16384 ? body : null;
  }));
  if (contents.some((body) => body === null)) return false;
  const checksums = new Map();
  for (const body of contents) {
    for (const line of body.split(/\r?\n/)) {
      const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
      if (match) checksums.set(match[2], `sha256:${match[1].toLowerCase()}`);
    }
  }
  return [...verifiedDigests].every(([name, digest]) => checksums.get(name) === digest.toLowerCase());
}

async function fetchSynchronizedReleases(includePrerelease, signal, logger, limit = 1) {
  return selectSynchronizedReleases([
    fetchReleaseJson(`${releasesApiUrl}?per_page=100`, signal),
    fetchReleaseJson(`${gitcodeReleasesApiUrl}?per_page=100&direction=desc`, signal, 'gitcode'),
  ], {
    includePrerelease, logger, limit,
    async verify(githubRelease, gitcodeRelease) {
      const digests = releaseIsSynchronized(githubRelease, gitcodeRelease);
      return digests && await verifyGitcodeReleaseChecksums(gitcodeRelease, digests, signal) ? digests : null;
    },
  });
}

function releaseInfo(release, verifiedDigests, source) {
  const assets = releaseAssets(release);
  for (const asset of assets) {
    if (verifiedDigests.has(asset.name)) asset.digest = verifiedDigests.get(asset.name);
  }
  // 镜像可能还保留其他附件，不能选中未经过双渠道核对的安装包。
  const download = pickReleaseDownloadAsset(assets.filter(asset => verifiedDigests.has(asset.name)));
  return {
    version: normalizeVersion(release.tag_name),
    name: String(release.name || release.tag_name),
    body: String(release.body || ''),
    published_at: String(release.published_at || release.created_at || ''),
    html_url: source === 'github'
      ? String(release.html_url || 'https://github.com/liwg1995/YuduBid/releases/latest')
      : 'https://gitcode.com/oleime/YuduBid/releases/' + encodeURIComponent(release.tag_name),
    download_url: download?.browser_download_url || '',
    download_name: download?.name || '',
    platform: process.platform,
    arch: process.arch,
    source,
    assets,
    ...(!download && { syncPending: true, syncMessage: '暂未找到适合当前系统和处理器架构的安装包，请稍后再检查。' }),
  };
}

async function fetchLatestReleaseInfo(options = {}) {
  const startedAt = Date.now();
  const logger = options.logger;
  const source = normalizeUpdateSource(options.source);
  const includePrerelease = Boolean(options.includePrerelease);
  const timeout = AbortSignal.timeout(20000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  try {
    logger?.info('update-check-started', { includePrerelease, source });
    signal.throwIfAborted();
    const { synchronized, pending } = await fetchSynchronizedReleases(includePrerelease, signal, logger);
    signal.throwIfAborted();
    if (pending) return pending;
    if (!synchronized.length) throw releaseSyncPending('暂未找到 GitHub 与 GitCode 产物均已同步的版本，请稍后再检查。');
    const latest = synchronized[0];
    const release = source === 'github'
      ? releaseInfo(latest.githubRelease, latest.verifiedDigests, 'github')
      : releaseInfo(latest.gitcodeRelease, latest.verifiedDigests, 'gitcode');
    logger?.info('update-check-succeeded', { source: release.source, version: release.version, durationMs: Date.now() - startedAt });
    return release;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    logger?.[error?.status === 429 ? 'warning' : 'error']('update-check-failed', {
      errorName: error?.name || 'Error',
      httpStatus: error?.status || 0,
      retryAt: error?.retryAt || 0,
      message: error?.message || String(error),
      causeCode: error?.cause?.code || '',
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }
}

async function fetchReleaseHistory(source, includePrerelease) {
  const channel = source === 'gitcode' ? 'gitcode' : 'github';
  const url = (channel === 'gitcode' ? gitcodeReleasesApiUrl : releasesApiUrl)
    + (channel === 'gitcode' ? '?per_page=100&direction=desc' : '?per_page=100');
  return releaseHistory(await fetchReleaseJson(url, AbortSignal.timeout(12000), channel), includePrerelease);
}

module.exports = { fetchLatestReleaseInfo, fetchReleaseHistory, normalizeUpdateSource, pickReleaseDownloadAsset };
