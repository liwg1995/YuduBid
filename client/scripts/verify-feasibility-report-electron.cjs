const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { createFeasibilityReportStoreRouter } = require('../electron/services/feasibilityReportStoreRouter.cjs');
const { createFeasibilityReportStore } = require('../electron/services/feasibilityReportStore.cjs');
const { createFeasibilityReportTaskService } = require('../electron/services/feasibilityReportTaskService.cjs');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const AdmZip = require('adm-zip');

function createTestApp(userDataPath) {
  return Object.assign(new EventEmitter(), {
    getPath(name) {
      if (name === 'userData') return userDataPath;
      return app.getPath(name);
    },
  });
}

async function checkOutlineReplacement(store, projectId) {
  store.saveOutline({ projectId, outlineData: { outline: [{ id: 'old', title: '旧目录' }] } });
  store.saveKeyParameters({ projectId, markdown: '原参数' });
  store.saveChapterContent({ projectId, nodeId: 'old', content: '人工修订正文' });
  const original = store.loadState({ projectId });
  function assertOriginal() {
    const state = store.loadState({ projectId });
    for (const field of ['outlineData', 'keyParametersMarkdown', 'contentSections', 'targetWords', 'referenceDocumentIds']) {
      assert.deepEqual(state[field], original[field], field);
    }
  }
  const payload = { projectId, targetWords: 46000, referenceDocumentIds: ['doc', 'doc'] };
  for (const fail of [true, false]) {
    const service = createFeasibilityReportTaskService({
      feasibilityReportStore: store,
      knowledgeBaseService: { getOutlineReferences: () => ({ items: [{ id: 'doc::1' }] }) },
      aiService: { async collectJsonResponse(request) {
        assert.match(request.messages[1].content, /46000/);
        if (fail) throw new Error('模拟模型中断');
        return request.normalizer({ outline: [
          { id: 'fr-node-1', title: '第一章' }, { title: '第二章', knowledge_item_ids: ['doc::1'] },
        ] });
      } },
    });
    service.startOutline(payload);
    assertOriginal();
    const limit = Date.now() + 5000;
    let state;
    do {
      await new Promise(resolve => setTimeout(resolve, 20));
      state = store.loadState({ projectId });
    } while (state.outlineTask.status === 'running' && Date.now() < limit);
    if (fail) {
      assert.equal(state.outlineTask.status, 'error');
      assert.match(state.outlineTask.error, /模拟模型中断/);
      assertOriginal();
    } else {
      assert.equal(state.outlineTask.status, 'success', state.outlineTask.error);
      assert.deepEqual(state.outlineData.outline.map(node => node.id), ['fr-node-1', 'fr-node-2']);
      assert.deepEqual(state.outlineData.outline[1].knowledge_item_ids, ['doc::1']);
      assert.equal(state.targetWords, 46000);
      assert.deepEqual(state.referenceDocumentIds, ['doc']);
      assert.equal(state.keyParametersMarkdown, '');
      assert.deepEqual(state.contentSections, {});
      assert.throws(() => store.saveOutline({ projectId, outlineData: { outline: [{ id: 'a' }, { id: 'a' }] } }), /重复/);
      assert.deepEqual(store.loadState({ projectId }).outlineData, state.outlineData);
    }
  }
  console.log('[feasibility-report] 生成中断保留原稿，编号补齐、参考条目、配置及下游清理验证通过');
}

