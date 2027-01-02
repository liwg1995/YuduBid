const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const iconv = require('iconv-lite');
const ts = require('typescript');
const vm = require('node:vm');
const { createThesisTutorService } = require('../electron/services/thesisTutorService.cjs');
const { lookupDoi, normalizeDoi } = require('../electron/services/thesisTutorDoiLookup.cjs');
const { parseBibtex, parseBibliographyFile, selectNewEntries } = require('../electron/services/thesisTutorBibliography.cjs');
const { getThesisTutorDir } = require('../electron/utils/paths.cjs');

function createMockApp(userDataDir) {
  return {
    getPath() {
      return userDataDir;
    },
  };
}

function createDialogService() {
  let nextOpenPath = '';
  let nextSavePath = '';
  return {
    selectOpenPath(filePath) {
      nextOpenPath = filePath;
    },
    selectSavePath(filePath) {
      nextSavePath = filePath;
    },
    async showOpenDialog() {
      const filePath = nextOpenPath;
      nextOpenPath = '';
      return filePath
        ? { canceled: false, filePaths: [filePath] }
        : { canceled: true, filePaths: [] };
    },
    async showSaveDialog() {
      const filePath = nextSavePath;
      nextSavePath = '';
      return filePath
        ? { canceled: false, filePath }
        : { canceled: true, filePath: '' };
    },
  };
}

