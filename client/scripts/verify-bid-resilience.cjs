// ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron scripts/verify-bid-resilience.cjs
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const [dir, count, mode] = process.argv.slice(2);
const body = (id) => '编号' + String(id).padStart(4, '0') + '系统实施及交付验收'.repeat(555).slice(0, 4994);
async function worker() {
  const app = { getPath: () => dir, once: () => {} };
  const peak = () => fs.writeFileSync(path.join(dir, mode), String(process.resourceUsage().maxRSS), 'utf8');
  const { db } = createSqliteDatabase(app);
  const store = createTechnicalPlanStore({ app, db });
  const options = {
    imageQuantity: 0,
    useAiImages: false,
    useMermaidImages: false,
    useTechnicalDiagrams: false,
    enableConsistencyAudit: false,
    contentConcurrency: 1,
    minimumWords: 0,
  };
  if (mode === 'pause')
    store.updateTechnicalPlan({
      contentGenerationOptions: options,
      outlineData: {
        outline: Array.from({ length: +count }, (_, i) => ({
          id: String(i + 1),
          title: '平台实施' + (i + 1),
          description: '验收',
          children: [],
        })),
      },
      globalFacts: [{ id: 'a', title: '交付', content: '分阶段实施' }],
      globalFactsTask: {
        task_id: 'facts',
        type: 'global-facts-generation',
        status: 'success',
        progress: 100,
        logs: [],
      },
    });
  if (mode === 'recover') {
    const router = {
      listProjects: (kind) => ({ projects: kind === 'technical-plan' ? [{ id: 'background' }] : [] }),
      loadTechnicalPlan: (scope) => (scope.projectId === 'background' ? store.loadTechnicalPlan() : {}),
      updateTechnicalPlan: (patch) => {
        assert.equal(patch.projectId, 'background');
        return store.updateTechnicalPlan(patch);
      },
    };
    const service = createTaskService({
      app,
      technicalPlanStore: router,
      rejectionCheckStore: { loadRejectionCheck: () => ({}) },
      duplicateCheckStore: { loadDuplicateCheck: () => ({}) },
    });
    service.getActiveTasks();
    assert.equal(store.loadTechnicalPlan().contentGenerationTask.status, 'paused');
  }
  const completed = store.loadTechnicalPlan().outlineData.outline.filter((row) => row.content);
  if (mode !== 'pause') assert(completed.length >= count * (mode === 'recover' ? 0.5 : 0.2));
  const ids = new Set(completed.map((row) => row.id));
  let pause = false,
    time = 1;
  const { createTextModelRouter, consumeRoutingAttempt } = require('../electron/services/textModelRouting.cjs');
  const route = createTextModelRouter(() => time);
  const backup = {
    provider: 'custom',
    model_name: '备用',
    base_url: 'local',
    api_key: 'fixture',
    context_length_limit: 1000000,
  };
  const config = {
    ...backup,
    model_name: '首选',
    text_model_provider: 'custom',
    text_model_presets: { entries: [{ id: 'b', config: backup }] },
    text_model_routing: { enabled: true, backup_ids: ['b'] },
  };
  const used = [];

  const aiService = {
    getImageModelAvailability: () => ({ available: false }),
    collectJsonResponse: async (req) => (req.normalizer ? req.normalizer({}) : {}),
    chat: async (req) => {
      const id = req.logTitle.match(/^正文生成-(\d+)-/)?.[1];
      assert(id && !ids.has(id), '重复请求或意外调用 ' + req.logTitle);
      if (mode === 'kill' && ids.size >= count / 2) {
        peak();
        process.kill(process.pid, 'SIGKILL');
      }
      ids.add(id);
      fs.appendFileSync(path.join(dir, 'calls'), id + '\n', 'utf8');
      pause = mode === 'pause' && ids.size >= count / 4;
      time += 20000;
      return route(config, req, async (model) => {
        consumeRoutingAttempt();
        if (mode === 'recover' && used.length < 2 && model.model_name === '首选')
          throw Object.assign(Error('模拟故障'), { aiRequestRetryable: true });
        used.push(model.model_name);
        return body(id);
      });
    },
  };
  try {
    await runContentGenerationTask({
      app,
      aiService,
      workspaceStore: store,
      payload: { generationOptions: options, resume: mode !== 'pause' },
      taskControl: { isPauseRequested: () => pause },
      updateTask: (partial) => ({
        task_id: 'test',
        type: 'content-generation',
        status: 'running',
        logs: [],
        ...partial,
      }),
    });
  } catch (e) {
    if (mode !== 'pause' || e.code !== 'CONTENT_GENERATION_PAUSED') throw e;
  }
  const state = store.loadTechnicalPlan();
  assert.equal(
    state.contentGenerationTask.status,
    mode === 'pause' ? 'paused' : 'success',
    state.contentGenerationTask.logs.slice(-2).join(' '),
  );
  if (mode === 'recover') {
    assert.deepEqual(used.slice(0, 6), ['备用', '备用', '备用', '备用', '首选', '首选']);
    assert.equal(state.outlineData.outline.length, +count);
    for (const item of state.outlineData.outline)
      assert(item.content === body(item.id), '正文不一致 ' + item.id + ' ' + item.content.length);
    const calls = fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n');
    assert.equal(calls.length, +count);
    assert.equal(new Set(calls).size, +count);
  }
  db.close();
  peak();
}
if (dir)
  worker().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
else
  for (const size of [20, 60, 100]) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), '长文档恢复-'));
    const started = Date.now();
    let peak = 0;
    try {
      for (const stage of ['pause', 'kill', 'recover']) {
        const result = spawnSync(process.execPath, [__filename, folder, size, stage], {
          encoding: 'utf8',
          timeout: 180000,
        });
        peak = Math.max(peak, Number(fs.readFileSync(path.join(folder, stage), { encoding: 'utf8', flag: 'a+' })));
        if (stage === 'recover') assert.match(result.stdout, /\[content-recovery\]/);
        if (result.stderr) console.error(result.stderr.slice(-1300));
        if (stage === 'kill') assert.equal(result.signal, 'SIGKILL');
        else assert.equal(result.status, 0);
      }
      console.log({
        characters: size * 5000,
        sections: size,
        elapsedMs: Date.now() - started,
        peakMiB: Math.round(peak / 1024),
        failures: 0,
      });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
