const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const AdmZip = require('adm-zip');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createDuplicateCheckStore } = require('../electron/services/duplicateCheckStore.cjs');
const { createDuplicateCheckService } = require('../electron/services/duplicateCheckService.cjs');
const { createCheckResultExportService } = require('../electron/services/checkResultExportService.cjs');

// 用独立数据库覆盖选择、后台分析、快照恢复及实际工作簿，不调用外部解析服务。
async function verify() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '标书查重-'));
  const localApp = { getPath: () => root, once: () => {} };
  const database = createSqliteDatabase(localApp);
  try {
    const store = createDuplicateCheckStore({ app: localApp, db: database.db });
    const engine = createDuplicateCheckService({ app: localApp, workspaceStore: store });
    const filePath = path.join(root, '复核.xlsx');
    const exporter = createCheckResultExportService({
      app: localApp, duplicateCheckStore: store, dialog: { showSaveDialog: async () => ({ filePath }) },
    });
    const write = (id, content) => {
      const dir = path.join(root, id);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, '投标文件.md');
      fs.writeFileSync(file, content, 'utf8');
      const stat = fs.statSync(file);
      return { id, file_name: path.basename(file), file_path: file, extension: '.md', size: stat.size, modified_at: stat.mtime.toISOString() };
    };
    const run = async (bidFiles, tenderFile = null, reuse = false) => {
      const payload = { bidFiles, tenderFile };
      if (!reuse) store.saveFiles(payload);
      let task = { task_id: 'verify', type: 'duplicate-analysis', status: 'running', logs: [] };
      await engine.runAnalysisTask({ payload, workspaceStore: store, updateTask: patch => (task = { ...task, ...patch }) });
      return store.loadCheckedResults();
    };
    const sheet = async index => {
      const result = await exporter.exportDuplicateExcel();
      assert.ok(result.success, result.message);
      return new AdmZip(filePath).readAsText('xl/worksheets/sheet' + index + '.xml');
    };

    const long = '设备安装及集成验收'.repeat(84) + '尾部依据。';
    const image = '![现场](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)';
    const content = '# 第一章 安装组织\n\n' + long + '\n\n' + image;
    const a = write('甲', content);
    const b = write('乙', content);
    const tender = write('招', content);
    const lost = write('丙', content);
    fs.unlinkSync(lost.file_path);

    let state = await run([a, b]);
    assert.equal(state.contentAnalysis.duplicateSentences[0].sentence, long);
    assert.equal(state.imageAnalysis.duplicateImages.length, 1);
    const sentences = await sheet(5);
    assert.ok(sentences.includes(long) && sentences.includes('A · 投标文件.md（甲）') && sentences.includes('B · 投标文件.md（乙）'));
    assert.throws(() => store.saveFiles({ bidFiles: [a, b], tenderFile: a }), /同一份文件/);
    assert.equal(store.loadDuplicateCheck().contentAnalysis.duplicateSentences.length, 1);

    state = await run([a, b], tender);
    assert.equal(state.contentAnalysis.duplicateSentences.length, 0);
    assert.equal(state.imageAnalysis.duplicateImages.length, 0);
    assert.equal(state.imageAnalysis.tenderImages.length, 1);
    assert.ok((await sheet(7)).includes(state.imageAnalysis.tenderImages[0].hash));
    state = await run([a, b], lost);
    assert.equal(state.metadataAnalysis.status, 'success');
    for (const analysis of [state.contentAnalysis, state.outlineAnalysis, state.imageAnalysis]) {
      assert.equal(analysis.status, 'error');
      assert.match(analysis.message, /未排除/);
    }

    state = await run([a, lost]);
    assert.equal(state.contentAnalysis.status, 'error');
    assert.equal(state.contentAnalysis.coverage.comparable, false);
    const overview = await sheet(1);
    assert.ok(overview.includes('无法比对') && overview.includes('—') && !overview.includes(root));
    state = await run([a, b, lost]);
    assert.equal(state.contentAnalysis.coverage.label, '部分完成');
    assert.equal(state.contentAnalysis.duplicateSentences.length, 1);
    assert.ok((await sheet(1)).includes('部分完成'));
    assert.equal((await run([a])).contentAnalysis.coverage.label, '仅单份');
    assert.equal((await run([a, write('空', '   ')])).contentAnalysis.coverage.comparable, false);

    const missing = write('缺图', content + '\n\n![无效](未找到.png)');
    state = await run([a, missing]);
    assert.equal(state.imageAnalysis.unreadableImageCount, 1);
    assert.equal(state.imageAnalysis.duplicateImages.length, 1);
    assert.equal(state.imageAnalysis.coverage.label, '部分完成');
    assert.match(state.imageAnalysis.files.find(item => item.file_id === missing.id).error, /第 2 张/);

    await run([a, b]);
    const next = write('甲', '工程开工前向业主提交现场准备清单和进度说明。');
    assert.ok((await store.loadCheckedResults()).sourceWarning);
    assert.equal((await exporter.exportDuplicateExcel()).success, false);
    state = await run([a, b], null, true);
    assert.equal(state.contentAnalysis.duplicateSentences.length, 0);
    assert.equal(state.bidFiles[0].size, next.size);
    assert.equal(state.metadataAnalysis.rows.find(row => row.key === 'size').values[a.id], String(next.size));
    assert.ok(!state.sourceWarning);
    console.log('[duplicate-check] 文件选择、失败与部分结果、共同引用、同名标书、长句、图片、源文件变化和 Excel 导出验证通过');
  } finally {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

app.whenReady().then(verify).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
