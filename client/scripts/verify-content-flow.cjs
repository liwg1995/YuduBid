// 临时内存项目使用真实主进程调度与事件组装。所有模型回复为本地固定样例。
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { createContentBatchGuard } = require('../electron/services/contentBatchGuard.cjs');
const { reviewRows } = require('../electron/services/bidConsistencyTrace.cjs');
const { markAiRequestError } = require('../electron/utils/aiRetry.cjs');
const configStore = { load: () => ({ model_name: '离线' }) };
const options = {
  useAiImages: false, useSvgImages: false, imageQuantity: 0, enableConsistencyAudit: false,
  contentConcurrency: 1, tableRequirement: 'none',
};
const outline = count => Array.from({ length: count }, (_, i) => ({ id: String(i + 1), title: '实施措施' + (i + 1) }));
function fixture(items, settings = {}) {
  const stats = { loads: 0, updates: 0, events: 0, bytes: 0, calls: 0 };
  let state = {
    workflowKind: 'technical-plan', projectId: 'default', outlineData: { outline: items },
    contentGenerationOptions: { ...options, ...settings },
    globalFactsTask: { status: 'success' }, globalFacts: [{ id: 'a', title: '交付', content: '分批验收' }],
  };
  const store = {
    forWorkflow: () => store,
    loadTechnicalPlan() { stats.loads++; return state; },
    updateTechnicalPlan(patch) { stats.updates++; state = { ...state, ...patch }; return state; },
  };
  const ai = {
    chat: async () => '阶段验收。'.repeat(20),
    collectJsonResponse: async request => request.normalizer({}),
  };
  const service = createTaskService({ app: {}, configStore, technicalPlanStore: store, aiService: ai, knowledgeBaseService: {} });
  service.subscribe({
    isDestroyed: () => false, once() {},
    send(event, data) {
      if (event === 'tasks:event') {
        stats.events++;
        stats.bytes += Buffer.byteLength(JSON.stringify(data));
      }
    },
  });
  async function start(payload = {}) {
    const request = { workflowKind: 'technical-plan', projectId: 'default', generationOptions: state.contentGenerationOptions, ...payload };
    if (payload.mode) await service.retryContentGeneration(request);
    else await service.startContentGeneration(request);
    for (let i = 0; i < 100 && service.peekActiveTasks().length; i++) await delay(10);
    assert.equal(service.peekActiveTasks().length, 0, '任务未结束');
    return state;
  }
  return { start, ai, stats, store, service, state: () => state };
}

async function measure() {
  const { start, stats, ai } = fixture(outline(100), { contentConcurrency: 4 });
  ai.collectJsonResponse = async request => {
    for (let i = 0; i < 3; i++) request.progressCallback?.('编排进度 ' + i);
    return request.normalizer({});
  };
  ai.chat = async request => {
    stats.calls++;
    for (let i = 0; i < 3; i++) request.progressCallback?.('正文进度 ' + i);
    return '阶段验收。'.repeat(20);
  };
  const state = await start();
  console.log('100 节正文', stats);
  assert.equal(state.contentGenerationTask.status, 'success', state.contentGenerationTask.error);
  assert.equal(stats.calls, 100);
  assert(stats.loads < 250 && stats.updates < 600 && stats.events < 300);
  assert(stats.bytes < 20_000_000, '不应在逐章进度中重复发送整篇正文');
  assert.equal(state.outlineData.outline.filter(item => item.content).length, 100);
}

const offline = () => markAiRequestError(Error('模拟服务暂不可用'), { status: 503, retryable: true });
const targetOf = request => Number(JSON.stringify(request.messages).match(/本节参考篇幅约 (\d+) 字/)?.[1]);
const idOf = request => request.logTitle.split('-')[1];

