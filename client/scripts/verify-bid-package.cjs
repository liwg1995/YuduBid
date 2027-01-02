// 由同版本 Electron 运行，参数为待验收的 Resources 目录、独立的测试工作区与阶段。
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const [resources, root, phase] = process.argv.slice(2);
assert(resources && root && ['write', 'reopen'].includes(phase));
// macOS 的 /tmp 实际指向 /private/tmp，模块解析返回的是物理路径。
const bundle = path.join(fs.realpathSync(resources), 'app.asar');
const read = (file) => require(path.join(bundle, file));
const work = path.resolve(root, '标书验收');
fs.mkdirSync(work, { recursive: true });
app.setPath('userData', work);
const log = (message) => fs.appendFileSync(path.join(work, 'package.log'), message + '\n', 'utf8');

function checkPackagedFiles() {
  const platform = { darwin: 'osx', win32: 'win', linux: 'linux' }[process.platform];
  const rid = platform + '-' + process.arch;
  const helper = path.join(resources, 'openxmlhelper');
  assert.deepEqual(fs.readdirSync(helper).filter(file => !file.startsWith('.')), [rid]);
  const binary = process.platform === 'win32' ? 'openxmlhelper.exe' : 'openxmlhelper';
  assert(fs.statSync(path.join(helper, rid, binary)).size > 0, '安装包缺少文档引擎');
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const target = process.platform === 'darwin' ? 'darwin-' + process.arch : 'win32-' + process.arch + '-msvc';
    for (const folder of ['node_modules', 'node_modules/pdf-parse/node_modules']) {
      const modules = path.join(bundle + '.unpacked', folder, '@napi-rs');
      const canvas = fs.readdirSync(modules).filter(file => file.startsWith('canvas-'));
      assert.deepEqual(canvas, ['canvas-' + target], folder + ' 画布依赖架构错误');
      assert(fs.statSync(path.join(modules, canvas[0], 'skia.' + target + '.node')).size > 0);
    }
  }
  const sqlite = path.join(bundle, 'node_modules/better-sqlite3/prebuilds');
  if (process.platform === 'darwin' || process.platform === 'win32') {
    assert.deepEqual(fs.readdirSync(sqlite).filter(file => file.endsWith('.node')), [
      process.platform + '-' + process.arch + '.node',
    ]);
  }
  for (const file of [
    'vendor/openxmlhelper', 'scripts', 'src/main.tsx', 'node_modules/antd',
    'node_modules/better-sqlite3/deps', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs.map',
  ]) {
    assert(!fs.existsSync(path.join(bundle, file)), '安装包包含多余文件 ' + file);
  }
}

