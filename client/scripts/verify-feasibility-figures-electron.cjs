// node scripts/verify-feasibility-figures-electron.cjs。模型与文件选择器离线替身，SQLite、绘图、导出均为真实链路。
const root = require('./bid-test-directory.cjs')(__filename, '可研手动插图-');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { app, ipcMain } = require('electron');
const AdmZip = require('adm-zip');
const { reviewed } = require('./figure-review-fixture.cjs');
const { registerFeasibilityReportIpc } = require('../electron/ipc/feasibilityReportIpc.cjs');
const { createFeasibilityReportStoreRouter } = require('../electron/services/feasibilityReportStoreRouter.cjs');
const { figureMarkdown, figureBlocks, replaceFigure } = require('../src/shared/utils/figureDocument.mjs');
const { buildDocxResult, createExportService, resolveAssetImagePath } = require('../electron/services/exportService.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');

const data = path.join(root, '临时工作区');
fs.mkdirSync(data);
app.setPath('userData', data);
const phases = ['需求确认', '方案设计', '实施交付', '运行评估'];
const svgDraft = {
  title: '项目实施阶段', items: phases.map(label => ({ label, detail: '核对实施依据与交付条件' })),
};
const visioDraft = {
  type: 'flow', title: '实施流程', rows: phases.map(label => ({ items: [label] })),
};
const source = '本项目依次执行需求确认、方案设计、实施交付和运行评估，核对实施依据与交付条件。';

function checkBusy(store, projectId) {
  const handlers = new Map();
  const { handle, on } = ipcMain;
  try {
    ipcMain.handle = (name, callback) => handlers.set(name, callback);
    ipcMain.on = () => {};
    registerFeasibilityReportIpc({
      feasibilityReportStore: store,
      feasibilityReportTaskService: { hasActiveTask: id => id === projectId },
    });
    for (const action of ['rename-project', 'delete-project', 'clear', 'save-outline', 'save-chapter-content']) {
      assert.throws(() => handlers.get('feasibility-report:' + action)({}, { projectId }), /后台任务/);
    }
    assert.throws(() => handlers.get('feasibility-report:delete-project')({}, { projectId: '../' + projectId }), /无效/);
    assert(handlers.has('feasibility-report:figure-action'));
  } finally {
    ipcMain.handle = handle;
    ipcMain.on = on;
  }
}

async function checkStorage(figure) {
  const file = resolveAssetImagePath(figure.url);
  const old = new Date(Date.now() - 14 * 86400000);
  for (const ext of ['.png', '.json', '.svg']) fs.utimesSync(file.replace(/\.png$/, ext), old, old);
  const worker = new Worker(require.resolve('../electron/services/bidStorageScan.cjs'), { workerData: { bidStorageRoot: data } });
  const [scan] = await once(worker, 'message');
  assert(!scan.warning && !scan.error, scan.warning || scan.error);
  assert.match(scan.rows.find(row => row.title === path.basename(file, '.png')).reason, /可研报告/);
}