async function checkBudgets() {
  const items = outline(4);
  items[0].content = '定'.repeat(100);
  items[1].title = '项目概述';
  items[3].source_requirement_id = 'S1,S2,S3,S4,S4';
  const book = fixture(items, { maximumWords: 1501 });
  const targets = [];
  book.ai.chat = async request => {
    if (idOf(request) === '2') return '概'.repeat(500);
    targets.push(targetOf(request));
    return '文'.repeat(targetOf(request));
  };
  const first = await book.start();
  assert.equal(first.contentGenerationTask.status, 'success', first.contentGenerationTask.error);
  assert.equal(first.outlineData.outline[0].content, items[0].content);
  assert.deepEqual(targets, [301, 600]);
  assert.equal(first.contentGenerationTask.stats.content.current_words, 1501);
  assert.equal(first.contentGenerationTask.stats.content.generation_total, 3);
  assert.equal(first.contentGenerationTask.stats.content.generation_completed, 3);

  const sampled = fixture(outline(6), { minimumWords: 6000, wordCountRepair: true });
  const requested = [];
  sampled.ai.chat = async request => {
    const target = targetOf(request);
    requested.push(target);
    return '文'.repeat(requested.length <= 3 ? target - 100 : target);
  };
  const after = await sampled.start();
  assert.equal(after.contentGenerationTask.status, 'success', after.contentGenerationTask.error);
  assert.deepEqual(requested, [1000, 1000, 1000, 1100, 1100, 1100]);
  assert.equal(after.contentGenerationTask.stats.content.current_words, 6000);

  for (const length of [20, 80]) {
    const book = fixture(outline(1), { sectionWords: 40 });
    const reference = '# 实施措施1\n' + '原'.repeat(length);
    book.store.updateTechnicalPlan({ originalPlanFile: { fileName: '旧方案.md' } });
    book.store.readOriginalPlanMarkdown = () => reference;
    let sent;
    book.ai.chat = async request => { sent = JSON.stringify(request.messages); return '新稿'; };
    const state = await book.start();
    assert.equal(state.contentGenerationTask.status, 'success', state.contentGenerationTask.error);
    assert(sent.includes('原'.repeat(length)));
    assert(sent.includes(length < 40 ? '取材未达到参考篇幅' : '取材已达到本节参考篇幅'));
    assert.equal(book.store.readOriginalPlanMarkdown(), reference);
    if (length > 40) assert.match(state.contentGenerationTask.logs.join('\n'), /保留导入原稿/);
  }
  console.log('通过 已写稿和概述预留、关联条款分配、采样后重算、原方案取材分流');
}

async function checkProtectedDraft() {
  const content = '【定稿勿动】原稿约定整体验收。';
  const book = fixture([{ id: '1', title: '交付', content }], { enableConsistencyAudit: true });
  const calls = [];
  book.ai.collectJsonResponse = async request => {
    calls.push(request.logTitle);
    return request.normalizer({ conflicts: [{
      section_id: '1', fact_title: '交付', evidence: '原稿约定整体验收。', reason: '全局事实为分批验收',
    }] });
  };
  const state = await book.start();
  assert.deepEqual(calls, ['一致性审计-1-1']);
  assert.equal(state.outlineData.outline[0].content, content);
  assert.equal(state.consistencyTask.stats.consistency.rows[0].status, 'conflict');
  assert.match(state.contentGenerationTask.logs.join('\n'), /请人工核对冲突/);
  console.log('通过 明确定稿的正文仍须检查，保留原文和冲突记录');
}

async function checkIntermittentErrors() {
  let error = offline(), cancelled = false;
  const ai = { chat: async () => { if (error) throw error; return '已恢复'; } };
  const batch = createContentBatchGuard(ai, () => cancelled);
  const reject = () => assert.rejects(batch.chat({}), err => err === error);
  for (const reset of [Error('JSON 结构校验失败'), offline(), null]) {
    error = offline();
    for (let i = 0; i < 9; i++) await reject();
    cancelled = true;
    await reject();
    cancelled = false;
    error = Object.assign(Error('取消'), { name: 'AbortError' });
    await reject();
    assert(!batch.paused);
    if (reset?.status) {
      error = markAiRequestError(Error('不支持的请求参数'), { status: 400 });
      await reject();
    } else if (reset) {
      error = reset;
      await reject();
    } else {
      error = null;
      await batch.chat({});
    }
    assert(!batch.paused);
  }
  error = Object.assign(Error('网络断开'), { code: 'ECONNRESET' });
  for (let i = 0; i < 10; i++) await reject();
  assert(batch.paused);
  error = null;
  await assert.rejects(batch.chat({}), { code: 'CONTENT_BATCH_PAUSED' });
  assert.equal(await createContentBatchGuard(ai, () => false).chat({}), '已恢复');
  console.log('通过 间歇恢复、取消、校验错误和独立任务计数');
}

