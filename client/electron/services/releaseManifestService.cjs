'use strict';

const { createSharedFetcher, releaseRateLimit } = require('./releaseMetadataService.cjs');
const { manifestUrls, maxManifestBytes, verifyManifest } = require('../utils/updateManifest.cjs');
const { compareReleaseVersions, parseReleaseVersion } = require('../../src/shared/utils/releaseVersion.mjs');
const { fetchReleaseFile } = require('../utils/updateIntegrity.cjs');

function invalidManifest() {
  return Object.assign(new Error('更新清单验证失败，已停止本次更新。请稍后重试或切换官方渠道。'), {
    invalidManifest: true,
  });
}

async function readManifest(response, publicKey) {
  if (!response.body || Number(response.headers.get('content-length')) > maxManifestBytes) {
    await response.body?.cancel().catch(() => {});
    throw invalidManifest();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxManifestBytes) throw invalidManifest();
    chunks.push(chunk);
  }
  try {
    const payload = verifyManifest(Buffer.concat(chunks), publicKey);
    if (!parseReleaseVersion(payload.version)) throw invalidManifest();
    return payload;
  } catch {
    throw invalidManifest();
  }
}

// 仅信任应用内置公钥。不同渠道分开缓存，避免旧渠道的冷却阻塞新选择。
function createManifestReader(publicKey) {
  const highest = new Map();
  const read = createSharedFetcher({
    async request(source, sharedSignal, _context, previous) {
      const signal = AbortSignal.any([sharedSignal, AbortSignal.timeout(4000)]);
      const response = await fetchReleaseFile(manifestUrls[source], signal);
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 404) return null;
        if (response.status === 429) throw releaseRateLimit(response, source === 'github' ? 'GitHub' : 'GitCode', previous);
        throw new Error('更新清单暂不可用');
      }
      const payload = await readManifest(response, publicKey);
      if (compareReleaseVersions(payload.version, highest.get(source)) < 0) throw invalidManifest();
      highest.set(source, payload.version);
      return payload;
    },
  });
  return async function latest(source, signal, logger) {
    const channels = source === 'auto' ? ['gitcode', 'github'] : [source];
    let invalid, unavailable;
    for (const channel of channels) {
      signal.throwIfAborted();
      try {
        const payload = await read(channel, signal);
        if (payload) return { payload, channel };
      } catch (error) {
        signal.throwIfAborted();
        if (error.invalidManifest) invalid = error;
        else unavailable = error;
        logger?.warning('update-manifest-unavailable', {
          source: channel, invalid: Boolean(error.invalidManifest), status: error.status, errorName: error.name,
        });
      }
    }
    // 无清单的旧发布允许走原先的核验路径。验签失败不能通过降级信任未验签的数据。
    if (invalid) throw invalid;
    if (channels.some(channel => highest.has(channel))) throw unavailable || invalidManifest();
    return null;
  };
}

module.exports = { createManifestReader };
