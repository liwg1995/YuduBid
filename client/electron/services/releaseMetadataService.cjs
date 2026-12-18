'use strict';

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
async function readReleaseChannels(requests, eligible, compare, normalize, logger) {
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
  const release = results[index]?.value.filter(eligible).sort((a, b) => compare(b.tag_name, a.tag_name))[0];
  const version = release ? normalize(release.tag_name) : '';
  const reported = version ? `${channels[index]} 显示版本 ${version}。` : '';
  const retryTime = new Date(retryAt).toLocaleString('zh-CN', { hour12: false });
  logger?.warning('update-check-rate-limited', { restricted, retryAt, version });
  return { pending: {
    version, name: '', body: '', html_url: '', syncPending: true, retryAt,
    syncMessage: `${reported}${restricted} 请求受限（429），暂未完成双渠道校验。请在 ${retryTime} 后重试。`,
  } };
}

module.exports = { createReleaseJsonFetcher, readReleaseChannels };
