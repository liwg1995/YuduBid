const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createPatentGenerationService } = require('../electron/services/patentGenerationService.cjs');
const { getPatentGenerationDir } = require('../electron/utils/paths.cjs');

const { createMockAiService, writeFixtureProject } = require('./patent-fixture.cjs');
const { scanProjectMaterials } = require('../electron/services/patentSource.cjs');
const { parseWordMarkdown } = require('../electron/services/wordMarkdown.cjs');
const { summarizePatentGenerationState } = require('../electron/agents/tools/patentGenerationReadTools.cjs');

function createMockApp(userDataDir) {
  return {
    getPath(name) {
      if (name === 'userData') return userDataDir;
      if (name === 'documents') return userDataDir;
      return userDataDir;
    },
  };
}

function createControllableAiService() {
  return {
    collectJsonResponse(request = {}) {
      return new Promise((_resolve, reject) => {
        if (request.signal?.aborted) {
          reject(new Error('专利挖掘请求已中断'));
          return;
        }
        request.signal?.addEventListener('abort', () => reject(new Error('专利挖掘请求已中断')), { once: true });
      });
    },
  };
}


async function verifyScans(tempRoot) {
  const dir = path.join(tempRoot, '嵌套 项目');
  fs.mkdirSync(dir);
  await assert.rejects(scanProjectMaterials(dir), /未找到可分析/);
  for (const group of ['合同核验', '文件导入']) {
    const folder = path.join(dir, 'src', group, 'services');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'index.ts'), '// ' + group + '\r\n\r\n\r\n\r\nexport default 1;', 'utf-8');
  }
  fs.writeFileSync(path.join(dir, 'bundle.min.js'), '不可见', 'utf-8');
  fs.writeFileSync(path.join(dir, '说明.txt'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]));
  const small = await scanProjectMaterials(dir);
  assert.equal(small.fileCount, 3);
  for (const group of ['合同核验', '文件导入']) {
    const file = small.files.find(entry => entry.path === `src/${group}/services/index.ts`);
    assert.equal(file.category, '业务服务');
    assert.equal(file.line_count, 5);
  }
  assert.match(small.promptText, /中文/);
  assert.doesNotMatch(small.promptText, /不可见/);
  for (let i = 0; i < 65; i++) fs.writeFileSync(path.join(dir, `代码${i}.ts`), '模块', 'utf-8');
  const many = await scanProjectMaterials(dir);
  assert.equal(many.scannedFileCount, 44);
  assert(!many.files.some(file => file.excerpt || file.filePath));
  for (let i = 0; i < 54; i++) fs.writeFileSync(path.join(dir, `文档${i}.md`), '流程'.repeat(5000), 'utf-8');
  const large = await scanProjectMaterials(dir);
  assert(large.promptText.length <= 120000);
  assert(large.scannedFileCount > 20 && large.scannedFileCount < 44);
  const controller = new AbortController();
  const pending = scanProjectMaterials(dir, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-patent-smoke-'));
  const userDataDir = path.join(tempRoot, 'userData');
  const projectDir = path.join(tempRoot, 'fixture-project');
  writeFixtureProject(projectDir);
  const report = [];
  await verifyScans(tempRoot);
  report.push('目录扫描：同名文件、中文路径和编码、行号、文件与文本上限、中途取消');

  const app = createMockApp(userDataDir);
  const service = createPatentGenerationService({ app, aiService: createMockAiService() });
  const rootDir = getPatentGenerationDir(app);
  service.createProject({ name: '风险检查专利项目' });
  const statePath = path.join(rootDir, 'projects', service.listProjects().activeProjectId, 'state.json');

  let state = service.loadState();
  state = service.saveCaseInfo({
    caseName: '一种投标文件风险项自动检查方法及系统',
    topic: '投标文件风险项自动检查',
    patentType: 'method',
    contact: { name: '张三', phone: '13800000000', email: 'test@example.com' },
  });
  assert.equal(state.caseInfo.caseName, '一种投标文件风险项自动检查方法及系统');
  assert.equal(state.caseInfo.applicationType, 'invention');
  assert.deepEqual(state.caseInfo.claimForms, ['method']);
  report.push(`案件信息：${state.caseInfo.caseName}`);

  fs.writeFileSync(statePath, JSON.stringify({
    ...state,
    project: { path: projectDir, name: path.basename(projectDir) },
  }, null, 2), 'utf-8');

  state = await service.startMining();
  assert.equal(state.miningResult.length, 1);
  assert.equal(state.selectedPatentPointId, '', '推荐不能代替用户选择');
  assert.deepEqual(state.materials.map(item => item.file_path), ['docs/technical-design.md', 'src/services/riskCheck.ts']);
  assert.equal(service.listProjects().projects[0].candidateCount, 1);
  await assert.rejects(service.generateDisclosureDraft(), /主专利点/);
  assert.equal(state.task.status, 'success');
  assert.match(state.scanSummary, /纳入分析文件/);
  assert.ok(Array.isArray(state.miningResult[0].qualityWarnings));
  assert.equal(state.miningResult[0].evidence.length, 1);
  assert.equal(state.miningResult[0].missingFacts.length, 1);
  assert.equal(state.miningResult[0].scores.evidenceStrength, 86);
  report.push(`专利挖掘：${state.miningResult.length} 个候选点，主候选为“${state.miningResult[0].title}”`);
  report.push(`扫描摘要：${state.scanSummary.replace(/\n/g, '；')}`);

  state = service.selectPatentPoint(state.miningResult[0].id);
  assert.equal(state.selectedPatentPointId, state.miningResult[0].id);
  report.push(`主专利点：${state.miningResult[0].title}`);

  state = service.saveCaseInfo({ topic: '' });
  const suggestion = await service.generateTechnicalTopic({ preview: true, caseName: '临时名称' });
  assert(suggestion.caseInfo.topic);
  assert.equal(service.loadState().caseInfo.topic, '');
  assert.equal(service.loadState().caseInfo.caseName, '一种投标文件风险项自动检查方法及系统');
  assert.equal(service.loadState().caseInfo.contact.name, '张三');
  state = await service.generateTechnicalTopic();
  assert.equal(state.caseInfo.topic, '投标文件风险项智能检查');
  report.push(`技术主题：${state.caseInfo.topic}`);

  state = await service.generateFactSupplements(state.miningResult[0].id);
  assert.match(state.miningResult[0].factSupplements[0].content, /历史风险样本/);
  assert.doesNotMatch(state.miningResult[0].factSupplements[0].content, /^建议补充[：:]/);
  state = service.saveFactSupplements({
    pointId: state.miningResult[0].id,
    supplements: [{
      ...state.miningResult[0].factSupplements[0],
      content: '补充建议：风险等级由命中规则等级和人工确认结果共同确定。',
    }],
  });
  assert.equal(state.miningResult[0].factSupplements[0].source, 'manual');
  assert.match(state.miningResult[0].factSupplements[0].content, /人工确认结果/);
  assert.doesNotMatch(state.miningResult[0].factSupplements[0].content, /^补充建议[：:]/);
  assert.equal(state.miningResult[0].missingFacts.length, 0);
  const legacySavedState = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
  legacySavedState.miningResult[0].missingFacts = ['需确认 风险分级阈值的确定方式。'];
  fs.writeFileSync(statePath, JSON.stringify(legacySavedState, null, 2), 'utf-8');
  state = service.loadState();
  assert.equal(state.miningResult[0].missingFacts.length, 0);
  assert.equal(
    JSON.parse(fs.readFileSync(statePath, 'utf-8')).miningResult[0].missingFacts.length,
    0,
    '旧状态中的已确认事实应在加载时完成迁移并持久化清理',
  );
  state = service.saveFactSupplements({
    pointId: state.miningResult[0].id,
    supplements: [{
      ...state.miningResult[0].factSupplements[0],
      content: '风险等级由规则等级、人工复核结论和最新项目资料共同确定。',
    }],
  });
  assert.match(state.miningResult[0].factSupplements[0].content, /最新项目资料/);
  assert.equal(state.miningResult[0].missingFacts.length, 0);
  report.push('待补事实：AI 建议生成、人工修改、确认后再次编辑均已验证');

  state = await service.generatePriorArtAnalysis({ sourceText: '资料 A：一种用于投标文件条款核对的公开方案。' });
  assert.match(state.priorArtMarkdown, /查新资料整理/);
  report.push('查新分析：已生成现有技术整理 Markdown');

  state = await service.generateDisclosureDraft();
  assert.equal(state.disclosureDrafts.length, 1);
  const draft = service.readDisclosureDraft(state.activeDraftId);
  assert.match(draft.content, /# 技术交底书/);
  assert.match(draft.content, /mermaid/);
  assert.equal((draft.content.match(/```mermaid/g) || []).length >= 2, true);
  assert.match(draft.content, /sequenceDiagram/);
  assert.doesNotMatch(draft.content, /^## 注意事项/m);
  assert.doesNotMatch(draft.content, /待补充查新资料/);
  assert.match(draft.content, /^## 一、相关技术背景$/m);
  assert.match(draft.content, /\*\*案件名称\*\*[^\n]*\n\n\*\*技术联系人\*\*/);
  const disclosureChineseCharacters = (draft.content.match(/[\u3400-\u9fff]/g) || []).length;
  assert.ok(disclosureChineseCharacters >= 12_000 && disclosureChineseCharacters <= 15_000);
  assert.match(draft.content, /^### 1、/m);
  assert.doesNotMatch(draft.content, /^###\s+\d+、\s*[（(][一二三四五六七八九十]+[）)]/m);
  assert.match(draft.content, /^#### （1）/m);
  assert.match(draft.content, /^##### 1）/m);
  assert.match(draft.content, /^###### （a）/m);
  assert.match(draft.content, /^（a）第一项执行步骤/m);
  assert.match(draft.content, /^（b）第二项执行步骤/m);
  report.push(`交底书生成：已生成 ${state.disclosureDrafts.length} 份 Markdown 草稿`);

  const manualText = draft.content + '\n\n## 自定义实施说明\n\n补充编辑。\n\n## 注意事项\n\n保留一行手写批注。';
  const saved = service.saveDisclosureDraft({ id: draft.id, content: manualText });
  assert.equal(service.readDisclosureDraft(draft.id).content === manualText, true, '保存再打开不得重写手动增补的标题和段落');
  assert.equal(fs.readFileSync(draft.file_path, 'utf-8') === manualText, true);
  assert.equal(saved.activeDraftId, draft.id);
  const withTable = manualText + '\n\n|字段|说明|\n|---|---|\n|**参数**|包含图示|';
  assert.deepEqual(await parseWordMarkdown(withTable, true), await parseWordMarkdown(withTable));
  report.push('草稿编辑：自定义章节原样保存，后台与原有解析方式的标题、图表和正文一致');

  const revision = await service.generateRevision({
    kind: 'merge',
    instruction: '补充一个导入招标文件和投标文件后生成风险项清单的实施例。',
  });
  assert.equal(revision.state.revisionLogs.length, 1);
  assert.match(revision.draft.content, /新增实施例/);
  report.push(`修订迭代：已生成新版本，修订记录 ${revision.state.revisionLogs.length} 条`);

  // 同一秒内连续修订也应保留独立文件，回看旧版不改写它。
  const savedPath = revision.draft.file_path;
  const stored = fs.readFileSync(savedPath, 'utf-8');
  const revisedAgain = await service.generateRevision({ kind: 'correct', instruction: '更正参数' });
  assert.notEqual(revisedAgain.draft.file_path, savedPath);
  assert.deepEqual(revision.draft.qualityWarnings, service.readDisclosureDraft(revision.draft.id).qualityWarnings);
  assert.equal(fs.readFileSync(savedPath, 'utf-8'), stored);
  assert.equal(service.listProjects().projects[0].draftCount, 3);
  assert.equal(service.activateDisclosureDraft(draft.id).activeDraftId, draft.id);
  assert.throws(() => service.saveDisclosureDraft({ id: draft.id, content: '  ' }), /不能为空/);
  assert.throws(() => service.saveDisclosureDraft({ id: revision.draft.id, content: '误修改' }), /当前版本已变化/);
  const notes = { caseId: state.caseId, priorArtSourceText: '一份备查材料', revisionInstruction: '核对数据', revisionKind: 'correct' };
  service.saveWorkingNotes(notes);
  assert.equal(service.loadState().priorArtSourceText, notes.priorArtSourceText);
  assert.throws(() => service.saveWorkingNotes({ ...notes, caseId: 'other' }), /案件已切换/);
  const prior = service.loadState();
  const alternatePoint = { ...prior.miningResult[0], id: 'other', title: '备选方案', missingFacts: ['A', 'B'],
    factSupplements: [{ fact: 'A', source: 'ai', content: '建议一' }, { fact: 'B', source: 'ai', content: '建议二' }] };
  fs.writeFileSync(statePath, JSON.stringify({ ...prior, miningResult: [...prior.miningResult, alternatePoint] }), 'utf-8');
  const other = service.selectPatentPoint('other');
  assert.equal(other.activeDraftId, '');
  assert.equal(summarizePatentGenerationState(other).hasPriorArt, false);
  assert.throws(() => service.activateDisclosureDraft(draft.id), /其他专利点/);
  const facts = service.saveFactSupplements({ pointId: 'other', supplements: [{ fact: 'B', content: '核实后的事实' }] }).miningResult[1];
  assert.deepEqual(facts.missingFacts, ['A']);
  assert.equal(facts.factSupplements.find(item => item.fact === 'A').source, 'ai');
  assert.equal(service.selectPatentPoint(prior.selectedPatentPointId).activeDraftId, revisedAgain.draft.id);
  assert.equal(summarizePatentGenerationState(service.loadState()).hasPriorArt, true);
  for (const type of ['patent-prior-art', 'patent-iteration']) {
    fs.writeFileSync(statePath, JSON.stringify({ ...prior, task: { type, status: 'running', logs: [] } }), 'utf-8');
    assert.equal(service.loadState().task.status, 'error');
  }
  report.push('跨版本保护、查新归属、逐项确认、修订要求留存、重启中断恢复均通过');

  const mock = createMockAiService();
  const interruptedModel = createPatentGenerationService({
    app,
    aiService: { chat(request) {
      if (/章节扩写-2|修订摘要/.test(request.logTitle)) throw new Error('模拟辅助模型中断');
      return mock.chat(request);
    } },
  });
  const partial = await interruptedModel.generateDisclosureDraft();
  assert.ok(partial.disclosureDrafts[0].qualityWarnings.some(line => line.includes('扩写')));
  assert.match(service.readDisclosureDraft().content, /^## 六、/m, '扩写中断时仍保留后续章节');
  assert.equal(service.readDisclosureDraft(draft.id).content === manualText, true);
  const noSummary = await interruptedModel.generateRevision({ instruction: '补充实施例' });
  assert.match(noSummary.state.revisionLogs[0].summary, /摘要生成失败/);
  assert.match(service.readDisclosureDraft().content, /新增实施例/);
  const empty = createPatentGenerationService({ app, aiService: { chat: async () => '   ' } });
  await assert.rejects(empty.generateDisclosureDraft(), /未返回有效交底书/);
  assert.equal(service.loadState().activeDraftId, noSummary.draft.id, '模型返回空白时保留上一版');
  report.push('辅助任务中断和空白回复：已保留现有草稿和历史版本');

  const cleared = service.clear();
  assert.equal(cleared.success, true);
  assert.equal(cleared.state.miningResult.length, 0);
  assert.equal(service.listProjects().projects[0].draftCount, 0);
  report.push('清理验证：状态已重置');

  const controlApp = createMockApp(path.join(tempRoot, 'control-userData'));
  const controlService = createPatentGenerationService({ app: controlApp, aiService: createControllableAiService() });
  controlService.createProject({ name: '任务控制测试' });
  const controlStatePath = path.join(getPatentGenerationDir(controlApp), 'projects', controlService.listProjects().activeProjectId, 'state.json');
  const controlState = controlService.loadState();
  fs.writeFileSync(controlStatePath, JSON.stringify({
    ...controlState,
    project: { path: projectDir, name: path.basename(projectDir) },
  }, null, 2), 'utf-8');

  const pausingRun = controlService.startMining();
  assert.throws(() => controlService.createProject({ name: '其他项目' }), /正在挖掘/);
  assert.throws(() => controlService.switchProject('other'), /正在挖掘/);
  assert.throws(() => controlService.clear(), /正在挖掘/);
  await assert.rejects(controlService.generatePriorArtAnalysis({ sourceText: '公开资料' }), /正在挖掘/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controlService.pauseMining().task.status, 'pausing');
  assert.equal((await pausingRun).task.status, 'paused');

  const stoppingRun = controlService.startMining({ resume: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controlService.stopMining().task.status, 'stopping');
  assert.equal((await stoppingRun).task.status, 'stopped');
  report.push('任务控制：暂停、继续发起和停止均已验证');

  const failedService = createPatentGenerationService({
    app: controlApp,
    aiService: { async collectJsonResponse() { throw new Error('模拟挖掘中断'); } },
  });
  await assert.rejects(failedService.startMining(), /模拟挖掘中断/);
  const interrupted = failedService.loadState().task;
  assert.equal(interrupted.status, 'error');
  assert.ok(interrupted.progress > 0 && interrupted.progress < 100, '失败后保留中断时的进度');

  const repairApp = createMockApp(path.join(tempRoot, 'repair-userData'));
  let repairCalls = 0;
  const repairService = createPatentGenerationService({
    app: repairApp,
    aiService: {
      async collectJsonResponse() {
        repairCalls += 1;
        if (repairCalls === 1) return { message: '候选结果字段不完整' };
        return {
          patentPoints: [{
            title: '一种投标文件风险分级处理方法',
            coreInnovation: '通过条款抽取、证据匹配和风险级别映射形成可回查的分级处理流程。',
            background: '现有人工核查方式难以稳定定位风险来源。',
            distinction: '区别于关键词检索，结合响应证据和规则等级输出结果。',
            implementation: '基于已有解析与规则检查模块实现。',
            missingFacts: ['参数取值'],
            factSupplements: [{ fact: '参数取值', content: '模型误填的取值', source: 'manual' }],
            recommendedClaims: ['方法'],
          }],
        };
      },
    },
  });
  repairService.createProject({ name: '模型修复测试' });
  const repairStatePath = path.join(getPatentGenerationDir(repairApp), 'projects', repairService.listProjects().activeProjectId, 'state.json');
  fs.mkdirSync(path.dirname(repairStatePath), { recursive: true });
  fs.writeFileSync(repairStatePath, JSON.stringify({
    ...repairService.loadState(),
    project: { path: projectDir, name: path.basename(projectDir) },
  }, null, 2), 'utf-8');
  const repairedState = await repairService.startMining();
  assert.equal(repairCalls, 2);
  assert.equal(repairedState.miningResult.length, 1);
  assert.match(repairedState.miningResult[0].innovation, /条款抽取/);
  const unverified = repairedState.miningResult[0];
  assert.deepEqual(unverified.missingFacts, ['参数取值'], '模型输出不能代替人工核实');
  assert.deepEqual(unverified.factSupplements, []);
  await assert.rejects(repairService.generateFactSupplements(unverified.id), /未返回有效建议/);
  assert.deepEqual(repairService.loadState().miningResult[0].factSupplements, []);
  report.push('异常模型结果：已验证字段兼容、格式重试和事实确认边界');

  fs.rmSync(tempRoot, { recursive: true, force: true });
  console.log(report.map((line) => `- ${line}`).join('\n'));
  console.log('Patent generation smoke verification passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
