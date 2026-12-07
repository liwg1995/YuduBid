const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const AdmZip = require('adm-zip');
const { limits, requiredFiles, hashBytes } = require('../electron/services/factoryBundleFormat.cjs');
const { createFactoryBundleVerifier } = require('../electron/services/factoryBundleVerifier.cjs');

function makeBundle(options = {}) {
  const zip = new AdmZip();
  const draftId = randomUUID();
  const at = '2026-11-18T04:00:00.000Z';
  const files = Object.entries(requiredFiles).map(([filePath, role]) => {
    const content = Buffer.from('bundle data ' + role);
    if (filePath !== options.missing) {
      const data = filePath === options.altered ? Buffer.from('x'.repeat(content.length)) : content;
      zip.addFile(filePath, data);
    }
    return { path: filePath, role, bytes: content.length, sha256: hashBytes(content) };
  });
  if (!options.noManifest) {
    zip.addFile('manifest.json', Buffer.from(JSON.stringify({
      schemaVersion: 1,
      exportedAt: at,
      task: { id: randomUUID(), title: '中文任务' },
      testPlan: { draftId, approvedAt: at },
      executionReport: { id: randomUUID(), createdAt: at, counts: { passed: 1, failed: 0, blocked: 0, 'not-run': 0 } },
      traceability: { draftId: options.wrongVersion ? randomUUID() : draftId, createdAt: at },
      files,
    })));
  }
  if (options.extra) zip.addFile('more.txt', Buffer.from('extra'));
  if (options.alias) {
    zip.addFile('plain.txt', Buffer.from('one'));
    zip.addFile('PLAIN.TXT', Buffer.from('two'));
  }
  return zip.toBuffer();
}

function alterMember(buffer, predicate, alter) {
  const copy = Buffer.from(buffer);
  const end = copy.length - 22;
  let cursor = copy.readUInt32LE(end + 16);
  for (let index = 0; index < copy.readUInt16LE(end + 10); index += 1) {
    const length = copy.readUInt16LE(cursor + 28);
    const name = copy.subarray(cursor + 46, cursor + 46 + length);
    if (predicate(name.toString('utf8'))) {
      const local = copy.readUInt32LE(cursor + 42);
      const data = local + 30 + copy.readUInt16LE(local + 26) + copy.readUInt16LE(local + 28);
      alter({ copy, cursor, local, length, data });
      return copy;
    }
    cursor += 46 + length + copy.readUInt16LE(cursor + 30) + copy.readUInt16LE(cursor + 32);
  }
  throw new Error('找不到测试条目');
}

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '交付包校验-'));
  const zipFile = path.join(root, '测试交付包.zip');
  let canceled = false;
  const verify = createFactoryBundleVerifier({
    dialog: { showOpenDialog: async () => ({ canceled, filePaths: canceled ? [] : [zipFile] }) },
  });
  async function check(buffer, expected) {
    await fs.writeFile(zipFile, buffer);
    return verify(expected);
  }
  try {
    const valid = makeBundle();
    const result = await check(valid, 'SHA256: ' + hashBytes(valid).toUpperCase());
    assert.equal(result.valid, true);
    assert.equal(result.digestMatches, true);
    assert.equal(result.manifest.title, '中文任务');
    assert.equal(result.matchedCount, Object.keys(requiredFiles).length);

    assert.equal((await check(valid)).digestMatches, undefined);
    const wrongHash = await check(valid, '0'.repeat(64));
    assert.equal(wrongHash.valid, false);
    assert.equal(wrongHash.digestMatches, false);
    assert.equal(wrongHash.matchedCount, result.matchedCount);
    await assert.rejects(() => verify('sha256:'), /64 位/);

    const plan = Object.keys(requiredFiles)[0];
    const missing = await check(makeBundle({ missing: plan, extra: true }));
    assert.deepEqual(missing.issues.map((item) => item.path), [plan, 'more.txt']);
    assert.match(missing.issues[0].message, /缺失/);
    assert.match((await check(makeBundle({ altered: plan }))).issues[0].message, /SHA-256/);
    assert.equal((await check(makeBundle({ noManifest: true }))).issues[0].path, 'manifest.json');
    assert.match((await check(makeBundle({ wrongVersion: true }))).issues[0].message, /版本引用不一致/);

    const corrupted = alterMember(valid, (name) => name === plan, ({ copy, data }) => { copy[data] ^= 0xff; });
    assert.match((await check(corrupted)).issues[0].message, /ZIP 内部校验/);

    const invalidHeader = alterMember(valid, (name) => name === plan, ({ copy, local }) => {
      copy.writeUInt16LE(0, local + 8);
    });
    assert.match((await check(invalidHeader)).issues[0].message, /文件头与目录不一致/);

    const oversized = alterMember(valid, (name) => name === plan, ({ copy, cursor, local }) => {
      copy.writeUInt32LE(limits.entry + 1, cursor + 24);
      copy.writeUInt32LE(limits.entry + 1, local + 22);
    });
    assert.match((await check(oversized)).issues[0].message, /解压总量限制/);

    const unsafePath = alterMember(valid, (name) => name === 'manifest.json', ({ copy, cursor, local, length }) => {
      const name = '../' + 'x'.repeat(length - 3);
      copy.write(name, cursor + 46, length, 'ascii');
      copy.write(name, local + 30, length, 'ascii');
    });
    assert.match((await check(unsafePath)).issues[0].message, /无效或重复的文件路径/);
    assert.match((await check(makeBundle({ alias: true }))).issues[0].message, /无效或重复的文件路径/);
    assert.equal((await check(Buffer.from('not zip'))).valid, false);

    await fs.truncate(zipFile, limits.archive + 1);
    await assert.rejects(() => verify(), /160 MB/);
    canceled = true;
    assert.equal(await verify(), null);
    console.log('交付包校验通过：有效包、摘要、缺少与额外文件、损坏数据、重复和异常路径、尺寸限制及取消选择。');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