async function verify() {
  let selected, modelDraft, onRequest;
  const store = createFeasibilityReportStoreRouter({
    app,
    aiService: { async collectJsonResponse(req) {
      if (req.logTitle === '配图正文复核') return reviewed(modelDraft);
      onRequest?.();
      modelDraft = req.logTitle === 'Visio 配图' ? visioDraft : svgDraft;
      return modelDraft;
    } },
    dialog: { async showSaveDialog() { return selected ? { filePath: selected } : { canceled: true }; } },
  });
  const create = (name) => {
    const projectId = store.createProject({ name }).project.id;
    const outline = [{ id: 'chapter', title: '建设方案', children: [{ id: 'section', title: '实施流程', content: source }] }];
    store.saveOutline({ projectId, outlineData: { outline } });
    return projectId;
  };
  const projectId = create('项目甲');
  const otherId = create('项目乙');
  const nodeId = 'section';
  const section = (id = projectId) => store.loadState({ projectId: id }).outlineData.outline[0].children[0];
  const action = request => store.figureAction({ projectId, nodeId, expected: section().content, ...request });
  const save = (content, expectedContent = section().content) =>
    store.saveChapterContent({ projectId, nodeId, content, expectedContent });
  checkBusy(store, projectId);
  await assert.rejects(action({ action: 'draw', expected: '旧文' }), /正文已变化/);
  await assert.rejects(action({ action: 'draw', projectId: undefined }), /无效/);
  const first = (await action({ action: 'draw', kind: 'info', format: 'svg' })).figure;
  assert.equal(section().content, source, '生成图稿不能改写正文');
  const next = replaceFigure(source, null, first);
  save(next);
  assert.throws(() => save(source, source), /正文已变化/);
  for (const method of ['saveChapterContent', 'saveReviewedChapterContent', 'saveGeneratedChapterContent']) {
    assert.throws(() => store[method]({ projectId: otherId, nodeId, content: next }), /不属于/);
  }
  assert.throws(() => store.saveChapterContent({ projectId: otherId, nodeId, content: next.replace('figure-', '%66igure-') }), /地址无效/);
  assert.throws(() => store.saveOutline({ projectId: otherId, outlineData: { outline: [{ id: nodeId, content: next }] } }), /不属于/);
  assert.equal(section(otherId).content, source, '同编号章节不能串项目');
  const { draft } = await action({ action: 'draft', url: first.url });
  draft.title = '实施阶段及交付条件';
  assert.match((await action({ action: 'preview', draft })).preview, /^data:image\/svg/);
  const svg = (await action({ action: 'render', draft, url: first.url })).figure;
  save(replaceFigure(next, figureBlocks(next)[0], svg));
  await assert.rejects(action({ action: 'export', format: 'svg', url: first.url }), /本节/);
  const visioSource = await action({ action: 'draw', format: 'vsdx', visioStyle: { type: 'flow' }, draftOnly: true });
  assert.equal(visioSource.visioDraft.type, 'flow');
  assert.match((await action({ ...visioSource, action: 'preview', format: 'vsdx' })).preview, /^data:image\/svg/);
  const original = (await action({ ...visioSource, action: 'render', format: 'vsdx' })).figure;
  save(replaceFigure(section().content, null, original));
  const { visioDraft: editable } = await action({ action: 'draft', url: original.url });
  editable.title = '建设实施流程';
  const visio = (await action({ action: 'render', visioDraft: editable, url: original.url })).figure;
  save(replaceFigure(section().content, figureBlocks(section().content)[1], visio));
  assert.equal((await action({ action: 'draft', url: visio.url })).visioDraft.title, editable.title);
  assert.equal((await action({ action: 'draft', url: svg.url })).history.length, 1);
  assert.equal((await action({ action: 'check' })).missing.length, 0);
  assert((await action({ action: 'export', url: svg.url, format: 'svg' })).canceled);
  selected = resolveAssetImagePath(svg.url);
  await assert.rejects(action({ action: 'export', url: svg.url, format: 'svg' }), /工作区/);
  for (const [figure, format] of [[svg, 'svg'], [visio, 'vsdx']]) {
    selected = path.join(root, '图稿.' + format);
    assert((await action({ action: 'export', url: figure.url, format })).saved);
    if (format === 'svg') assert.match(fs.readFileSync(selected, 'utf8'), /<svg\b/);
    else assert.match(new AdmZip(selected).readAsText('visio/pages/page1.xml'), /需求确认/);
  }
  const payload = {
    documentScope: 'bid', documentProfile: 'feasibility-report', project_name: '项目甲',
    outline: [section()], feasibility_options: { project_id: projectId },
  };
  for (const mode of ['basic', 'optimized', 'custom-template']) {
    const { buffer, warnings } = await buildDocxResult({
      ...payload, exportMode: mode, exportFormat: cloneDefaultBidExportTemplate(),
    });
    assert(!warnings.some(line => /无法导出|静态预览/.test(line)), warnings.join('\n'));
    const zip = new AdmZip(buffer);
    const body = zip.readAsText('word/document.xml');
    assert.match(body, /asvg:svgBlip/);
    assert.match(body, /Visio.Drawing.15/);
    assert.doesNotMatch(body, /yibiao-(?:asset|illustration)/);
    assert(zip.getEntries().some(entry => /^word\/media\/.+\.svg$/.test(entry.entryName)));
    assert(zip.getEntries().filter(entry => /^word\/media\/.+\.png$/.test(entry.entryName)).length >= 2);
    const vsdx = new AdmZip(zip.readFile('word/embeddings/VisioDrawing1.vsdx'));
    assert.match(vsdx.readAsText('visio/pages/page1.xml'), /需求确认/);
  }
  const preview = id => createExportService().previewWord({ ...payload, projectId: id });
  const html = await preview(projectId);
  assert.equal(html.match(/src="data:image\/png;base64,/g)?.length, 2, '章节 Word 预览同时显示两种图');
  await assert.rejects(preview(otherId), /不属于/);
  await checkStorage(svg);
  const svgFile = resolveAssetImagePath(svg.url).replace(/\.png$/, '.svg');
  fs.writeFileSync(svgFile, '<svg>其他图稿</svg>', 'utf8');
  selected = path.join(root, '被篡改.svg');
  await assert.rejects(action({ action: 'export', format: 'svg', url: svg.url }), /已变化/);
  const fallback = await buildDocxResult(payload);
  assert(fallback.warnings.some(line => line.includes('静态预览')));
  assert(!new AdmZip(fallback.buffer).getEntries().some(entry => entry.entryName.endsWith('.svg')));
  const generated = await require('../electron/services/bidFigure.cjs').draw({
    app, kind: 'info', title: '工作安排', content: source,
    aiService: { collectJsonResponse: async req => req.logTitle === '配图正文复核' ? reviewed(svgDraft) : svgDraft },
  });
  const generatedContent = source + '\n\n' + figureMarkdown(generated);
  store.saveGeneratedChapterContent({ projectId, nodeId, content: generatedContent, generatedFigureUrls: [generated.url] });
  store.saveReviewedChapterContent({ projectId, nodeId, content: generatedContent });
  assert.equal((await action({ action: 'draft', url: generated.url })).draft.title, generated.title);
  onRequest = () => save('人工修订优先');
  await assert.rejects(action({ action: 'draw', kind: 'info' }), /正文已变化/);
  assert.equal(section().content, '人工修订优先');
  onRequest = () => store.deleteProject({ projectId });
  await assert.rejects(action({ action: 'draw', kind: 'info' }), /不存在或已删除/);
  assert(!fs.existsSync(path.join(data, 'feasibility-report-projects', projectId)));
  assert.equal(section(otherId).content, source);
  console.log('[feasibility-figures] 已核对图稿生成、编辑、项目隔离、并发保护、源文件与三种 Word 版式。');
}

app.on('window-all-closed', () => {});
app.whenReady().then(verify).then(() => app.exit(0), (error) => {
  console.error(error?.stack || error);
  app.exit(1);
});
