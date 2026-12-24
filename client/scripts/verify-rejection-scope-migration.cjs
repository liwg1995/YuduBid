const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}

const { createSqliteDatabase, schemaVersion } = require('../electron/services/sqliteDatabase.cjs');
const { createRejectionCheckStore } = require('../electron/services/rejectionCheckStore.cjs');

function verifyUpgrade(hasScopeColumn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '废标核验范围升级-'));
  const app = { getPath: () => root, once() {} };
  const matrix = Array.from({ length: 24 }, (_, i) => ({ id: String(i), status: i < 5 ? 'met' : 'unclear' }));
  const originalScope = hasScopeColumn ? { qualification: 'active', business: 'review' } : undefined;
  const reviewScope = { qualification: 'skipped', business: 'active' };
  let database;
  try {
    database = createSqliteDatabase(app);
    createRejectionCheckStore({ app, db: database.db }).updateRejectionCheck({
      rejectionCheckResult: { status: 'stopped', complianceMatrix: matrix, reviewScope: originalScope },
      typoCheckResult: { status: 'success', findings: [] },
    });
    // v41 的老工作区缺列，同版本新建的工作区可能已通过旧版建表流程带有该列。
    if (!hasScopeColumn) database.db.exec('ALTER TABLE rejection_check_results DROP COLUMN review_scope_json');
    database.db.pragma('user_version = 41');
    database.close();

    database = createSqliteDatabase(app);
    const store = createRejectionCheckStore({ app, db: database.db });
    const previous = store.loadRejectionCheck().rejectionCheckResult;
    assert.equal(previous.status, 'stopped');
    assert.deepEqual(previous.complianceMatrix, matrix);
    assert.deepEqual(previous.reviewScope, originalScope);
    store.saveReviewProgress({ rejectionCheckResult: { ...previous, status: 'running', reviewScope } });
    assert.equal(database.db.pragma('user_version', { simple: true }), schemaVersion);
    assert.ok(schemaVersion >= 42);
    database.close();

    database = createSqliteDatabase(app);
    const state = createRejectionCheckStore({ app, db: database.db }).loadRejectionCheck();
    assert.deepEqual(state.rejectionCheckResult.reviewScope, reviewScope);
    assert.deepEqual(state.rejectionCheckResult.complianceMatrix, matrix);
    assert.equal(state.typoCheckResult.status, 'success');
  } finally {
    database?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

verifyUpgrade(false);
verifyUpgrade(true);
console.log('通过：两种 v41 工作区升级，保留历史结果，保存检查范围并重开验证。');
