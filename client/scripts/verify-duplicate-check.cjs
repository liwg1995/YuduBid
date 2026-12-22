const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, dialog } = require('electron');
const { createFileService } = require('../electron/services/fileService.cjs');
const { createSignature } = require('../electron/services/duplicateCheckFiles.cjs');
const AdmZip = require('adm-zip');
const XLSX = require('xlsx');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createDuplicateCheckStore } = require('../electron/services/duplicateCheckStore.cjs');
const { createDuplicateCheckService } = require('../electron/services/duplicateCheckService.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { setTimeout: delay } = require('node:timers/promises');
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
    const run = async (bidFiles, tenderFile = null, reuse = false, tenderAttachments = []) => {
      const payload = { bidFiles, tenderFile, tenderAttachments };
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

    const picker = createFileService({ app: localApp });
    const open = dialog.showOpenDialog;
    const paths = [tender.file_path, path.join(root, '不支持.zip'), lost.file_path, a.file_path];
    try {
      dialog.showOpenDialog = async options => {
        assert(options.properties.includes('multiSelections'));
        assert.ok(options.filters[0].extensions.includes('xls') && options.filters[0].extensions.includes('xlsx'));
        return { canceled: false, filePaths: paths };
      };
      const picked = await picker.selectDuplicateCheckFiles({ role: 'tender', multiple: true });
      assert.deepEqual(picked.files.map(file => file.file_path), [tender.file_path, a.file_path]);
      assert.equal(picked.skipped.length, 2);
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
      assert.deepEqual(await picker.selectDuplicateCheckFiles({ role: 'tender', droppedPaths: paths }), picked);
      assert.equal((await picker.selectDuplicateCheckFiles({ role: 'tender' })).success, false);
    } finally {
      dialog.showOpenDialog = open;
    }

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
    const project = '北岸图书馆自助借还终端升级改造项目';
    const form = write('表单', ['采购标的为' + project + '。', '项目名称：_________', '投标日期：____年__月__日',
      '报价：____', '联系人：____', '开户账号：____', '采购人：____', '规定的设备最低并发能力为500人。'].join('\n\n'));
    const risks = ['我方另设两组工程师进行夜间网络巡检和分批换机。', '报价：1000000元', '联系人：李某某',
      '开户账号：62221234567890', '采购人：未在原文出现的单位', '规定的设备最低并发能力为501人。'];
    const proposal = ['项目名称：' + project, '投标日期：2026年12月20日', ...risks].join('\n\n');
    const docs = ['示例甲', '示例乙'].map(id => write(id, proposal));
    const compared = (await run(docs, form)).contentAnalysis;
    assert.deepEqual(compared.publicFields.map(field => field.text), ['项目名称：' + project, '投标日期：2026年12月20日']);
    assert.deepEqual(compared.duplicateSentences.map(item => item.sentence).sort(), [...risks].sort());
    assert.ok((await sheet(8)).includes(project));
    assert.ok(!(await sheet(5)).includes(project));
    assert.equal((await run(docs)).contentAnalysis.duplicateSentences.length, risks.length + 2);
    const codeForm = write('连续表单', ['项目编号：____', '投标日期：____年__月__日', '采购公告编号为LIB-20261201-A。'].join('\n'));
    const ambiguous = ['项目编号：LIB-20261201', '项目编号：20261201', '投标日期：2026年02月29日', '投标日期：2026-12/20'];
    const lines = ['项目编号：LIB-20261201-A', '投标日期：2028年02月29日', ...ambiguous];
    const consecutive = (await run(['填报甲', '填报乙'].map(id => write(id, lines.join('\n'))), codeForm)).contentAnalysis;
    assert.deepEqual(consecutive.publicFields.map(field => field.text), lines.slice(0, 2));
    assert.deepEqual(consecutive.duplicateSentences.map(item => item.sentence).sort(), ambiguous.sort());
    const heading = '项目实施服务组织及验收计划';
    const common = '所有设备投入使用前应完成全部连通性验证。';
    const attachment = write('招标补遗', ['# ' + heading, common, image].join('\n\n'));
    const both = ['报价甲', '报价乙'].map(id => write(id, [proposal, '# ' + heading, common, image].join('\n\n')));
    const multi = await run(both, form, false, [attachment, codeForm]);
    assert.deepEqual(multi.tenderAttachments.map(file => file.id), [attachment.id, codeForm.id]);
    assert.deepEqual(multi.contentAnalysis.duplicateSentences.map(item => item.sentence).sort(), [...risks].sort());
    assert.match(multi.tenderAttachments[0].display_name, /招标补遗/);
    assert.match(multi.tenderAttachments[1].display_name, /连续表单/);
    assert.match(multi.contentAnalysis.exclusions.find(item => item.text === common).sources[0], /招标补遗/);
    assert.equal(multi.contentAnalysis.publicFields.find(item => item.text.includes('投标日期')).sources.length, 2);
    assert.match(multi.outlineAnalysis.exclusions[0].sources[0], /招标补遗/);
    assert.match(multi.imageAnalysis.tenderImages[0].sources[0], /招标补遗/);
    assert.equal(multi.imageAnalysis.duplicateImages.length, 0);
    assert.match(await sheet(7), /招标补遗/);
    assert.match(await sheet(8), /连续表单/);
    assert.match(await sheet(9), /招标补遗/);
    assert.throws(() => store.saveFiles({ bidFiles: both, tenderFile: form, tenderAttachments: [both[0]] }), /同一份/);
    const promoted = store.saveFiles({ bidFiles: both, tenderFile: attachment, tenderAttachments: [codeForm] });
    assert.equal(promoted.tenderFile.id, attachment.id);
    assert.equal(promoted.tenderAttachments[0].id, codeForm.id);
    assert(!promoted.contentAnalysis, '移除首份招标文件后不能沿用旧结果');
    const afterRemoval = await run(both, attachment, true, [codeForm]);
    assert.match(afterRemoval.contentAnalysis.exclusions.find(item => item.text === common).sources[0], /^招1 .*招标补遗/);
    await run(both, form, false, [attachment, codeForm]);
    fs.unlinkSync(attachment.file_path);
    assert.ok((await store.loadCheckedResults()).sourceWarning);
    const partial = await run(both, form, true, [attachment, codeForm]);
    assert.equal(partial.contentAnalysis.coverage.label, '部分完成');
    assert.ok(partial.contentAnalysis.duplicateSentences.some(item => item.sentence === common));
    assert.equal(partial.imageAnalysis.duplicateImages.length, 1);
    assert.equal(partial.contentAnalysis.publicFields.length, 2);
    assert.equal((await run(both, form)).tenderAttachments.length, 0);
    // 新旧 Excel、普通招标书混用。只采信可见工作表，按工作表保留不同的引用来源。
    const specPath = path.join(root, '采购清单.XLSX');
    const extraPath = path.join(root, '补遗.xls');
    const invalidPath = path.join(root, '无效清单.xlsx');
    const blankPath = path.join(root, '空表.xlsx');
    const book = XLSX.utils.book_new();
    const settings = XLSX.utils.aoa_to_sheet([
      ['项目编号', { t: 'n', v: 125, z: '000000' }], ['项目名称', project],
      ['采购人', null, '未在原文出现的单位'], ['完成率', { t: 'n', v: 0.8, z: '0%' }], ['含公式', { t: 'n', f: '10+2', v: 12 }],
      ['项目', '指标', '单位'], ['并发数', 500, '人'], ['并发数', null, 500, '人'],
    ]);
    settings['!merges'] = [XLSX.utils.decode_range('B2:D2')];
    XLSX.utils.book_append_sheet(book, settings, '项目资料');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      [heading, common], ['未在原文出现的单位'], ['![外部图片](https://example.invalid/x.png)'],
    ]), '验收标准');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[risks[0]]]), '内部备注');
    XLSX.utils.book_set_sheet_visibility(book, 2, 1);
    const zip = new AdmZip(XLSX.write(book, { type: 'buffer', bookType: 'xlsx', bookSST: true }));
    const rel = (kind, target) => Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + kind + '" Target="' + target + '"/></Relationships>');
    zip.addFile('xl/worksheets/_rels/sheet2.xml.rels', rel('drawing', '../drawings/drawing1.xml'));
    zip.addFile('xl/drawings/drawing1.xml', Buffer.from('<a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/>'));
    zip.addFile('xl/drawings/_rels/drawing1.xml.rels', rel('image', '../media/image1.png'));
    zip.addFile('xl/media/image1.png', Buffer.from(image.split(',')[1].slice(0, -1), 'base64'));
    zip.writeZip(specPath);
    const legacy = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(legacy, XLSX.utils.aoa_to_sheet([['清单变更'], [risks[5]]]), '变更明细');
    XLSX.writeFile(legacy, extraPath);
    const blank = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(blank, XLSX.utils.aoa_to_sheet([]), '空白页');
    XLSX.writeFile(blank, blankPath);
    fs.writeFileSync(invalidPath, risks[0], 'utf8');
    const inputs = [specPath, extraPath, invalidPath, blankPath];
    const { files: [spec, extra, invalid, empty] } = await picker.selectDuplicateCheckFiles({ role: 'tender', droppedPaths: inputs });
    assert.deepEqual([spec.extension, extra.extension], ['.xlsx', '.xls']);
    const bidOnly = await picker.selectDuplicateCheckFiles({ role: 'bid', droppedPaths: [...inputs, b.file_path] });
    assert.deepEqual(bidOnly.files.map(file => file.file_path), [b.file_path]);
    assert.throws(() => store.saveFiles({ bidFiles: [spec] }), /Excel/);
    const excelBids = ['清单甲', '清单乙'].map(id => write(id, [
      proposal, '# ' + heading, common, '项目编号：000125', image,
    ].join('\n\n')));
    const excelState = await run(excelBids, spec, false, [extra, codeForm]);
    const { contentAnalysis: checkedExcel } = excelState;
    const cached = JSON.parse(fs.readFileSync(excelState.metadataAnalysis.contentFiles.find(f => f.file_id === spec.id).content_path, 'utf8'));
    assert.deepEqual(cached.map(s => s.name), ['项目资料', '验收标准']);
    assert.match(cached[0].text, /80%\n含公式\t12/);
    assert.match(cached[0].text, /项目\t指标\t单位\n并发数\t500\t人\n并发数\t\t500\t人/);
    assert.deepEqual(cached[0].merges, ['B2:D2']);
    assert.deepEqual(cached[0].cells.filter(c => c.value === '500').map(c => c.address), ['B7', 'C8']);
    assert.equal(cached[0].cells.find(c => c.address === 'C8').c, 2);
    assert.ok(!excelState.sourceWarning);
    assert.equal(checkedExcel.status, 'success');
    assert.deepEqual(checkedExcel.duplicateSentences.map(s => s.sentence).sort(), risks.slice(0, 5).sort());
    assert.match(checkedExcel.publicFields.find(f => f.text === '项目编号：000125').sources[0], /采购清单.XLSX · 项目资料 · B1/);
    assert.match(checkedExcel.exclusions.find(f => f.text === common).sources[0], /采购清单.XLSX · 验收标准 · B1/);
    assert.match(checkedExcel.exclusions.find(f => f.text === risks[5]).sources[0], /补遗.xls · 变更明细 · A2/);
    assert.match(excelState.outlineAnalysis.exclusions[0].sources[0], /验收标准 · A1/);
    assert.equal(excelState.imageAnalysis.status, 'success');
    assert.match(excelState.imageAnalysis.tenderImages[0].sources[0], /验收标准/);
    assert.match(await sheet(7), /验收标准/);
    assert.match(await sheet(8), /项目资料 · B1/);
    assert.match(await sheet(9), /变更明细 · A2/);
    const withErrors = await run(excelBids, extra, false, [invalid, empty]);
    assert.equal(withErrors.contentAnalysis.coverage.label, '部分完成');
    assert.equal(withErrors.contentAnalysis.coverage.failures.length, 2);
    assert.match(withErrors.contentAnalysis.message, /Excel 可见工作表/);
    assert.ok(withErrors.contentAnalysis.duplicateSentences.some(s => s.sentence === risks[0]));
    assert.ok(withErrors.contentAnalysis.exclusions.some(s => s.text === risks[5]));

    // 子进程仍在分析时换文件，旧进度和结果不能污染新选择。
    store.saveFiles({ bidFiles: [a, b] });
    let replaced = false;
    await assert.rejects(engine.runAnalysisTask({
      payload: { bidFiles: [a, b] },
      updateTask(patch, snapshot) {
        if (!replaced && snapshot?.metadataAnalysis) {
          replaced = true;
          store.saveFiles({ bidFiles: docs });
        }
        return { ...patch, type: 'duplicate-analysis', task_id: '旧任务' };
      },
    }), /已丢弃旧任务结果/);
    const fresh = store.loadDuplicateCheck();
    assert.deepEqual(fresh.bidFiles.map(file => file.id), docs.map(file => file.id));
    assert.ok(!fresh.contentAnalysis && !fresh.analysisTask);
    const tasks = createTaskService({ app: localApp, duplicateCheckStore: store, duplicateCheckService: engine });
    async function waitFor(predicate) {
      const end = Date.now() + 20000;
      while (!predicate(store.loadDuplicateCheck())) {
        if (Date.now() > end) throw new Error('等待查重任务状态超时');
        await delay(20);
      }
    }
    const large = ['甲一', '乙二', '丙三'].map((id, i) => write(id, Array.from({ length: 500 }, (_, j) =>
      '# ' + id + '子系统性能接口检测及部署验收计划第' + (i * 600 + j) + '阶段\n\n' + id + '执行终端调试及备件核验部署第' + j + '项。').join('\n\n')));
    const group = { bidFiles: large, tenderFile: form, tenderAttachments: [codeForm, tender] };
    store.saveFiles(group);
    const first = tasks.startDuplicateAnalysis({ ...group, force: true });
    assert.equal(first.payload_signature, createSignature(group));
    assert.equal(tasks.startDuplicateAnalysis(group).task_id, first.task_id);
    for (const changed of [[tender, codeForm], [codeForm], [codeForm, a], [{ ...codeForm, size: codeForm.size + 1 }, tender]]) {
      assert.throws(() => tasks.startDuplicateAnalysis({ ...group, tenderAttachments: changed }), /新的文件集合/);
    }
    assert.equal(await tasks.stopDuplicateAnalysis('其他任务'), false);
    await waitFor(s => s.outlineAnalysis?.files?.length === large.length);
    assert.equal(await tasks.stopDuplicateAnalysis(first.task_id), true);
    assert.equal(store.loadDuplicateCheck().analysisTask.status, 'stopped');
    assert.equal((await exporter.exportDuplicateExcel()).success, false);
    const restarted = tasks.startDuplicateAnalysis({ ...group, force: true });
    assert.notEqual(first.task_id, restarted.task_id);
    assert.equal(await tasks.stopDuplicateAnalysis(first.task_id), false);
    await waitFor(s => s.analysisTask?.status === 'success');
    assert.equal(store.loadDuplicateCheck().outlineAnalysis.files[0].item_count, 500);
    assert.equal(store.loadDuplicateCheck().analysisTask.task_id, restarted.task_id);
    console.log('[duplicate-check] 文件选择、多附件来源、Excel 多工作表导入、部分结果、公共字段、同名标书、长句、图片、源文件变化、Excel 导出、子进程取消及重跑通过');
  } finally {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

app.whenReady().then(verify).then(() => app.exit(0)).catch(error => {
  console.error(error);
  app.exit(1);
});