async function checkInterruptedPlanning() {
  const book = fixture(outline(13));
  let attempts = 0;
  book.ai.collectJsonResponse = async request => {
    if (attempts++) throw offline();
    return request.normalizer({});
  };
  const paused = await book.start();
  assert.equal(paused.contentGenerationTask.status, 'paused', paused.contentGenerationTask.error);
  assert.equal(attempts, 11);
  assert.deepEqual(Object.keys(paused.contentGenerationPlans), ['1']);
  assert.equal(paused.contentGenerationTask.stats.content.planning_completed, 1);
  assert.match(paused.contentGenerationTask.logs.at(-1), /连续 10 次/);
  const planned = [];
  book.ai.collectJsonResponse = async request => { planned.push(idOf(request)); return request.normalizer({}); };
  const resumed = await book.start({ resume: true });
  assert.equal(resumed.contentGenerationTask.status, 'success', resumed.contentGenerationTask.error);
  assert.deepEqual(planned, outline(13).slice(1).map(item => item.id));
  console.log('通过 服务中断不缓存临时编排，恢复后只补未完成的编排');
}

async function checkInterruptedWriting() {
  const book = fixture(outline(16), { contentConcurrency: 2 });
  const calls = [];
  book.ai.chat = async request => {
    const id = idOf(request);
    calls.push(id);
    if (id === '1') { await delay(20); return '在途请求成功'; }
    throw offline();
  };
  const paused = await book.start();
  assert.equal(paused.contentGenerationTask.status, 'paused', paused.contentGenerationTask.error);
  assert.equal(calls.length, 11);
  assert.equal(paused.outlineData.outline[0].content, '在途请求成功');
  calls.length = 0;
  book.ai.chat = async request => { calls.push(idOf(request)); return '已恢复'; };
  const resumed = await book.start({ resume: true });
  assert.equal(resumed.contentGenerationTask.status, 'success', resumed.contentGenerationTask.error);
  assert.equal(resumed.outlineData.outline[0].content, '在途请求成功');
  assert.deepEqual(calls, outline(16).slice(1).map(item => item.id));
  console.log('通过 正文连续失败暂停、等待在途和恢复，不重复请求已保存章节');
}

async function checkInterruptedRetry() {
  const items = outline(14).map(item => ({ ...item, content: '已保存原稿' + item.id }));
  const book = fixture(items, { enableConsistencyAudit: true, maximumWords: 20000, wordCountRepair: true, layoutCheck: true });
  const sections = Object.fromEntries(items.map(item => [item.id, { ...item, status: 'error', error: '正文失败', updated_at: 't' }]));
  const trace = reviewRows(book.state()).trace;
  for (const row of trace.rows) row.status = 'passed';
  book.store.updateTechnicalPlan({
    contentGenerationSections: sections, contentGenerationTask: { status: 'error', task_id: 'source' },
    consistencyTask: { task_id: 'audit', status: 'success', stats: { automatic: true, consistency: trace } },
  });
  let writes = [];
  book.ai.chat = async request => {
    writes.push(idOf(request));
    if (writes.length === 1) return '第一次成功';
    throw offline();
  };
  const paused = await book.start({ mode: 'text', sourceTaskId: 'source', items: items.slice(0, 13).map(item => ({
    id: item.id, kind: 'text', updatedAt: 't',
  })) });
  assert.equal(paused.contentGenerationTask.status, 'paused', paused.contentGenerationTask.error);
  assert.deepEqual(paused.contentGenerationRuntime.failureRetry.completed, ['1']);
  assert.equal(paused.contentGenerationTask.stats.content.retry_completed, 1);
  assert.equal(paused.outlineData.outline[1].content, '已保存原稿2');
  writes = [];
  book.ai.chat = async request => { writes.push(idOf(request)); return '恢复写作'; };
  const resumed = await book.start({ resume: true });
  assert.deepEqual(writes, items.slice(1, 13).map(item => item.id));
  assert.equal(resumed.outlineData.outline[13].content, '已保存原稿14');
  assert.equal(resumed.contentGenerationTask.stats.content.retry_success, 13);
  assert.equal(resumed.contentGenerationTask.status, 'success', resumed.contentGenerationTask.error);
  assert.equal(resumed.contentGenerationTask.progress, 100);
  assert.deepEqual(resumed.contentGenerationTask.stats.content.document, { total: 14, succeeded: 13, failed: 1, pending: 0 });
  assert.match(resumed.contentGenerationTask.logs.at(-1), /请复核篇幅、一致性、配图和版式/);
  const rows = resumed.consistencyTask.stats.consistency.rows;
  assert.equal(rows[0].status, 'stale');
  assert.equal(rows.at(-1).status, 'passed');
  console.log('通过 失败重试暂停后只补未完成选择，旧稿保留、审计过期及依赖提示');
}

