// 由同版本 Electron 运行，参数为待验收的 Resources 目录、独立的测试工作区与阶段。
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const [resources, root, phase] = process.argv.slice(2);
assert(resources && root && ['write', 'reopen'].includes(phase));
const bundle = path.resolve(resources, 'app.asar');
const read = (file) => require(path.join(bundle, file));
const work = path.resolve(root, '标书验收');
fs.mkdirSync(work, { recursive: true });
app.setPath('userData', work);
const log = (message) => fs.appendFileSync(path.join(work, 'package.log'), message + '\n', 'utf8');
app
  .whenReady()
  .then(async () => {
    // 使用安装包的独立 Mermaid 资源，禁止回退至开发目录。
    Object.defineProperty(app, 'isPackaged', { value: true });
    Object.defineProperty(process, 'resourcesPath', { value: path.resolve(resources) });
    read('electron/ipc/index.cjs');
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
    if (phase === 'write') {
      const data = {
        title: '项目交付',
        items: ['设计', '实施', '验收'].map((label) => ({ label, detail: '核对交付资料' })),
      };
      const outline = [];
      const content = '核对交付资料';
      for (const kind of ['info', 'diagram', 'iso', 'flow', 'network']) {
        const figure = await figures.draw({
          app,
          aiService: { collectJsonResponse: async () => data },
          title: '方案',
          content,
          kind,
        });
        outline.push({ id: String(outline.length + 1), title: kind, content: figures.append(content, figure) });
      }
      outline.push({ id: '6', title: '历史流程图', content: '```mermaid\nflowchart TD\n A[检查] --> B[验收]\n```' });
      store.updateTechnicalPlan({ outlineData: { project_name: '中文路径验收', outline } });
    } else {
      const { outline } = store.loadTechnicalPlan().outlineData;
      assert.equal(outline.length, 6);
      const check = await figures.figureAction({ store }, { action: 'check' });
      assert.deepEqual(check.issues, []);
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
