const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { createCanvas } = require('@napi-rs/canvas');
const { createSoftwareCopyrightService } = require('../electron/services/softwareCopyrightService.cjs');
const { analyzeProject, createCodeGenerationService } = require('../electron/services/codeGenerationService.cjs');
const { cleanSource } = require('../electron/services/softwareCopyrightCodePipeline.cjs');
const { getSoftwareCopyrightDir } = require('../electron/utils/paths.cjs');

const { createMockAiService, createVerifyFields } = require('./software-copyright-fixture.cjs');

const DEFAULT_TIMEOUT_MS = 90_000;

function createTempApp() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-sc-verify-'));
  return {
    userData,
    app: {
      getPath(name) {
        if (name !== 'userData') {
          throw new Error(`Unsupported app path requested: ${name}`);
        }
        return userData;
      },
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTask(service, type, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = service.loadState();
    if (state.task?.type === type && state.task.status !== 'running') {
      return state;
    }
    await sleep(200);
  }
  throw new Error(`等待任务超时：${type}`);
}

function writeInitialState(app, projectDir, fields) {
  const rootDir = getSoftwareCopyrightDir(app);
  fs.mkdirSync(rootDir, { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'state.json'), JSON.stringify({
    step: 'setup',
    project: { path: projectDir, name: path.basename(projectDir) },
    fields,
    options: {
      sourceMode: 'project',
      screenshotMode: 'skip',
      useAiImages: false,
      exportItems: {
        application: true,
        manual: true,
        code: true,
        report: true,
      },
      codeExcludedPaths: [],
      codeIncludedPaths: [],
    },
    drafts: {},
    draftConfirmed: false,
    outputDir: '',
    outputs: [],
  }, null, 2), 'utf-8');
}

function attachManualScreenshots(app) {
  const rootDir = getSoftwareCopyrightDir(app);
  const statePath = path.join(rootDir, 'state.json');
  const screenshotDir = path.join(rootDir, 'manual-screenshots');
  fs.mkdirSync(screenshotDir, { recursive: true });
  const state = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
  const screenshots = Array.from({ length: 3 }, (_, index) => {
    const canvas = createCanvas(960, 540);
    const context = canvas.getContext('2d');
    context.fillStyle = index % 2 ? '#edf4ff' : '#f8fafc';
    context.fillRect(0, 0, 960, 540);
    context.fillStyle = '#1d4ed8';
    context.font = 'bold 42px sans-serif';
    context.fillText(`Software Copyright Screen ${index + 1}`, 80, 170);
    context.fillStyle = '#334155';
    context.font = '26px sans-serif';
    context.fillText('Local screenshot export verification', 80, 230);
    const id = `verify-screen-${index + 1}`;
    const filePath = path.join(screenshotDir, `${id}.png`);
    fs.writeFileSync(filePath, canvas.toBuffer('image/png'));
    return {
      id,
      name: `${id}.png`,
      path: filePath,
      assetUrl: `yibiao-asset://software-copyright-screenshots/${id}.png`,
      caption: `验证界面 ${index + 1}`,
      width: 960,
      height: 540,
      createdAt: new Date().toISOString(),
    };
  });
  state.manualScreenshots = screenshots;
  state.options = { ...(state.options || {}), screenshotMode: 'manual', useAiImages: false };
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf-8');
  return screenshots;
}

function assertOutputFiles(outputs) {
  if (!Array.isArray(outputs) || outputs.length < 4) {
    throw new Error(`正式资料数量异常：${outputs?.length || 0}`);
  }
  for (const output of outputs) {
    const stat = fs.statSync(output.path);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error(`正式资料为空或不可读：${output.path}`);
    }
  }
}