async function main() {
  const auditSource = fs.readFileSync(path.join(__dirname, '../src/features/thesis-tutor/model/thesisTutorEvidenceAudit.ts'), 'utf-8');
  const auditExports = {};
  vm.runInNewContext(ts.transpileModule(auditSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: auditExports });
  const audit = auditExports.auditThesisEvidence(
    '结论一[证据:ref-ok]，结论二[证据:ref-pending]，结论三[证据:ref-missing]。\n```text\n[证据:ref-code]\n```',
    [
      { id: 'ref-ok', title: '已核验原文', verificationStatus: 'verified', evidenceLocator: '第 3 页' },
      { id: 'ref-pending', title: '待核验题录', verificationStatus: 'unverified', evidenceLocator: '' },
    ],
  );
  assert.equal(audit.markerCount, 3);
  assert.equal(audit.referencedCount, 3);
  assert.deepEqual(Array.from(audit.items, (item) => item.issue), ['unverified', 'missing']);
  assert.equal(auditExports.auditThesisEvidence('普通正文没有标记', []).markerCount, 0);
  assert.equal(auditExports.auditThesisEvidence('[证据:ref-ok]', [{ id: 'ref-ok', title: '旧条目', verificationStatus: 'verified' }]).items[0].issue, 'no-locator');

  assert.equal(normalizeDoi('https://doi.org/10.1234/example'), '10.1234/example');
  assert.throws(() => normalizeDoi('https://localhost/private'), /有效的 DOI/);
  const doiLookup = await lookupDoi('10.1234/example', async (url) => {
    assert.equal(url, 'https://api.crossref.org/works/10.1234%2Fexample');
    return new Response(JSON.stringify({ message: {
      DOI: '10.1234/example', title: ['A Verified Title'], author: [{ family: 'Wang', given: 'Li' }],
      published: { 'date-parts': [[2024]] }, 'container-title': ['Journal of Examples'],
    } }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  assert.equal(doiLookup.title, 'A Verified Title');
  assert.equal(doiLookup.authors, 'Wang Li');
  await assert.rejects(lookupDoi('10.1234/missing', async () => new Response('', { status: 404 })), /未找到/);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-thesis-tutor-'));
  const userDataDir = path.join(tempRoot, 'userData');
  const exportDir = path.join(tempRoot, 'exports');
  fs.mkdirSync(exportDir, { recursive: true });

  const risPath = path.join(exportDir, '中文题录.ris');
  fs.writeFileSync(risPath, iconv.encode('TY  - JOUR\nTI  - 中文题名\nAU  - 张三\nPY  - 2024\nJO  - 学术期刊\nDO  - 10.5678/chinese\nER  - \n', 'gb18030'));
  assert.equal(parseBibliographyFile(risPath).entries[0].title, '中文题名');
  assert.equal(parseBibliographyFile(risPath).entries[0].source, '学术期刊');
  const bibEntries = parseBibtex('@article{one, title={{Nested} title}, author={Wang and Li}, year={2025}, doi={10.5678/nested}}');
  assert.equal(bibEntries[0].title, 'Nested title');
  assert.equal(bibEntries[0].authors, 'Wang, Li');
  assert.equal(selectNewEntries(bibEntries, [{ title: 'Nested title', year: '2025' }]).duplicates, 1);

  const app = createMockApp(userDataDir);
  const dialogService = createDialogService();
  const aiRequests = [];
  const aiService = {
    async chat(request) {
      aiRequests.push(request);
      return '# 评审结果\n\n- 已根据真实材料生成评审清单。';
    },
  };
  const configStore = {
    load() {
      return {
        api_key: 'fixture-key',
        base_url: 'https://example.invalid/v1',
        model_name: 'fixture-model',
      };
    },
  };
  const service = createThesisTutorService({ app, aiService, configStore, dialogService });

  try {
    let state = service.loadState();
    assert.equal(state.activePanel, 'diagnosis');
    assert.equal(state.profile.citationFormat, 'GB/T 7714');
    assert.deepEqual(state.chapters, []);

    const receivedEvents = [];
    let destroyedListener = null;
    const subscriber = {
      isDestroyed: () => false,
      send: (channel, payload) => receivedEvents.push({ channel, payload }),
      once: (event, listener) => {
        if (event === 'destroyed') destroyedListener = listener;
      },
    };
    service.subscribe(subscriber);
    assert.equal(receivedEvents[0].channel, 'thesis-tutor:event');

    state = service.saveProfile({
      degree: '硕士',
      discipline: '计算机科学与技术',
      title: '智能投标文件风险识别研究',
      outlinePlan: '第一章 绪论\n第二章 文献综述\n第三章 研究设计\n第四章 实证分析\n第五章 结论',
    });
    assert.equal(state.profile.degree, '硕士');
    assert.equal(state.chapters.length, 5);
    assert.equal(state.activeChapterId, state.chapters[0].id);

    const chapterId = state.chapters[0].id;
    state = service.saveChapters({
      activeChapterId: 'missing-chapter',
      chapters: [{
        id: chapterId,
        title: '第一章 绪论',
        status: 'unexpected-status',
        goal: '明确研究背景与问题',
        material: '真实项目材料',
      }],
    });
    assert.equal(state.chapters[0].status, 'not_started');
    assert.equal(state.activeChapterId, chapterId);

    state = service.saveReferences({
      activeReferenceId: 'missing-reference',
      references: [{
        id: 'ref-1',
        type: 'unknown',
        verificationStatus: 'unknown',
        title: '投标文件风险识别研究',
        summary: '用于验证证据链保存。',
        doi: '10.1234/example',
        searchDatabase: '知网',
        searchQuery: '投标文件 AND 风险识别',
        searchedAt: '2026-09-18',
        screeningNote: '题目与研究问题相关',
        evidenceLocator: '第 3 页',
      }],
    });
    assert.equal(state.references[0].type, 'literature');
    assert.equal(state.references[0].verificationStatus, 'unverified');
    assert.equal(state.activeReferenceId, 'ref-1');
    assert.equal(state.references[0].searchDatabase, '知网');
    assert.equal(state.references[0].evidenceLocator, '第 3 页');

    dialogService.selectOpenPath(risPath);
    const bibliographyPreview = await service.previewBibliographyImport({ references: state.references });
    assert.equal(bibliographyPreview.canceled, false);
    assert.equal(bibliographyPreview.candidates.length, 1);
    assert.equal(bibliographyPreview.candidates[0].title, '中文题名');
    const bibliographyImport = service.commitBibliographyImport({
      references: state.references,
      candidates: bibliographyPreview.candidates,
      fileName: bibliographyPreview.fileName,
    });
    assert.equal(bibliographyImport.addedCount, 1);
    assert.equal(bibliographyImport.state.references[1].verificationStatus, 'unverified');
    assert.equal(bibliographyImport.state.references[1].doi, '10.5678/chinese');
    assert.equal(service.commitBibliographyImport({ references: bibliographyImport.state.references, candidates: bibliographyPreview.candidates }).addedCount, 0);
    state = bibliographyImport.state;

    state = service.saveFeedback({
      feedbackItems: [{ id: 'feedback-1', title: '补充研究边界', priority: 'urgent', status: 'open' }],
    });
    assert.equal(state.feedbackItems[0].priority, 'medium');
    assert.equal(state.feedbackItems[0].status, 'todo');

    state = service.saveChecks({
      checkItems: [{ id: 'check-1', title: '核验引用', category: 'unknown', severity: 'urgent', status: 'open' }],
    });
    assert.equal(state.checkItems[0].category, 'format');
    assert.equal(state.checkItems[0].severity, 'medium');
    assert.equal(state.checkItems[0].status, 'unchecked');

    state = service.saveDraft({
      panel: 'writing',
      activeChapterId: chapterId,
      chapters: state.chapters,
      draft: '这是基于真实材料保存的章节草稿。',
      sourceText: '真实项目材料',
      userInput: '完善第一章',
    });
    assert.equal(state.chapters[0].status, 'drafted');
    assert.equal(state.chapters[0].draft, '这是基于真实材料保存的章节草稿。');
    assert.equal(state.panelResults.writing.content, state.chapters[0].draft);

    state = await service.generate({
      panel: 'review',
      profile: state.profile,
      userInput: '检查论文结构和证据边界',
      sourceText: state.sourceText,
      chapters: state.chapters,
      activeChapterId: chapterId,
      references: state.references,
      activeReferenceId: state.activeReferenceId,
      feedbackItems: state.feedbackItems,
      activeFeedbackId: state.activeFeedbackId,
      checkItems: state.checkItems,
      activeCheckId: state.activeCheckId,
    });
    assert.equal(state.task.status, 'success');
    assert.equal(state.task.progress, 100);
    assert.match(state.latestResult, /评审结果/);
    assert.equal(state.history[0].panel, 'review');
    assert.match(aiRequests[0].messages[1].content, /智能投标文件风险识别研究/);
    assert.match(aiRequests[0].messages[1].content, /真实项目材料/);
    assert.match(aiRequests[0].messages[1].content, /待核验/);
    assert.match(aiRequests[0].messages[1].content, /投标文件 AND 风险识别/);
    assert.match(aiRequests[0].messages[1].content, /第 3 页/);

    const backupPath = path.join(exportDir, 'workspace.json');
    dialogService.selectSavePath(backupPath);
    const backupResult = await service.exportWorkspace();
    assert.equal(backupResult.success, true);
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf-8'));
    assert.equal(backup.schema, 'yibiao-thesis-tutor-workspace');
    assert.equal(backup.state.profile.title, '智能投标文件风险识别研究');

    const packagePath = path.join(exportDir, 'project.zip');
    dialogService.selectSavePath(packagePath);
    const packageResult = await service.exportProjectPackage();
    assert.equal(packageResult.success, true);
    const zip = new AdmZip(packagePath);
    const entryNames = zip.getEntries().map((entry) => entry.entryName);
    assert.ok(entryNames.includes('README.md'));
    assert.ok(entryNames.includes('workspace.json'));
    assert.ok(entryNames.includes('02-章节草稿.md'));
    assert.match(zip.readAsText('README.md'), /智能投标文件风险识别研究/);

    state = service.clear().state;
    assert.equal(state.profile.title, '');
    assert.deepEqual(state.references, []);

    dialogService.selectOpenPath(backupPath);
    let importResult = await service.importWorkspace();
    assert.equal(importResult.success, true);
    assert.equal(importResult.state.profile.title, '智能投标文件风险识别研究');
    assert.equal(importResult.state.task, undefined);

    service.clear();
    dialogService.selectOpenPath(packagePath);
    importResult = await service.importWorkspace();
    assert.equal(importResult.success, true);
    assert.equal(importResult.state.chapters[0].draft, '这是基于真实材料保存的章节草稿。');

    const invalidBackupPath = path.join(exportDir, 'invalid.json');
    fs.writeFileSync(invalidBackupPath, '{invalid json', 'utf-8');
    dialogService.selectOpenPath(invalidBackupPath);
    importResult = await service.importWorkspace();
    assert.equal(importResult.success, false);
    assert.match(importResult.message, /有效 JSON/);

    const eventCountBeforeDestroy = receivedEvents.length;
    destroyedListener();
    service.saveProfile({ title: '订阅释放验证' });
    assert.equal(receivedEvents.length, eventCountBeforeDestroy);

    const statePath = path.join(getThesisTutorDir(app), 'state.json');
    // 自动保存只更新这次编辑的字段，不重放整份工作区，也不允许旧回执覆盖其他章节。
    const calls = [];
    const origin = { isDestroyed: () => false, once() {}, send: (...args) => calls.push(args) };
    service.subscribe(origin, false);
    const input = '待补问题'.repeat(450);
    const materials = '第一份材料';
    service.saveDraft({ panel: 'drafting', draft: '独立的整篇初稿', sourceText: materials, importedSourceFileName: '材料.md' });
    const count = calls.length;
    const receipt = service.saveEdits([{ panel: 'drafting', input }, { panel: 'topic', input: '仅有要求' }], origin);
    assert.deepEqual(Object.keys(receipt), ['updated_at']);
    assert.equal(calls.length, count);
    let edits = service.loadState();
    assert.equal(edits.panelResults.drafting.input, input);
    assert.equal(edits.panelResults.topic.input, '仅有要求');
    assert.equal(edits.panelResults.drafting.content, '独立的整篇初稿');
    assert.equal(edits.chapters[0].draft, '这是基于真实材料保存的章节草稿。');
    assert.throws(() => service.saveEdits([{ panel: 'topic', input: '不应落盘' },
      { panel: 'writing', chapterId: '其他章节', draft: '错章' }]), /章节已切换/);
    assert.equal(service.loadState().panelResults.topic.input, '仅有要求');
    assert.throws(() => service.saveEdits([{ panel: 'topic', input: '题'.repeat(8001) }]), /8,000/);
    service.saveEdits([{ panel: 'writing', chapterId, input: '原始要求', draft: '原章内容' }]);
    service.saveChapters({ chapters: [...service.loadState().chapters, { id: 'new', title: '第二章', draft: '第二章原稿' }], activeChapterId: 'new' });
    service.saveEdits([{ panel: 'writing', chapterId: 'new', input: '只改第二章要求' }]);
    edits = service.saveDraft({ panel: 'writing', activeChapterId: chapterId, userInput: '恢复要求', draft: '恢复内容', snapshot: true });
    assert.equal(edits.history[0].chapterId, chapterId);
    assert.equal(edits.history[0].content, '原章内容');
    assert.equal(edits.history[0].input, '原始要求');
    assert.equal(edits.chapters[1].draft, '第二章原稿');
    assert.equal(edits.chapters[1].input, '只改第二章要求');
    const materialPath = path.join(tempRoot, '中文材料.md');
    fs.writeFileSync(materialPath, '# 第二份材料', 'utf-8');
    dialogService.selectOpenPath(materialPath);
    const preview = await service.importSource(true);
    assert.equal(preview.markdown, '# 第二份材料');
    assert.equal(service.loadState().sourceText, materials);
    service.saveDraft({ sourceText: '' });
    assert.equal(service.loadState().importedSourceFileName, '');
    assert.equal(service.loadState().sourceText, '');
    service.saveProfileLock({ locked: true });
    assert.throws(() => service.saveProfile({ title: '不能覆盖' }), /锁定/);
    service.saveProfileLock({ locked: false });
    service.unsubscribe(origin);

    let reply;
    const waiting = createThesisTutorService({ app, configStore, dialogService,
      aiService: { chat: () => new Promise(resolve => { reply = resolve; }) } });
    const generating = waiting.generate({ panel: 'drafting', profile: edits.profile, userInput: '重新生成' });
    assert.throws(() => waiting.saveEdits([{ panel: 'drafting', draft: '不应落盘' }]), /等待/);
    assert.throws(() => waiting.saveHistory({ history: [] }), /等待/);
    await assert.rejects(waiting.importWorkspace(), /等待/);
    reply('   ');
    await assert.rejects(generating, /未返回有效内容/);
    assert.equal(waiting.loadState().panelResults.drafting.content, '独立的整篇初稿');
    assert.equal(waiting.loadState().task.status, 'error');

    fs.writeFileSync(statePath, JSON.stringify({ activePanel: 'topic', draft: '旧版论文' }), 'utf-8');
    service.saveEdits([{ panel: 'methodology', input: '新增要求' }]);
    assert.equal(service.loadState().panelResults.topic.content, '旧版论文');
    service.saveEdits([{ panel: 'writing', input: '沿用独立要求', draft: '先写后分章' }]);
    const firstPlan = service.saveProfile({ outlinePlan: '第一章 绪论\n第二章 研究方法' });
    assert.equal(firstPlan.chapters[0].draft, '先写后分章');
    assert.equal(firstPlan.chapters[0].input, '沿用独立要求');
    assert.equal(firstPlan.chapters[1].draft, '');
    fs.writeFileSync(statePath, '{不可解析', 'utf-8');
    assert.throws(() => service.saveEdits([{ panel: 'diagnosis', input: '测试' }]), /保留原文件/);
    assert.equal(fs.readFileSync(statePath, 'utf-8'), '{不可解析');
    fs.writeFileSync(statePath, JSON.stringify({
      ...edits,
      task: {
        id: 'stale-thesis-task',
        type: 'review',
        status: 'running',
        progress: 42,
        message: '仍在生成',
      },
    }, null, 2), 'utf-8');
    const restartedService = createThesisTutorService({ app, aiService, configStore, dialogService });
    state = restartedService.loadState();
    assert.equal(state.task.status, 'error');
    assert.equal(state.task.progress, 100);
    assert.equal(state.task.message, '上次任务未完成，请重新执行。');

    const missingConfigService = createThesisTutorService({
      app,
      aiService,
      configStore: { load: () => ({}) },
      dialogService,
    });
    await assert.rejects(
      missingConfigService.generate({ panel: 'diagnosis' }),
      /API Key、Base URL、模型名称/,
    );

    console.log('[thesis-tutor-verify] passed');
    console.log(JSON.stringify({
      chapters: backup.state.chapters.length,
      references: backup.state.references.length,
      feedbackItems: backup.state.feedbackItems.length,
      checkItems: backup.state.checkItems.length,
      history: backup.state.history.length,
      projectPackageEntries: entryNames.length,
      subscriberEvents: receivedEvents.length,
      interruptedTaskRecovered: state.task.status === 'error',
    }, null, 2));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
