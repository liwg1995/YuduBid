'use strict';

// 发布任务与 Electron 主进程共用，只依赖 Node 内置模块。公钥随客户端发布，不能从清单指定。
const { createPublicKey, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const maxManifestBytes = 128 * 1024;
const manifestUrls = {
  gitcode: 'https://gitcode.com/oleime/YuduBid/releases/download/latest/latest.json',
  github: 'https://github.com/liwg1995/YuduBid/releases/latest/download/latest.json',
};
const packageSuffixes = ['win-x64.exe', 'mac-x64.dmg', 'mac-arm64.dmg'];
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i;
const publicKey = createPublicKey(readFileSync(join(__dirname, 'update-public.pem')));

function packageUrls(tag, name) {
  const path = encodeURIComponent(tag) + '/' + encodeURIComponent(name);
  return {
    github: 'https://github.com/liwg1995/YuduBid/releases/download/' + path,
    gitcode: 'https://gitcode.com/oleime/YuduBid/releases/download/' + path,
  };
}

function validNotes(item) {
  return typeof item?.version === 'string' && stableVersion.test(item.version)
    && typeof item.name === 'string' && typeof item.body === 'string'
    && typeof item.published_at === 'string' && Number.isFinite(Date.parse(item.published_at));
}

function validPayload(payload) {
  if (!validNotes(payload) || payload.schema !== 1 || payload.product !== 'YuduBid'
    || ![payload.version, 'v' + payload.version, 'V' + payload.version].includes(payload.tag)
    || !Array.isArray(payload.history) || payload.history.length > 3 || !payload.history.every(validNotes)
    || !Array.isArray(payload.assets) || payload.assets.length !== packageSuffixes.length) return false;
  return packageSuffixes.every(suffix => {
    const name = 'YuDuBid-' + payload.version + '-' + suffix;
    const asset = payload.assets.find(item => item?.name === name);
    const urls = packageUrls(payload.tag, name);
    return asset && asset.github === urls.github && asset.gitcode === urls.gitcode
      && Number.isSafeInteger(asset.size) && asset.size > 0
      && typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256);
  });
}

function verifyManifest(bytes, key = publicKey) {
  if (bytes.length > maxManifestBytes) throw new Error('更新清单超出大小限制');
  const { payload, signature } = JSON.parse(bytes.toString('utf8'));
  if (!payload || typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)
    || key.asymmetricKeyType !== 'ed25519'
    || !verify(null, Buffer.from(JSON.stringify(payload)), key, Buffer.from(signature, 'base64'))) {
    throw new Error('更新清单签名无效');
  }
  if (!validPayload(payload)) throw new Error('更新清单内容无效');
  return payload;
}

module.exports = { manifestUrls, maxManifestBytes, packageSuffixes, packageUrls, verifyManifest };
