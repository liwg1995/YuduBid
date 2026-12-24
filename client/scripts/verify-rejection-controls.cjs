const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

if (!process.versions.electron) {
  const run = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit',
  });
  process.exit(run.status ?? 1);
}
const { notifyAiRequestStart, notifyAiUsage, wantsUsage } = require('../electron/utils/aiRequestActivity.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createRejectionCheckStore } = require('../electron/services/rejectionCheckStore.cjs');
const { __test__: { rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');

async function until(check, label) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await delay(10);
  }
  throw Error('等待超时 ' + label);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '废标项控制-'));
  const app = new EventEmitter();
  app.getPath = () => root;
  const database = createSqliteDatabase(app);
  try {
    const store = createRejectionCheckStore({ app, db: database.db });
    const read = () => store.loadRejectionCheck();
    const requirements = Array.from({ length: 21 }, (_, i) => {
      const quote = `必须提供第${i + 1}项响应。`;
      return { kind: 'mandatory', requirement: quote, quote };
    });
    const tender = requirements.map(req => req.quote).join('\n');
    store.updateRejectionCheck({
      tenderDocument: { role: 'tender', fileName: '招标.md', source: 'upload', content: tender },
      bidDocument: { role: 'bid', fileName: '投标.md', source: 'upload', content: '响应原文。\n'.repeat(21000) },
      invalidBidAndRejectionItems: { status: 'success', content: tender },
      checkOptions: { mode: 'full', rejectionCheck: true, typoCheck: true, logicCheck: true },
    });
    let calls = 0, active = 0, peak = 0, canceled = 0, model = 'A';
    const aiService = {
      reviewProfile: () => ({ key: model, concurrency: 3 }),
      async collectJsonResponse({ signal, schemaName, logTitle, messages }) {
        calls++; active++; peak = Math.max(active, peak);
        try {
          assert(signal);
          assert(wantsUsage());
          notifyAiRequestStart();
          await delay(35, null, { signal });
          notifyAiUsage({ input_tokens: 1100, output_tokens: 25 });
          if (schemaName === 'BidLanguageFindings') return { typos: [], logic: [] };
          if (schemaName === 'TypoCheckFindings' || schemaName === 'LogicCheckFindings') return { findings: [] };
          if (logTitle === '建立招标要求清单') return { requirements };
          if (logTitle === '同类要求合并定稿') {
            const items = JSON.parse(messages[0].content.split('【逐项材料】')[1]);
            return { verdicts: items.map(req => ({ requirementId: req.id, complianceMatrix: [{ requirement: req.quote, status: 'partial', response: '须补证', evidence: '响应原文。' }] })) };
          }
          const req = JSON.parse(messages[0].content.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
          if (Array.isArray(req)) return { evidence: req.map(item => ({ id: item.id, quotes: ['响应原文。'] })) };
          return { requirementId: req.id, complianceMatrix: [{ requirement: req.quote, status: 'partial', response: '须补证', evidence: '响应原文。' }] };
        } catch (error) {
          if (signal.aborted) canceled++;
          throw error;
        } finally { active--; }
      },
    };
    const service = createTaskService({ app, aiService, rejectionCheckStore: store,
      technicalPlanStore: { loadTechnicalPlan: () => ({}) }, duplicateCheckStore: { loadDuplicateCheck: () => ({}) } });
    const start = () => service.startRejectionCheck({}).task_id;
    const control = (id, action) => service.controlRejectionCheck(id, action);
    const done = () => until(() => !service.peekActiveTasks().length, '任务退出');
    const paused = () => until(() => read().checkTask.status === 'paused', '暂停');
    const id = start();
    await until(() => active === 3, '三类任务共用并发额度');
    assert.throws(() => control('过期任务', 'stop'), /变更/);
    assert.equal(control(id, 'pause').status, 'pausing');
    await paused();
    const pausedMeter = read().checkTask.stats.meter;
    assert(pausedMeter.elapsedMs > 0);
    assert.equal(pausedMeter.remainingMs, undefined);
    const before = calls;
    assert.equal(active, 0);
    assert.equal(pausedMeter.tokens, before * 1125, '并行检查累计每次请求的输入和输出');
    assert.equal(pausedMeter.requests, before);
    assert.equal(service.getActiveTasks()[0].status, 'paused');
    assert.equal(start(), id);
    assert.throws(() => store.importTenderMarkdown({ markdown: '替换招标' }), /先结束/);
    assert.throws(() => store.clearRejectionCheck(), /先结束/);
    assert.throws(() => service.startRejectionItemsExtraction({}), /正在执行/);
    await delay(100);
    assert.equal(calls, before);
    const resumed = control(id, 'resume');
    assert.equal(resumed.stats.meter.elapsedMs, pausedMeter.elapsedMs, '暂停时长不计入耗时');
    assert.equal(resumed.stats.meter.tokens, pausedMeter.tokens);
    const issues = () => read().rejectionCheckResult.complianceMatrix?.filter(row => row.kind === 'mandatory').length || 0;
    await until(() => issues() >= 1, '检查点');
    control(id, 'pause');
    await paused();
    const kept = issues();
    control(id, 'stop');
    await done();
    assert.equal(read().checkTask.status, 'stopped');
    assert.equal(read().rejectionCheckResult.status, 'stopped');
    assert.equal(issues(), kept);
    assert(read().checkTask.progress < 100);
    assert.match(rejectionSheets(read())[0].rows[1][1], /已停止/);
    assert.equal(canceled, 0, '暂停保留在途结果');
    assert.equal(read().checkTask.stats.meter.tokens, calls * 1125, '停止保留已返回用量');
    const previousCalls = calls;
    start();
    await done();
    assert.equal(issues(), requirements.length);
    assert.equal(read().checkTask.status, 'success');
    assert(read().checkTask.stats.meter.elapsedMs > 0);
    assert.equal(read().checkTask.stats.meter.remainingMs, undefined);
    assert.equal(read().checkTask.stats.meter.tokens, (calls - previousCalls) * 1125, '只计本次新增请求');
    const cold = calls;
    start();
    await done();
    assert.equal(calls, cold, '同一份投标材料三类任务均可复用');
    assert.equal(read().checkTask.stats.meter.requests, 0);
    assert.equal(read().checkTask.stats.meter.tokens, 0, '全部命中缓存时不重复计数');
    const original = read().rejectionCheckResult.complianceMatrix;
    const recheckId = original.find(r=>r.kind==='mandatory').id;
    service.startRejectionCheck({recheckId,runOptions:{rejectionCheck:true}});
    await done();
    assert.equal(read().checkTask.status,'success',JSON.stringify(read().checkTask.logs.slice(-2)));
    assert(calls>cold,'应跳过原有证据和定稿缓存');
    assert.deepEqual(read().rejectionCheckResult.complianceMatrix.filter(r=>r.id!==recheckId),original.filter(r=>r.id!==recheckId));
    model = 'B';
    const stopId = start();
    await until(() => active === 3, '新模型');
    control(stopId, 'pause');
    control(stopId, 'stop');
    await done();
    assert.equal(canceled, 3, '停止取消全部在途请求');
    assert.equal(peak, 3);
    assert.equal(active, 0);
    const stopped = read();
    for (const result of [stopped.rejectionCheckResult, stopped.typoCheckResult, stopped.logicCheckResult]) assert.equal(result.status, 'stopped');
    store.updateRejectionCheck({ checkTask: { ...stopped.checkTask, status: 'paused' }, rejectionCheckResult: { status: 'running', findings: [] } });
    service.getActiveTasks();
    assert.equal(read().checkTask.status, 'error', '重启后释放无存活任务的暂停锁');
    assert.equal(read().rejectionCheckResult.status, 'error');
    console.log('通过：SQLite 并发暂停/继续、暂停时停止、在途取消、结果保留、缓存、任务互斥与中断恢复。');
  } finally {
    database.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
