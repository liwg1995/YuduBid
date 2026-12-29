'use strict';

const { normalizeVersion, isPrerelease } = require('../../src/shared/utils/releaseChannel.mjs');
const { compareReleaseVersions, parseReleaseVersion } = require('../../src/shared/utils/releaseVersion.mjs');
const {
  createReleaseJsonFetcher, eligibleReleases, pendingRelease, releaseHistory, selectSynchronizedReleases,
} = require('./releaseMetadataService.cjs');
const { createChecksumVerifier } = require('./releaseChecksumService.cjs');
const { createManifestReader } = require('./releaseManifestService.cjs');
const { isOfficialReleaseDownloadUrl } = require('../utils/updateIntegrity.cjs');
const { getLinuxPackageType, isLinuxPackageName, isLinuxPackageUrl, linuxPackageSuffixes } = require('../utils/linuxPackage.cjs');

const releasesApiUrl = 'https://api.github.com/repos/liwg1995/YuduBid/releases?per_page=100';
const gitcodeReleasesApiUrl = 'https://api.gitcode.com/api/v5/repos/oleime/YuduBid/releases?per_page=100&direction=desc';
const gitcodeDownloads = 'https://gitcode.com/oleime/YuduBid/releases/download';
const updateSources = new Set(['auto', 'github', 'gitcode']);

// Windows 和 macOS 仍只依赖原有两份校验表，旧发布不要求提供 Linux 资源。
function checksumPlatforms() {
  return process.platform === 'linux' ? ['Windows', 'macOS', 'Linux'] : ['Windows', 'macOS'];
}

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

