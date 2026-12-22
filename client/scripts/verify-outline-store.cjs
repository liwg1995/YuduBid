const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-outline-store-'));
let database;
try {
  const app = { getPath: () => root, once: () => {} };
  database = createSqliteDatabase(app);
  const store = createTechnicalPlanStore({ app, db: database.db, fileService: {} });
  const outline = { outline: [{ id: '1', title: '技术方案', description: '部署', content: '旧正文', children: [{ id: '1.1', title: '部署流程', description: '', content: '旧子正文' }] }] };
  store.updateTechnicalPlan({ outlineData: outline, globalFacts: [{ id: 'fact-1', title: '项目', content: '事实', updated_at: new Date().toISOString() }], contentGenerationPlans: { '1.1': { plan: { image: { needed: true } } } }, contentGenerationSections: { '1.1': { status: 'success', content: '缓存正文' } }, contentGenerationRuntime: { test: true } });
  assert(database.db.prepare('SELECT COUNT(*) n FROM technical_plan_content_plans').get().n > 0);
  for (const [field, type] of [['outlineGenerationTask', 'outline-generation'], ['globalFactsTask', 'global-facts-generation'], ['contentGenerationTask', 'content-generation']]) {
    store.updateTechnicalPlan({ [field]: { task_id: 'busy', type, status: 'paused', logs: [], progress: 10 } });
    const before = JSON.stringify(store.loadTechnicalPlan());
    assert.throws(() => store.saveOutline(outline), /尚未结束/);
    assert.equal(JSON.stringify(store.loadTechnicalPlan()), before);
    store.updateTechnicalPlan({ [field]: { task_id: 'busy', type, status: 'stopped', logs: [], progress: 10 } });
  }
  const original = store.loadTechnicalPlan();
  let rootItem = original.outlineData.outline[0];
  let child = rootItem.children[0];
  const removeChild = () => store.saveOutline({ outline: [{ ...rootItem, children: [] }] }, child.chapterKey);
  const removeAll = () => store.saveOutline({ outline: [] }, rootItem.chapterKey);
  const first = removeChild();
  assert(first.undoDeletionToken);
  assert(!first.outlineData.outline[0].children);
  assert.deepEqual(first.contentGenerationSections, {});
  assert.deepEqual(first.globalFacts, []);
  const second = removeAll();
  assert.equal(second.outlineData, null);
  assert.throws(() => store.undoOutlineDeletion(first.undoDeletionToken), /失效/);
  assert.throws(() => store.undoOutlineDeletion('其他项目'), /失效/);
  assert.deepEqual(store.undoOutlineDeletion(second.undoDeletionToken).outlineData, first.outlineData);
  assert.throws(() => store.undoOutlineDeletion(second.undoDeletionToken), /失效/);
  assert.throws(() => removeChild(), /目录已变化/);

  store.updateTechnicalPlan({
    outlineData: original.outlineData, globalFacts: original.globalFacts, contentGenerationRuntime: original.contentGenerationRuntime,
    contentGenerationSections: original.contentGenerationSections, contentGenerationPlans: original.contentGenerationPlans,
  });
  store.saveTechnicalVolume({ nodeIds: ['1'] });
  const prior = store.loadTechnicalPlan();
  rootItem = prior.outlineData.outline[0];
  child = rootItem.children[0];
  const deleted = removeAll();
  database.db.exec("CREATE TEMP TRIGGER rollback_undo BEFORE INSERT ON technical_plan_outline_nodes BEGIN SELECT RAISE(ABORT,'模拟还原失败'); END");
  assert.throws(() => store.undoOutlineDeletion(deleted.undoDeletionToken), /模拟还原失败/);
  assert.equal(store.loadTechnicalPlan().outlineData, null);
  database.db.exec('DROP TRIGGER rollback_undo');
  const restored = store.undoOutlineDeletion(deleted.undoDeletionToken);
  for (const key of ['outlineData', 'technicalVolume', 'contentGenerationSections', 'contentGenerationRuntime',
    'contentGenerationPlans', 'globalFacts', 'contentGenerationTask', 'globalFactsTask']) {
    assert.deepEqual(restored[key], prior[key], key);
  }
  assert.deepEqual(database.db.pragma('foreign_key_check'), []);
  const stale = removeChild();
  store.updateTechnicalPlan({ globalFacts: [{ id: 'fact-new', title: '新增', content: '保留' }] });
  assert.throws(() => store.undoOutlineDeletion(stale.undoDeletionToken), /已变化/);
  assert.equal(store.loadTechnicalPlan().globalFacts[0].content, '保留');
  const locked = removeAll();
  store.updateTechnicalPlan({ contentGenerationTask: { status: 'paused', task_id: 'busy' } });
  assert.throws(() => store.undoOutlineDeletion(locked.undoDeletionToken), /尚未结束/);
  store.updateTechnicalPlan({ contentGenerationTask: undefined });
  console.log('单步撤销目录删除、空树恢复、事务回滚、旧版本拦截和章节数据还原通过');
  const saved = store.saveOutline({ outline: [{ ...outline.outline[0], description: '新描述' }] });
  assert.equal(saved.outlineData.outline[0].description, '新描述');
  assert.equal(saved.outlineData.outline[0].content || '', '');
  assert.equal(saved.outlineData.outline[0].children[0].content || '', '');
  for (const table of ['technical_plan_content_sections', 'technical_plan_content_plans', 'technical_plan_global_fact_groups']) assert.equal(database.db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n, 0);
  assert.equal(saved.contentGenerationRuntime, undefined);
  console.log('Electron SQLite 目录保存验证通过：任务冲突拒绝、事务保留原数据、正文与生成缓存清理。');
} finally {
  database?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
