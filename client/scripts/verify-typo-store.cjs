const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createSqliteDatabase, schemaVersion } = require('../electron/services/sqliteDatabase.cjs');
const { createRejectionCheckStore } = require('../electron/services/rejectionCheckStore.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '错字位置迁移-'));
const app = { getPath: () => root, once: () => {} };
let database;
try {
  database = createSqliteDatabase(app);
  let store = createRejectionCheckStore({ app, db: database.db });
  store.updateRejectionCheck({ bidDocument: { role: 'bid', source: 'upload', fileName: '投标.md', content: '首段J事术语。', importedAt: new Date().toISOString() }, typoCheckResult: { status: 'success', findings: [{ id: 'legacy', wrongText: 'J', correctText: '军', originalExcerpt: '首段J事术语。', reason: '旧记录' }] } });
  database.db.exec('ALTER TABLE rejection_check_typo_findings DROP COLUMN start_offset; ALTER TABLE rejection_check_typo_findings DROP COLUMN source_file');
  database.db.pragma('user_version = 35');
  database.close();
  database = createSqliteDatabase(app);
  assert.equal(database.db.pragma('user_version', { simple: true }), schemaVersion);
  store = createRejectionCheckStore({ app, db: database.db });
  const legacy = store.loadRejectionCheck().typoCheckResult.findings[0];
  assert.equal(legacy.startOffset, 2, '升级后旧记录仍能恢复唯一位置');
  assert.equal(legacy.sourceFile, '投标.md');
  store.updateRejectionCheck({ typoCheckResult: { status: 'success', findings: [legacy] } });
  const saved = database.db.prepare('SELECT start_offset,source_file FROM rejection_check_typo_findings').get();
  assert.equal(saved.start_offset, 2);
  assert.equal(saved.source_file, '投标.md');
  console.log('通过：v35 升级至当前版本、旧记录保留及唯一位置恢复、偏移和来源保存重读。');
} finally { database?.close(); fs.rmSync(root, { recursive: true, force: true }); }
