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

// GitCode 不一定返回 Retry-After。连续限流逐步退避，命中缓存不增加次数。
function releaseRateLimit(response, name, previous, now = Date.now()) {
  const retryAfter = response.headers?.get('retry-after')?.trim();
  const until = /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter || '');
  const attempts = (previous?.attempts || 0) + 1;
  const backoff = Math.min(15, 2 ** (attempts - 1)) * 60000;
  const reset = response.headers?.get('x-ratelimit-remaining') === '0'
    ? Number(response.headers.get('x-ratelimit-reset')) * 1000 : 0;
  const delay = Math.min(86400000, Math.max(backoff, Number.isFinite(until) ? until - now : 0,
    Number.isFinite(reset) ? reset - now : 0));
  return Object.assign(new Error(`${name} 更新服务请求受限（429）`), {
    status: 429, retryAt: now + delay, attempts,
  });
}

/** 每种资源独立缓存和退避，调用者各自取消。只缓存已验证的结果。 */
function createSharedFetcher({ request, now = Date.now, ttl = 300000 }) {
  const entries = new Map();
  // 启动检查、更新历史和下载校验可能共用同一请求。最后一个调用方退出才终止网络请求。
  async function subscribe(entry, signal) {
    entry.users++;
    let cancel;
    try {
      if (!signal) return await entry.pending;
      return await new Promise((resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        entry.pending.then(resolve, reject);
        if (signal.aborted) cancel();
      });
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      entry.users--;
      if (!entry.users && entry.pending) entry.controller.abort();
    }
  }
  return async function sharedFetch(key, signal, context) {
    const previous = entries.get(key);
    signal?.throwIfAborted();
    if (previous?.pending && !previous.controller.signal.aborted) return subscribe(previous, signal);
    if (previous?.expiresAt > now()) {
      if (previous.error) throw previous.error;
      return previous.value;
    }
    if (entries.size >= 32) {
      for (const [id, item] of entries) {
        if (!item.pending && item.expiresAt <= now()) entries.delete(id);
      }
    }
    const entry = { controller: new AbortController(), users: 0 };
    entry.pending = Promise.resolve().then(() => {
      entry.controller.signal.throwIfAborted();
      return request(key, entry.controller.signal, context, previous?.error);
    }).then(value => {
      if (value !== false && !entry.controller.signal.aborted) {
        entry.value = value;
        entry.expiresAt = now() + ttl;
      }
      return value;
    }, error => {
      if (error?.status === 429 && error.retryAt > now()) {
        entry.error = error;
        entry.expiresAt = error.retryAt;
      }
      throw error;
    }).finally(() => {
      delete entry.pending;
      if (!entry.expiresAt && entries.get(key) === entry) entries.delete(key);
    });
    entries.set(key, entry);
    return subscribe(entry, signal);
  };
}

function createReleaseJsonFetcher({ fetchImpl = (...args) => fetch(...args), now = Date.now, syncPending } = {}) {
  const shared = createSharedFetcher({
    now,
    async request(_key, signal, { url, source }, previous) {
      const response = await fetchImpl(url, {
        headers: { Accept: source === 'github' ? 'application/vnd.github+json' : 'application/json', 'User-Agent': 'YuDuBid-Client' },
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (source === 'gitcode' && response.status === 404 && syncPending) throw syncPending('GitCode Release 尚未同步完成');
        const name = source === 'github' ? 'GitHub' : 'GitCode';
        if (response.status === 429 || (source === 'github' && response.status === 403
          && (response.headers?.get('x-ratelimit-remaining') === '0' || response.headers?.get('retry-after')))) {
          throw releaseRateLimit(response, name, previous, now());
        }
        throw new Error(`${name} 返回 ${response.status}`);
      }
      const payload = await response.json();
      if (!Array.isArray(payload)) throw new Error('版本列表格式无效');
      return payload;
    },
  });
  return (url, signal, source = 'github') => shared(`${source}:${url}`, signal, { url, source });
}

function pendingRelease({ version, reportedBy, restricted, retryAt }, logger) {
  const reported = version ? `${reportedBy} 显示版本 ${version}。` : '';
  const retryTime = new Date(retryAt).toLocaleString('zh-CN', { hour12: false });
  logger?.warning('update-check-rate-limited', { restricted, retryAt, version });
  return {
    version, name: '', body: '', published_at: '', html_url: '', syncPending: true, retryAt,
    syncMessage: `${reported}${restricted} 请求受限（429），请在 ${retryTime} 后重试。`,
  };
}

// 双渠道模式下，单侧返回的版本仅供展示，不能直接提供安装包。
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
  return {
    pending: pendingRelease({ version, reportedBy: channels[index], restricted, retryAt }, logger),
    // 仅 GitCode 列表限流时，才有独立的 GitHub 候选供公开清单核验。
    githubCandidate: index === 0 ? release : undefined,
  };
}

async function selectSynchronizedReleases(requests, { includePrerelease, logger, verify, limit = 1, currentVersion }) {
  const { pending, payloads, githubCandidate } = await readReleaseChannels(requests, includePrerelease, logger);
  if (pending) return { pending, githubCandidate };
  const [githubPayload, gitcodePayload] = payloads;
  const gitcodeByVersion = new Map(eligibleReleases(gitcodePayload, includePrerelease, logger)
    .map((release) => [normalizeVersion(release.tag_name), release]));
  const githubReleases = eligibleReleases(githubPayload, includePrerelease, logger);
  const synchronized = [];
  for (const githubRelease of githubReleases) {
    if (currentVersion && compareReleaseVersions(githubRelease.tag_name, currentVersion) <= 0) break;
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

module.exports = {
  createReleaseJsonFetcher, readReleaseChannels, shouldIncludePrerelease, releaseHistory, selectSynchronizedReleases,
  eligibleReleases, releaseRateLimit, pendingRelease, createSharedFetcher,
};
