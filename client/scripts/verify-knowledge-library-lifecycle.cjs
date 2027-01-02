const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createKnowledgeBaseStore } = require('../electron/services/knowledgeBaseStore.cjs');
const { createKnowledgeBaseService, _internals: { normalizeCandidateItems } } = require('../electron/services/knowledgeBaseService.cjs');
const { getKnowledgeBaseDir, getImportedImagesDir } = require('../electron/utils/paths.cjs');

async function run() {
  const item = { title: '可用条目', summary: '资料摘要' };
  assert.deepEqual(normalizeCandidateItems({ items: [] }), []);
  assert.deepEqual(normalizeCandidateItems([{ title: ' 可用条目 ', resume: '资料摘要' }]), [item]);
  assert.throws(() => normalizeCandidateItems({ records: [item] }), /items/);
  assert.throws(() => normalizeCandidateItems({ items: [item, { title: '缺少摘要' }] }), /第 2 个/);
  assert.throws(() => normalizeCandidateItems({ items: [{ title: {}, summary: '摘要' }] }), /标题/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-knowledge-lifecycle-'));
  const fakeApp = { getPath: () => path.join(root, '中文工作区'), once: () => {} };
  let database;
  try {
    database = createSqliteDatabase(fakeApp);
    let store = createKnowledgeBaseStore({ app: fakeApp, db: database.db });
    const folder = store.createFolder('中文资料文件夹');
    const baseDir = getKnowledgeBaseDir(fakeApp);
    const importedImages = getImportedImagesDir(fakeApp);
    const createDocument = (id) => {
      const document = store.createDocument({ id, folder_id: folder.id, file_name: `${id}中文资料.md`, status: 'success', progress: 100 });
      const directory = path.join(baseDir, document.document_dir);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(baseDir, document.source_path), '# 原始资料\n中文内容', 'utf8');
      fs.writeFileSync(path.join(baseDir, document.markdown_path), '# 解析结果\n隔离样本', 'utf8');
      store.updateMarkdownMetadata(id, '# 解析结果\n隔离样本', 'local');
      store.saveBlocks(id, [{ id: 'block-1', content: '隔离样本正文' }], []);
      store.saveMatchResult(id, { finalItems: [{ id: `item-${id}`, title: '知识条目', content: '隔离样本正文', source_block_ids: ['block-1'] }] });
      const imageBatch = path.join(importedImages, `knowledge-${id}-sample`);
      fs.mkdirSync(imageBatch, { recursive: true });
      fs.writeFileSync(path.join(imageBatch, '中文图片.png'), 'synthetic fixture', 'utf8');
      const logPath = path.join(fakeApp.getPath('userData'), 'logs', 'knowledge-base', `${id}.jsonl`);
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.writeFileSync(logPath, '{"fixture":true}\n', 'utf8');
      return { directory, imageBatch, logPath };
    };
    const first = createDocument('document');
    const second = createDocument('document-two');
    // 旧版迁移记录允许 document_dir 为工作区内的绝对路径。删除、回滚须定位同一份原件。
    database.db.prepare('UPDATE knowledge_documents SET document_dir = ? WHERE document_id = ?').run(first.directory, 'document');
    database.db.prepare('UPDATE knowledge_documents SET document_dir = ? WHERE document_id = ?').run(second.directory, 'document-two');
    const unrelated = path.join(importedImages, 'unrelated-batch');
    fs.mkdirSync(unrelated, { recursive: true });
    fs.writeFileSync(path.join(unrelated, '保留.txt'), '不能删除其他功能资料', 'utf8');
    database.close();
    database = createSqliteDatabase(fakeApp);
    store = createKnowledgeBaseStore({ app: fakeApp, db: database.db });
    assert.equal(store.list().documents.length, 2);
    assert.equal(store.readItems('document-two').length, 1);
    const openService = () => createKnowledgeBaseService({ app: fakeApp, knowledgeBaseStore: store, configStore: { load: () => ({ developer_mode: false }) }, aiService: {} });
    const service = openService();
    const linkedFolder = store.createFolder('链接目录');
    const link = path.join(baseDir, 'folders', linkedFolder.id);
    fs.symlinkSync(unrelated, link, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => service.deleteFolder(linkedFolder.id), /包含链接/);
    assert.ok(fs.existsSync(path.join(unrelated, '保留.txt')));
    fs.unlinkSync(link);
    assert.equal(service.deleteFolder(linkedFolder.id).success, true);
    const originalRename = fs.renameSync;
    const verifyRollback = () => {
      assert.equal(store.list().documents.length, 2);
      for (const [id, files] of [['document', first], ['document-two', second]]) {
        assert.equal(store.readItems(id).length, 1);
        assert.equal(fs.readFileSync(path.join(baseDir, store.getDocument(id).source_path), 'utf8'), '# 原始资料\n中文内容');
        assert.equal(fs.readFileSync(path.join(files.imageBatch, '中文图片.png'), 'utf8'), 'synthetic fixture');
        assert.ok(fs.existsSync(files.logPath));
      }
    };
    try {
      fs.renameSync = (file, target) => {
        if (file === first.imageBatch) throw Object.assign(new Error('模拟图片目录占用'), { code: 'EBUSY' });
        return originalRename(file, target);
      };
      assert.throws(() => service.deleteDocument('document'), /占用/);
      verifyRollback();
      let moved = 0;
      fs.renameSync = (file, target) => {
        if (path.dirname(file) === importedImages && ++moved === 2) throw new Error('模拟第二批图片移动失败');
        return originalRename(file, target);
      };
      assert.throws(() => service.deleteFolder(folder.id), /第二批图片移动失败/);
      verifyRollback();
    } finally { fs.renameSync = originalRename; }
    database.db.exec("CREATE TRIGGER block_delete BEFORE DELETE ON knowledge_documents BEGIN SELECT RAISE(ABORT, '模拟索引删除失败'); END;");
    assert.throws(() => service.deleteDocument('document'), /模拟索引删除失败/);
    verifyRollback();
    assert.throws(() => service.deleteFolder(folder.id), /模拟索引删除失败/);
    verifyRollback();
    database.db.exec('DROP TRIGGER block_delete');
    const source = path.join(baseDir, store.getDocument('document').source_path);
    fs.chmodSync(source, 0o444);
    const result = service.deleteDocument('document');
    assert.equal(result.success, true);
    assert.throws(() => store.getDocument('document'), /知识库文档不存在/);
    for (const table of ['knowledge_blocks', 'knowledge_items', 'knowledge_item_blocks']) {
      assert.equal(database.db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE document_id = ?`).get('document').count, 0, `${table}应级联清理`);
    }
    for (const file of Object.values(first)) assert.equal(fs.existsSync(file), false);
    for (const file of Object.values(second)) assert.ok(fs.existsSync(file), '删除一个文档不能影响另一个文档');
    assert.ok(fs.existsSync(path.join(unrelated, '保留.txt')));
    assert.throws(() => service.deleteDocument('document'), /知识库文档不存在/);
    const pending = path.join(baseDir, '.pending-delete');
    const interrupted = path.join(pending, 'doc-document-two');
    fs.mkdirSync(interrupted);
    fs.renameSync(second.directory, path.join(interrupted, 'source'));
    fs.renameSync(second.imageBatch, path.join(interrupted, path.basename(second.imageBatch)));
    fs.renameSync(second.logPath, path.join(interrupted, path.basename(second.logPath)));
    database.close();
    database = createSqliteDatabase(fakeApp);
    store = createKnowledgeBaseStore({ app: fakeApp, db: database.db });
    assert.deepEqual(store.list().documents.map(document => document.id), ['document-two']);
    assert.equal(store.readItems('document-two').length, 1);
    // 恢复时不能覆盖原位置的新内容。占用消除后下次启动可继续恢复。
    fs.mkdirSync(second.directory);
    const marker = path.join(second.directory, '新文件.txt');
    fs.writeFileSync(marker, '保留新内容', 'utf8');
    const blocked = openService();
    assert.throws(() => blocked.deleteFolder(folder.id), /上次删除尚未恢复/);
    assert.equal(fs.readFileSync(marker, 'utf8'), '保留新内容');
    assert.ok(fs.existsSync(path.join(interrupted, 'source')));
    fs.unlinkSync(marker);
    fs.rmdirSync(second.directory);
    const restarted = openService();
    for (const file of Object.values(second)) assert.ok(fs.existsSync(file), '进程中断后应恢复索引仍在的资料');
    assert.equal(restarted.deleteFolder(folder.id).success, true);
    assert.deepEqual(store.list(), { folders: [], documents: [] });
    for (const file of Object.values(second)) assert.equal(fs.existsSync(file), false);
    assert.ok(fs.existsSync(path.join(unrelated, '保留.txt')));
    for (let retry = 0; retry < 100 && fs.readdirSync(pending).length; retry++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.deepEqual(fs.readdirSync(pending), []);
    console.log('[knowledge-library] 文档及目录删除、文件和索引失败回滚、进程中断恢复、只读原件与图片隔离通过');
  } finally {
    try { database?.close(); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
}

app.whenReady().then(async () => {
  let exitCode = 0;
  try { await run(); } catch (error) { console.error(error); exitCode = 1; }
  app.exit(exitCode);
}).catch((error) => { console.error(error); app.exit(1); });
