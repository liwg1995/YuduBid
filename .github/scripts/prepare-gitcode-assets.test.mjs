import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { downloadFiles, prepareAssets } from './prepare-gitcode-assets.mjs';

const tag = 'v0.14.5';
const names = ['linux-amd64.deb', 'mac-x64.dmg', 'macOS-sha256.txt', 'latest.json'];
const release = {
  tag_name: tag, draft: false,
  assets: names.map(name => ({
    name, state: 'uploaded', size: name.length,
    digest: 'sha256:' + createHash('sha256').update(name).digest('hex'),
  })),
};

async function workspace(t) {
  // 将模拟下载的日志交给测试报告器，避免与 Node 22 测试子进程的结果数据混写。
  t.mock.method(console, 'log', message => t.diagnostic(message));
  t.mock.method(console, 'warn', message => t.diagnostic(message));
  const dir = await mkdtemp(join(tmpdir(), 'gitcode-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('补齐截断的 DMG 和缺失的校验表，重试时复用已验证的文件', async t => {
  const dir = await workspace(t);
  const [linux, dmg, sums] = names;
  await writeFile(join(dir, linux), linux);
  await writeFile(join(dir, dmg), 'partial');
  const downloads = [];
  await prepareAssets(dir, tag, release, async pending => {
    downloads.push(pending);
    if (downloads.length === 1) {
      await writeFile(join(dir, sums), sums);
      throw new Error('interrupted');
    }
    await writeFile(join(dir, dmg), dmg);
  }, async () => {});
  assert.deepEqual(downloads, [[dmg, sums], [dmg]]);
  await prepareAssets(dir, tag, release, async pending => downloads.push(pending));
  assert.equal(downloads.length, 2);
});

test('等长但摘要不符时拒绝同步，拒绝错误标签及异常文件名', async t => {
  const dir = await workspace(t);
  let attempts = 0;
  const badDownload = async pending => {
    attempts++;
    for (const name of pending) await writeFile(join(dir, name), 'x'.repeat(name.length));
  };
  await assert.rejects(prepareAssets(dir, tag, release, badDownload, async () => {}), /校验失败/);
  assert.equal(attempts, 5);
  await assert.rejects(prepareAssets(dir, 'v0.14.1', release, badDownload), /标签不符/);
  for (const name of ['../other', '*.dmg', 'mac[0].dmg']) {
    const bad = { ...release, assets: [{ ...release.assets[0], name }] };
    await assert.rejects(prepareAssets(dir, tag, bad, badDownload), /无效/);
  }
  assert.equal(attempts, 5);
});

test('只对短文件续传，文件长度已足但摘要不符时重新下载', async t => {
  const dir = await workspace(t);
  const [linux, dmg, sums] = names;
  await writeFile(join(dir, linux), linux.slice(0, 3));
  await writeFile(join(dir, dmg), 'x'.repeat(dmg.length));
  const calls = new Map();
  await prepareAssets(dir, tag, release, pending =>
    downloadFiles(dir, 'liwg1995/YuduBid', release, pending, async (cmd, args) => {
      const name = args.at(-1).split('/').at(-1);
      calls.set(name, args.includes('--continue-at'));
      await writeFile(join(dir, name), name);
    }), async () => {});
  assert.deepEqual(calls, new Map([[linux, true], [dmg, false], [sums, false]]));
});
