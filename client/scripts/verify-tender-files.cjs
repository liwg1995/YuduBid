const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, dialog } = require('electron');
const { Document, Paragraph, Packer } = require('docx');
const xlsx = require('xlsx');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createFileService } = require('../electron/services/fileService.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), '多份招标要求-'));
app.setPath('userData', root);
const workspace = path.join(root, 'workspace', 'technical-plan');
const sourceDir = path.join(workspace, 'tender-source');
const manifest = path.join(sourceDir, 'files.json');
const input = (name, text) => {
  const file = path.join(root, name);
  fs.writeFileSync(file, text, 'utf8');
  return file;
};
function workbook(ext) {
  const book = xlsx.utils.book_new();
  const file = path.join(root, '采购清单.' + ext);
  xlsx.utils.book_append_sheet(
    book,
    xlsx.utils.aoa_to_sheet([
      ['设备', '', '数量'],
      ['终端', null, 3],
    ]),
    '设备清单',
  );
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['交货要求', ext]]), '补充说明');
  xlsx.writeFile(book, file);
  return file;
}

async function verify(db) {
  let picked = [],
    draft;
  dialog.showOpenDialog = async (options) => {
    if (picked.length > 1) assert(options.properties.includes('multiSelections'));
    return { canceled: !picked.length, filePaths: picked };
  };
  const fileService = createFileService({ app });
  const store = createTechnicalPlanStore({ app, db, fileService });
  const state = store.loadTechnicalPlan;
  const begin = async () => (draft = await store.manageTenderFiles({ action: 'begin' }));
  const request = (action, id, extra) => store.manageTenderFiles({ action, token: draft.token, id, ...extra });
  const edit = async (action, id, paths = []) => {
    picked = paths;
    draft = await request(action, id);
  };
  const apply = (confirmPrimary = false) => request('apply', null, { attributes: draft.files, confirmPrimary, confirmReset: true });
  const preview = async (id) => (await request('preview', id)).markdown;
  const snapshot = (action, id) => store.projectSnapshots({ action, id });
  const prose = () => state().outlineData.outline[0].content;
  const initial = { fileName: '主文件.md', markdown: '# 一标段\n硬件\n# 二标段\n软件' };
  const dropped = input('初次拖入文件.md', '# 验收说明');
  const sheet = workbook('xlsx');
  await begin();
  const drop = droppedPaths => request('add', null, { droppedPaths });
  for (const invalid of [[], [''], ['相对路径.md'], ['abc', dropped], [root], [dropped, input('不支持.bin', 'x')]]) {
    await assert.rejects(drop(invalid), /拖入|不支持/);
  }
  draft = await drop([dropped, sheet]);
  assert.deepEqual(draft.files.map(row => row.fileName), [path.basename(dropped), path.basename(sheet)]);
  assert.match(await preview(draft.files[1].id), /设备清单/);
  await assert.rejects(drop([dropped]), /重复/);
  await assert.rejects(request('replace', draft.files[0].id, { droppedPaths: [sheet] }), /拖入/);
  await edit('remove', draft.files[0].id);
  assert.equal(draft.files[0].fileName, path.basename(sheet));
  await edit('remove', draft.files[0].id);
  assert.equal(draft.files.length, 0);
  assert.equal(draft.selectedId, undefined);
  await assert.rejects(apply(true), /清单/);
  assert(!state().tenderFile);
  assert(!fs.existsSync(manifest));
  await request('cancel');
  store.importTenderMarkdown(initial);
  fs.rmSync(manifest);
  const selected = state().bidSections[0].id;
  store.saveSelectedBidSection(selected);
  store.updateTechnicalPlan({
    techRequirements: '技术条款',
    outlineData: { outline: [{ id: 'manual', title: '交付', content: '人工终稿' }] },
  });
  const original = state();
  assert.equal(original.tenderFile.fileCount, 1);
  const spec = input('技术规范.md', '原始验收标准');
  const empty = input('空白.txt', '   ');
  const broken = input('损坏.xlsx', 'broken');
  await begin();
  const stale = draft.token;
  await begin();
  const primary = draft.files[0].id;
  await request('cancel', null, { token: stale });
  await assert.rejects(request('preview', primary, { token: stale }), /已关闭或过期/);
  await assert.rejects(request('apply', null, { token: stale, attributes: draft.files }), /已关闭或过期/);
  assert.equal(await preview(primary), initial.markdown);
  assert(!fs.existsSync(manifest));
  await edit('add');
  assert.equal(draft.files.length, 1);
  await assert.rejects(edit('add', null, [spec, empty]), /空白.txt/);
  await assert.rejects(edit('add', null, [spec, broken]), /损坏.xlsx/);
  await edit('remove', primary);
  assert.equal(draft.files.length, 0);
  await assert.rejects(apply(), /确认/);
  await assert.rejects(request('apply', null, { attributes: [], confirmPrimary: true }), /确认/);
  assert.deepEqual(state(), original);
  await request('cancel');
  await begin();
  await assert.rejects(request('preview', '../tender.md'), /请选择/);
  await edit('add', null, [spec]);
  await assert.rejects(edit('add', null, [spec]), /重复/);
  await request('cancel');
  await request('cancel');
  await assert.rejects(preview(primary), /已关闭或过期/);
  assert.deepEqual(state(), original);
  assert(!fs.existsSync(manifest));
  console.log('通过  延迟取消不影响新会话，重复关闭安全，旧会话仍禁止读取和提交');
  await begin();
  const picker = dialog.showOpenDialog;
  try {
    let finish;
    dialog.showOpenDialog = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const pending = request('add');
    await request('cancel');
    finish({ canceled: false, filePaths: [spec] });
    await assert.rejects(pending, { name: 'AbortError' });
    assert.deepEqual(state(), original);
  } finally {
    dialog.showOpenDialog = picker;
  }
  assert(!fs.readdirSync(workspace).some((name) => name.startsWith('.tender-draft-')));
  console.log('通过  旧单文件无损读取、取消、单份异常、重复文件与非法操作');

  const word = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('新版主文件及原表')] }] }));
  const doc = input('补遗文件.docx', word);
  await begin();
  await edit('add', null, [spec, workbook('xls'), workbook('xlsx'), doc]);
  assert(!JSON.stringify(draft).includes(root));
  const [, attachment, xls, xlsxRow, docx] = draft.files;
  assert.equal(attachment.category, '技术规范');
  assert.equal(docx.category, '补遗文件');
  for (const row of [xls, xlsxRow]) {
    assert.match(await preview(row.id), /设备清单[\s\S]*终端\t\t3[\s\S]*补充说明/);
  }
  input('技术规范.md', '外部已修改');
  assert.equal(await preview(attachment.id), '原始验收标准');
  assert.match(await preview(docx.id), /新版主文件/);
  attachment.category = '评分标准';
  attachment.scope = '一标段';
  await apply();
  assert.deepEqual(state(), { ...original, tenderFile: { ...original.tenderFile, fileCount: 5 } });
  assert.equal(fs.readFileSync(path.join(sourceDir, attachment.id + '.original'), 'utf8'), '原始验收标准');
  assert.doesNotMatch(store.readTenderMarkdownForGeneration(), /验收|新版/);
  assert(!fs.readFileSync(manifest, 'utf8').includes(root));
  console.log('通过  DOCX、XLS、XLSX 与 Markdown 混合导入、原件留存、预览和主文件隔离');

  await begin();
  assert.equal(draft.files[1].scope, '一标段');
  assert.equal(draft.files[1].category, '评分标准');
  await edit('remove', docx.id);
  await edit('add', null, [doc]);
  assert.equal(draft.selectedId, docx.id);
  assert.deepEqual(draft.files, draft.original);
  await edit('replace', attachment.id, [spec]);
  assert.equal(draft.files[1].version, 2);
  assert.equal(draft.files[1].id, attachment.id);
  assert.equal(draft.files[1].scope, '一标段');
  await edit('remove', xls.id);
  const before = fs.readFileSync(manifest, 'utf8');
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (path.basename(from) === 'next-source' && to === sourceDir) throw Error('模拟保存失败');
      return rename(from, to);
    };
    await assert.rejects(apply(), /模拟保存失败/);
  } finally {
    fs.renameSync = rename;
  }
  assert.equal(fs.readFileSync(manifest, 'utf8'), before);
  assert.equal(prose(), '人工终稿');
  await apply();
  assert.equal(state().tenderFile.fileCount, 4);
  const restorePoint = snapshot('list')[0].id;
  await begin();
  assert.equal(await preview(attachment.id), '外部已修改');
  snapshot('restore', restorePoint);
  await assert.rejects(apply(), /已变化|过期/);
  await begin();
  assert.equal(draft.files.length, 5);
  assert.equal(draft.files[1].version, 1);
  assert.equal(await preview(attachment.id), '原始验收标准');
  assert.equal(state().selectedBidSectionId, selected);
  assert.equal(prose(), '人工终稿');
  console.log('通过  替换版本、移除、写入失败回滚、快照恢复及旧窗口保护');

  store.updateTechnicalPlan({
    contentGenerationTask: { task_id: 'paused', type: 'content-generation', status: 'paused', logs: [] },
  });
  await begin();
  await edit('primary', docx.id);
  await assert.rejects(apply(true), /暂停/);
  assert.equal(prose(), '人工终稿');
  await request('cancel');
  store.updateTechnicalPlan({ contentGenerationTask: null });
  await begin();
  await edit('primary', docx.id);
  await assert.rejects(apply(), /确认/);
  assert.equal(prose(), '人工终稿');
  await apply(true);
  assert(!state().selectedBidSectionId);
  assert(!state().outlineData?.outline?.length);
  assert.deepEqual(fs.readFileSync(store.getTenderSource()), word);
  await begin();
  await edit('remove', xlsxRow.id);
  await apply();
  assert.deepEqual(fs.readFileSync(store.getTenderSource()), word);
  store.clearTechnicalPlan();
  assert(!fs.existsSync(manifest));
  assert(!state().tenderFile);
  snapshot('restore', snapshot('list')[0].id);
  assert.equal(state().tenderFile.fileCount, 4);
  assert.deepEqual(fs.readFileSync(store.getTenderSource()), word);
  console.log('通过  暂停期间主文件保护、重置清理与恢复原件');
  snapshot('restore', snapshot('list').find((s) => s.label === '更换招标文件前').id);
  assert.equal(prose(), '人工终稿');
  store.updateTechnicalPlan({ workflowKind: 'existing-plan-expansion' });
  await begin();
  await edit('primary', docx.id);
  await apply(true);
  assert.equal(prose(), '人工终稿');
  assert(!state().selectedBidSectionId);
  assert(!state().techRequirements);
  await begin();
  store.importTenderMarkdown({ fileName: '新标书.md', markdown: '其他招标要求' });
  assert.equal(state().tenderFile.fileCount, 5);
  await assert.rejects(apply(), /已变化/);
  await begin();
  store.updateTechnicalPlan({
    contentGenerationTask: { task_id: 'test', type: 'content-generation', status: 'running', logs: [] },
  });
  await assert.rejects(apply(), /已变化|任务|扩写/);
  await request('cancel');
  console.log('通过  主文件二次确认、Word 原表保留、生成与扩写保护、单文件兼容与并发拦截');
}
async function verifyRemoval(workflowKind) {
  const dir = path.join(root, workflowKind);
  fs.mkdirSync(dir);
  const isolated = { getPath: () => dir, once() {} };
  const { db } = createSqliteDatabase(isolated);
  const open = () => createTechnicalPlanStore({ app: isolated, db, fileService: createFileService({ app: isolated }) });
  const expansion = workflowKind === 'existing-plan-expansion';
  const markdown = '# 一标段\n硬件验收\n# 二标段\n软件验收';
  const original = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph(markdown)] }] }));
  const sourcePath = input(workflowKind + '原件.docx', original);
  const managed = path.join(dir, 'workspace', 'technical-plan');
  try {
    let store = open();
    store.updateTechnicalPlan({ workflowKind });
    store.importTenderMarkdown({ fileName: path.basename(sourcePath), markdown, sourcePath });
    if (expansion) store.importOriginalPlanMarkdown({ fileName: '方案.md', markdown: '保留原稿' });
    store.saveSelectedBidSection(store.loadTechnicalPlan().bidSections[0].id);
    store.saveGlobalFacts([{ id: 'a', title: '工期', content: '90天' }]);
    store.updateTechnicalPlan({
      step: 'content-edit', techRequirements: '原有解析',
      outlineData: { outline: [{ id: '1', title: '实施', content: '人工修改正文' }] },
      contentGenerationTask: { task_id: 'a', type: 'content-generation', status: 'success', logs: [] },
      bidSectionExtractionTask: { task_id: 'b', type: 'bid-section-extraction', status: 'success', logs: [] },
      revisionTask: { task_id: 'c', type: 'content-revision', status: 'success', logs: [] },
      scheduleTask: { task_id: 'd', type: 'industry-schedule', status: 'success', logs: [] },
    });
    store.saveResponseDraft({ title: '应答草稿' });
    store.saveSchedule('work', { title: '附表' });
    const before = store.loadTechnicalPlan();
    assert(before.tenderFile && before.selectedBidSectionId && before.bidSectionExtractionTask && before.contentGenerationTask);
    assert(before.scheduleTask && before.revisionTask);
    assert.equal(before.outlineData.outline[0].content, '人工修改正文');
    assert.equal(before.techRequirements, '原有解析');
    assert.equal(before.globalFacts.length, 1);

    const begin = () => store.manageTenderFiles({ action: 'begin' });
    const removePrimary = ({ token, files }) => store.manageTenderFiles({ action: 'remove', token, id: files[0].id });
    const apply = ({ token, files }, confirmPrimary = false) =>
      store.manageTenderFiles({ action: 'apply', token, attributes: files, confirmPrimary, confirmReset: true });
    const removal = await removePrimary(await begin());
    assert.equal(removal.files.length, 0);
    assert(removal.primaryChanged);
    await assert.rejects(apply(removal), /确认/);
    db.exec("CREATE TEMP TRIGGER fail_removal BEFORE UPDATE OF tender_markdown_path ON technical_plan_meta " +
      "WHEN NEW.tender_markdown_path IS NULL BEGIN SELECT RAISE(ABORT, '模拟移除失败'); END;");
    await assert.rejects(apply(removal, true), /模拟移除失败/);
    db.exec('DROP TRIGGER fail_removal');
    assert.deepEqual(store.loadTechnicalPlan(), before);
    assert.deepEqual(fs.readFileSync(store.getTenderSource()), original);
    assert.equal(store.readTenderMarkdown().trim(), markdown);
    assert.equal(store.readSchedules().get('work').title, '附表');
    const result = await apply(removal, true);
    assert.equal(result.markdown, '');
    assert.equal(result.state.tenderFile, null);
    store = open();
    const checkReset = (state) => {
      assert.equal(state.step, 'document-analysis');
      assert(!state.selectedBidSectionId && !state.bidSectionExtractionTask && !state.contentGenerationTask);
      const merged = { ...before, ...state };
      assert(!merged.scheduleTask && !merged.revisionTask);
      assert(!state.techRequirements && !state.globalFacts.length);
      assert.equal(store.readSchedules().size, 0);
      assert.equal(store.readResponseDraft(), null);
      if (expansion) {
        assert.equal(store.readOriginalPlanMarkdown().trim(), '保留原稿');
        assert.deepEqual(state.outlineData, before.outlineData);
      } else assert(!state.outlineData?.outline?.length);
    };
    const after = store.loadTechnicalPlan();
    checkReset(after);
    assert.equal(after.tenderFile, null);
    assert.deepEqual(after.bidSections, []);
    assert.equal(store.getTenderSource(), null);
    assert.equal(store.readTenderMarkdownForGeneration(), '');
    for (const name of ['tender.md', 'tender-source']) assert(!fs.existsSync(path.join(managed, name)));
    assert.deepEqual(fs.readFileSync(sourcePath), original);
    const backup = store.projectSnapshots({ action: 'list' }).find(s => s.label === '移除全部招标文件前');
    store.projectSnapshots({ action: 'restore', id: backup.id });
    assert.deepEqual(fs.readFileSync(store.getTenderSource()), original);
    const restored = store.loadTechnicalPlan();
    assert.equal(restored.selectedBidSectionId, before.selectedBidSectionId);
    assert.deepEqual(restored.globalFacts, before.globalFacts);
    assert.deepEqual(restored.outlineData, before.outlineData);
    assert.equal(store.readResponseDraft().title, '应答草稿');
    assert.equal(store.readSchedules().get('work').title, '附表');
    const second = input(workflowKind + '补充说明.md', '新增说明');
    const { token } = await begin();
    await apply(await store.manageTenderFiles({ action: 'add', token, droppedPaths: [second] }));
    const promoted = await removePrimary(await begin());
    assert.equal(promoted.files[0].fileName, path.basename(second));
    await assert.rejects(apply(promoted), /确认/);
    await apply(promoted, true);
    const final = store.loadTechnicalPlan();
    checkReset(final);
    assert.equal(final.tenderFile.fileName, path.basename(second));
    assert.equal(store.readTenderMarkdownForGeneration().trim(), '新增说明');
    console.log('通过 ', workflowKind, '移除末份、保存失败回滚、原件保护、重开、自动快照恢复、主文件递补与后续成果');
  } finally {
    db.close();
  }
}

app
  .whenReady()
  .then(async () => {
    const { db } = createSqliteDatabase(app);
    try {
      await verify(db);
      for (const kind of ['technical-plan', 'existing-plan-expansion']) await verifyRemoval(kind);
    } finally {
      db.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  })
  .then(() => app.quit())
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
