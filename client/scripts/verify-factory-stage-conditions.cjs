const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryService } = require('../electron/services/factoryService.cjs');

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '流程条件验证-'));
  let draftAttempts = 0;
  const calls = [];
  try {
    const service = createFactoryService({
      app: { getPath: () => root },
      aiService: { chat: async ({ messages, progressLabel }) => {
        calls.push({ label: progressLabel, prior: JSON.parse(messages[1].content).priorOutputs });
        if (progressLabel === '撰写设计说明') {
          draftAttempts += 1;
          return draftAttempts === 1 ? '库存接口待复核' : '库存接口已确认';
        }
        return '步骤产物';
      } },
    });

    const fixed = service.listTemplateVersions('software-design')[0].stages.map((step) => ({
      id: step.id, text: step.instruction || '',
    }));
    const optional = (suffix, label, sourceStepId, operator, keyword) => ({
      id: 'optional_condition_' + suffix, label, text: label,
      condition: { sourceStepId, operator, ...(keyword === undefined ? {} : { keyword }) },
    });
    const matched = optional('matched', '补做接口复核', 'draft', 'contains', '待复核');
    const dependent = optional('followup', '记录复核结果', matched.id, 'has-output');
    const absent = optional('absent', '补记无需复核情况', 'draft', 'not-contains', '待复核');
    const missing = optional('missing', '检查复核产物', matched.id, 'not-contains', '异常');
    const combined = (suffix, label, match, rules) => ({
      id: 'optional_condition_' + suffix, label, text: label, condition: { match, rules },
    });
    const rules = [matched.condition, { sourceStepId: 'analysis', operator: 'has-output' }];
    const all = combined('all', '复核并补齐数据字典', 'all', rules);
    const any = combined('any', '记录可用输入', 'any', rules);
    const neither = combined('neither', '交叉验证复核', 'any', [matched.condition, dependent.condition]);
    const stages = [...fixed.slice(0, 4), matched, dependent, absent, missing, all, any, neither, ...fixed.slice(4)];
    const withSteps = (steps) => service.copyTemplate({ sourceId: 'software-design', name: '带条件的库存流程', stages: steps });

    assert.throws(() => withSteps([matched, ...fixed]), /之前的产物生成步骤/);
    assert.throws(() => withSteps([...fixed.slice(0, 4), {
      ...matched, condition: { ...matched.condition, sourceStepId: 'outline-review' },
    }, ...fixed.slice(4)]), /产物生成步骤/);
    assert.throws(() => withSteps([...fixed.slice(0, 4), {
      ...matched, condition: { ...matched.condition, sourceStepId: matched.id },
    }, ...fixed.slice(4)]), /之前的产物生成步骤/);
    assert.throws(() => withSteps([...fixed.slice(0, 4), {
      ...matched, condition: { ...matched.condition, keyword: ' ' },
    }, ...fixed.slice(4)]), /关键词须填写/);
    assert.throws(() => withSteps([{ ...fixed[0], condition: matched.condition }, ...fixed.slice(1)]), /仅适用于可选步骤/);
    assert.throws(() => withSteps([...fixed.slice(0, 4), combined('empty', '无规则', 'all', []), ...fixed.slice(4)]),
      /至少配置一条条件/);
    assert.throws(() => withSteps([...fixed.slice(0, 4), combined('bad', '无效组合方式', 'some', rules), ...fixed.slice(4)]),
      /条件组合方式/);
    assert.throws(() => withSteps([...fixed.slice(0, 4),
      combined('future', '未来产物', 'any', [dependent.condition]), ...fixed.slice(4)]), /之前的产物生成步骤/);


    const template = withSteps(stages);
    const id = service.create({ title: '已按旧版创建', brief: '库存业务', templateId: template.id });
    const edited = template.stages.map((step) => ({
      id: step.id, label: step.label, text: step.instruction || step.criteria || '',
      ...(step.id === matched.id ? { condition: null } : {}),
    }));
    const newer = service.publishTemplate({
      templateId: template.id, expectedVersion: 1, baseVersion: 1, name: template.name, stages: edited,
    });
    assert.equal(newer.stages.find((step) => step.id === matched.id).condition, undefined);
    assert.deepEqual(newer.stages.find((step) => step.id === dependent.id).condition, dependent.condition);
    assert.deepEqual(service.get(id).template.stages.find((step) => step.id === matched.id).condition, matched.condition);

    async function gate(name) {
      for (let index = 0; index < 150; index += 1) {
        const task = service.get(id);
        if (task.status === 'waiting' && task.template.stages[task.cursor].id === name) return task;
        await delay(10);
      }
      throw new Error('未到达 ' + name);
    }
    function review(task, decision = 'approve', target) {
      service.review({ id, reviewId: task.reviewId, decision, target, note: '更新接口状态' });
    }

    service.start(id);
    review(await gate('outline-review'));
    const before = await gate('final-review');
    assert(before.current[matched.id] && before.current[dependent.id] && before.current[missing.id]);
    assert(before.current[all.id] && before.current[any.id] && before.current[neither.id]);
    const allFirst = before.history.find((entry) => entry.stage === all.id).conditionCheck;
    assert.equal(allFirst.match, 'all');
    assert.deepEqual(allFirst.rules.map((rule) => rule.passed), [true, true]);
    assert.deepEqual(allFirst.rules.map((rule) => rule.sourceOutputId), [before.current.draft, before.current.analysis]);
    assert.equal(before.current[absent.id], undefined);
    assert.match(before.skipped[absent.id], /包含「待复核」/);
    const originalSkip = before.history.find((entry) => entry.stage === absent.id);
    assert.equal(originalSkip.conditionCheck.sourceOutputId, before.current.draft);
    assert(!calls.some((call) => call.label === absent.label));
    assert.equal(calls.find((call) => call.label === dependent.label).prior[matched.id], '步骤产物');

    review(before, 'return', 'draft');
    const after = await gate('final-review');
    assert(after.current[absent.id]);
    assert.equal(after.skipped[absent.id], undefined);
    assert.equal(after.current[matched.id], undefined);
    assert.equal(after.current[dependent.id], undefined);
    assert.equal(after.current[missing.id], undefined);
    assert.equal(after.current[all.id], undefined);
    assert(after.current[any.id]);
    assert.equal(after.current[neither.id], undefined);
    const allAgain = after.history.findLast((entry) => entry.stage === all.id).conditionCheck;
    assert.deepEqual(allAgain.rules.map((rule) => rule.passed), [false, true]);
    assert.equal(allAgain.passed, false);
    assert.match(after.skipped[all.id], /实际满足 1 \/ 2 条/);
    const anyAgain = after.history.findLast((entry) => entry.stage === any.id).conditionCheck;
    assert.deepEqual(anyAgain.rules.map((rule) => rule.passed), [false, true]);
    assert.equal(anyAgain.passed, true);
    const none = after.history.findLast((entry) => entry.stage === neither.id).conditionCheck;
    assert.deepEqual(none.rules.map((rule) => rule.passed), [false, false]);
    assert.equal(none.rules[1].sourceOutputId, undefined);
    assert.match(after.skipped[matched.id], /未包含「待复核」/);
    assert.match(after.skipped[dependent.id], /未产生可用产物/);
    assert.match(after.skipped[missing.id], /未产生可用产物/);
    assert(after.history.some((entry) => entry.id === originalSkip.id));
    const newSkip = after.history.findLast((entry) => entry.stage === matched.id);
    assert.equal(newSkip.conditionCheck.sourceOutputId, after.current.draft);
    assert.notEqual(before.current.draft, after.current.draft);
    assert.equal(after.outputs[before.current.draft], '库存接口待复核');
    review(after);
    assert.equal(service.get(id).status, 'completed');
    console.log('单条条件与组合条件、全部和任一匹配、来源缺失、返工重判和逐条产物留痕通过。');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
