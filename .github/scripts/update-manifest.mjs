import { createHash, sign } from 'node:crypto';
import { isPrerelease, normalizeVersion } from '../../client/src/shared/utils/releaseChannel.mjs';
import manifest from '../../client/electron/utils/updateManifest.cjs';

const { maxManifestBytes, packageSuffixes, linuxPackageSuffixes, packageUrls, verifyManifest } = manifest;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const platformPrefixes = { Windows: 'win-', macOS: 'mac-', Linux: 'linux-' };

function notes(release) {
  return {
    version: normalizeVersion(release.tag_name), name: release.name || release.tag_name,
    published_at: release.published_at, body: release.body || '',
  };
}

// 只有补同步旧版本才允许完全没有 Linux 附件。出现任一项就必须是同版本的四个包和一份校验表。
export function checksumPlatforms(tag, names, { allowLegacy = false } = {}) {
  const linux = [...names].filter(name => /\.(deb|rpm)$|-Linux-sha256\.txt$/i.test(name));
  if (allowLegacy && linux.length === 0) return ['Windows', 'macOS'];
  const prefix = 'YuDuBid-' + normalizeVersion(tag) + '-';
  const expected = [...linuxPackageSuffixes, 'Linux-sha256.txt'];
  if (linux.length !== expected.length || expected.some(suffix => !linux.includes(prefix + suffix))) {
    throw new Error('Linux 发布附件不完整或版本不符，需要 x86_64 和 ARM64 的 DEB、RPM 以及 Linux 校验文件');
  }
  return Object.keys(platformPrefixes);
}

// 签名前逐项比对 GitHub 附件和已从 GitCode 公开地址读回的校验表。
export function buildPayload(release, checksums) {
  if (release.draft !== false || release.prerelease !== false || isPrerelease(release) || !release.published_at) {
    throw new Error('只能为公开正式版本签发更新清单');
  }
  const tag = release.tag_name;
  const version = normalizeVersion(tag);
  const published = new Map(release.assets.map(asset => [asset.name, asset]));
  if (published.size !== release.assets.length) throw new Error('GitHub 附件名称重复');
  const hashes = new Map();
  const platforms = checksumPlatforms(tag, published.keys(), { allowLegacy: true });
  if (checksums.size !== platforms.length) throw new Error('双渠道校验文件数量不一致');
  for (const platform of platforms) {
    const file = 'YuDuBid-' + version + '-' + platform + '-sha256.txt';
    const bytes = checksums.get(file);
    const meta = published.get(file);
    if (!bytes?.length || bytes.length !== meta?.size || meta.digest !== 'sha256:' + sha256(bytes)) {
      throw new Error('双渠道校验文件不一致 ' + file);
    }
    for (const line of bytes.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [, hash, name] = /^([0-9a-f]{64})  (.+)$/.exec(line) || [];
      const prefix = 'YuDuBid-' + version + '-' + platformPrefixes[platform];
      if (!name?.startsWith(prefix) || hashes.has(name) || published.get(name)?.digest !== 'sha256:' + hash) {
        throw new Error('安装包与校验文件不一致 ' + file);
      }
      hashes.set(name, hash);
    }
  }
  for (const name of published.keys()) {
    if (/\.(dmg|exe|msi|zip|deb|rpm)$/i.test(name) && !hashes.has(name)) throw new Error('缺少安装包校验值 ' + name);
  }
  function packageAsset(suffix) {
    const name = 'YuDuBid-' + version + '-' + suffix;
    const meta = published.get(name);
    const urls = packageUrls(tag, name);
    if (!hashes.has(name) || meta.state !== 'uploaded' || meta.browser_download_url !== urls.github
      || !Number.isSafeInteger(meta.size) || meta.size <= 0) {
      throw new Error('缺少正式安装包 ' + name);
    }
    return { name, size: meta.size, sha256: hashes.get(name), ...urls };
  }
  return {
    schema: 1, product: 'YuduBid', tag, ...notes(release), assets: packageSuffixes.map(packageAsset),
    ...(platforms.includes('Linux') && { linuxAssets: linuxPackageSuffixes.map(packageAsset) }),
    history: [],
  };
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
  if (payload.tag !== expected.tag || JSON.stringify(payload.assets) !== JSON.stringify(expected.assets)
    || JSON.stringify(payload.linuxAssets) !== JSON.stringify(expected.linuxAssets)) {
    throw new Error('已发布的更新清单与当前安装包不符');
  }
}
