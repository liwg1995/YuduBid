// node scripts/verify-generation-safety.cjs — 只用临时工作区和固定的模型响应。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  process.exit(result.status ?? 1);
}
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { getBidAnalysisTasks } = require('../electron/services/bidAnalysisTask.cjs');
const { Document, HeadingLevel, Paragraph, Packer } = require('docx');
const { recognizeOutline } = require('../electron/services/outlineDocument.cjs');
const params = { workflowKind: 'technical-plan', projectId: 'default' };
const options = {
  imageQuantity: 0,
  useAiImages: false,
  useSvgImages: false,
  enableConsistencyAudit: false,
  contentConcurrency: 1,
};
const tests = [];
function test(name, run) {
  tests.push({ name, run });
}

async function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '生成保护-'));
  const app = { getPath: () => root, once() {} };
  const database = createSqliteDatabase(app);
  try {
    const store = createTechnicalPlanStore({ app, db: database.db });
    store.forWorkflow = () => store;
    const state = () => store.loadTechnicalPlan();
    store.importTenderMarkdown({ fileName: '样本.md', markdown: '# 招标文件\n技术要求为部署与交付。' });
    const outline = [
      { id: '1', title: '实施方案', content: '人工实施终稿。' },
      { id: '2', title: '售后服务', content: '售后终稿。' },
    ];
    const success = (type) => ({ task_id: type, type, status: 'success', logs: [], progress: 100 });
    store.updateTechnicalPlan({
      outlineData: { outline },
      contentGenerationOptions: options,
      bidAnalysisTasks: Object.fromEntries(
        getBidAnalysisTasks('key').map(({ id, label }) => [id, { id, label, status: 'success', content: '原资料' }]),
      ),
      globalFacts: [{ id: 'a', title: '交付', content: '分阶段实施' }],
      globalFactsTask: success('global-facts-generation'),
      contentGenerationTask: success('content-generation'),
    });
    const ai = {
      collectJsonResponse: async (req) => (req.normalizer ? req.normalizer({}) : {}),
      chat: async () => '新正文。',
    };
    const kb = {};
    const config = { model_name:'主模型', text_model_routing:{enabled:true,backup_ids:['special']}, text_model_presets: { entries: [{ id: 'special', config: {
      provider: 'custom', base_url: 'http://127.0.0.1:1/v1', model_name: 'detail-v1', api_key: 'private-fixture',
    } }] } };
    const service = createTaskService({ app, configStore: { load: () => config }, technicalPlanStore: store, aiService: ai, knowledgeBaseService: kb });
    async function wait() {
      for (let n = 0; n < 200 && service.peekActiveTasks().length; n++) await delay(10);
      assert.equal(service.peekActiveTasks().length, 0, '任务未完成');
    }
    async function generate(payload = {}) {
      await service.startContentGeneration({ ...params, generationOptions: options, ...payload });
      await wait();
      return state();
    }
    const edit = (nodeId, content) => store.saveChapterContent({ nodeId, content });
    const body = () => state().outlineData?.outline.map((it) => it.content);
    await run({ app, root, store, state, body, edit, ai, kb, service, wait, generate, db: database.db });
  } finally {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('招标文件重复导入、取消、解析异常和过期导入均保留人工成果', async ({ app, db, state, body, store }) => {
  const original = store.readTenderMarkdown();
  const fileService = { importDocument: async () => ({ file_name: '样本.md', file_content: original, success: true }) };
  const importer = createTechnicalPlanStore({ app, db, fileService });
  const before = state(), text = body();
  assert.match((await importer.importTenderDocument()).message, /保留/);
  fileService.importDocument = async () => ({ success: false, message: '已取消选择' });
  assert.equal((await importer.importTenderDocument()).success, false);
  fileService.importDocument = async () => ({ success: true, file_content: '   ' });
  assert.equal((await importer.importTenderDocument()).success, false);
  fileService.importDocument = async () => {
    await delay(5);
    store.updateTechnicalPlan({ step: 'content-edit' });
    return { success: true, file_name: '新版.md', file_content: '新要求' };
  };
  await assert.rejects(importer.importTenderDocument(), /发生变化/);
  assert.deepEqual(state().bidAnalysisTasks, before.bidAnalysisTasks);
  assert.deepEqual(body(), text);
  assert.equal(store.readTenderMarkdown(), original);
});

test('更换招标文件写入失败时回滚工作副本、商务文件及 SQLite', async ({ root, db, state, body, store }) => {
  const dir = path.join(root, 'workspace', 'technical-plan');
  const word = path.join(root, '招标.docx');
  fs.writeFileSync(word, '旧原表');
  const initial = { fileName: '招标.docx', sourcePath: word, markdown: '技术要求' };
  store.importTenderMarkdown(initial);
  store.updateTechnicalPlan({ outlineData: { outline: [{ id: 'a', title: '实施', content: '人工稿' }] } });
  const files = ['business-volume.docx', 'business-session.zip'].map(name => path.join(dir, name));
  for (const file of files) fs.writeFileSync(file, '商务原稿');
  const before = state();
  fs.writeFileSync(word, '同文字不同表格样式');
  db.exec("CREATE TEMP TRIGGER fail_import BEFORE UPDATE OF tender_file_name ON technical_plan_meta BEGIN SELECT RAISE(ABORT, '模拟存储失败'); END");
  assert.throws(() => store.importTenderMarkdown(initial), /模拟存储失败/);
  assert.throws(() => store.importTenderMarkdown({ fileName: '新的.md', markdown: '新要求' }), /模拟存储失败/);
  db.exec('DROP TRIGGER fail_import');
  assert.deepEqual(state().tenderFile, before.tenderFile);
  assert.equal(store.readTenderMarkdown().trim(), initial.markdown);
  assert.equal(fs.readFileSync(store.getTenderSource(), 'utf8'), '旧原表');
  assert.equal(fs.readFileSync(word, 'utf8'), '同文字不同表格样式');
  assert.deepEqual(body(), ['人工稿']);
  for (const file of files) assert.equal(fs.readFileSync(file, 'utf8'), '商务原稿');
  store.importTenderMarkdown(initial);
  assert.equal(fs.readFileSync(store.getTenderSource(), 'utf8'), '同文字不同表格样式');
  assert.equal(state().outlineData, null);
  const snapshot = store.projectSnapshots({ action: 'list' })[0];
  store.projectSnapshots({ action: 'restore', id: snapshot.id });
  assert.deepEqual(body(), ['人工稿']);
  assert.equal(fs.readFileSync(store.getTenderSource(), 'utf8'), '旧原表');
});

test('扩写替换要求后保留原目录正文，解除旧标段和旧解析', async ({ body, state, store }) => {
  store.updateTechnicalPlan({ workflowKind: 'existing-plan-expansion' });
  const before = body();
  store.importTenderMarkdown({ fileName: '旧要求.md', markdown: '# 一标段\n硬件\n# 二标段\n软件' });
  store.saveSelectedBidSection(state().bidSections[0].id);
  store.updateTechnicalPlan({ techRequirements: '原始评分要求' });
  assert.ok(state().selectedBidSectionId && state().techRequirements);
  store.importTenderMarkdown({ fileName: '新要求.md', markdown: '新要求正文' });
  assert.deepEqual(body(), before);
  assert.equal(state().techRequirements, '');
  assert.ok(!state().selectedBidSectionId);
  assert.equal(store.readTenderMarkdownForGeneration().trim(), '新要求正文');
});

test('缺图不覆盖正文，单节重写不更改其它章节状态', async ({ generate, ai, body, edit, state }) => {
  const text =
    '已审核正文。\n\n![缺图](yibiao-asset://generated-images/figure-aaaa1111-bbbb-cccc-dddd-123456789012.png)';
  edit('1', text);
  edit('2', '');
  const calls = [];
  ai.chat = async (req) => {
    calls.push(req.logTitle);
    return '新稿。';
  };
  await generate({ regenerate: true, targetItemId: '2' });
  assert.equal(state().contentGenerationSections['1'].status, 'success');
  edit('2', '');
  await generate();
  await generate();
  assert.equal(body()[0], text);
  assert(!calls.some((t) => t.startsWith('正文生成-1-')));
  assert.match(state().contentGenerationSections['1'].error, /图片|配图/);
});

test('重排后历史与技术卷跟随原章，清理旧模型设置，整份替换不继承旧稿', async ({ store, state, edit }) => {
  const key = state().outlineData.outline[0].chapterKey;
  assert(key);
  store.saveContentGenerationOptions({ ...options, chapterModelIds: { [key]: 'special', removed: 'obsolete' } });
  edit('1', '实施二稿');
  store.saveTechnicalVolume({ nodeIds: ['1'] });
  const swapped = state()
    .outlineData.outline.reverse()
    .map((item, i) => ({ ...item, id: String(i + 1) }));
  store.saveOutline({ outline: swapped });
  assert.deepEqual(state().technicalVolume.nodeIds, ['2']);
  assert.equal(state().contentGenerationOptions.chapterModelIds, undefined);
  assert.deepEqual(
    store.chapterVersions('2').map((row) => row.content),
    ['实施二稿', '人工实施终稿。'],
  );
  assert.deepEqual(
    store.chapterVersions('1').map((row) => row.content),
    ['售后终稿。'],
  );
  edit('1', '新售后');
  edit('2', '新实施');
  const current = state();
  const output = await require('../electron/services/exportService.cjs').buildDocxResult({
    documentScope: 'bid',
    exportMode: 'basic',
    outline: current.technicalVolume.nodeIds.map((id) => current.outlineData.outline.find((it) => it.id === id)),
  });
  const xml = new (require('adm-zip'))(output.buffer).readAsText('word/document.xml');
  assert(xml.includes('新实施') && !xml.includes('新售后'));
  store.updateTechnicalPlan({ globalFacts: [], outlineData: { outline: [{ id: '1', title: '完整替换' }] } });
  assert.deepEqual(store.chapterVersions('1'), []);
  assert.deepEqual(state().technicalVolume.nodeIds, []);
  store.saveContentGenerationOptions(state().contentGenerationOptions);
  assert.equal(state().contentGenerationOptions.chapterModelIds, undefined);
});

test('并发编排、写作及单节重写固定使用当前模型，忽略旧的章节预设', async ({ store, state, ai, generate, body }) => {
  const key = state().outlineData.outline[0].chapterKey || '1';
  const selection = { ...options, contentConcurrency:2, chapterModelIds:{[key]:'special','2':'missing'} };
  store.saveContentGenerationOptions(selection);
  assert.equal(state().contentGenerationOptions.chapterModelIds, undefined);
  const requests = [];
  let bindings = 0;
  ai.withTextConfig = config => {
    bindings++;
    assert.equal(config.model_name,'主模型');
    return {
      collectJsonResponse: async req => { requests.push('编排'); return req.normalizer({}); },
      chat: async () => { requests.push('写作'); await delay(10); return '统一正文。'; },
    };
  };
  const done = await generate({regenerate:true,generationOptions:selection});
  assert.deepEqual(body(),['统一正文。','统一正文。']);
  assert.equal(bindings,1);
  assert.deepEqual(requests,['编排','编排','写作','写作']);
  assert(!JSON.stringify(done).includes('private-fixture'));
  await generate({regenerate:true,targetItemId:'1',generationOptions:selection});
  assert.equal(bindings,2);
  assert.deepEqual(body(),['统一正文。','统一正文。']);
});

test('编排后暂停并恢复不再保存旧的分节模型', async ({ ai, generate, service, state, body }) => {
  const key = state().outlineData.outline[0].chapterKey || '1';
  ai.withTextConfig = () => ({
    collectJsonResponse: async req => { service.pauseContentGeneration(params); return req.normalizer({}); },
    chat: async () => '恢复后新稿。',
  });
  const paused = await generate({ targetItemId: '1', regenerate: true,
    generationOptions: { ...options, chapterModelIds: { [key]: 'special' } } });
  assert.equal(paused.contentGenerationTask.status, 'paused');
  assert.equal(paused.contentGenerationRuntime.generation_options.chapterModelIds, undefined);
  await generate({ resume: true });
  assert.deepEqual(body(), ['恢复后新稿。', '售后终稿。']);
});

test('单节重写在编排后暂停，继续替换，结束保留旧稿', async ({ ai, generate, service, body, state }) => {
  const rewrite = { targetItemId: '1', regenerate: true, requirement: '只写部署' };
  ai.collectJsonResponse = async (req) => {
    service.pauseContentGeneration(params);
    return req.normalizer({});
  };
  await generate(rewrite);
  assert.equal(state().contentGenerationTask.status, 'paused');
  ai.chat = async (req) => {
    assert(JSON.stringify(req.messages).includes('只写部署'));
    return '新稿。';
  };
  await generate({ resume: true });
  assert.deepEqual(body(), ['新稿。', '售后终稿。']);
  await generate({ ...rewrite, targetItemId: '2' });
  await service.stopContentGeneration(params);
  assert.equal(state().contentGenerationTask.status, 'stopped');
  assert(!state().contentGenerationRuntime);
  assert.deepEqual(body(), ['新稿。', '售后终稿。']);
});

test('已启用的招标依据用于编排与正文，切换版本后拒绝旧断点', async ({ store, ai, generate, service, body, state }) => {
  const load = store.loadTechnicalPlan;
  let version = 'v2';
  store.loadTechnicalPlan = () => {
    const plan = load();
    plan.tenderFile.writing = { id: version };
    return plan;
  };
  store.readWritingBasis = () => ({title:'第一标段', entries:[
    {title:'交付',text:'交付期限：45日',category:'交付验收',citations:['补遗.md v2'],sources:[{heading:'第一标段'}]},
  ]});
  const prompts = [];
  ai.collectJsonResponse = async req => {
    prompts.push(JSON.stringify(req.messages));
    service.pauseContentGeneration(params);
    return req.normalizer({});
  };
  await generate({ targetItemId:'1', regenerate:true, requirement:'补充流程' });
  assert.equal(state().contentGenerationTask.status, 'paused',state().contentGenerationTask.error);
  assert.match(prompts[0], /补遗.md v2/);
  version = 'v3';
  await assert.rejects(generate({resume:true}),/写作依据/);
  version = 'v2';
  ai.chat = async req => { prompts.push(JSON.stringify(req.messages)); return '按期交付。'; };
  await generate({resume:true});
  assert.match(prompts.at(-1),/补遗.md v2/);
  assert.deepEqual(body(),['按期交付。','售后终稿。']);
});

test('正文限流时不得调用自动切换链路或覆盖旧稿', async ({ ai, generate, body }) => {
  let routed = 0;
  ai.chat = ai.collectJsonResponse = async () => { routed++; throw Error('不应自动切换'); };
  ai.withTextConfig = () => ({
    collectJsonResponse:async req=>req.normalizer({}),
    chat:async ()=>{throw Object.assign(Error('限流'),{status:429});},
  });
  const result = await generate({ regenerate:true });
  assert.equal(result.contentGenerationTask.status,'error');
  assert.equal(routed,0);
  assert.deepEqual(body(),['人工实施终稿。','售后终稿。']);
});

test('模型截断不得覆盖旧稿', async ({ ai, generate, body, state }) => {
  ai.chat = async (req) => {
    req.responseMetaCallback?.({ finishReason: 'length' });
    return '阶段一的要求为';
  };
  await generate({ targetItemId: '1', regenerate: true });
  assert.equal(body()[0], '人工实施终稿。');
  assert.match(state().contentGenerationSections['1'].error, /截断|上限/);
});

test('全局事实第二轮失败仍保留事实与原稿', async ({ ai, service, body, state, wait }) => {
  ai.collectJsonResponse = async (req) => {
    if (req.logTitle.includes('第二轮')) throw Error('第二轮故障');
    return { groups: [{ id: 'new', title: '新事实', content: '临时内容' }] };
  };
  await service.startGlobalFactsGeneration(params);
  await wait();
  assert.equal(state().globalFacts[0].title, '交付');
  assert.equal(body()[0], '人工实施终稿。');
  assert.equal(state().globalFactsTask.status, 'success');
});

test('单节矢量图型独立于全局设置，只改选中正文',async ({generate,state,ai,body})=>{
  const svg = require('../electron/services/bidFigure.cjs');
  const visio = require('../electron/services/visioFigure.cjs');
  const draw = svg.draw, drawVisio = visio.drawVisio;
  const calls=[];
  const request = singleFigure=>({targetItemId:'1',regenerate:true,
    generationOptions:{...options,imageQuantity:0,useSvgImages:false,useVisioImages:false,singleFigure}});
  try {
    ai.chat=async()=> '云平台应用层调用服务层，服务层把数据写入存储层。';
    svg.draw=async ({kind})=>{
      calls.push(['svg',kind]);
      return {title:'服务关系',url:'yibiao-asset://generated-images/figure-12345678-1234-1234-1234-123456789012.png'};
    };
    visio.drawVisio=async ({settings})=>{
      calls.push(['visio',settings.type]);
      return {title:'技术架构',url:'yibiao-asset://generated-images/visio-12345678-1234-1234-1234-123456789012.png'};
    };
    await generate(request({format:'visio',kind:'architecture'}));
    assert.match(body()[0],/yibiao-illustration:visio/);
    await generate(request({format:'svg',kind:'cards'}));
    assert.match(body()[0],/yibiao-illustration:svg/);
    await generate(request({format:'none'}));
    assert.doesNotMatch(body()[0],/yibiao-illustration/);
    assert.deepEqual(calls,[['visio','architecture'],['svg','cards']]);
    assert.equal(body()[1],'售后终稿。');
    assert.equal(state().contentGenerationOptions.singleFigure,undefined);
  } finally {svg.draw=draw;visio.drawVisio=drawVisio;}
});

test('禁图和配图失败记录', async ({ ai, store, generate, state }) => {
  const figures = require('../electron/services/bidFigure.cjs');
  const draw = figures.draw;
  let drawn = false;
  figures.draw = async () => {
    drawn = true;
    throw Error('绘图测试');
  };
  try {
    await generate({
      targetItemId: '1',
      regenerate: true,
      requirement: '本节只写文字，不要配图。',
      generationOptions: { ...options, useSvgImages: true, imageQuantity: 100 },
    });
    assert.equal(drawn, false);
    const sections = state().contentGenerationSections;
    Object.assign(sections['2'], { status: 'error', error: 'SVG 配图失败：渲染失败' });
    store.updateTechnicalPlan({ contentGenerationSections: sections });
    await generate();
    assert.equal(state().contentGenerationSections['2'].error, 'SVG 配图失败：渲染失败');
  } finally {
    figures.draw = draw;
  }
});

test('混合标题与手填编号', async ({ root }) => {
  const docx = path.join(root, '原方案.docx');
  const main = (text) => new Paragraph({ text, heading: HeadingLevel.HEADING_1 });
  fs.writeFileSync(
    docx,
    await Packer.toBuffer(
      new Document({
        sections: [
          {
            children: [
              main('第一章 总体方案'),
              new Paragraph('1.1 建设目标'),
              new Paragraph('1.2 建设范围'),
              main('第二章 售后服务'),
              new Paragraph('2.1 培训服务'),
            ],
          },
        ],
      }),
    ),
  );
  assert.deepEqual(
    (await recognizeOutline(docx)).map((r) => r.id),
    ['1', '1.1', '1.2', '2', '2.1'],
  );
  const md = path.join(root, '方案.md');
  fs.writeFileSync(md, '# 技术方案\n1 项目概述\n1.1 建设目标\n2 运维服务', 'utf8');
  assert.deepEqual(
    (await recognizeOutline(md)).map((r) => r.title),
    ['项目概述', '建设目标', '运维服务'],
  );
  fs.writeFileSync(md, '# 技术方案\n1 项目概述\n1.1 建设目标', 'utf8');
  assert.deepEqual(
    (await recognizeOutline(md)).map((r) => r.title),
    ['项目概述', '建设目标'],
  );
});

test('招标重解先暂存，校验 JSON，重试仅失败项，确认后再替换', async ({
  store,
  service,
  state,
  ai,
  wait,
  body,
  edit,
}) => {
  const requests = [];
  edit('1', '最终手改稿');
  const drafts = () => state().bidAnalysisTask;
  const review = async (action) => {
    await service.startBidAnalysis({ ...params, reviewTaskId: drafts().task_id, action });
    await wait();
  };
  ai.chat = async (req) => {
    requests.push(req.logTitle);
    return '新技术需求';
  };
  let fail = true;
  ai.collectJsonResponse = async (req) => {
    requests.push(req.logTitle);
    const task = getBidAnalysisTasks('key').find((t) => req.schemaName.endsWith('-' + t.id));
    if (fail && task.id === 'partAInfo') return '请求失败';
    return Object.fromEntries(task.fields.map((key) => [key, '没有提及']));
  };
  await service.startBidAnalysis({ ...params, mode: 'key', force_rerun: true });
  await wait();
  assert.equal(drafts().status, 'error');
  assert.equal(requests.length, 5);
  assert.equal(state().bidAnalysisTasks.partAInfo.content, '原资料');
  assert.equal(body()[0], '最终手改稿');
  assert.equal(store.chapterVersions('1').length, 1);
  assert.equal(store.projectSnapshots({ action: 'list' })[0].label, '重新解析招标文件前');
  await assert.rejects(review('apply'));
  const first = drafts().task_id;
  assert.throws(() => service.startBidAnalysis({ ...params, mode: 'key', force_rerun: true }), /应用新解析或保留原稿/);
  assert.equal(drafts().task_id, first);
  fail = false;
  await review('retry');
  assert.equal(requests.length, 6);
  assert.equal(drafts().status, 'success');
  assert.equal(body()[0], '最终手改稿');
  assert.throws(() => service.startBidAnalysis({ ...params, reviewTaskId: first, action: 'apply' }));
  await review('discard');
  assert.equal(body()[0], '最终手改稿');
  await service.startBidAnalysis({ ...params, mode: 'key', force_rerun: true });
  await wait();
  await review('apply');
  assert.equal(state().outlineData, null);
  assert.equal(state().techRequirements, '新技术需求');
  assert.equal(state().globalFacts.length, 0);
  assert(!state().bidAnalysisTask.stats?.bidReview);
});

test('停止重新解析保留原稿', async ({ ai, service, state, wait, body }) => {
  ai.chat = ai.collectJsonResponse = async (req) => {
    await delay(20);
    req.signal.throwIfAborted();
  };
  await service.startBidAnalysis({ ...params, mode: 'key', force_rerun: true });
  service.stopBidAnalysis(params);
  await wait();
  assert.equal(state().bidAnalysisTask.status, 'stopped');
  assert.equal(state().techRequirements, '原资料');
  assert.equal(body()[0], '人工实施终稿。');
});

test('资料失效先提示，确认后仅记录本节实际送入模型的资料', async ({
  kb,
  ai,
  service,
  store,
  state,
  body,
  generate,
}) => {
  store.updateTechnicalPlan({ referenceKnowledgeDocumentIds: ['doc-a', 'doc-b', 'lost'] });
  kb.list = () => ({ documents: ['doc-a', 'doc-b'].map((id) => ({ id, file_name: id + '.docx', status: 'success' })) });
  const entries = [{ id: 'A', title: '实施方法', resume: '简介', content: '方法甲' }];
  kb.readItems = (id) => (id === 'lost' ? [] : entries);
  kb.getOutlineReferences = (ids) => ({
    items: ids.flatMap((id) => entries.map((row) => ({ ...row, id: id + '::' + row.id }))),
  });
  const check = service.startContentGeneration({
    ...params,
    checkReferences: true,
    regenerate: true,
    targetItemId: '1',
  });
  assert.deepEqual(
    check.unavailableReferences.map((row) => row.id),
    ['lost'],
  );
  assert.equal(service.peekActiveTasks().length, 0);
  assert.equal(body()[0], '人工实施终稿。');
  ai.collectJsonResponse = async (req) => req.normalizer({ knowledge: { item_ids: ['doc-a::A', 'lost::A'] } });
  ai.chat = async (req) => {
    assert(JSON.stringify(req.messages).includes('方法甲'));
    return '参考稿。';
  };
  await generate({ targetItemId: '1', regenerate: true, checkReferences: true, skipReferenceIds: ['lost'] });
  assert.equal(body()[0], '参考稿。');
  assert.deepEqual(state().contentGenerationSections['1'].knowledgeRefs, [
    { id: 'doc-a::A', document: 'doc-a.docx', title: '实施方法' },
  ]);
  assert.deepEqual(state().referenceKnowledgeDocumentIds, ['doc-a', 'doc-b', 'lost']);
});

test('整篇重写在第一节暂停，保留未处理的原文，恢复后截断不覆盖', async ({ ai, generate, body, service, state }) => {
  const calls = [];
  ai.chat = async (req) => {
    calls.push(req.logTitle);
    if (calls.length === 1) {
      service.pauseContentGeneration(params);
      return '实施新版。';
    }
    req.responseMetaCallback?.({ finishReason: 'length' });
    return '售后截断内容';
  };
  await generate({ regenerate: true });
  assert.equal(state().contentGenerationTask.status, 'paused');
  assert.deepEqual(body(), ['实施新版。', '售后终稿。']);
  await generate({ resume: true });
  assert.equal(state().contentGenerationTask.status, 'error');
  assert.equal(calls.length, 2);
  assert.deepEqual(body(), ['实施新版。', '售后终稿。']);
  ai.chat = async () => '新售后稿。';
  await generate();
  assert.deepEqual(body(), ['实施新版。', '新售后稿。']);
});

test('编辑文字不丢失配图失败记录，确认放弃后清除', async ({ state, edit, store }) => {
  store.updateTechnicalPlan({ contentGenerationSections: { 1: { status: 'error', error: 'SVG 配图失败：渲染异常' } } });
  edit('1', '人工更新的内容。');
  assert.equal(state().contentGenerationSections['1'].status, 'error');
  store.saveChapterContent({ nodeId: '1', content: '人工更新的内容。', discardFigureFailure: true });
  assert.equal(state().contentGenerationSections['1'].status, 'success');
});

test('旧库升级和恢复旧快照后历史归属仍正确', async ({ root }) => {
  const oldApp = { getPath: () => path.join(root, '旧版'), once() {} };
  let database = createSqliteDatabase(oldApp);
  const open = () => createTechnicalPlanStore({ app: oldApp, db: database.db });
  try {
    let old = open();
    old.updateTechnicalPlan({
      outlineData: {
        outline: [
          { id: '1', title: '部署', content: '部署原文' },
          { id: '2', title: '调试', content: '调试原文' },
        ],
      },
    });
    old.saveChapterContent({ nodeId: '1', content: '部署修改稿' });
    database.db.exec(`
      DROP TRIGGER assign_chapter_key;
      DROP INDEX idx_plan_chapter_key;
      ALTER TABLE technical_plan_outline_nodes DROP COLUMN chapter_key;
      ALTER TABLE technical_plan_content_sections DROP COLUMN knowledge_refs_json;
      ALTER TABLE technical_plan_reference_docs DROP COLUMN file_name;
      PRAGMA user_version=37;
    `);
    const snapshot = old.projectSnapshots({ action: 'create' })[0];
    database.close();
    database = createSqliteDatabase(oldApp);
    const store = open();
    for (const restore of [false, true]) {
      if (restore) store.projectSnapshots({ action: 'restore', id: snapshot.id });
      const rows = store.loadTechnicalPlan().outlineData.outline;
      assert(rows.every((row) => row.chapterKey));
      assert.deepEqual(
        store.chapterVersions('1').map((row) => row.content),
        ['部署原文'],
      );
      store.saveOutline({ outline: rows.reverse().map((row, i) => ({ ...row, id: String(i + 1) })) });
      assert.deepEqual(
        store.chapterVersions('2').map((row) => row.content),
        ['部署修改稿', '部署原文'],
      );
      assert.deepEqual(database.db.pragma('foreign_key_check'), []);
    }
  } finally {
    database.close();
  }
});

test('全文自动补字和精简不改变已写概述', async ({store,generate,ai})=>{
  const outline=[{id:'1',title:'平台设计',content:'总'.repeat(500),children:[
    {id:'1.1',title:'建设内容概述',content:'述'.repeat(500)}
  ]}];
  store.updateTechnicalPlan({outlineData:{outline},contentGenerationSections:{},contentGenerationPlans:{}});
  const calls=[];
  ai.chat=ai.collectJsonResponse=async req=>{calls.push(req.logTitle);throw Error('不应自动改写概述');};
  for (const budget of [{minimumWords:3000},{maximumWords:600}]) {
    const result=await generate({generationOptions:{...options,wordCountRepair:true,...budget}});
    assert.equal(result.contentGenerationTask.status,'success');
    assert.equal(result.contentGenerationTask.stats.content.current_words,1000);
    assert.match(result.contentGenerationTask.stats.content.word_limit_warning,/请复核篇幅/);
    assert.equal(result.outlineData.outline[0].content,outline[0].content);
    assert.equal(result.outlineData.outline[0].children[0].content,outline[0].children[0].content);
  }
  assert.deepEqual(calls,[]);
});

test('单节留空在同一事务中保存，冲突回滚，恢复成功前保留不写设置', async ({store,generate,ai,state,db})=>{
  store.updateTechnicalPlan({outlineData:{outline:[
    {id:'1',title:'技术方案',content:'章首说明。',children:[{id:'1.1',title:'验收标准',content:'保留验收指标。'}]},
    {id:'2',title:'项目概述',content:'概述原文。'},
  ]},contentGenerationSections:{},contentGenerationPlans:{}});
  const [top,overview] = state().outlineData.outline;
  const blank = (item,expectedContent=item.content) => store.saveChapterContent({
    nodeId:item.id, expectedChapterKey:item.chapterKey, expectedContent, content:'',leaveOverviewBlank:true,
  });
  assert.throws(()=>blank(top.children[0]),/仅概述/);
  assert.throws(()=>blank(top,'不同版本'),/正文已变化/);
  db.exec("CREATE TEMP TRIGGER abort_blank BEFORE UPDATE OF content ON technical_plan_outline_nodes WHEN NEW.content='' BEGIN SELECT RAISE(ABORT,'中断写入'); END");
  assert.throws(()=>blank(top),/中断写入/);
  db.exec("DROP TRIGGER abort_blank");
  assert.equal(state().outlineData.outline[0].content,top.content);
  assert.equal(state().contentGenerationOptions.overviewOverrides,undefined);
  blank(overview);
  blank(top);
  const check = item=>state().contentGenerationOptions.overviewOverrides[item.chapterKey || item.id]?.skip;
  assert(check(top) && check(overview));
  assert.equal(state().outlineData.outline[0].content || '','');
  assert.equal(store.chapterVersions(top.id)[0].content,top.content);
  assert.throws(()=>store.saveChapterContent({fillEmptyChapters:[{nodeId:overview.id,content:'过期预览'}]}),/重新预览/);
  store.saveChapterContent({nodeId:overview.id,expectedContent:'',content:overview.content});
  assert(check(top) && !check(overview));
  assert.equal(state().outlineData.outline[1].content,overview.content);
  blank(overview);
  const request = {regenerate:true,targetItemId:top.id,generationOptions:{...options,overviewOverrides:{}}};
  ai.chat = async ()=>{throw Error('模拟失败');};
  await generate(request);
  assert(check(top));
  ai.chat = async ()=>'文'.repeat(500);
  await generate(request);
  assert(!check(top) && check(overview));
  assert.equal(state().outlineData.outline[0].content,'文'.repeat(500));
  assert.equal(state().outlineData.outline[0].children[0].content,'保留验收指标。');
});

test('不写仅限上级与概述，保留标题并正常生成普通子节、导出和恢复', async ({store,generate,ai,state})=>{
  const outline = [{id:'1',title:'技术方案',content:'原来上级的文字',children:[
    {id:'1.1',title:'项目概述',content:'原来概述的文字'},
    {id:'1.2',title:'接口实现'},
  ]}];
  store.updateTechnicalPlan({outlineData:{outline},contentGenerationSections:{},contentGenerationPlans:{}});
  const [parent] = state().outlineData.outline;
  const overrides = Object.fromEntries([parent,...parent.children].map(item=>[item.chapterKey || item.id,{skip:true,words:0,table:true,figure:true}]));
  const settings = {...options,overviewOverrides:overrides};
  store.saveContentGenerationOptions(settings);
  assert.equal(state().outlineData.outline[0].content,'原来上级的文字');
  const calls = [];
  ai.chat = async req=>{calls.push(req.logTitle);return '接口内容。';};
  const result = await generate({regenerate:true,generationOptions:settings});
  assert.equal(result.contentGenerationTask.status,'success',result.contentGenerationTask.error);
  assert.equal(result.contentGenerationTask.progress,100);
  assert.equal(calls.length,1);
  const [top] = result.outlineData.outline;
  assert.equal(top.content || '','');
  assert.equal(top.children[0].content || '','');
  assert.equal(top.children[1].content,'接口内容。');
  assert.deepEqual(Object.keys(result.contentGenerationPlans),['1.2']);
  const {buildDocxResult} = require('../electron/services/exportService.cjs');
  const doc = await buildDocxResult({documentScope:'bid',exportMode:'basic',outline:result.outlineData.outline});
  const xml = new (require('adm-zip'))(doc.buffer).readAsText('word/document.xml');
  assert.match(xml,/技术方案[\s\S]*项目概述[\s\S]*接口实现[\s\S]*接口内容/);
  assert.doesNotMatch(xml,/原来上级|原来概述/);
  await generate({generationOptions:settings});
  assert.equal(calls.length,1);
  ai.chat = async ()=>'新'.repeat(500);
  const restored = await generate({generationOptions:options});
  assert.equal(restored.outlineData.outline[0].content,'新'.repeat(500));
  assert.equal(restored.outlineData.outline[0].children[1].content,'接口内容。');
});

test('全为概述且不写时不编排、补写或配图', async ({store,generate,ai,state})=>{
  store.updateTechnicalPlan({outlineData:{outline:[{id:'1',title:'项目概述',content:'原稿'}]},contentGenerationSections:{},contentGenerationPlans:{}});
  const item = state().outlineData.outline[0];
  let requests = 0;
  ai.chat = ai.collectJsonResponse = async ()=>{requests++; throw Error('应跳过');};
  const result = await generate({generationOptions:{...options,minimumWords:3000,wordCountRepair:true,
    overviewOverrides:{[item.chapterKey || item.id]:{skip:true}}}});
  assert.equal(result.contentGenerationTask.status,'success',result.contentGenerationTask.error);
  assert.equal(requests,0);
  assert.equal(result.outlineData.outline[0].content || '','');
});

test('概述和上级正文独立生成、逐节覆盖、图表隔离与 Word 顺序', async ({store,generate,ai,state,edit})=>{
  const {buildDocxResult} = require('../electron/services/exportService.cjs');
  const Zip = require('adm-zip');
  const figures = require('../electron/services/bidFigure.cjs');
  const draw = figures.draw;
  const draws = [];
  figures.draw = async ({title})=>{
    draws.push(title);
    return {title:'本节专用图',url:require('@napi-rs/canvas').createCanvas(48,36).toDataURL('image/png')};
  };
  const table = '|字段|含义|\n|---|---|\n|编码|唯一编号|';
  const outline = [{id:'1',title:'信息交互设计',description:'说明信息交互',children:[
    {id:'1.1', title:'系统概述（试验环境）', description:'归纳整体范围'},
    {id:'1.2', title:'接口实现', description:'核对消息'},
  ]}];
  store.updateTechnicalPlan({outlineData:{outline},contentGenerationSections:{},contentGenerationPlans:{}});
  const calls = [];
  try {
    ai.collectJsonResponse = async req=>req.normalizer({table:{needed:true,purpose:'交互数据'},illustration_needed:true,
      mermaid:{needed:true,title:'旧流程图',code:'flowchart LR\nA-->B'}});
    ai.chat = async req=>{
      const prompt = req.messages.map(message=>message.content).join('\n');
      const id = req.logTitle.split('-')[1];
      calls.push(id);
      if (id==='1.2') return '普通正文第一段。\n\n普通正文第二段。\n\n普通正文第三段。';
      assert.match(prompt,/优先一段.*最多两段/);
      assert.match(prompt,/概述正文约 500 字/);
      assert.doesNotMatch(prompt,/生成详细的专业内容|本节参考篇幅约 2300/);
      if (id==='1') {
        assert.match(prompt,/下级主题.*接口实现/);
        if (calls.filter(it=>it===id).length===1) return ['甲'.repeat(160),'乙'.repeat(160),'丙'.repeat(168)].join('\n\n');
        assert.match(prompt,/概述实际 3 段/);
        return '总'.repeat(488);
      }
      if (calls.filter(it=>it===id).length===1) return '分'.repeat(500)+'\n\n'+table;
      assert.match(prompt,/本节不加表/);
      return '新'.repeat(240)+'\n\n'+'文'.repeat(260);
    };
    const generated = await generate({regenerate:true,generationOptions:{...options,sectionWords:2300,tableRequirement:'heavy',
      imageQuantity:100,useSvgImages:true,illustrateEverySection:true}});
    const [top] = generated.outlineData.outline;
    assert.equal(generated.contentGenerationTask.status,'success',generated.contentGenerationTask.error);
    assert.equal(top.content,'总'.repeat(488));
    assert.equal(top.children[0].content,'新'.repeat(240)+'\n\n'+'文'.repeat(260));
    assert.equal(generated.contentGenerationSections['1'].content,top.content);
    assert.deepEqual(draws,['接口实现']);
    assert.equal(generated.contentGenerationPlans['1'].plan.table.needed,false);
    assert.equal(generated.contentGenerationPlans['1.1'].plan.illustration_needed,false);
    assert.equal(calls.length,5);
    const xml = async ()=>{
      const result = await buildDocxResult({documentScope:'bid',exportMode:'basic',outline:state().outlineData.outline});
      return new Zip(result.buffer).readAsText('word/document.xml');
    };
    const before = await xml();
    assert.match(before,/信息交互设计[\s\S]*总{488}[\s\S]*系统概述[\s\S]*新{240}[\s\S]*文{260}[\s\S]*接口实现[\s\S]*普通正文第三段/);
    assert.equal(before.match(/<w:drawing>/g)?.length,1);
    const target = {targetItemId:'1',regenerate:true};
    const key = top.chapterKey || top.id;
    ai.chat = async req=>{
      assert.match(JSON.stringify(req.messages),/概述正文约 720 字/);
      return '改'.repeat(720)+'\n\n'+table;
    };
    const custom = await generate({...target,generationOptions:{...options,tableRequirement:'none',
      overviewOverrides:{[key]:{words:720,table:true,figure:true}}}});
    assert.equal(custom.contentGenerationTask.status,'success',custom.contentGenerationTask.error);
    assert.deepEqual(draws,['接口实现','信息交互设计']);
    assert.match(custom.outlineData.outline[0].content,/改{720}[\s\S]*唯一编号[\s\S]*本节专用图/);
    const after = await xml();
    assert.match(after,/改{720}[\s\S]*<w:tbl>[\s\S]*唯一编号[\s\S]*<w:drawing>[\s\S]*系统概述/);
    assert.doesNotMatch(after,/总{488}/);
    ai.chat = async ()=>'不合法'.repeat(170)+'\n\n'+table;
    const failed = await generate(target);
    assert.equal(failed.contentGenerationSections['1'].status,'error');
    assert.equal(failed.outlineData.outline[0].content,custom.outlineData.outline[0].content);
    ai.chat = async ()=>'概'.repeat(600);
    const rewritten = await generate({...target,requirement:'只写600字，不配图、不配表。'});
    assert.equal(rewritten.outlineData.outline[0].content,'概'.repeat(600));
    assert.deepEqual(rewritten.outlineData.outline[0].children,top.children);
    ai.chat = async ()=>'详细设计。\n\n通信协议。\n\n校验方式。';
    const regular = await generate({...target,generationOptions:{...options,overviewOverrides:{[key]:{regular:true}}}});
    assert.equal(regular.outlineData.outline[0].content,await ai.chat());
    edit('1','编辑上级概述。');
    assert.equal(state().outlineData.outline[0].content,'编辑上级概述。');
  } finally { figures.draw = draw; }
});

(async () => {
  for (const { name, run } of tests) {
    try {
      await fixture(run);
      console.log('通过', name);
    } catch (e) {
      console.error('失败', name, e);
      process.exitCode = 1;
    }
  }
})();
