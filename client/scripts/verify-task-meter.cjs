const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createAiService } = require('../electron/services/aiService.cjs');
const { runWithAiRequestActivity } = require('../electron/utils/aiRequestActivity.cjs');
const { createTaskMeter } = require('../electron/services/taskMeter.cjs');
function verifyPhaseTiming() {
  let now = 0;
  const meter = createTaskMeter(null, () => now);
  const job = (stage, total, completed, concurrency = 1) => ({ stage, total, completed, concurrency });
  const snapshot = (...work) => meter.snapshot(100, 'running', work);
  const audit = job('auditing', 1, 0, 10);
  const figures = job('svg', 48, 0, 2);
  assert.equal(snapshot(job('generating', 64, 54, 10), audit, figures).remainingMs, undefined);
  now += 30000;
  snapshot(job('generating', 64, 64, 10), audit, figures);
  assert.equal(snapshot(audit, figures).remainingMs, 25 * 30000, '正文小节处理完后还有审计和配图');
  now += 16000;
  snapshot(job('auditing', 1, 1, 10), figures);
  assert(snapshot(job('fixing', 2, 0, 10), figures).remainingMs > 0);
  snapshot(job('shortening', 24, 0), figures);
  now += 230000;
  assert.equal(snapshot(job('shortening', 24, 23), figures).remainingMs, 10000 + 24 * 30000, '精简按实测速度，待配图批次不套用精简速度');
  snapshot(figures);
  now += 40000;
  const progress = job('svg', 48, 2, 2);
  assert.equal(snapshot(progress).remainingMs, 23 * 40000, '两张并发，按实测速率校准');
  now += 5000;
  assert.equal(snapshot(progress).remainingMs, 23 * 40000 - 5000, '相同进度事件不重置倒计时');
  const paused = meter.snapshot(100, 'paused', [progress]);
  assert.equal(paused.remainingMs, undefined);
  now += 600000;
  const resumed = createTaskMeter({ progress: 100, stats: { meter: paused } }, () => now);
  const next = resumed.snapshot(100, 'running', [progress]);
  assert.equal(next.elapsedMs, paused.elapsedMs);
  assert.equal(next.remainingMs, 23 * 40000, '恢复任务沿用配图速度，排除暂停时间');
  now += 920000;
  assert.equal(resumed.snapshot(100, 'running', [progress]).remainingMs, 0);
  assert(resumed.snapshot(100, 'running', [job('svg', 48, 3, 2)]).remainingMs > 0);
  assert.equal(snapshot(job('validating-images', 64, 0)).remainingMs, undefined, '本地校验不用绘图速度');
  now += 4000;
  assert.equal(snapshot(job('validating-images', 64, 32)).remainingMs, 4000);
  assert.equal(snapshot(job('layout-checking', 1, 0)).remainingMs, 30000);
  assert.equal(meter.snapshot(100, 'success', []).remainingMs, undefined);
  const expand = createTaskMeter(null, () => now);
  const part = { ...job('expansion', 1, 0), fractional: true };
  expand.snapshot(0, 'running', [part]);
  now += 13000;
  assert.equal(expand.snapshot(65, 'running', [{ ...part, completed: 0.65 }]).remainingMs, 7000);
  console.log('通过：审计、修复、配图分批、校验、格式检查、扩写和暂停续算');
}

