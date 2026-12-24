const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '方案快照-'));
const app = { getPath: () => root, once: () => {} };
const { db } = createSqliteDatabase(app);
const store = createTechnicalPlanStore({ app, db });
const snap = (action, id) => store.projectSnapshots({ action, id });
const asset = path.join(root, 'workspace', 'technical-plan', 'tender.md');
const registry = path.join(path.dirname(asset), 'projects.json');
try {
  store.importTenderMarkdown({ fileName: '原文.md', markdown: '第一份招标文件' });
  fs.writeFileSync(registry, '注册表保留', 'utf8');
  store.updateTechnicalPlan({
    outlineData: {
      project_name: '测试',
      outline: [{ id: 'p', title: '父节', children: [{ id: 'c', title: '子节', content: '方案正文' }] }],
    },
    contentGenerationOptions: { minimumWords: 321 },
    contentGenerationRuntime: { phase: 'generating', touched_item_ids: ['c'] },
    contentGenerationTask: { task_id: 'test', type: 'content-generation', status: 'paused', progress: 51, logs: [] },
  });
  const initial = store.loadTechnicalPlan();
  const saved = snap('create')[0];
  store.clearTechnicalPlan();
  store.importTenderMarkdown({ fileName: '新版.md', markdown: '第二份招标文件' });
  assert.throws(() => snap('restore', '../'));
  const originalCopy = fs.copyFileSync;
  try {
    fs.copyFileSync = (from, to, ...args) => {
      if (to === asset) throw Error('模拟磁盘写入失败');
      originalCopy(from, to, ...args);
    };
    assert.throws(() => snap('restore', saved.id), /模拟磁盘/);
  } finally {
    fs.copyFileSync = originalCopy;
  }
  assert.equal(store.readTenderMarkdown().trim(), '第二份招标文件');
  assert.equal(store.loadTechnicalPlan().outlineData, null);
  const undo = snap('restore', saved.id).find((row) => row.label === '恢复前自动保存');
  const restored = store.loadTechnicalPlan();
  assert.deepEqual(restored.outlineData, initial.outlineData);
  assert.deepEqual(restored.contentGenerationRuntime, initial.contentGenerationRuntime);
  assert.deepEqual(restored.contentGenerationOptions, initial.contentGenerationOptions);
  assert.equal(restored.contentGenerationTask.progress, 51);
  assert.equal(store.readTenderMarkdown().trim(), '第一份招标文件');
  snap('restore', undo.id);
  assert.equal(store.readTenderMarkdown().trim(), '第二份招标文件');
  assert.equal(fs.readFileSync(registry, 'utf8'), '注册表保留');
  for (let i = 0; i < 6; i++) snap('create');
  const rows = snap('list');
  assert.equal(rows.length, 5);
  fs.appendFileSync(path.join(root, 'workspace', 'bid-snapshots', rows[0].id, 'state.gz'), '损坏', 'utf8');
  assert.throws(() => snap('restore', rows[0].id), /损坏/);
  for (const id of ['../technical-plan', '', undefined, [rows[0].id]]) {
    assert.throws(() => snap('delete', id), /无效快照/);
  }
  assert.deepEqual(snap('delete', rows[0].id), rows.slice(1));
  assert.equal(store.readTenderMarkdown().trim(), '第二份招标文件');
  store.updateTechnicalPlan({
    contentGenerationTask: { task_id: 'test', type: 'content-generation', status: 'running', logs: [] },
  });
  assert.throws(() => snap('restore', rows[1].id), /暂停或停止/);
  assert.throws(() => snap('delete', rows[1].id), /暂停或停止/);
  assert.throws(() => snap('clear'), /暂停或停止/);
  assert.deepEqual(snap('list'), rows.slice(1));
  store.updateTechnicalPlan({ contentGenerationTask: { task_id: 'test', type: 'content-generation', status: 'paused', logs: [] } });
  store.updateTechnicalPlan({ outlineData: initial.outlineData });
  const beforeClear = store.loadTechnicalPlan().outlineData;
  assert.deepEqual(snap('clear'), []);
  assert.deepEqual(store.loadTechnicalPlan().outlineData, beforeClear);
  assert.equal(store.readTenderMarkdown().trim(), '第二份招标文件');
  assert.equal(fs.readFileSync(registry, 'utf8'), '注册表保留');
  assert.equal(snap('create').length, 1);
  // 历史项目使用根工作区。删除后共享表、注册表文件和独立项目应保留。
  const workflowKind = 'technical-plan';
  const keep = { workflowKind, id: 'keep' };
  db.exec("CREATE TABLE unrelated_data (value TEXT); INSERT INTO unrelated_data VALUES ('保留')");
  const next = require('../electron/services/technicalProjectDeletion.cjs').deleteTechnicalProject({
    app, workflowKind, projectId: 'default', store,
    registry: { projects: [{ id: 'default', workflowKind }, keep], activeProjectIds: { [workflowKind]: 'default' } },
    close: () => assert.fail('禁止关闭共享数据库'),
  });
  assert.deepEqual(next.projects, [keep]);
  assert.equal(next.activeProjectIds[workflowKind], keep.id);
  assert.equal(db.prepare('SELECT value FROM unrelated_data').get().value, '保留');
  assert.equal(fs.readFileSync(registry, 'utf8'), '注册表保留');
  assert.equal(fs.existsSync(asset), false);
  assert.equal(store.loadTechnicalPlan().outlineData, null);
  assert.deepEqual(snap('list'), []);
  console.log('通过：历史方案删除隔离、快照单删、清空、快照恢复与撤销、暂停进度、注册表保护、磁盘失败回滚、损坏拦截、五份保留和运行中保护。');
} finally {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
}
