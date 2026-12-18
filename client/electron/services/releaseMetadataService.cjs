'use strict';

const { normalizeVersion, isPrerelease } = require('../../src/shared/utils/releaseChannel.mjs');
const { parseReleaseVersion, compareReleaseVersions } = require('../../src/shared/utils/releaseVersion.mjs');

function shouldIncludePrerelease(app) {
  return process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE === '1'
    || Boolean(parseReleaseVersion(app?.getVersion?.())?.prerelease.length);
}

function eligibleReleases(payload, includePrerelease, logger) {
  if (!Array.isArray(payload)) return [];
  const releases = payload.filter((release) => release && !release.draft && release.release_status !== 'draft'
    && typeof release.tag_name === 'string' && parseReleaseVersion(release.tag_name)
    && (includePrerelease || !isPrerelease(release)));
  if (releases.length !== payload.length) {
    logger?.info('update-release-filtered', { includePrerelease, total: payload.length, eligible: releases.length });
  }
  return releases.sort((a, b) => compareReleaseVersions(b.tag_name, a.tag_name));
}

function releaseHistory(payload, includePrerelease) {
  return eligibleReleases(payload, includePrerelease).map((release) => ({
    version: normalizeVersion(release.tag_name), name: String(release.name || release.tag_name),
    body: String(release.body || ''), published_at: String(release.published_at || release.created_at || ''),
  }));
}

/** Release 元数据请求共用短时缓存和限流冷却；不缓存失败为有效版本。 */
function createReleaseJsonFetcher({ fetchImpl = (...args) => fetch(...args), now = Date.now, syncPending } = {}) {
  const entries = new Map();
  return async function fetchReleaseJson(url, signal, source = 'github') {
    const key = `${source}:${url}`;
    const previous = entries.get(key);
    if (previous?.pending) return previous.pending;
    if (previous?.expiresAt > now()) {
      if (previous.error) throw previous.error;
      return previous.value;
    }
    const entry = {};
    const pending = (async () => {
      const response = await fetchImpl(url, {
        headers: { Accept: source === 'github' ? 'application/vnd.github+json' : 'application/json', 'User-Agent': 'YuDuBid-Client' },
        signal,
      });
      if (!response.ok) {
        if (source === 'gitcode' && response.status === 404 && syncPending) throw syncPending('GitCode Release 尚未同步完成');
        const name = source === 'github' ? 'GitHub' : 'GitCode';
        if (response.status === 429) {
          const retryAfter = response.headers?.get('retry-after');
          const seconds = retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : NaN;
          const until = Number.isFinite(seconds) ? now() + seconds * 1000 : Date.parse(retryAfter || '');
          const delay = Math.max(1000, Math.min(86400000, Number.isFinite(until) ? until - now() : 60000));
          const error = new Error(`${name} 更新服务请求受限（429），请在 ${Math.ceil(delay / 1000)} 秒后重试；本次未完成版本检查。`);
          error.status = 429;
          error.retryAt = now() + delay;
          entry.error = error;
          entry.expiresAt = error.retryAt;
          throw error;
        }
        throw new Error(`${name} 返回 ${response.status}`);
      }
      const value = await response.json();
      entry.value = value;
      entry.expiresAt = now() + 5 * 60 * 1000;
      return value;
    })();
    entry.pending = pending;
    entries.set(key, entry);
    try { return await pending; }
    finally {
      delete entry.pending;
      if (!entry.expiresAt) entries.delete(key);
    }
  };
}

// 单渠道信息只用于展示，不能作为已核验的安装包返回。
async function readReleaseChannels(requests, includePrerelease, logger) {
  const results = await Promise.allSettled(requests);
  const limited = results.filter(result => result.status === 'rejected' && result.reason?.status === 429);
  if (!limited.length) {
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    return { payloads: results.map(result => result.value) };
  }
  const retryAt = Math.max(...limited.map(result => result.reason.retryAt));
  const channels = ['GitHub', 'GitCode'];
  const restricted = results.flatMap((result, i) => limited.includes(result) ? [channels[i]] : []).join('、');
  const index = results.findIndex(result => result.status === 'fulfilled' && Array.isArray(result.value));
  const release = eligibleReleases(results[index]?.value, includePrerelease, logger)[0];
  const version = release ? normalizeVersion(release.tag_name) : '';
  const reported = version ? `${channels[index]} 显示版本 ${version}。` : '';
  const retryTime = new Date(retryAt).toLocaleString('zh-CN', { hour12: false });
  logger?.warning('update-check-rate-limited', { restricted, retryAt, version });
  return { pending: {
    version, name: '', body: '', html_url: '', syncPending: true, retryAt,
    syncMessage: `${reported}${restricted} 请求受限（429），暂未完成双渠道校验。请在 ${retryTime} 后重试。`,
  } };
}

async function selectSynchronizedReleases(requests, { includePrerelease, logger, verify, limit = 1 }) {
  const { pending, payloads } = await readReleaseChannels(requests, includePrerelease, logger);
  if (pending) return { pending };
  const [githubPayload, gitcodePayload] = payloads;
  const gitcodeByVersion = new Map(eligibleReleases(gitcodePayload, includePrerelease, logger)
    .map((release) => [normalizeVersion(release.tag_name), release]));
  const githubReleases = eligibleReleases(githubPayload, includePrerelease, logger);
  const synchronized = [];
  for (const githubRelease of githubReleases) {
    const gitcodeRelease = gitcodeByVersion.get(normalizeVersion(githubRelease.tag_name));
    if (!gitcodeRelease) continue;
    const verifiedDigests = await verify(githubRelease, gitcodeRelease);
    if (verifiedDigests) {
      synchronized.push({ githubRelease, gitcodeRelease, verifiedDigests });
      if (synchronized.length >= limit) break;
    } else {
      logger?.info('update-release-sync-pending', { version: normalizeVersion(githubRelease.tag_name) });
    }
  }
  return { synchronized };
}

module.exports = { createReleaseJsonFetcher, readReleaseChannels, shouldIncludePrerelease, releaseHistory, selectSynchronizedReleases };
