const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryService } = require('../electron/services/factoryService.cjs');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '暂停恢复验证-'));
  const requests = [];
  const deps = {
    app: { getPath: () => root },
    aiService: { chat: ({ progressLabel }) => new Promise((resolve, reject) => requests.push({ label: progressLabel, resolve, reject })) },
  };
  try {
    let service = createFactoryService(deps);
    const base = service.listTemplateVersions('software-design')[0];
    const fixed = base.stages.map((stage) => ({ id: stage.id, text: stage.instruction || '' }));
    const template = service.copyTemplate({
      sourceId: base.id, name: '暂停验证',
      stages: [
        { id: 'optional_pause_left', label: '左分支', text: '左' },
        { id: 'optional_pause_right', label: '右分支', text: '右', parallelWith: 'optional_pause_left' },
        ...fixed,
      ],
    });
    const id = service.create({ title: '暂停任务', brief: '验证暂停', templateId: template.id });
    async function waitFor(predicate) {
      for (let i = 0; i < 100; i += 1) {
        const task = service.get(id);
        if (predicate(task)) return task;
        await delay(10);
      }
      throw Error('未达到预期状态');
    }
    assert.throws(() => service.pause(id), /未在运行/);
    service.start(id);
    await waitFor(() => requests.length === 2);
    assert.equal(service.get(id).attempts.filter((attempt) => attempt.status === 'running').length, 2);
    service.pause(id);
    service.pause(id);
    assert.equal(service.get(id).status, 'pausing');
    assert.throws(() => service.start(id), /无法启动/);
    requests[1].resolve('右分支产物');
    await waitFor((task) => task.current.optional_pause_right);
    assert.equal(service.get(id).status, 'pausing');
    assert.equal(requests.length, 2);
    requests[0].resolve('左分支产物');
    const paused = await waitFor((task) => task.status === 'paused');
    assert.equal(paused.cursor, 2);
    assert.equal(paused.attempts.length, 2);
    assert(paused.attempts.every((attempt) => attempt.status === 'completed' && attempt.outputId
      && attempt.finishedAt && Number.isFinite(attempt.durationMs) && attempt.durationMs >= 0));
    assert.equal(requests.length, 2);

    service = createFactoryService(deps);
    assert.equal(service.get(id).status, 'paused');
    service.start(id);
    await waitFor(() => requests.length === 3);
    assert.equal(requests[2].label, '分析软件需求');
    service.pause(id);
    requests[2].resolve('软件需求');
    const serialPaused = await waitFor((task) => task.status === 'paused');
    assert.equal(serialPaused.cursor, 3);
    assert.equal(serialPaused.current.optional_pause_right, paused.current.optional_pause_right);
    service.start(id);
    await waitFor(() => requests.length === 4);
    service.pause(id);
    requests[3].reject(new Error('模拟失败'));
    const failed = await waitFor((task) => task.status === 'failed');
    assert.match(failed.error, /模拟失败/);
    assert.equal(failed.attempts.at(-1).status, 'failed');
    assert.match(failed.attempts.at(-1).error, /模拟失败/);
    service.start(id);
    await waitFor(() => requests.length === 5);
    requests[4].resolve('设计提纲');
    const waiting = await waitFor((task) => task.status === 'waiting');
    const retries = waiting.attempts.filter((attempt) => attempt.stage === 'outline');
    assert.deepEqual(retries.map((attempt) => attempt.status), ['failed', 'completed']);
    assert.notEqual(retries[0].id, retries[1].id);
    assert.equal(waiting.template.stages[waiting.cursor].id, 'outline-review');
    assert.throws(() => service.pause(id), /未在运行/);

    // 模拟在暂停请求落盘后退出客户端，下次读取保留暂停意图和已完成分支。
    const file = path.join(root, 'workspace', 'factory', id, 'task.json');
    const persisted = JSON.parse(fs.readFileSync(file, 'utf-8'));
    persisted.status = 'pausing';
    persisted.attempts.push({ id: 'interrupted-attempt', stage: 'check', status: 'running', startedAt: new Date().toISOString() });
    fs.writeFileSync(file, JSON.stringify(persisted), 'utf-8');
    service = createFactoryService(deps);
    assert.equal(service.get(id).status, 'paused');
    const interrupted = service.get(id).attempts.at(-1);
    assert.equal(interrupted.status, 'interrupted');
    assert.equal(interrupted.durationMs, undefined);
    assert.match(interrupted.error, /尚未完成/);
    assert.equal(service.get(id).current.optional_pause_right, paused.current.optional_pause_right);
    console.log('暂停幂等、并行组等待、串行边界、落盘恢复、失败重试及人工确认保护通过。');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
