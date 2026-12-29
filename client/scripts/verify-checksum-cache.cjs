'use strict';

// 离线验证镜像上的两份校验清单与公开下载地址，真实安装包的完整性另由下载测试覆盖。
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createChecksumVerifier } = require('../electron/services/releaseChecksumService.cjs');

const base = 'https://gitcode.com/oleime/YuduBid/releases/download/v1.2.3/';
const hash = data => createHash('sha256').update(data).digest('hex');
const digests = new Map();
const bodies = new Map();
const files = ['Windows', 'macOS'].map((platform, i) => {
  const name = 'YuDuBid-1.2.3-' + platform + '-sha256.txt';
  const installer = 'YuDuBid-1.2.3-' + (i ? 'mac-arm64.dmg' : 'win-x64.exe');
  const body = hash(installer) + '  ' + installer + '\n';
  digests.set(installer, 'sha256:' + hash(installer));
  bodies.set(base + name, body);
  return { name, size: body.length, digest: 'sha256:' + hash(body), browser_download_url: base + name };
});
const [name, digest] = [...digests][0];
const installer = { name, digest, size: name.length, browser_download_url: base + name };

async function main() {
  const savedFetch = global.fetch;
  let time = Date.now();
  let gate, limited = false;
  const calls = [];
  global.fetch = async (url, { method, signal }) => {
    calls.push({ method, signal });
    if (gate) {
      await gate.promise;
      signal.throwIfAborted();
    }
    if (limited) return new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
    if (method === 'HEAD') {
      assert.equal(url, installer.browser_download_url);
      return new Response(null, { headers: { 'Content-Length': String(installer.size) } });
    }
    assert(bodies.has(url), url);
    return new Response(bodies.get(url));
  };
  try {
    const verify = createChecksumVerifier({ now: () => time });
    const signal = new AbortController().signal;
    gate = Promise.withResolvers();
    const owner = new AbortController();
    const first = verify(files, digests, owner.signal);
    const second = verify([...files].reverse(), new Map([...digests].reverse()), signal);
    owner.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(calls.length, 2);
    assert(calls.every(call => !call.signal.aborted));
    gate.resolve();
    gate = null;
    assert(await second);
    assert(await verify(files, digests, signal));
    assert.equal(calls.length, 2);

    // 公开清单不能复用普通校验，HEAD 也只能在目标文件及预期长度完全一致时复用。
    const strict = () => verify(files, digests, signal, installer);
    assert((await Promise.all([strict(), strict()])).every(Boolean));
    assert(await strict());
    assert.deepEqual(calls.slice(2).map(call => call.method), ['GET', 'GET', 'HEAD']);
    assert.equal(await verify(files, digests, signal, { ...installer, size: 1 }), false);
    const changed = [{ ...files[0], digest: 'sha256:' + hash('changed') }, files[1]];
    assert.equal(await verify(changed, digests, signal, installer), false);
    const wrong = new Map(digests).set(name, 'sha256:' + hash('wrong'));
    const before = calls.length;
    for (let i = 0; i < 2; i++) assert.equal(await verify(files, wrong, signal), false);
    assert.equal(calls.length, before + 4, '摘要不符不应缓存');

    time += 60001;
    calls.length = 0;
    gate = Promise.withResolvers();
    const last = new AbortController();
    const pending = verify(files, digests, last.signal);
    last.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(calls.length, 2);
    assert(calls.every(call => call.signal.aborted));
    gate.resolve();
    gate = null;
    limited = true;
    const retryAt = time + 90000;
    await assert.rejects(verify(files, digests, signal), { status: 429, retryAt });
    limited = false;
    await assert.rejects(strict(), { status: 429, retryAt });
    assert.equal(calls.length, 4, '文件站冷却期间不能换地址重复请求');
    time = retryAt;
    assert(await strict());
    assert.equal(calls.length, 7);
    console.log('[checksum-cache] 并发合并、取消隔离、缓存失效、清单与目标包变化及限流恢复通过');
  } finally {
    global.fetch = savedFetch;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
