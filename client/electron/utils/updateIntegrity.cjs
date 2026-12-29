'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

function isOfficialReleaseDownloadUrl(value) {
  const raw = String(value || '');
  if (/\s/.test(raw)) return false;
  try {
    const url = new URL(raw);
    const parts = url.pathname.split('/').filter(Boolean);
    const officialRepository = (url.origin === 'https://github.com'
      && parts[0]?.toLowerCase() === 'liwg1995'
      && parts[1]?.toLowerCase() === 'yudubid')
      || (url.origin === 'https://gitcode.com'
      && parts[0]?.toLowerCase() === 'oleime'
      && parts[1]?.toLowerCase() === 'yudubid');
    return officialRepository
      && !url.username && !url.password && !url.search && !url.hash
      && parts.length === 6
      && parts[2] === 'releases' && parts[3] === 'download'
      && parts[4] !== '.' && parts[4] !== '..'
      && parts[5] !== '.' && parts[5] !== '..'
      && !parts.some((part) => /%2f|%5c/i.test(part));
  } catch {
    return false;
  }
}

function parseSha256Digest(value) {
  const match = /^sha256:([a-f0-9]{64})$/i.exec(String(value || '').trim());
  return match ? match[1].toLowerCase() : '';
}

// 首个 URL 由内置清单地址或已核验的附件提供，后续跳转不得跨渠道或使用第三方代理。
async function fetchReleaseFile(url, signal) {
  const hosts = new URL(url).hostname === 'github.com'
    ? ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']
    : ['gitcode.com', 'file.gitcode.com', 'file-cdn.gitcode.com'];
  for (let redirects = 0; redirects <= 4; redirects++) {
    const target = new URL(url);
    if (!hosts.includes(target.hostname) || target.protocol !== 'https:' || target.username || target.password || target.port) break;
    const response = await fetch(url, {
      signal, redirect: 'manual', headers: { Accept: 'application/octet-stream', 'User-Agent': 'YuDuBid-Client' },
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (!location) break;
    url = new URL(location, url).href;
  }
  throw new Error('更新文件的下载地址跳转异常');
}

async function hashFile(filePath, signal) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

module.exports = { isOfficialReleaseDownloadUrl, parseSha256Digest, hashFile, fetchReleaseFile };