function pickReleaseDownloadAsset(assets = [], { platform, arch, packageType } = process, tag) {
  const candidates = assets.filter(asset => asset.type !== 'source' && isOfficialReleaseDownloadUrl(asset.browser_download_url));
  if (platform === 'win32') {
    const installers = candidates.filter(asset => /\.exe$/i.test(asset.name));
    return installers.find(asset => /win[-_.]x64/i.test(asset.name)) || installers[0];
  }
  if (platform === 'linux') {
    const type = packageType ?? getLinuxPackageType();
    if (!type) return;
    return candidates.find(asset => {
      const version = tag ?? new URL(asset.browser_download_url).pathname.split('/').at(-2);
      return parseReleaseVersion(version) && isLinuxPackageName(asset.name, version, arch, type)
        && isLinuxPackageUrl(asset.browser_download_url, asset.name, version);
    });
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
const verifyChecksums = createChecksumVerifier();
const readManifest = createManifestReader();

function releaseAssets(release) {
  return (Array.isArray(release?.assets) ? release.assets : [])
    .filter(asset => asset && asset.state !== 'starter')
    .map(normalizeReleaseAsset);
}

function releasePackageAssets(release) {
  const formats = process.platform === 'linux' ? /\.(exe|msi|dmg|zip|deb|rpm)$/i : /\.(exe|msi|dmg|zip)$/i;
  return releaseAssets(release).filter((asset) => formats.test(asset.name)
    && isOfficialReleaseDownloadUrl(asset.browser_download_url));
}

function checksumAsset(release, platform) {
  const name = `YuDuBid-${normalizeVersion(release.tag_name)}-${platform}-sha256.txt`;
  return releaseAssets(release).find((asset) => asset.name === name && isOfficialReleaseDownloadUrl(asset.browser_download_url));
}

function packageDigests(release) {
  const packages = releasePackageAssets(release);
  if (!packages.some(asset => /\.exe$/i.test(asset.name))
    || !packages.some(asset => /\.dmg$/i.test(asset.name) || isMacZip(asset.name))
    || packages.some(asset => !/^sha256:[a-f0-9]{64}$/i.test(asset.digest))
    || checksumPlatforms().some(platform => !checksumAsset(release, platform))) return null;
  const digests = new Map(packages.map(asset => [asset.name, asset.digest]));
  if (process.platform === 'linux' && linuxPackageSuffixes.some(suffix =>
    !digests.has('YuDuBid-' + normalizeVersion(release.tag_name) + '-' + suffix))) return null;
  return digests.size === packages.length ? digests : null;
}

function validGithubAsset(release, asset) {
  if (!asset || !Number.isSafeInteger(asset.size) || asset.size <= 0
    || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest)
    || !asset.name.startsWith('YuDuBid-' + normalizeVersion(release.tag_name) + '-')) return false;
  const tag = encodeURIComponent(release.tag_name);
  return asset.browser_download_url === `https://github.com/liwg1995/YuduBid/releases/download/${tag}/${encodeURIComponent(asset.name)}`;
}

// 用户指定 GitHub 时仅信任该仓库发布的当前平台附件，不受镜像的状态和冷却影响。
function githubReleaseInfo(release) {
  const selected = pickReleaseDownloadAsset(releasePackageAssets(release), process, release.tag_name);
  if (!validGithubAsset(release, selected)) {
    return {
      version: normalizeVersion(release.tag_name), source: 'github', name: release.name || release.tag_name,
      body: '', published_at: release.published_at || '', html_url: '', syncPending: true,
      syncMessage: 'GitHub 暂无可核验的当前系统安装包，请稍后再检查。',
    };
  }
  return releaseInfo({ ...release, assets: [selected] }, new Map([[selected.name, selected.digest]]), 'github');
}

// 只在 GitCode 列表 429 时使用。latest 仅定位版本化清单，实际安装包始终锁定版本。
async function verifyPublicMirror(release, signal) {
  if (release.draft !== false || release.prerelease !== false || isPrerelease(release) || !release.published_at) return;
  const digests = packageDigests(release);
  if (!digests) return;
  const tag = encodeURIComponent(release.tag_name);
  const packages = releasePackageAssets(release);
  const files = checksumPlatforms().map(platform => checksumAsset(release, platform));
  if (![...packages, ...files].every(asset => validGithubAsset(release, asset))) return;
  const selected = pickReleaseDownloadAsset(packages, process, release.tag_name);
  if (!selected) return;
  const mirror = (asset, ref) => ({
    ...asset, browser_download_url: `${gitcodeDownloads}/${ref}/${encodeURIComponent(asset.name)}`,
  });
  const installer = mirror(selected, tag);
  if (!await verifyChecksums(files.map(file => mirror(file, 'latest')), digests, signal, installer)) return;
  return releaseInfo({ ...release, assets: [installer] }, digests, 'gitcode', release);
}

function manifestRelease({ payload, channel }, source) {
  const { tag, name, body, published_at, history } = payload;
  const assets = process.platform === 'linux' ? (payload.linuxAssets ?? []) : payload.assets;
  const files = provider => assets.map(file => ({
    name: file.name, size: file.size, digest: 'sha256:' + file.sha256, browser_download_url: file[provider],
  }));
  const release = { tag_name: tag, name, body, published_at, assets: files(channel) };
  const digests = new Map(release.assets.map(asset => [asset.name, asset.digest]));
  const fallback = source === 'auto' && channel === 'gitcode' ? { tag_name: tag, assets: files('github') } : null;
  return { ...releaseInfo(release, digests, channel, fallback), manifest: true, history };
}

async function checkReleases({ source, currentVersion, includePrerelease, signal, logger }) {
  const validCurrent = parseReleaseVersion(currentVersion);
  if (!includePrerelease && validCurrent) {
    const manifest = await readManifest(source, signal, logger);
    if (manifest) {
      const info = manifestRelease(manifest, source);
      // 已经安装的版本可能早于 Linux 首次发行。无需为同版或旧版等待安装包。
      if (process.platform === 'linux' && info.syncPending && compareReleaseVersions(info.version, currentVersion) <= 0) {
        return { ...info, syncPending: false, syncMessage: '' };
      }
      return info;
    }
    logger?.info('update-legacy-release-check', { source });
  }
  const github = fetchReleaseJson(releasesApiUrl, signal);
  let latest;
  if (source === 'github' || validCurrent) {
    const payload = await github.catch(error => {
      if (source === 'github' || error.status !== 429) throw error;
    });
    latest = eligibleReleases(payload, includePrerelease)[0];
    // 没有可升级版本时只返回展示信息，避免每次启动都访问镜像。
    if (latest && validCurrent && compareReleaseVersions(latest.tag_name, currentVersion) <= 0) {
      return {
        version: normalizeVersion(latest.tag_name), source: 'github', name: latest.name || latest.tag_name,
        body: '', published_at: latest.published_at || '', html_url: '',
      };
    }
    if (source === 'github') {
      if (!latest) throw releaseSyncPending('GitHub 暂无可用的发布版本。');
      return githubReleaseInfo(latest);
    }
  }
  const { synchronized, pending, githubCandidate } = await selectSynchronizedReleases([
    github, fetchReleaseJson(gitcodeReleasesApiUrl, signal, 'gitcode'),
  ], {
    includePrerelease, logger, currentVersion: validCurrent ? currentVersion : undefined,
    async verify(githubRelease, gitcodeRelease) {
      const digests = packageDigests(githubRelease);
      const mirror = new Set(releasePackageAssets(gitcodeRelease).map(asset => asset.name));
      if (!digests || [...digests.keys()].some(name => !mirror.has(name))) return null;
      const files = checksumPlatforms().map(platform => checksumAsset(gitcodeRelease, platform));
      return files.every(Boolean) && await verifyChecksums(files, digests, signal) ? digests : null;
    },
  });
  if (!pending) {
    if (!synchronized.length) {
      if (!latest) throw releaseSyncPending('暂未找到可用的更新版本，请稍后再检查。');
      return {
        version: normalizeVersion(latest.tag_name), name: latest.name || latest.tag_name,
        body: '', published_at: latest.published_at || '', html_url: '', syncPending: true, source: 'gitcode',
        syncMessage: 'GitCode 暂无可核验的新版安装包，可切换到 GitHub 渠道检查更新。',
      };
    }
    const [ready] = synchronized;
    return releaseInfo(ready.gitcodeRelease, ready.verifiedDigests, 'gitcode', source === 'auto' ? ready.githubRelease : null);
  }
  if (githubCandidate) {
    try {
      const latest = await verifyPublicMirror(githubCandidate, signal);
      logger?.info('update-public-mirror-checked', { version: pending.version, verified: Boolean(latest) });
      if (latest) return latest;
    } catch (error) {
      signal.throwIfAborted();
      if (error.status === 429 && error.retryAt > pending.retryAt) {
        return pendingRelease({ version: pending.version, reportedBy: 'GitHub', restricted: 'GitCode', retryAt: error.retryAt }, logger);
      }
      logger?.warning('update-public-mirror-unavailable', { version: pending.version, errorName: error.name });
    }
  }
  return pending;
}

function releaseInfo(release, verifiedDigests, source, githubFallback) {
  const assets = releaseAssets(release);
  for (const asset of assets) {
    if (verifiedDigests.has(asset.name)) asset.digest = verifiedDigests.get(asset.name);
  }
  // 镜像可能还保留其他附件，不能选中未经过双渠道核对的安装包。
  const eligible = assets.filter(asset => verifiedDigests.has(asset.name));
  const download = pickReleaseDownloadAsset(eligible, process, release.tag_name);
  const backup = download && githubFallback && releaseAssets(githubFallback).find(asset =>
    asset.name === download.name && asset.digest === download.digest && validGithubAsset(githubFallback, asset));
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
    ...(backup && { backup }),
    ...(!download && {
      syncPending: true,
      syncMessage: process.platform === 'linux' && !getLinuxPackageType()
        ? '无法识别当前安装格式，请到官方发布页手动选择适合本机的 DEB 或 RPM 包。'
        : '暂未找到适合当前系统和处理器架构的安装包，请稍后再检查。',
    }),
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
    const release = await checkReleases({ source, currentVersion: options.currentVersion, includePrerelease, signal, logger });
    signal.throwIfAborted();
    if (release.syncPending) return release;
    logger?.info('update-check-succeeded', { source: release.source, version: release.version, durationMs: Date.now() - startedAt });
    return release;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (error?.status === 429) {
      return pendingRelease({ version: '', restricted: source === 'github' ? 'GitHub' : 'GitCode', retryAt: error.retryAt }, logger);
    }
    logger?.error('update-check-failed', {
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
  const signal = AbortSignal.timeout(12000);
  if (source === 'gitcode') {
    try {
      return releaseHistory(await fetchReleaseJson(gitcodeReleasesApiUrl, signal, 'gitcode'), includePrerelease);
    } catch (error) {
      if (error.status !== 429) throw error;
    }
  }
  return releaseHistory(await fetchReleaseJson(releasesApiUrl, signal), includePrerelease);
}

module.exports = { fetchLatestReleaseInfo, fetchReleaseHistory, normalizeUpdateSource, pickReleaseDownloadAsset };