async function checkScopedResults() {
  const items = outline(4);
  items[2].content = '重写失败时留存的旧稿';
  const book = fixture(items);
  book.store.updateTechnicalPlan({ contentGenerationSections: {
    3: { id: '3', status: 'error', error: '上次写作失败', content: items[2].content },
  } });
  const partial = { total: 4, succeeded: 1, failed: 1, pending: 2 };
  const first = await book.start({ targetItemId: '1', regenerate: true });
  assert.equal(first.contentGenerationTask.status, 'success', first.contentGenerationTask.error);
  assert.equal(first.contentGenerationTask.progress, 100);
  assert.equal(first.contentGenerationTask.stats.content.scope, 'single');
  assert.deepEqual(first.contentGenerationTask.stats.content.document, partial);
  assert.match(first.contentGenerationTask.logs.at(-1), /全文已完成 1\/4 节，1 节失败，2 节待写/);
  assert.equal(first.contentGenerationSections[3].error, '上次写作失败');

  book.ai.collectJsonResponse = async request => request.normalizer({
    operation: 'insert', anchor: 'end', content: '补充验收环节',
  });
  const expanded = await book.start({ expandOnly: true, targetItemIds: ['1'] });
  assert.equal(expanded.contentGenerationTask.status, 'success', expanded.contentGenerationTask.error);
  assert.equal(expanded.contentGenerationTask.progress, 100);
  assert.equal(expanded.contentGenerationTask.stats.content.scope, 'expand');
  assert.deepEqual(expanded.contentGenerationTask.stats.content.document, partial);
  assert.match(expanded.outlineData.outline[0].content, /补充验收环节/);
  assert.deepEqual(expanded.outlineData.outline.slice(1), items.slice(1));

  book.ai.collectJsonResponse = async request => request.normalizer({});
  book.ai.chat = async () => { throw Error('本节重写失败'); };
  const failed = await book.start({ targetItemId: '1', regenerate: true });
  assert.equal(failed.contentGenerationTask.status, 'error');
  assert.match(failed.contentGenerationTask.error, /1 个小节失败（1）/);
  assert.doesNotMatch(failed.contentGenerationTask.error, /尚未完成|（3）/);
  assert.match(failed.outlineData.outline[0].content, /补充验收环节/);
  const full = await book.start();
  assert.equal(full.contentGenerationTask.status, 'error');
  assert.equal(full.contentGenerationTask.stats.content.scope, 'full');
  assert.match(full.contentGenerationTask.error, /4 个小节失败/);
  console.log('通过 单节重写、选择扩写独立结算，全文统计保留未选失败和待写，整篇仍按全部小节结算');
}

