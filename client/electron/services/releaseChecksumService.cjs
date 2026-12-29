'use strict';

const { createHash } = require('node:crypto');
const { createSharedFetcher, releaseRateLimit } = require('./releaseMetadataService.cjs');

const maxBytes = 16384;

// 只访问 GitCode 的公开下载与文件域名，不接受外部重定向。
async function requestFile(url, signal, method = 'GET') {
  for (let redirects = 0; redirects <= 3; redirects++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password || target.port
      || !['gitcode.com', 'file-cdn.gitcode.com', 'file.gitcode.com'].includes(target.hostname)) return null;
    const response = await fetch(url, {
      method, signal, redirect: 'manual', headers: { 'User-Agent': 'YuDuBid-Client' },
    });
    if (response.status === 200) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status === 429) return response;
    if (![301, 302, 303, 307, 308].includes(response.status)) return null;
    const location = response.headers.get('location');
    if (!location) return null;
    url = new URL(location, url).href;
  }
  return null;
}

async function readSmallFile(response) {
  if (!response?.body) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function matchesChecksums(contents, digests, strict) {
  const checksums = new Map();
  for (const body of contents) {
    if (!body?.length) return false;
    for (const line of body.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
      if (!match) return false;
      const [, hash, name] = match;
      const digest = 'sha256:' + hash.toLowerCase();
      if (checksums.has(name) && (strict || checksums.get(name) !== digest)) return false;
      checksums.set(name, digest);
    }
  }
  return (!strict || checksums.size === digests.size)
    && [...digests].every(([name, digest]) => checksums.get(name) === digest.toLowerCase());
}

// 同一个版本的附件可能变化。清单和预期摘要完全相同才可复用，公开清单还要区分目标包。
function assetKey(asset) {
  return [asset.name, asset.browser_download_url, asset.size, asset.digest];
}

// 文件站与 API 独立冷却。遇到文件限流立即中止旧版本回查，不把它当做“未同步”。
function createChecksumVerifier({ now = Date.now } = {}) {
  let cooldown;
  function checkLimit(response, previous) {
    if (response?.status !== 429) return;
    const error = releaseRateLimit(response, 'GitCode', previous, now());
    if (!cooldown || error.retryAt > cooldown.retryAt) cooldown = error;
    throw cooldown;
  }

  async function request(_key, signal, { files, digests, publicPackage }) {
    if (cooldown?.retryAt > now()) throw cooldown;
    const previous = cooldown;
    const results = await Promise.allSettled(files.map(async file => {
      const response = await requestFile(file.browser_download_url, signal);
      signal.throwIfAborted();
      checkLimit(response, previous);
      const body = await readSmallFile(response);
      if (publicPackage && (!body || body.length !== file.size
        || 'sha256:' + createHash('sha256').update(body).digest('hex') !== file.digest.toLowerCase())) return null;
      return body;
    }));
    signal.throwIfAborted();
    if (cooldown?.retryAt > now()) throw cooldown;
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    if (!matchesChecksums(results.map(r => r.value), digests, Boolean(publicPackage))) return false;
    if (publicPackage) {
      const response = await requestFile(publicPackage.browser_download_url, signal, 'HEAD');
      signal.throwIfAborted();
      checkLimit(response, previous);
      if (!response || Number(response.headers.get('content-length')) !== publicPackage.size) return false;
    }
    if (previous === cooldown) cooldown = undefined;
    return true;
  }

  const check = createSharedFetcher({ request, now, ttl: 60000 });
  return function verify(files, digests, signal, publicPackage) {
    const key = JSON.stringify([files.map(assetKey).sort(), [...digests].sort(), publicPackage && assetKey(publicPackage)]);
    return check(key, signal, { files, digests, publicPackage });
  };
}

module.exports = { createChecksumVerifier };
