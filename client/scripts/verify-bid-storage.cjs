// 只使用临时工作区，回收站由同盘重命名模拟，不调用系统删除接口。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createStorageSpaceService } = require('../electron/services/storageSpaceService.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '方案文件-'));
const databases = [];
function project(dir, expansion = false) {
  const app = { getPath: () => dir, once() {} };
  const database = createSqliteDatabase(app);
  databases.push(database);
  const store = createTechnicalPlanStore({ app, db: database.db });
  if (expansion) store.switchWorkflowKind('existing-plan-expansion');
  store.importTenderMarkdown({ fileName: '测试.md', markdown: '部署要求' });
  return { app, db: database.db, store };
}
function write(file, data = '本地样例', old = true) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data, 'utf8');
  if (old) fs.utimesSync(file, 1, 1);
  return file;
}
const workspace = path.join(root, 'workspace');
const images = path.join(workspace, 'generated-images');
const asset = (name) => '![图](yibiao-asset://generated-images/' + name + ')';
function figure(type = 'figure', old = true, data) {
  const id = type + '-' + randomUUID();
  for (const ext of ['png', 'json', type === 'html' ? 'html' : 'svg'])
    write(path.join(images, id + '.' + ext), data, old);
  return id + '.png';
}
function row(preview, name) {
  const found = preview.items.find((item) => item.files.some((f) => f.name === name));
  assert(found, name);
  return found;
}
async function verify() {
  const { app, store, db } = project(root);
  let busy = false,
    fail = false;
  const trash = path.join(root, '模拟回收站');
  const service = createStorageSpaceService({
    app,
    db,
    taskService: { peekActiveTasks: () => (busy ? [{}] : []) },
    shell: {
      async trashItem(staging) {
        if (fail) throw Error('模拟无权限');
        assert.equal(path.dirname(staging), root);
        fs.renameSync(staging, trash);
      },
    },
  });
  const preview = service.previewBidFiles;
  const move = (p, ...names) => service.trashBidFiles({ token: p.token, ids: names.map((n) => row(p, n).id) });
  const snap = figure(),
    current = figure(),
    history = figure(),
    revision = figure(),
    runtime = figure(),
    other = figure();
  const stale = figure(),
    continued = figure(),
    orphan = figure('html'),
    recent = figure('figure', false);
  const embedded = figure('figure', true, '原稿里的本地图');
  const archivedFigure = figure();
  const shared = '2025-06-01T08-15-22-356Z-' + randomUUID() + '.svg';
  const unused = '2025-06-01T08-15-22-356Z-' + randomUUID() + '.jpg';
  write(path.join(images, shared));
  write(path.join(images, unused));
  write(path.join(workspace, 'presales-workbench', 'projects', '测试.json'), JSON.stringify({ cover: asset(shared) }));
  const protectedFiles = [snap, current, history, revision, runtime, other, recent, embedded, archivedFigure, shared];
  const save = (content) =>
    store.updateTechnicalPlan({ outlineData: { outline: [{ id: '1', title: '第一章', content }] } });
  save(asset(snap));
  const snapId = store.projectSnapshots({ action: 'create' })[0].id;
  save(asset(history));
  store.saveChapterContent({ nodeId: '1', content: asset(current) });
  db.prepare('DELETE FROM technical_plan_chapter_versions WHERE content=?').run(asset(snap));
  db.prepare('INSERT INTO technical_plan_revisions(id,undo) VALUES(1,?)').run(
    JSON.stringify({ undo: asset(revision) }),
  );
  const older = project(path.join(root, 'existing-plan-expansion'), true);
  older.store.updateTechnicalPlan({
    contentGenerationRuntime: { review: { versions: { old: [{ content: asset(runtime) }] } } },
  });
  const another = project(path.join(root, 'technical-plan-projects', 'technical-plan', '未登记中文项目'));
  another.store.updateTechnicalPlan({
    outlineData: { outline: [{ id: '1', title: '其他章', content: asset(other).replace('figure-', 'figure%2D') }] },
  });

  // 仅存在于已关闭项目的升级前备份里的图，预览也不能在旁边生成数据库辅助文件。
  const closed = project(path.join(root, 'technical-plan-projects', 'existing-plan-expansion', '已关闭项目'), true);
  const closedDb = databases.at(-1);
  closed.store.updateTechnicalPlan({
    outlineData: { outline: [{ id: '1', title: '测试', content: asset(archivedFigure) }] },
  });
  closed.db.pragma('wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(closedDb.path, closedDb.path + '.backup-20261221-124500');
  closed.db.prepare('DELETE FROM technical_plan_outline_nodes').run();
  closed.db.prepare('DELETE FROM technical_plan_content_sections').run();
  closed.db.prepare('DELETE FROM technical_plan_chapter_versions').run();
  closedDb.close();
  const closedFolder = path.dirname(closedDb.path);
  const before = fs.readdirSync(closedFolder);

  const zip = new (require('adm-zip'))();
  zip.addFile('word/document.xml', Buffer.from('<doc/>'));
  zip.addFile('word/media/diagram.png', Buffer.from('原稿里的本地图'));
  write(
    path.join(root, 'existing-plan-expansion', 'workspace', 'technical-plan', 'original-source', 'original-plan.docx'),
    zip.toBuffer(),
  );
  const temp = 'original-plan-1670000000000.tmp.md';
  write(path.join(workspace, 'technical-plan', temp));
  write(path.join(workspace, 'technical-plan', 'original-plan.md'));
  const tempRef = 'original-plan-1670000000001.tmp.md';
  const newer = '.requirements-' + randomUUID();
  write(path.join(workspace, 'technical-plan', tempRef));
  write(path.join(workspace, 'technical-plan', 'notes.md'), '使用 ' + tempRef);
  write(path.join(workspace, 'technical-plan', 'tender-source', 'requirements.json'), '{}');
  const pending = write(path.join(workspace, 'technical-plan', newer));
  fs.utimesSync(pending, 2, 2);
  const external = write(path.join(root, 'unknown.png'));
  write(path.join(images, '会议记录.png'));
  if (process.platform !== 'win32') fs.symlinkSync(external, path.join(images, 'figure-' + randomUUID() + '.png'));
  const hardLink = 'figure-' + randomUUID() + '.png';
  fs.linkSync(external, path.join(images, hardLink));
  const first = await preview();
  assert.equal(first.warning, undefined);
  assert.deepEqual(fs.readdirSync(closedFolder), before);
  assert.match(row(first, archivedFigure).reason, /数据库备份/);
  assert.match(row(first, shared).reason, /售前工作台/);
  assert.equal(row(first, unused).reason, '');
  assert.match(row(first, tempRef).reason, /方案生成/);
  assert.match(row(first, newer).reason, /较新/);
  assert(!JSON.stringify(first).includes(root), '界面不应接收绝对路径');
  for (const file of [...protectedFiles, '会议记录.png', hardLink]) assert(row(first, file).reason, file);
  assert.match(row(first, snap).reason, /快照/);
  assert.match(row(first, history).reason, /章节历史/);
  assert.match(row(first, other).reason, /未登记中文项目/);
  assert.match(row(first, revision).reason, /撤销/);
  assert.match(row(first, runtime).reason, /断点/);
  assert.match(row(first, embedded).reason, /Word/);
  assert.equal(row(first, orphan).files.length, 3);
  assert.equal(row(first, orphan).reason, '');
  assert.equal(row(first, temp).reason, '');
  await assert.rejects(move(first, snap), /本次预览/);
  await assert.rejects(service.trashBidFiles({ token: first.token, ids: ['../unknown.png'] }), /本次预览/);
  assert(!fs.existsSync(trash));

  write(path.join(images, stale), '预览后发生变化');
  await assert.rejects(move(first, stale, orphan), /已变化/);
  assert(fs.existsSync(path.join(images, orphan)));
  const next = await preview();
  await assert.rejects(move(first, orphan), /本次预览/);
  another.store.saveChapterContent({ nodeId: '1', content: asset(continued) });
  await assert.rejects(move(next, continued, orphan), /已变化/);
  const running = await preview();
  busy = true;
  await assert.rejects(move(running, orphan), /后台任务/);
  await assert.rejects(preview(), /后台任务/);
  busy = false;
  const state = path.join(workspace, 'bid-snapshots', snapId, 'state.gz');
  const backup = fs.readFileSync(state);
  fs.writeFileSync(state, '破损', 'utf8');
  const damaged = await preview();
  assert.match(damaged.warning, /快照校验失败/);
  assert(damaged.warning && damaged.items.every((it) => it.reason));
  await assert.rejects(move(damaged, orphan), /本次预览/);
  fs.writeFileSync(state, backup);
  const source = path.join(path.dirname(state), 'technical-plan', 'tender.md');
  const saved = fs.readFileSync(source);
  write(source, '快照内的附件已变化');
  const changedSource = await preview();
  assert.match(changedSource.warning, /快照校验失败/);
  assert(changedSource.warning && changedSource.items.every((it) => it.reason));
  fs.writeFileSync(source, saved);

  fail = true;
  await assert.rejects(move(await preview(), orphan, temp), /已保留/);
  assert(fs.existsSync(path.join(images, orphan)));
  assert(fs.existsSync(path.join(workspace, 'technical-plan', temp)));
  fail = false;
  const p = await preview();
  const result = await move(p, orphan, temp);
  assert.equal(result.files, 4);
  assert.equal(result.bytes, row(p, orphan).bytes + row(p, temp).bytes);
  assert.equal(fs.readdirSync(path.join(trash, 'workspace', 'generated-images')).length, 3);
  assert(!fs.existsSync(path.join(workspace, 'technical-plan', temp)));
  assert(!fs.existsSync(path.join(images, orphan)));
  for (const name of [...protectedFiles, continued, hardLink]) assert(fs.existsSync(path.join(images, name)));
  assert(fs.existsSync(external));
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, asset(current));
  await assert.rejects(move(p, orphan), /本次预览/);
  console.log('通过 只读预览、图稿成组、跨项目、原稿、快照、历史、断点、撤销、链接、引用变化、任务保护及回收失败还原');
}
verify()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const database of databases) database.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