async function checkInterruptedExpansion() {
  const items = outline(14).map(item => ({ ...item, content: '验收要求逐项核对。'.repeat(30) }));
  const book = fixture(items);
  const calls = [];
  book.ai.collectJsonResponse = async request => {
    calls.push(idOf(request));
    if (calls.length !== 1) throw offline();
    return request.normalizer({ operation: 'insert', anchor: 'end', content: '已成功补写' });
  };
  const paused = await book.start({ expandOnly: true, targetItemIds: items.map(item => item.id) });
  assert.equal(paused.contentGenerationTask.status, 'paused', paused.contentGenerationTask.error);
  assert.equal(calls.length, 11);
  const saved = calls[0];
  assert.deepEqual(paused.contentGenerationRuntime.expansion_attempted_item_ids, [saved]);
  calls.length = 0;
  book.ai.collectJsonResponse = async request => {
    calls.push(idOf(request));
    return request.normalizer({ operation: 'insert', anchor: 'end', content: '恢复后补写' });
  };
  const resumed = await book.start({ resume: true });
  assert.equal(resumed.contentGenerationTask.status, 'success', resumed.contentGenerationTask.error);
  assert.equal(calls.length, items.length - 1);
  assert(!calls.includes(saved));
  assert.equal(resumed.outlineData.outline.filter(item => item.content.includes('已成功补写')).length, 1);
  console.log('通过 扩写恢复只处理未获结果及未派发小节');
}

async function checkExpansionCheckpoint() {
  const items = [{ id: '1', title: '验收', content: '逐项核验实施要求。'.repeat(30) }];
  const failed = fixture(items);
  failed.ai.collectJsonResponse = async () => { throw offline(); };
  const rejected = await failed.start({ expandOnly: true, targetItemIds: ['1'] });
  assert.equal(rejected.contentGenerationTask.status, 'error');
  assert.match(rejected.contentGenerationTask.error, /1 节扩写失败/);
  assert.equal(rejected.contentGenerationSections['1'].status, 'success');
  assert.equal(rejected.outlineData.outline[0].content, items[0].content);
  const book = fixture(items);
  let calls = 0;
  let beforeReply;
  book.ai.collectJsonResponse = async request => {
    calls++;
    beforeReply = structuredClone(book.state());
    book.service.pauseContentGeneration({ workflowKind: 'technical-plan', projectId: 'default' });
    return request.normalizer({ operation: 'insert', anchor: 'end', content: '已写入补充内容' });
  };
  const paused = await book.start({ expandOnly: true, targetItemIds: ['1'] });
  assert.equal(paused.contentGenerationTask.status, 'paused');
  assert.deepEqual(beforeReply.contentGenerationRuntime.expansion_attempted_item_ids, []);
  assert.equal(paused.contentGenerationRuntime.expansion_text_complete, true);
  const resumed = await book.start({ resume: true });
  assert.equal(resumed.contentGenerationTask.status, 'success', resumed.contentGenerationTask.error);
  assert.equal(calls, 1);
  assert.equal(resumed.outlineData.outline[0].content, paused.outlineData.outline[0].content);
  assert.equal(resumed.contentGenerationTask.stats.content.expansion_completed, 1);

  // 用模型尚未返回时的已保存状态模拟异常退出，恢复时仍须补写。
  const restarted = fixture(items);
  beforeReply.contentGenerationTask.status = 'paused';
  restarted.store.updateTechnicalPlan(beforeReply);
  restarted.ai.collectJsonResponse = async request => request.normalizer({
    operation: 'insert', anchor: 'end', content: '中断后补写',
  });
  const recovered = await restarted.start({ resume: true });
  assert.equal(recovered.contentGenerationTask.status, 'success', recovered.contentGenerationTask.error);
  assert.match(recovered.outlineData.outline[0].content, /中断后补写$/);
  console.log('通过 扩写请求返回前模拟异常退出、返回时手动暂停，恢复后无遗漏或重复');
}

async function verify() {
  await measure();
  await checkBudgets();
  await checkProtectedDraft();
  await checkIntermittentErrors();
  await checkInterruptedPlanning();
  await checkInterruptedWriting();
  await checkInterruptedRetry();
  await checkScopedResults();
  await checkInterruptedExpansion();
  await checkExpansionCheckpoint();
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