async function verifyGenerationTiming(root) {
  const { createTaskService } = require('../electron/services/taskService.cjs');
  // 六节模拟正文完全相同，明确要求逐节配图，保证可观察到多批次的剩余时间。
  const options = { imageQuantity: 100, illustrateEverySection: true, useSvgImages: true, enableConsistencyAudit: true, contentConcurrency: 2 };
  let state = {
    outlineData: { outline: Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1), title: '平台架构' + i, children: [] })) },
    globalFacts: [{ id: 'a', title: '实施范围', content: '平台建设' }],
    globalFactsTask: { status: 'success' }, contentGenerationOptions: options,
  };
  const realNow = Date.now;
  let clock = realNow();
  const samples = [];
  const store = {
    loadTechnicalPlan: () => state,
    updateTechnicalPlan(patch) {
      const task = patch.contentGenerationTask;
      if (task?.stats?.content) samples.push(task);
      return state = { ...state, ...patch };
    },
  };
  const service = createTaskService({
    app: { getPath: () => root }, technicalPlanStore: store,
    aiService: {
      getImageModelAvailability: () => ({ available: false }),
      chat: async () => { clock += 10000; return '平台架构由业务平台、接入网关和存储节点组成。'; },
      collectJsonResponse: async req => {
        clock += 5000;
        if (req.logTitle === 'SVG 配图') throw Error('测试配图失败');
        const result = req.logTitle?.startsWith('一致性审计-') ? { conflicts: [] } : {};
        return req.normalizer ? req.normalizer(result) : result;
      },
    },
  });
  try {
    Date.now = () => clock;
    service.startContentGeneration({ generationOptions: options, workflowKind: 'technical-plan', projectId: 'default' });
    for (let i = 0; i < 100 && service.peekActiveTasks().length; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(service.peekActiveTasks().length, 0);
    for (const phase of ['auditing', 'illustrating']) {
      assert(samples.some(({ progress, stats }) => progress === 100 && stats.content.phase === phase
        && (phase !== 'illustrating' || stats.content.illustration_completed > 0)
        && stats.meter?.remainingMs > 0), phase + ' 阶段应独立于正文的 100% 进度继续估时');
    }
    assert.equal(state.contentGenerationTask.status, 'error', '模拟配图失败，仍应如实记录任务结果');
    assert.equal(state.contentGenerationTask.stats.meter.remainingMs, undefined);
    console.log('通过：隔离项目从正文到审计、配图、失败收尾的计时事件');
  } finally {
    Date.now = realNow;
  }
}

async function test() {
  verifyPhaseTiming();
  let clock = 0;
  const meter = createTaskMeter(null, () => clock);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '任务计量-'));
  let rejectUsage = false;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    const body = JSON.parse(input);
    if (body.stream) {
      seen.push(!!body.stream_options?.include_usage);
      if (rejectUsage && body.stream_options) {
        res.statusCode = 400;
        res.end('unsupported stream_options');
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      res.write('data: {"choices":[{"delta":{"content":"示例"}}]}\n\n');
      if (!rejectUsage) res.write('data: {"choices":[],"usage":{"total_tokens":12}}\n\n');
      res.end('data: [DONE]\n\n');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '示例' } }],
        usage: { prompt_tokens: 10, completion_tokens: 7, total_tokens: 17 },
      }),
    );
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const profile = {
      provider: 'custom',
      base_url: 'http://127.0.0.1:' + server.address().port + '/v1',
      api_key: 'fixture',
      model_name: 'fixture',
    };
    const ai = createAiService({
      app: { getPath: () => root },
      configStore: {
        load: () => ({ ...profile, text_model_provider: 'custom', text_model_profiles: { custom: profile } }),
      },
    });
    await runWithAiRequestActivity(meter, () => ai.chat({ messages: [{ role: 'user', content: '测试' }] }));
    assert.equal(meter.snapshot().tokens, 17);
    const streaming = createTaskMeter();
    const stream = () =>
      runWithAiRequestActivity(streaming, () =>
        ai.chat({ stream: true, messages: [{ role: 'user', content: '测试' }] }),
      );
    await stream();
    rejectUsage = true;
    await stream();
    await stream();
    assert.deepEqual(seen, [true, true, false, false]);
    assert.equal(streaming.snapshot().tokens, 12);
    assert.equal(streaming.snapshot().unknown, 2);
    meter.onUsage({ input_tokens: 15, output_tokens: 20 });
    meter.onUsage(undefined);
    clock = 10000;
    assert.equal(meter.snapshot(25).remainingMs, 30000);
    meter.snapshot(25, 'paused');
    clock += 50000;
    const prev = meter.snapshot(25);
    assert.equal(prev.elapsedMs, 10000);
    assert.equal(prev.tokens, 52);
    assert.equal(prev.unknown, 1);
    const resumed = createTaskMeter({ stats: { meter: prev }, progress: 25 }, () => clock);
    clock += 5000;
    assert.equal(resumed.snapshot(50).remainingMs, 10000);
    assert.equal(resumed.snapshot(100, 'success').elapsedMs, 15000);
    assert.equal(resumed.snapshot().tokens, 52);
    await verifyGenerationTiming(root);
    console.log('通过：本地模拟请求用量、缺失值、暂停、恢复及预计剩余时间');
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
