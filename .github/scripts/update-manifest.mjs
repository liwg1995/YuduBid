import { createHash, sign } from 'node:crypto';
import { isPrerelease, normalizeVersion } from '../../client/src/shared/utils/releaseChannel.mjs';
import manifest from '../../client/electron/utils/updateManifest.cjs';

const { maxManifestBytes, packageSuffixes, packageUrls, verifyManifest } = manifest;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function notes(release) {
  return {
    version: normalizeVersion(release.tag_name), name: release.name || release.tag_name,
    published_at: release.published_at, body: release.body || '',
  };
}

// 签名前逐项比对 GitHub 附件和已从 GitCode 公开地址读回的两份校验表。
export function buildPayload(release, checksums) {
  if (release.draft !== false || release.prerelease !== false || isPrerelease(release) || !release.published_at) {
    throw new Error('只能为公开正式版本签发更新清单');
  }
  const tag = release.tag_name;
  const version = normalizeVersion(tag);
  const published = new Map(release.assets.map(asset => [asset.name, asset]));
  if (published.size !== release.assets.length) throw new Error('GitHub 附件名称重复');
  const hashes = new Map();
  for (const platform of ['Windows', 'macOS']) {
    const file = 'YuDuBid-' + version + '-' + platform + '-sha256.txt';
    const bytes = checksums.get(file);
    const meta = published.get(file);
    if (!bytes?.length || bytes.length !== meta?.size || meta.digest !== 'sha256:' + sha256(bytes)) {
      throw new Error('双渠道校验文件不一致 ' + file);
    }
    for (const line of bytes.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [, hash, name] = /^([0-9a-f]{64})  (.+)$/.exec(line) || [];
      const prefix = 'YuDuBid-' + version + (platform === 'Windows' ? '-win-' : '-mac-');
      if (!name?.startsWith(prefix) || hashes.has(name) || published.get(name)?.digest !== 'sha256:' + hash) {
        throw new Error('安装包与校验文件不一致 ' + file);
      }
      hashes.set(name, hash);
    }
  }
  for (const name of published.keys()) {
    if (/\.(dmg|exe|msi|zip)$/i.test(name) && !hashes.has(name)) throw new Error('缺少安装包校验值 ' + name);
  }
  const assets = packageSuffixes.map(suffix => {
    const name = 'YuDuBid-' + version + '-' + suffix;
    const meta = published.get(name);
    const urls = packageUrls(tag, name);
    if (!hashes.has(name) || meta.state !== 'uploaded' || meta.browser_download_url !== urls.github) {
      throw new Error('缺少正式安装包 ' + name);
    }
    return { name, size: meta.size, sha256: hashes.get(name), ...urls };
  });
  return { schema: 1, product: 'YuduBid', tag, ...notes(release), assets, history: [] };
}

export function signManifest(payload, releases, key) {
  const history = releases.filter(item => !item.draft && !isPrerelease(item)
    && /^[vV]?\d+\.\d+\.\d+$/.test(item.tag_name) && item.published_at < payload.published_at)
    .slice(0, 3).map(notes);
  const data = { ...payload, history };
  while (history.length && Buffer.byteLength(JSON.stringify(data)) > 48 * 1024) history.pop();
  const signature = sign(null, Buffer.from(JSON.stringify(data)), key).toString('base64');
  const bytes = Buffer.from(JSON.stringify({ payload: data, signature }) + '\n');
  if (bytes.length > maxManifestBytes) throw new Error('更新说明过长，请精简后重试');
  return bytes;
}

// 部分上传或重跑时只能复用已签发的同版本清单，不能静默覆盖公开附件。
export function checkPublishedManifest(bytes, expected, key) {
  const payload = verifyManifest(bytes, key);
  if (payload.tag !== expected.tag || JSON.stringify(payload.assets) !== JSON.stringify(expected.assets)) {
    throw new Error('已发布的更新清单与当前安装包不符');
  }
}