async function run() {
  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-feasibility-report-'));
  const testApp = createTestApp(testRoot);
  const sourceApp = createTestApp(path.join(testRoot, 'source-store'));
  // 先触发真实的数据库退出清理，再模拟重启，避免 Windows 上旧连接锁住项目文件。
  function restart() {
    testApp.emit('before-quit');
    return createFeasibilityReportStoreRouter({ app: testApp });
  }
  try {
    const firstRouter = createFeasibilityReportStoreRouter({ app: testApp });
    const created = firstRouter.createProject({ projectName: '持久化验证项目' });
    const projectId = created.project.id;

    assert.equal(created.projects.activeProjectId, projectId);
    assert.equal(created.projects.projects.length, 1);
    assert.equal(created.project.name, '持久化验证项目');

    firstRouter.updateStep({ projectId, step: 'analysis' });
    firstRouter.saveProjectInfo({
      projectId,
      projectInfo: {
        projectName: '持久化验证项目',
        projectType: 'government',
        industry: '基础设施',
        constructionUnit: '测试建设单位',
        location: '中文路径测试区',
        constructionContent: '验证多项目可研数据持久化',
        constructionPeriodYears: '2',
        operationPeriodYears: '10',
        totalInvestment: '12000',
        fundingSource: '财政资金',
      },
      clearDownstream: false,
    });
    firstRouter.saveAnalysis({ projectId, markdown: '# 项目分析\n\n中文内容可正常保存。' });
    firstRouter.saveContentGenerationOptions({ projectId, contentGenerationOptions: { useAiImages: true, maxAiImages: 4, useMermaidImages: false, useTechnicalDiagrams: true } });

    const secondRouter = restart();
    const restored = secondRouter.loadState({ projectId });
    assert.equal(restored.step, 'analysis');
    assert.equal(restored.projectInfo.location, '中文路径测试区');
    assert.match(restored.analysisMarkdown, /中文内容可正常保存/);
    const retitled = secondRouter.saveProjectInfo({
      projectId, projectInfo: { ...restored.projectInfo, projectName: '资料中修订项目名' },
    });
    console.log('[可研更名核对]', { matched: retitled.projectName === retitled.projectInfo.projectName,
      analysisPreserved: retitled.analysisMarkdown === restored.analysisMarkdown });
    assert.equal(secondRouter.listProjects().projects[0].name, retitled.projectInfo.projectName);
    assert.equal(retitled.analysisMarkdown, restored.analysisMarkdown, '仅修订名称时保留分析成果');
    assert.deepEqual(restored.contentGenerationOptions, { useAiImages: true, maxAiImages: 4, useMermaidImages: false, useTechnicalDiagrams: true, useSvgImages: false, useVisioImages: false, autoReview: false });
    secondRouter.saveContentGenerationOptions({ projectId, contentGenerationOptions: { ...restored.contentGenerationOptions, useSvgImages: true, useVisioImages: true, autoReview: true } });
    const reviewRouter = restart();
    const reviewOptions = reviewRouter.loadState({ projectId }).contentGenerationOptions;
    assert.equal(reviewOptions.autoReview, true, '自动审校配置应在重新读取工作区后保留');
    assert.equal(reviewOptions.useSvgImages, true);
    assert.equal(reviewOptions.useVisioImages, true);

    await checkOutlineReplacement(reviewRouter, projectId);
    const renamed = reviewRouter.renameProject({ projectId, name: '重命名后的项目' });
    assert.equal(renamed.projects[0].name, '重命名后的项目');

    const projectPath = path.join(testRoot, 'feasibility-report-projects', projectId);
    assert.equal(fs.existsSync(path.join(projectPath, 'workspace', 'yibiao.sqlite')), true);
    const registryPath = path.join(testRoot, 'workspace', 'feasibility-report', 'projects.json');
    fs.writeFileSync(registryPath, '{broken json', 'utf-8');
    const recoveredRouter = restart();
    const recoveredProjects = recoveredRouter.listProjects();
    assert.equal(recoveredProjects.projects.length, 1);
    assert.equal(recoveredProjects.projects[0].name, '重命名后的项目');
    assert.equal(recoveredRouter.loadState({ projectId }).projectInfo.location, '中文路径测试区');
    assert.equal(fs.readdirSync(path.dirname(registryPath)).some((name) => name.startsWith('projects.json.corrupt-')), true);
    const deleted = recoveredRouter.deleteProject({ projectId });
    assert.equal(deleted.projects.length, 0);
    assert.equal(fs.existsSync(projectPath), false);

    const sourceDatabase = createSqliteDatabase(sourceApp);
    const sourceStore = createFeasibilityReportStore({ app: sourceApp, db: sourceDatabase.db });
    const imported = sourceStore.importSources([
      { id: 'source-1', fileName: '项目建议书.md', markdown: '# 项目建议书\n\n建设规模为 120 亩。', parserLabel: '本地解析' },
      { id: 'source-2', fileName: '立项批复.md', markdown: '# 立项批复\n\n同意开展前期工作。', parserLabel: '本地解析' },
    ]);
    assert.equal(imported.sourceFiles.length, 2);
    assert.match(sourceStore.readSourceMarkdown('source-1'), /建设规模为 120 亩/);
    assert.match(sourceStore.readCombinedSourceMarkdown(), /资料：项目建议书.md/);
    sourceStore.saveOutline({ outline: [{ id: 'chapter-1', title: '总论', description: '', children: [{ id: 'section-1', title: '项目概况', description: '' }] }] });
    sourceStore.saveGeneratedChapterContent({ nodeId: 'section-1', content: 'AI 生成正文。' });
    assert.equal(sourceStore.loadFeasibilityReport().contentSections['section-1'].status, 'success');
    assert.match(sourceStore.loadFeasibilityReport().outlineData.outline[0].children[0].content, /AI 生成正文/);
    sourceStore.saveChapterContent({ nodeId: 'section-1', content: '人工修订正文。' });
    assert.match(sourceStore.loadFeasibilityReport().outlineData.outline[0].children[0].content, /人工修订正文/);
    sourceStore.saveReviewedChapterContent({ nodeId: 'section-1', content: '自然化审校正文。' });
    assert.match(sourceStore.loadFeasibilityReport().outlineData.outline[0].children[0].content, /自然化审校正文/);
    sourceStore.saveContentSection({ nodeId: 'section-1', status: 'error', error: '验证失败状态' });
    assert.equal(sourceStore.loadFeasibilityReport().contentSections['section-1'].error, '验证失败状态');
    sourceStore.saveContentSection({ nodeId: 'section-1', status: 'running' });
    sourceStore.recoverInterruptedContentSections();
    assert.match(sourceStore.loadFeasibilityReport().contentSections['section-1'].error, /上次生成未完成/);
    const constructionContent = '建设内容与规模说明。'.repeat(100);
    const exportResult = await buildDocxResult({
      documentProfile: 'feasibility-report',
      document_title: '可行性研究报告',
      project_name: '中文导出验证项目',
      construction_unit: '测试建设单位',
      outline: sourceStore.loadFeasibilityReport().outlineData.outline,
      feasibility_options: { includeAppendixTables: true, project_info: { constructionContent } },
    });
    const documentXml = new AdmZip(exportResult.buffer).readAsText('word/document.xml');
    assert.match(documentXml, /可行性研究报告/);
    assert.match(documentXml, /自然化审校正文/);
    const appendix = (documentXml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || []).find(table => table.includes('项目要素'));
    assert.ok(appendix?.includes(constructionContent), '附表应保留完整的建设内容');
    const appendixRows = appendix.match(/<w:tr\b[\s\S]*?<\/w:tr>/g);
    assert.match(appendixRows[0], /<w:tblHeader\/>/, '附表跨页时应重复表头');
    for (const row of appendixRows) {
      if (row.includes(constructionContent)) assert.doesNotMatch(row, /<w:cantSplit\b/, '超长行可跨页');
      else assert.match(row, /<w:cantSplit\/>/, '附表普通行应整行换页');
    }
    sourceStore.saveAnalysis('# 已有资料分析');
    const assetDir = path.join(sourceApp.getPath('userData'), 'workspace', 'imported-images', 'feasibility-report-source-source-1');
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, 'image.txt'), 'test', 'utf-8');
    const afterRemove = sourceStore.removeSource('source-1');
    assert.equal(afterRemove.sourceFiles.length, 1);
    assert.equal(afterRemove.analysisMarkdown, '');
    assert.equal(fs.existsSync(assetDir), false);
    console.log('[feasibility-report] project CRUD, source persistence, content persistence, downstream invalidation, asset cleanup and restart recovery verified.');
  } finally {
    sourceApp.emit('before-quit');
    testApp.emit('before-quit');
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}

app.whenReady().then(run).then(() => app.exit(0), (error) => {
  console.error(error?.stack || error?.message || String(error));
  app.exit(1);
});
