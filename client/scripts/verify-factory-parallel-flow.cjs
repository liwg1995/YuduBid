const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryService } = require('../electron/services/factoryService.cjs');

async function verifyParallelFlow() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '并行流程验证-'));
  const calls = [];
  const pending = new Map();
  const first = { id: 'optional_parallel_before', label: '资料分支', text: '检查资料' };
  const second = { id: 'optional_parallel_terms', label: '术语分支', text: '核验术语', parallelWith: first.id };
  const left = { id: 'optional_parallel_left', label: '接口分支', text: '检查接口' };
  const right = { id: 'optional_parallel_right', label: '异常分支', text: '检查异常', parallelWith: left.id };
  const skipped = {
    id: 'optional_parallel_skip', label: '迁移分支', text: '检查迁移', parallelWith: right.id,
    condition: { sourceStepId: 'draft', operator: 'contains', keyword: '涉及数据迁移' },
  };
  const deps = {
    app: { getPath: () => root },
    aiService: { chat: async ({ messages, progressLabel }) => {
      calls.push({ label: progressLabel, input: JSON.parse(messages[1].content) });
      if (progressLabel === left.label || progressLabel === right.label) {
        return new Promise((resolve, reject) => pending.set(progressLabel, { resolve, reject }));
      }
      return '产物 · ' + progressLabel;
    } },
  };
  try {
    let service = createFactoryService(deps);
    const base = service.listTemplateVersions('software-design')[0];
    const fixed = base.stages.map((stage) => ({ id: stage.id, text: stage.instruction || '' }));
    const stages = [first, second, ...fixed.slice(0, 4), left, right, skipped, ...fixed.slice(4)];
    const copy = (requested) => service.copyTemplate({ sourceId: base.id, name: '并行核对', stages: requested });
    assert.throws(() => copy([second, first, ...fixed]), /紧邻的前一个可选步骤/);
    assert.throws(() => copy([first, fixed[0], second, ...fixed.slice(1)]), /紧邻的前一个可选步骤/);
    assert.throws(() => copy([first, {
      ...second, condition: { sourceStepId: first.id, operator: 'has-output' },
    }, ...fixed]), /执行条件须引用/);
    const v1 = copy(stages);
    const id = service.create({ title: '并行核对任务', brief: '核对库存设计', templateId: v1.id });
    const v2 = service.publishTemplate({
      templateId: v1.id, expectedVersion: 1, baseVersion: 1, name: v1.name,
      stages: stages.map((step) => step.id === second.id ? { ...step, parallelWith: null } : step),
    });
    assert.equal(v2.stages[1].parallelWith, undefined);
    assert.equal(service.get(id).template.stages[1].parallelWith, first.id);

    async function waitFor(predicate) {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const task = service.get(id);
        if (predicate(task)) return task;
        await delay(10);
      }
      throw new Error('任务未进入预期状态');
    }
    const stageId = (task) => task.template.stages[task.cursor]?.id;
    const gate = (stage) => waitFor((task) => task.status === 'waiting' && stageId(task) === stage);
    function review(task, decision, target) {
      service.review({ id, reviewId: task.reviewId, decision, target, note: '补足边界条件' });
    }
    const callFor = (label) => calls.findLast((item) => item.label === label);
    const resolve = (step) => pending.get(step.label).resolve('产物 · ' + step.label);

    service.start(id);
    const outline = await gate('outline-review');
    const preserved = outline.current[first.id];
    assert(preserved);
    assert.deepEqual(callFor(first.label).input.priorOutputs, callFor(second.label).input.priorOutputs);
    review(outline, 'approve');
    await waitFor(() => pending.size === 2);
    assert.deepEqual(callFor(left.label).input, callFor(right.label).input);
    assert(!callFor(right.label).input.priorOutputs[left.id]);

    // 后置分支先成功也必须落盘，汇合仍等待前一分支。
    resolve(right);
    const partial = await waitFor((task) => task.current[right.id]);
    assert.equal(partial.status, 'running');
    assert.equal(stageId(partial), left.id);
    assert(partial.skipped[skipped.id]);
    assert.equal(callFor('评审设计说明'), undefined);
    pending.get(left.label).reject(new Error('模拟模型中断'));
    const failed = await waitFor((task) => task.status === 'failed');
    assert.match(failed.error, /接口分支.*模拟模型中断/);
    assert.equal(failed.current[right.id], partial.current[right.id]);

    // 从保存的任务重试，已完成和已跳过的分支均保留。
    service = createFactoryService(deps);
    pending.clear();
    service.start(id);
    await waitFor(() => pending.has(left.label));
    assert(!pending.has(right.label));
    assert(!callFor(left.label).input.priorOutputs[right.id]);
    resolve(left);
    const final = await gate('final-review');
    assert.equal(final.current[right.id], partial.current[right.id]);
    assert.equal(final.history.filter((entry) => entry.stage === skipped.id).length, 1);
    const joined = callFor('评审设计说明').input.priorOutputs;
    assert.equal(joined[left.id], '产物 · ' + left.label);
    assert.equal(joined[right.id], '产物 · ' + right.label);
    assert(!joined[skipped.id]);
    assert(Object.keys(joined).indexOf(left.id) < Object.keys(joined).indexOf(right.id));

    pending.clear();
    review(final, 'return', 'draft');
    const rerun = await waitFor(() => pending.size === 2);
    assert.equal(rerun.current[first.id], preserved);
    assert.equal(rerun.current[left.id], undefined);
    assert.equal(rerun.current[right.id], undefined);
    resolve(left);
    resolve(right);
    const revised = await gate('final-review');
    assert.notEqual(revised.current[left.id], final.current[left.id]);
    assert.notEqual(revised.current[right.id], final.current[right.id]);
    const checks = revised.history.filter((entry) => entry.stage === skipped.id);
    assert.deepEqual(checks.map((entry) => entry.conditionCheck.sourceOutputId), [final.current.draft, revised.current.draft]);
    review(revised, 'approve');
    assert.equal(service.get(id).status, 'completed');
    console.log('并行依赖校验、并发执行、条件跳过、汇合、落盘重试、版本隔离及退回复跑通过。');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

verifyParallelFlow().catch((error) => { console.error(error); process.exitCode = 1; });