function inspectOutputs(state) {
  const manifestPath = path.join(state.draftDir, '代码提取清单.json');
  const applicationPath = path.join(state.outputDir, '申请表信息.txt');
  const reportPath = path.join(state.outputDir, '生成报告.md');
  const readmePath = path.join(state.outputDir, '导出说明.txt');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const application = fs.readFileSync(applicationPath, 'utf-8');
  const report = fs.readFileSync(reportPath, 'utf-8');
  const readme = fs.readFileSync(readmePath, 'utf-8');
  if (manifest.lines_per_page !== 50) {
    throw new Error(`代码材料每页行数错误：${manifest.lines_per_page}`);
  }
  if (!Array.isArray(manifest.pages) || !manifest.pages.length) {
    throw new Error('代码材料缺少权威分页数据。');
  }
  if (manifest.pages.slice(0, -1).some((page) => page.lines.length !== 50)) {
    throw new Error('代码材料存在非末页不足 50 行。');
  }
  if ((manifest.audit || []).some((item) => item.status === 'fail')) {
    throw new Error(`代码材料审查未通过：${manifest.audit.filter((item) => item.status === 'fail').map((item) => item.name).join('、')}`);
  }
  if (!state.outputs.some((output) => output.name.endsWith('.txt') && output.name.includes('-代码('))) {
    throw new Error('正式资料缺少代码 TXT 备查文件。');
  }
  const manualOutput = state.outputs.find((output) => output.name.endsWith('_操作手册.docx'));
  if (!manualOutput) throw new Error('正式资料缺少操作手册 DOCX。');
  const manualZip = new AdmZip(manualOutput.path);
  const manualMedia = manualZip.getEntries().filter((entry) => /^word\/media\//u.test(entry.entryName));
  const manualDocumentXml = manualZip.readAsText('word/document.xml');
  if (manualMedia.length < 2) {
    throw new Error(`操作手册未嵌入全部附录图片：${manualMedia.length}`);
  }
  if (manualDocumentXml.includes('截图预留')) {
    throw new Error('已关联图片未替换操作手册中的截图预留位。');
  }
  for (const output of state.outputs.filter((item) => item.name.endsWith('.docx') && item.name.includes('-代码('))) {
    const zip = new AdmZip(output.path);
    const documentXml = zip.readAsText('word/document.xml');
    const headerEntry = zip.getEntries().find((entry) => /^word\/header\d+\.xml$/u.test(entry.entryName));
    const headerXml = headerEntry ? zip.readAsText(headerEntry) : '';
    const paragraphCount = (documentXml.match(/<w:p(?:\s|>)/g) || []).length;
    const pageBreakCount = (documentXml.match(/<w:pageBreakBefore\/>/g) || []).length;
    const expectedPages = output.name.includes('前30页') || output.name.includes('后30页') ? 30 : manifest.pages.length;
    if (paragraphCount !== expectedPages * 50 && !(expectedPages === manifest.pages.length && paragraphCount === manifest.material_line_count)) {
      throw new Error(`代码 DOCX 段落数量异常：${output.name}，${paragraphCount}`);
    }
    if (pageBreakCount !== expectedPages - 1) {
      throw new Error(`代码 DOCX 显式分页数量异常：${output.name}，${pageBreakCount}`);
    }
    if (!headerXml.includes('源程序') || !headerXml.includes('PAGE')) {
      throw new Error(`代码 DOCX 页眉或页码域缺失：${output.name}`);
    }
  }
  if (!application.includes('\n支持用户复核文档内容。\n➤软件的技术特点')) throw Error('申请表导出丢失续行');
  if (application.includes('待用户确认')) {
    throw new Error('申请表信息仍包含“待用户确认”。');
  }
  if (!readme.includes('导出材料格式需根据当地受理要求人为微调，请勿直接使用')) {
    throw new Error('导出说明缺少人工微调提醒。');
  }
  return {
    draftCount: Object.keys(state.drafts || {}).length,
    outputCount: state.outputs.length,
    totalPages: manifest.total_pages,
    materialLineCount: manifest.material_line_count,
    manifestFileCount: Array.isArray(manifest.files) ? manifest.files.length : 0,
    reportExcerpt: report.split(/\r?\n/).slice(0, 8),
    readmeExcerpt: readme.split(/\r?\n/).slice(0, 8),
  };
}

async function verifyCaseRecovery() {
  const { app, userData } = createTempApp();
  const make = () => createSoftwareCopyrightService({ app, aiService: createMockAiService(createVerifyFields(), app), configStore: {} });
  try {
    const original = make();
    const first = await original.createCase({ name: '甲项目', softwareName: '原始软件名称' });
    const root = getSoftwareCopyrightDir(app);
    const casesRoot = root + '-cases';
    const indexPath = path.join(casesRoot, 'index.json');
    const active = first.cases.activeCaseId;
    if (first.cases.cases.length !== 1 || first.cases.firstUse) throw Error('首个项目出现多余的空白档案。');
    // 分别模拟旧项目已移出，以及新目录就位但索引尚未提交时中断。
    for (const installed of [false, true]) {
      const pendingSwitch = require('node:crypto').randomUUID();
      const incoming = path.join(casesRoot, pendingSwitch + '.incoming');
      fs.mkdirSync(incoming);
      fs.writeFileSync(indexPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(indexPath, 'utf8')), pendingSwitch }), 'utf8');
      fs.renameSync(root, path.join(casesRoot, active));
      if (installed) fs.renameSync(incoming, root);
      const restored = make();
      if (restored.loadState().fields.softwareName !== '原始软件名称' || restored.listCases().activeCaseId !== active) {
        throw Error('项目切换中断后未回到原工作区。');
      }
    }
    // 等待复制时保存新信息，过期的项目切换不能覆盖新值。
    const service = make();
    const result = service.duplicateCase({ id: active, name: '副本' });
    service.saveFields({ shortName: '最新简称' });
    const error = await result.then(() => '', reason => reason.message);
    if (!error.includes('项目已更新') || service.listCases().activeCaseId !== active || service.loadState().fields.shortName !== '最新简称') {
      throw Error('过期的项目复制结果覆盖了工作区。');
    }
  } finally {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 4 });
  }
}

