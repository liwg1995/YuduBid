const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryService } = require('../electron/services/factoryService.cjs');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '可选步骤验证-'));
  const calls = [];
  const deps = {
    app: { getPath: () => root },
    aiService: { chat: async ({ messages, progressLabel }) => {
      calls.push({ name: progressLabel, input: JSON.parse(messages[1].content) });
      return '输出 ' + progressLabel;
    } },
  };
  try {
    const service = createFactoryService(deps);
    const base = service.listTemplateVersions('software-design')[0];
    assert.deepEqual(base.stages.find((stage) => stage.id === 'outline-review').returnTargets, ['outline']);
    assert.deepEqual(base.stages.find((stage) => stage.id === 'final-review').returnTargets, ['outline', 'draft']);
    const fixed = base.stages.map((stage) => ({ id: stage.id, text: stage.instruction || '' }));
    const optional = (id, label) => ({ id, label, text: '执行' + label });
    const before = optional('optional_test_before', '资料核对');
    const after = optional('optional_test_after', '接口复核');
    const last = optional('optional_test_last', '交付自检');
    const v1 = service.copyTemplate({
      sourceId: base.id, name: '库存流程',
      stages: [before, ...fixed.slice(0, 4), after, fixed[4], last, fixed[5]],
    });
    assert.equal(v1.stages[0].optional, true);
    assert.equal(v1.stages.at(-1).review, true);
    const id = service.create({ title: '已锁定旧任务', brief: '库存计算', templateId: v1.id });
    const publish = (stages) => service.publishTemplate({ templateId: v1.id, expectedVersion: 1, baseVersion: 1, name: v1.name, stages });
    assert.throws(() => publish([fixed[1], fixed[0], ...fixed.slice(2)]), /编号和顺序已固定/);
    assert.throws(() => publish(fixed.filter((item) => item.id !== 'final-review')), /保留全部关键步骤/);
    assert.throws(() => publish([...fixed, before]), /成稿验收之前/);
    assert.throws(() => publish([before, before, ...fixed]), /编号无效或重复/);
    assert.throws(() => publish([{...before,label:''}, ...fixed]), /须填写/);
    assert.throws(() => publish([{...before,id:'other-review'}, ...fixed]), /可选步骤编号无效/);
    const v2 = publish([fixed[0], before, ...fixed.slice(1, 5), last, fixed[5]]);
    assert.equal(v2.version,2);
    assert.equal(v2.stages[1].id,before.id);
    assert(!v2.stages.some((stage) => stage.id === after.id));
    assert(service.get(id).template.stages.some((stage) => stage.id === after.id));
    assert.equal(service.get(id).template.stages[0].id,before.id);
    const restored = createFactoryService(deps);
    assert.equal(restored.listTemplateVersions(v1.id)[1].stages[0].id,before.id);
    const newTask = restored.create({ title: '使用新版', brief: '新要求', templateId: v1.id });
    assert.equal(restored.get(newTask).template.stages[1].id,before.id);

    async function gate(name) {
      for (let i = 0; i < 150; i += 1) {
        const task=service.get(id);
        if (task.status === 'waiting' && task.template.stages[task.cursor].id === name) return task;
        await delay(10);
      }
      throw Error('未到达 ' + name);
    }
    function review(task, decision = 'approve', target) {
      service.review({ id, reviewId: task.reviewId, decision, target, note: '补足边界' });
    }
    service.start(id);
    const outline = await gate('outline-review');
    assert.deepEqual(calls.map((entry) => entry.name), ['资料核对','分析软件需求','编制设计提纲']);
    assert.equal(calls[1].input.priorOutputs[before.id],'输出 资料核对');
    review(outline);
    const first = await gate('final-review');
    assert.deepEqual(first.template.stages[first.cursor].returnTargets, ['outline', 'draft']);
    assert.throws(() => review(first, 'return', after.id), /有效的退回步骤/);
    assert.deepEqual(calls.slice(3).map((entry) => entry.name), ['撰写设计说明','接口复核','评审设计说明','交付自检']);
    assert.equal(calls[5].input.priorOutputs[after.id],'输出 接口复核');
    review(first,'return','outline');
    const revised = await gate('outline-review');
    assert.equal(revised.current[before.id],first.current[before.id]);
    assert.equal(revised.current[after.id],undefined);
    review(revised);
    const second = await gate('final-review');
    assert.notEqual(second.current[after.id],first.current[after.id]);
    assert.notEqual(second.current[last.id],first.current[last.id]);
    review(second);
    const completed = service.get(id);
    assert.equal(completed.status,'completed');
    assert.equal(completed.acceptedDesign.outputId,second.current.draft);
    console.log('可选步骤发布、移动与删除、关键步骤保护、版本隔离、运行顺序和实际返工路径通过');
  } finally {
    fs.rmSync(root,{ recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode=1; });