// 从打包后的 ASAR 启动扫描线程。仅处理当前测试刚创建的随机文件，保留正文中的图片。
async function checkPackagedStorage(db) {
  const { randomUUID } = require('node:crypto');
  const { createStorageSpaceService } = read('electron/services/storageSpaceService.cjs');
  const folder = path.join(work, 'workspace', 'generated-images');
  const files = fs.readdirSync(folder).filter(name => /^figure-.*\.png$/.test(name));
  assert(files.length >= 5, '验收正文配图缺失');
  const name = 'figure-' + randomUUID() + '.png';
  const file = path.join(folder, name);
  fs.copyFileSync(path.join(folder, files[0]), file, fs.constants.COPYFILE_EXCL);
  fs.utimesSync(file, 1, 1);
  try {
    const storage = createStorageSpaceService({ app, db, shell: require('electron').shell, taskService: { peekActiveTasks: () => [] } });
    const preview = await storage.previewBidFiles();
    assert(!preview.warning, preview.warning);
    const item = preview.items.find(row => row.files.some(entry => entry.name === name));
    assert(item && !item.reason && item.files.length === 1);
    assert(files.every(png => preview.items.some(row => row.reason && row.files.some(entry => entry.name === png))));
    log('包内方案清理线程、预览与正文配图保护通过');
    if (process.env.YIBIAO_VERIFY_TRASH === '1') {
      const result = await storage.trashBidFiles({ token: preview.token, ids: [item.id] });
      assert.equal(result.files, 1);
      assert(!fs.existsSync(file));
      assert(files.every(png => fs.existsSync(path.join(folder, png))));
      log('独立测试文件已移入系统回收站，正文配图仍在原位');
    }
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function checkPackagedDuplicateProcess(db) {
  const store = read('electron/services/duplicateCheckStore.cjs').createDuplicateCheckStore({ app, db });
  const engine = read('electron/services/duplicateCheckService.cjs').createDuplicateCheckService({ app, workspaceStore: store });
  const sentence = '验收前双方共同核对设备清单和技术交付资料。';
  const { Document, Packer, Paragraph } = createRequire(path.join(bundle, 'package.json'))('docx');
  const document = new Document({ sections: [{ children: [new Paragraph(sentence)] }] });
  fs.writeFileSync(path.join(work, '甲方.docx'), await Packer.toBuffer(document));
  fs.writeFileSync(path.join(work, '乙方.md'), sentence, 'utf8');
  const bidFiles = ['甲方.docx', '乙方.md', '目录验证.pdf'].map(name => {
    const file = path.join(work, name);
    const stat = fs.statSync(file);
    return { id: path.parse(name).name, file_path: file, file_name: name, extension: path.extname(name), size: stat.size, modified_at: stat.mtime.toISOString() };
  });
  store.saveFiles({ bidFiles });
  let task = { task_id: '包内查重', type: 'duplicate-analysis', status: 'running', progress: 0, logs: [] };
  await engine.runAnalysisTask({
    payload: { bidFiles }, updateTask: patch => (task = { ...task, ...patch }),
  });
  const results = store.loadDuplicateCheck();
  assert.deepEqual(results.metadataAnalysis.contentFiles.map(file => file.status), ['success', 'success', 'success']);
  assert.equal(task.status, 'success');
  assert.equal(results.contentAnalysis.duplicateSentences[0].sentence, sentence);
  log('安装包内查重进程及中文路径 Word、Markdown 和 PDF 读取通过');
}

async function checkPackagedDocuments() {
  const fromApp = createRequire(path.join(bundle, 'package.json'));
  for (const name of ['@docx-editor.dev/core/export', '@docx-editor.dev/core/layout', '@napi-rs/canvas', 'pdfjs-dist/legacy/build/pdf.mjs']) {
    assert(fromApp.resolve(name).startsWith(bundle + path.sep), '未从安装包加载 ' + name);
  }
  assert.equal(typeof fromApp('@docx-editor.dev/core/export').openDocumentForExport, 'function');
  assert.equal(typeof fromApp('@docx-editor.dev/core/layout').resolveDefaultSurfaceMeasurer, 'function');

  // 从成品读取两个版本的 PDF.js。表格识别允许失败回退，因此额外检查独立引擎能否真正读页。
  const { PDFDocument, GlobalFonts } = fromApp('@napi-rs/canvas');
  const font = fromApp.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
  GlobalFonts.register(fs.readFileSync(font), 'PackageTest');
  const pdf = new PDFDocument();
  const page = pdf.beginPage(500, 500);
  page.font = '20px PackageTest';
  page.fillText('1 System', 20, 50);
  page.fillText('1.1 Architecture', 20, 100);
  pdf.endPage();
  const file = path.join(work, '目录验证.pdf');
  fs.writeFileSync(file, pdf.close());
  const { recognizeOutline } = read('electron/services/outlineDocument.cjs');
  // Windows 须覆盖进程退出、取消以及同一文件再次打开，防止原生画布卸载时崩溃。
  const controller = new AbortController();
  const stopped = recognizeOutline(file, controller.signal);
  controller.abort();
  await assert.rejects(stopped, /已停止识别目录/);
  for (let i = 0; i < 2; i++) {
    const headings = await recognizeOutline(file);
    assert.deepEqual(headings.map(entry => entry.title), ['System', 'Architecture']);
  }
  const { getDocument } = await import(pathToFileURL(fromApp.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  const task = getDocument({ data: new Uint8Array(fs.readFileSync(file)) });
  try {
    const first = await (await task.promise).getPage(1);
    const { items } = await first.getTextContent();
    assert.match(items.map(item => item.str).join(''), /Architecture/);
  } finally {
    await task.destroy();
  }
  log('PDF、Word 排版依赖及安装包文件检查通过');
}

app
  .whenReady()
  .then(async () => {
    // 使用安装包的独立 Mermaid 资源，禁止回退至开发目录。
    Object.defineProperty(app, 'isPackaged', { value: true });
    Object.defineProperty(process, 'resourcesPath', { value: path.resolve(resources) });
    read('electron/ipc/index.cjs');
    assert.equal(typeof read('src/shared/utils/businessTable.mjs').validateRows, 'function');
    assert.equal(typeof read('src/shared/utils/neutralText.mjs').neutralText, 'function');
    assert.equal(typeof read('src/shared/utils/bidderMaterials.mjs').bidderMaterials, 'function');
    assert.equal(typeof read('electron/services/bidDeviation.cjs').checkDeviation, 'function');
    assert.equal(typeof read('electron/services/taskMeter.cjs').createTaskMeter, 'function');
    assert.equal(typeof read('electron/services/documentOutlineTask.cjs').generateDocumentOutline, 'function');
    assert.equal(typeof read('electron/services/planExpansionReferences.cjs').createExpansionReferences, 'function');
    const updates = read('electron/services/releaseMetadataService.cjs');
    const { compareReleaseVersions } = read('src/shared/utils/releaseVersion.mjs');
    assert(compareReleaseVersions('v1.2.0-rc.10', '1.2.0-rc.2') > 0);
    assert.equal(updates.releaseHistory([{ tag_name: 'v1.2.0-rc.10' }], false).length, 0);
    const { pickReleaseDownloadAsset } = read('electron/services/releaseCatalogService.cjs');
    const files = ['mac-arm64.dmg', 'mac-x64.zip'].map(name => ({
      name, browser_download_url: 'https://github.com/liwg1995/YuduBid/releases/download/v1.0.0/' + name,
    }));
    assert.equal(pickReleaseDownloadAsset(files, { platform: 'darwin', arch: 'x64' }).name, 'mac-x64.zip');
    const { directionDetails } = read('src/shared/utils/expansionDirections.mjs');
    const direction = directionDetails('本节不要图表。');
    assert(direction.noTable && direction.noFigure);
    const { ReferenceRun, createExpansionReferences } = read('electron/services/planExpansionReferences.cjs');
    const refs = createExpansionReferences(message => assert.fail(message));
    refs.begin(1, 1, true);
    refs.caption('图', '1', { number: '7' });
    refs.caption('图', '2', { number: '8' });
    const line = new ReferenceRun({ text: '施工图7张，参见图7和8。' }, refs);
    refs.collect([line]);
    refs.finish();
    assert.equal(line.updated, '施工图7张，参见图1和2。');
    const { db } = read('electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
    const store = read('electron/services/technicalPlanStore.cjs').createTechnicalPlanStore({ app, db });
    const figures = read('electron/services/bidFigure.cjs');
    const responses = read('electron/services/tenderResponseService.cjs').createTenderResponseService(() => store);
    const revision = read('electron/services/contentRevision.cjs');
    const { scheduleAction } = read('electron/services/industrySchedules.cjs');
    const schedules = await scheduleAction(store, { action: 'inspect' });
    assert.equal(schedules.forms.filter(form => form.source === '内置模板').length, 10);
    if (phase === 'write') {
      checkPackagedFiles();
      await checkPackagedDocuments();
      await checkPackagedDuplicateProcess(db);
      const data = {
        title: '项目交付',
        items: ['设计', '实施', '验收'].map((label) => ({ label, detail: '核对交付资料' })),
      };
      const outline = [];
      const content = '项目交付按设计、实施、验收顺序进行，每个阶段都要核对交付资料。';
      for (const kind of ['info', 'diagram', 'iso', 'flow', 'network']) {
        const figure = await figures.draw({
          app,
          aiService: { collectJsonResponse: async ({ logTitle, messages }) => {
            if (logTitle === 'SVG 配图') return data;
            assert.equal(logTitle, '配图正文复核');
            assert(messages.at(-1).content.includes(content));
            return { issues: [], refs: [] };
          } },
          title: '方案',
          content,
          kind,
        });
        outline.push({ id: String(outline.length + 1), title: kind, content: figures.append(content, figure) });
      }
      outline.push({ id: '6', title: '历史流程图', content: '```mermaid\nflowchart TD\n A[检查] --> B[验收]\n```' });
      store.importTenderMarkdown({ fileName: '商务要求.md', markdown: '| 条款号 | 商务要求 |\n|---|---|\n| 三 | 项目交付材料 |' });
      store.updateTechnicalPlan({ outlineData: { project_name: '中文路径验收', outline } });
      const industry = await scheduleAction(store, { action: 'inspect' });
      await scheduleAction(store, { action: 'confirm', signature: industry.signature, id: 'team', revision: '',
        rows: [['1', '实施工程师', '部署', '2', '实施阶段', '核对交付资料']] }, { busy: () => false });
      const responseData = await responses.inspect();
      const { kind, rows } = responseData.tables[0];
      Object.assign(rows[0], { edited: true, chapterId: '1', pos: 0, answer: '按清单交付验收材料' });
      await responses.submit({ fingerprint: responseData.fingerprint, tableIndex: 0, rows, kind, mode: 'save' });
      const { source } = await revision.revisionAction(store, { action: 'inspect' });
      await revision.revisionAction(store, { action: 'start', mode: 'replace', find: '核对', replace: '检查', nodeIds: ['1'], source }, {
        busy: () => false, start: draft => revision.runRevision({ payload: { draft }, workspaceStore: store, previousState: store.loadTechnicalPlan(),
          taskControl: { signal: new AbortController().signal }, updateTask: () => {} }),
      });
    } else {
      const { outline } = store.loadTechnicalPlan().outlineData;
      const team = schedules.forms.find(form => form.id === 'team');
      assert(team.confirmed && team.rows[0][3] === '2');
      const tableFile = await read('electron/services/exportService.cjs').buildDocxResult(
        { documentScope: 'bid', exportMode: 'basic', outline: [] }, { schedules: [team] });
      const xml = new (read('node_modules/adm-zip'))(tableFile.buffer).readAsText('word/document.xml');
      assert(xml.includes('项目人员投入计划表') && xml.includes('实施工程师'));
      log('专项附表模板、确认重开和包内 Word 导出通过');
      const savedDraft = (await revision.revisionAction(store, { action: 'inspect' })).draft;
      assert(savedDraft.complete && savedDraft.edits.some(edit => edit.after === '检查'));
      log('包内全文调整预览、保留配图及重开通过');
      const saved = (await responses.inspect()).tables[0];
      assert.equal(saved.kind, '商务要求点对点应答表');
      assert.equal(saved.rows[0].answer, '按清单交付验收材料');
      assert.equal(saved.rows[0].chapterId, '1');
      log('招标原表识别与应答草稿重开通过');
      assert.equal(outline.length, 6);
      await checkPackagedStorage(db);
      const check = await figures.figureAction({ store }, { action: 'check' });
      assert.deepEqual(check.issues, []);
      const report = await read('electron/services/bidQuality.cjs').buildQualityReport(store.loadTechnicalPlan());
      const images = report.sections.find(section => section.category === 'figures');
      assert.equal(images.summary, '5 张本地图片 · Mermaid 1 张（仅计数）');
      assert.equal(images.count, 0);
      log('综合质量报告核查五张本地图片、单列一张 Mermaid 通过');
      const doc = await read('electron/services/exportService.cjs').buildDocxResult(
        { documentScope: 'bid', exportMode: 'word-optimization', outline, includeToc: true },
        { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } },
      );
      assert.deepEqual(doc.warnings, []);
      const zip = new (read('node_modules/adm-zip'))(doc.buffer);
      assert.equal((zip.readAsText('word/document.xml').match(/<w:drawing>/g) || []).length, 6);
      fs.writeFileSync(path.join(work, '图文验收.docx'), doc.buffer);
    }
    db.close();
    log(phase + ' OK ' + process.platform + ' ' + process.arch);
    app.exit(0);
  })
  .catch((e) => {
    log(String(e.stack || e));
    app.exit(1);
  });