async function verifyTemplateAndFields() {
  const { app, userData } = createTempApp();
  try {
    const dir = path.join(userData, '独立示例');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'index.ts'), 'export const message = "hello";', 'utf-8');
    const fields = { ...createVerifyFields(), mainFunctions: '第一项\n第二项' };
    writeInitialState(app, dir, fields);
    let calls = 0;
    const offline = async () => { calls++; throw Error('模型离线'); };
    const service = createSoftwareCopyrightService({ app, configStore: {}, aiService: { ...createMockAiService(fields, app), requestJson: offline, chat: offline } });
    for (const useLocalTemplate of [false, true]) {
      const before = calls;
      service.startGeneration({ useLocalTemplate });
      const state = await waitForTask(service, 'software-copyright-draft-generation');
      if (state.task.status !== 'success' || !state.task.notice?.includes('本地模板')
        || !service.readDraft('manualCheck').content.includes('本地模板')
        || (useLocalTemplate ? before !== calls : !calls)) throw Error('模板提示或显式离线生成异常');
    }
    service.saveFields({ mainFunctions: '第一项\n更新后的第二项' });
    const saved = service.readDraft('application').content;
    if (!saved.includes('➤软件的主要功能：第一项\n更新后的第二项\n➤软件的技术特点')) throw Error('多行登记信息同步不完整');
    service.saveDraft({ key: 'application', content: saved.replace('更新后的第二项', '手动修订的第二项') });
    service.saveFields({ mainFunctions: '登记表修订' });
    if (!service.readDraft('application').content.includes('第一项\n手动修订的第二项')) throw Error('手动修订的多行字段被覆盖');
  } finally {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 4 });
  }
}

async function run() {
  await verifyCaseRecovery();
  await verifyTemplateAndFields();
  const cleaned = cleanSource([
    'const endpoint = "https://example.com/api"; // 删除这段注释',
    'const apiKey = "sk-example-secret-value";',
    '',
    'function ready() { return true; }',
  ].join('\n'), '.ts', {});
  if (!cleaned.lines.some((line) => line.includes('https://example.com/api'))) throw new Error('清洗器误删了字符串中的注释符号。');
  if (cleaned.lines.some((line) => line.includes('删除这段注释'))) throw new Error('清洗器未删除行注释。');
  if (cleaned.lines.some((line) => line.includes('example-secret-value'))) throw new Error('清洗器未脱敏密钥。');
  if (cleaned.maskedEvidence?.[0]?.line !== 2 || cleaned.maskedEvidence[0].detail.includes('example-secret-value')) {
    throw new Error('清洗器未生成安全的敏感信息定位证据。');
  }

  const projectDir = path.resolve(process.env.SOFTWARE_COPYRIGHT_VERIFY_PROJECT || path.join(process.cwd(), 'src'));
  if (!fs.existsSync(projectDir)) {
    throw new Error(`验证项目不存在：${projectDir}`);
  }

  const legacyFixture = createTempApp();
  const legacyRoot = getSoftwareCopyrightDir(legacyFixture.app);
  fs.mkdirSync(legacyRoot, { recursive: true });
  fs.writeFileSync(path.join(legacyRoot, 'state.json'), JSON.stringify({
    step: 'generating',
    project: { path: projectDir, name: path.basename(projectDir) },
    fields: {
      software_name: '旧版软著迁移验证软件',
      copyright_owner: '旧版著作权人',
      development_completed_date: '2026-05-01',
    },
    options: { useAiImages: false },
    drafts: [],
    draftConfirmed: true,
    task: {
      task_id: 'legacy-running-task',
      type: 'software-copyright-draft-generation',
      status: 'running',
      progress: 48,
      logs: ['旧版任务执行中'],
      started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  }, null, 2), 'utf-8');
  const legacyService = createSoftwareCopyrightService({
    app: legacyFixture.app,
    aiService: createMockAiService(createVerifyFields(), legacyFixture.app),
    configStore: {},
    codeGenerationService: null,
  });
  const migratedLegacyState = legacyService.loadState();
  if (migratedLegacyState.schemaVersion !== 4 || migratedLegacyState.migration?.fromVersion !== 0) {
    throw new Error('旧版软著工作区未迁移到当前状态版本。');
  }
  if (migratedLegacyState.fields.softwareName !== '旧版软著迁移验证软件' || migratedLegacyState.fields.copyrightOwner !== '旧版著作权人') {
    throw new Error('旧版蛇形字段未正确迁移。');
  }
  if (migratedLegacyState.draftConfirmed || migratedLegacyState.confirmedSnapshot) {
    throw new Error('缺少确认快照的旧版确认状态未安全失效。');
  }
  if (migratedLegacyState.task?.status !== 'error' || !migratedLegacyState.task.recovery?.actions?.length) {
    throw new Error('异常退出留下的运行中任务未转换为可重试状态。');
  }

  const futureFixture = createTempApp();
  const futureRoot = getSoftwareCopyrightDir(futureFixture.app);
  fs.mkdirSync(futureRoot, { recursive: true });
  fs.writeFileSync(path.join(futureRoot, 'state.json'), JSON.stringify({ schemaVersion: 999, fields: {}, options: {} }), 'utf-8');
  const futureService = createSoftwareCopyrightService({
    app: futureFixture.app,
    aiService: createMockAiService(createVerifyFields(), futureFixture.app),
    configStore: {},
    codeGenerationService: null,
  });
  let futureVersionBlocked = false;
  try {
    futureService.loadState();
  } catch (error) {
    futureVersionBlocked = String(error?.message || error).includes('高于当前客户端支持版本');
  }
  if (!futureVersionBlocked) throw new Error('高版本软著工作区未被安全拦截。');

  const deletionFixture = createTempApp();
  writeInitialState(deletionFixture.app, projectDir, createVerifyFields());
  const deletionService = createSoftwareCopyrightService({
    app: deletionFixture.app,
    aiService: createMockAiService(createVerifyFields(), deletionFixture.app),
    configStore: {},
    codeGenerationService: null,
  });
  const deletionInitial = deletionService.listCases();
  const deletionFirstId = deletionInitial.activeCaseId;
  const deletionSecond = await deletionService.createCase({ name: '待删除当前项目' });
  const deletionSecondId = deletionSecond.cases.activeCaseId;
  const deletionThird = await deletionService.createCase({ name: '待删除非当前项目' });
  const deletionThirdId = deletionThird.cases.activeCaseId;
  const deletedInactive = await deletionService.deleteCase(deletionSecondId);
  if (deletedInactive.cases.cases.some((item) => item.id === deletionSecondId)) throw new Error('非当前软著项目删除失败。');
  const deletedActive = await deletionService.deleteCase(deletionThirdId);
  if (deletedActive.cases.activeCaseId !== deletionFirstId || deletedActive.cases.cases.some((item) => item.id === deletionThirdId)) {
    throw new Error('当前软著项目删除后未切换到剩余项目。');
  }
  const deletedLast = await deletionService.deleteCase(deletionFirstId);
  if (deletedLast.cases.cases.length !== 1 || deletedLast.cases.activeCaseId === deletionFirstId) {
    throw new Error('删除最后一个软著项目后未建立新的空白项目。');
  }
  if (deletedLast.state.project || Object.keys(deletedLast.state.drafts || {}).length) {
    throw new Error('删除最后一个软著项目后的接续项目不是空白工作区。');
  }

  const { app, userData } = createTempApp();
  const fields = createVerifyFields();
  fields.mainFunctions += '\n支持用户复核文档内容。';
  writeInitialState(app, projectDir, fields);
  const codeGenerationService = createCodeGenerationService({ app });

  const aiService = createMockAiService(fields, app);
  const service = createSoftwareCopyrightService({
    app,
    aiService,
    configStore: {},
    codeGenerationService,
  });

  console.log(`[software-copyright-verify] project=${projectDir}`);
  console.log(`[software-copyright-verify] userData=${userData}`);

  service.startGeneration({ fields, sourceMode: 'project', useAiImages: false });
  const draftState = await waitForTask(service, 'software-copyright-draft-generation');
  if (draftState.task.status !== 'success') {
    throw new Error(draftState.task.error || '草稿生成失败');
  }

  const applicationDraft = service.readDraft('application');
  const manualBeforeRetry = service.readDraft('manual');
  const outputs = path.dirname(draftState.outputRoot);
  const beforeRetry = fs.readdirSync(outputs).length;
  for (const method of ['requestJson', 'chat']) {
    const original = aiService[method];
    aiService[method] = async () => { throw Error('离线验收'); };
    service.startGeneration();
    const retry = await waitForTask(service, 'software-copyright-draft-generation');
    aiService[method] = original;
    if (retry.task.status !== 'error' || !retry.task.canUseTemplate || retry.draftDir !== draftState.draftDir
        || service.readDraft('manual').content !== manualBeforeRetry.content || fs.readdirSync(outputs).length !== beforeRetry) {
      throw new Error('模型重试失败后未保留原稿，或留下了半成品。');
    }
  }
  service.saveDraft({ key: 'application', content: `${applicationDraft.content}\n<!-- verify draft save -->\n` });
  const versionsAfterSave = service.listDraftVersions('application');
  if (versionsAfterSave.length !== 1 || versionsAfterSave[0].reason !== '保存前自动备份') {
    throw new Error('草稿保存前版本未正确记录。');
  }
  const versionComparison = service.compareDraftVersion({ key: 'application', versionId: versionsAfterSave[0].id });
  if (!versionComparison.changed || versionComparison.addedLineCount <= 0) {
    throw new Error('草稿版本差异未正确识别。');
  }
  const restoredDraft = service.restoreDraftVersion({ key: 'application', versionId: versionsAfterSave[0].id });
  if (restoredDraft.content !== applicationDraft.content) {
    throw new Error('草稿历史版本恢复失败。');
  }
  const versionsAfterRestore = service.listDraftVersions('application');
  if (versionsAfterRestore.length < 2 || versionsAfterRestore[0].reason !== '恢复前自动备份') {
    throw new Error('恢复草稿前未自动备份当前内容。');
  }

  const screenshots = attachManualScreenshots(app);
  const reordered = service.reorderManualScreenshots([screenshots[1].id, screenshots[0].id, screenshots[2].id]);
  if (reordered.manualScreenshots[0].id !== screenshots[1].id) throw new Error('手动截图排序保存失败。');
  const captionUpdated = service.updateManualScreenshot({ id: screenshots[1].id, caption: '项目首页界面' });
  if (captionUpdated.manualScreenshots[0].caption !== '项目首页界面') throw new Error('手动截图图注保存失败。');
  const removedPath = screenshots[2].path;
  const afterRemove = service.removeManualScreenshot(screenshots[2].id);
  if (afterRemove.manualScreenshots.length !== 2 || fs.existsSync(removedPath)) throw new Error('手动截图移除失败。');

  const savedAiSettings = service.saveAiIllustrationSettings({ prompt: '生成资料处理与结果导出的专业功能示意图', style: 'engineering_diagram' });
  if (savedAiSettings.aiIllustrationSettings.prompt !== '生成资料处理与结果导出的专业功能示意图') throw new Error('AI 插图设置保存失败。');
  const aiOne = await service.generateAiIllustration({ prompt: savedAiSettings.aiIllustrationSettings.prompt, style: 'engineering_diagram', caption: '资料处理流程' });
  const aiTwo = await service.generateAiIllustration({ prompt: '生成核心功能模块关系图', style: 'engineering_diagram', caption: '核心功能关系' });
  const aiThree = await service.generateAiIllustration({ prompt: '生成软件使用场景图', style: 'realistic_photo', caption: '软件使用场景' });
  const manualPlaceholders = service.loadState().manualPlaceholders;
  if (manualPlaceholders.length < 2) throw new Error('操作手册截图预留位解析失败。');
  const reorderedAi = service.reorderAiIllustrations([aiTwo.item.id, aiOne.item.id, aiThree.item.id]);
  if (reorderedAi.aiIllustrations[0].id !== aiTwo.item.id) throw new Error('AI 插图排序保存失败。');
  const updatedAi = service.updateAiIllustration({ id: aiTwo.item.id, caption: '资料处理与导出关系', placement: manualPlaceholders[0] });
  service.updateAiIllustration({ id: aiOne.item.id, caption: '资料处理流程', placement: manualPlaceholders[1] });
  if (updatedAi.aiIllustrations[0].caption !== '资料处理与导出关系' || updatedAi.aiIllustrations[0].placement !== manualPlaceholders[0]) throw new Error('AI 插图图注或插入位置保存失败。');
  const removedAiPath = aiThree.item.path;
  const afterAiRemove = service.removeAiIllustration(aiThree.item.id);
  if (afterAiRemove.aiIllustrations.length !== 2 || fs.existsSync(removedAiPath)) throw new Error('AI 插图移除失败。');
  service.saveManualAssetReview({
    checks: { content: true, captionPlacement: true },
    notes: '自动验证：AI 插图内容、图注和插入位置已核对。',
  });

  const consistentApplicationDraft = service.readDraft('application');
  service.saveDraft({
    key: 'application',
    content: consistentApplicationDraft.content.replace('➤版本号：V1.0', '➤版本号：V1.01'),
  });
  const mismatchValidation = service.validateDraft();
  if (mismatchValidation.valid || !mismatchValidation.issues.some((issue) => issue.type === 'consistency' && issue.key === 'application')) {
    throw new Error('跨材料版本号不一致未被阻止。');
  }
  service.saveDraft({ key: 'application', content: consistentApplicationDraft.content });

  const validation = service.validateDraft();
  if (!validation.valid) {
    throw new Error(`草稿检查未通过：${validation.issues.map((issue) => issue.message).join('；')}`);
  }
  if (validation.consistencyChecks.length !== 5 || validation.consistencyChecks.some((check) => check.status !== 'pass')) {
    throw new Error(`跨材料一致性检查异常：${validation.consistencyChecks.map((check) => `${check.label}=${check.status}`).join('；')}`);
  }

  service.saveCodeMaterialReview({
    checks: { pageRange: true, sourceScope: true, readability: true },
    notes: '自动验证：代码页数、源码范围和可读性已核对。',
  });

  const confirmedState = service.confirmDraft();
  if (!confirmedState.draftConfirmed) {
    throw new Error('草稿确认状态未写入。');
  }
  if (!confirmedState.confirmedSnapshot?.path || !fs.existsSync(confirmedState.confirmedSnapshot.stateFile)) {
    throw new Error('草稿确认后未生成可追溯快照。');
  }
  const confirmedBusinessVersions = service.listDraftVersions('business');
  const confirmedBusinessComparison = service.compareDraftVersion({ key: 'business', versionId: confirmedBusinessVersions[0].id });
  if (confirmedBusinessComparison.changed) {
    throw new Error('业务理解确认版本与当前草稿不一致。');
  }

  service.saveManualReview({
    checks: { ownership: true, identity: true, dates: true, sourceEvidence: true, localRequirements: true },
    notes: '自动验证：申报人工复核与证据链已确认。',
  });

  service.exportFinal();
  const finalState = await waitForTask(service, 'software-copyright-final-export');
  if (finalState.task.status !== 'success') {
    throw new Error(finalState.task.error || '正式资料导出失败');
  }

  assertOutputFiles(finalState.outputs);
  const inspected = inspectOutputs(finalState);
  const exportBatches = await service.listExportBatches();
  if (exportBatches.length !== 1 || exportBatches[0].status !== 'pass') {
    throw new Error('正式资料交付批次未正确记录或完整性检查未通过。');
  }
  const exportedBatch = exportBatches[0];
  if (!fs.existsSync(exportedBatch.zipPath)) throw new Error('正式资料 ZIP 交付包未生成。');
  const zipEntries = new AdmZip(exportedBatch.zipPath).getEntries().map((entry) => entry.entryName);
  if (!zipEntries.includes('交付清单.json') || !zipEntries.includes('申报提交说明.md') || !zipEntries.some((entry) => entry.endsWith('.docx'))) {
    throw new Error('ZIP 交付包缺少交付清单、申报说明或正式文档。');
  }
  const deliveryManifest = JSON.parse(fs.readFileSync(path.join(exportedBatch.directory, '交付清单.json'), 'utf-8'));
  if (deliveryManifest.snapshotId !== confirmedState.confirmedSnapshot.id || !deliveryManifest.files.every((item) => item.sha256)) {
    throw new Error('交付清单未正确关联确认快照或文件哈希。');
  }
  if (!deliveryManifest.files.some((item) => item.name === '申报提交说明.md')) {
    throw new Error('交付清单未记录申报提交说明。');
  }

  const submissionReview = await service.getSubmissionReview();
  if (submissionReview.fieldMappings.length < 20 || !submissionReview.deliveryChecks.some((item) => item.id === 'file-naming' && item.status === 'pass')) {
    throw new Error('申报字段映射或正式文件命名检查未正确生成。');
  }
  if (!submissionReview.deliveryChecks.some((item) => item.id === 'delivery-integrity' && item.status === 'pass')) {
    throw new Error('申报总检未识别当前快照的完整交付包。');
  }
  if (!submissionReview.fieldMappings.some((item) => item.key === 'copyrightOwner' && item.status === 'pass')) {
    throw new Error('申报字段检查未正确识别已填写的著作权人。');
  }
  const generatedGuide = await service.generateSubmissionGuide();
  if (!generatedGuide.latestGuide?.path || !fs.existsSync(generatedGuide.latestGuide.path)) {
    throw new Error('一键申报提交说明未生成。');
  }
  const generatedGuideContent = fs.readFileSync(generatedGuide.latestGuide.path, 'utf-8');
  if (!generatedGuideContent.includes('## 官网填报字段') || !generatedGuideContent.includes('## 提交前检查')) {
    throw new Error('申报提交说明缺少字段映射或风险清单。');
  }

  const tamperTarget = path.join(exportedBatch.directory, '导出说明.txt');
  const originalTamperContent = fs.readFileSync(tamperTarget);
  fs.appendFileSync(tamperTarget, '\nverify tamper\n', 'utf-8');
  if ((await service.listExportBatches())[0].status !== 'changed') {
    throw new Error('交付文件被修改后未触发完整性异常。');
  }
  fs.writeFileSync(tamperTarget, originalTamperContent);
  if ((await service.listExportBatches())[0].status !== 'pass') {
    throw new Error('交付文件恢复后完整性状态未恢复。');
  }

  const changedFieldsState = service.saveFields({ developmentPurpose: `${fields.developmentPurpose}（变更验证）` });
  if (changedFieldsState.draftConfirmed || changedFieldsState.confirmedSnapshot) {
    throw new Error('关键字段变更后未使确认状态和快照失效。');
  }
  if ((await service.listExportBatches()).length !== 1) throw new Error('已交付批次被后续草稿变更误删除。');
  service.saveFields({ developmentPurpose: fields.developmentPurpose });
  const reconfirmValidation = service.validateDraft();
  if (!reconfirmValidation.valid) throw new Error('字段恢复后草稿校验未通过。');
  service.confirmDraft();
  const reviewAfterReconfirm = await service.getSubmissionReview();
  if (!reviewAfterReconfirm.deliveryChecks.some((item) => item.id === 'delivery-integrity' && item.status === 'pending')) {
    throw new Error('重新确认草稿后未正确提示当前快照需重新导出。');
  }

  const codeAnalysis = analyzeProject(projectDir);
  const scopedCodeStateDir = path.join(getSoftwareCopyrightDir(app), 'code-generation');
  fs.mkdirSync(scopedCodeStateDir, { recursive: true });
  fs.writeFileSync(path.join(scopedCodeStateDir, 'state.json'), JSON.stringify({
    project: { path: projectDir, name: path.basename(projectDir) },
    analysis: codeAnalysis,
    selectedPaths: codeAnalysis.candidates.slice(0, 4).map((item) => item.path),
    sortMode: 'smart',
    scannedAt: new Date().toISOString(),
    confirmed: true,
    confirmedAt: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, null, 2), 'utf-8');
  if (!codeGenerationService.loadState().confirmed) throw new Error('当前软著项目未读取独立源码准备状态。');

  const initialCases = service.listCases();
  if (initialCases.cases.length !== 1 || !initialCases.activeCaseId) throw new Error('旧单工作区未迁移为软著项目档案。');
  const originalCaseId = initialCases.activeCaseId;
  const duplicated = await service.duplicateCase({ id: originalCaseId, name: '复制验证项目' });
  if (duplicated.cases.cases.length !== 2 || duplicated.cases.activeCaseId === originalCaseId) throw new Error('软著项目复制失败。');
  const duplicatedCaseId = duplicated.cases.activeCaseId;
  codeGenerationService.clear();
  service.saveFields({ shortName: '副本专用简称' });
  const switchedOriginal = await service.switchCase(originalCaseId);
  if (switchedOriginal.state.fields.shortName === '副本专用简称') throw new Error('软著项目工作区未正确隔离。');
  if (!codeGenerationService.loadState().confirmed) throw new Error('切回原项目后未恢复对应源码准备状态。');
  const switchedDuplicate = await service.switchCase(duplicatedCaseId);
  if (switchedDuplicate.state.fields.shortName !== '副本专用简称') throw new Error('软著项目切换后未恢复副本字段。');
  if (codeGenerationService.loadState().confirmed) throw new Error('副本项目的源码准备状态未与原项目隔离。');
  service.renameCase({ id: duplicatedCaseId, name: '已重命名副本' });
  service.setCaseArchived({ id: originalCaseId, archived: true });
  const archivedCases = service.listCases();
  if (!archivedCases.cases.find((item) => item.id === originalCaseId)?.archived) throw new Error('软著项目归档失败。');
  service.setCaseArchived({ id: originalCaseId, archived: false });
  const created = await service.createCase({ name: '全新验证项目' });
  if (Object.keys(created.state.drafts || {}).length || created.state.project) throw new Error('新建软著项目不是空白工作区。');
  await service.switchCase(duplicatedCaseId);

  console.log('[software-copyright-verify] passed');
  console.log(JSON.stringify({
    draftDir: finalState.draftDir,
    outputDir: finalState.outputDir,
    validationIssueCount: validation.issues.length,
    consistencyCheckCount: validation.consistencyChecks.length,
    applicationVersionCount: service.listDraftVersions('application').length,
    caseCount: service.listCases().cases.length,
    confirmedSnapshotId: confirmedState.confirmedSnapshot.id,
    exportBatchCount: exportBatches.length,
    deliveryZipPath: exportedBatch.zipPath,
    submissionFieldCount: submissionReview.fieldMappings.length,
    submissionGuidePath: generatedGuide.latestGuide.path,
    migratedSchemaVersion: migratedLegacyState.schemaVersion,
    interruptedTaskRecovered: migratedLegacyState.task.status === 'error',
    outputs: finalState.outputs.map((output) => ({
      name: output.name,
      path: output.path,
      size: fs.statSync(output.path).size,
    })),
    inspected,
  }, null, 2));
}

run().catch((error) => {
  console.error('[software-copyright-verify] failed');
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
