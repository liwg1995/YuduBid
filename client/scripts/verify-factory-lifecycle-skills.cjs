// 只用临时工作区与模拟模型。开发、复核和测试沿用真实流程及项目脚本。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { factorySopModelReply, advanceDevelopmentFixture } = require('./factory-sop-model-fixture.cjs');

const { traceIssues } = require('../electron/services/factoryLifecycleDocuments.cjs');
assert.equal(traceIssues('requirement.md','没有编号').length,1);
assert.equal(traceIssues('design.md','DES-01 对应 REQ-04','REQ-01').length,1);
assert.equal(traceIssues('test-cases.md','TC-01 对应 REQ-01','DES-02').length,1);
assert.equal(traceIssues('unit-test-description.md','UT-01 对应 DES-02','DES-02').length,0);
assert.equal(traceIssues('test-report.md','验证通过','TC-01').length,1);
assert.deepEqual(traceIssues('test-report.md','TC-01 未执行','TC-01'),[]);

const spec = {
  title: '交付文档追踪',
  description: '仅开发后端 CommonJS 加法函数，并编写测试验证 2 + 3 等于 5。',
  workflowId: 'personal-full-delivery', sourceMode: 'new', executor: 'model',
};
const documents = {
  clarify: 'requirement.md',
  design: 'design.md',
  test_design: 'test-cases.md',
  test: 'test-report.md',
};
const stageRules = {
  'requirement.md': ['SRS'],
  'design.md': ['SDD'],
  'test-cases.md': ['UTP', 'UTD'],
  'test-report.md': ['测试报告', '实际断言', '部分覆盖'],
};
const fixtureDocs = {
  'requirement.md': '# 需求\nREQ-001 调用 sum(2, 3) 应得到数字 5。',
  'design.md': '# 设计\nDES-001 对应 REQ-001。在 source/sum.cjs 中以 CommonJS 导出加法函数 sum(a, b)。',
  'test-cases.md': '# 测试用例\nTC-001 核对 DES-001 与 REQ-001，输入 2 与 3，预期 5。未执行。',
  'test-report.md': '# 测试报告\nTC-001 核对 DES-001 与 REQ-001，npm test 退出码 0，2 + 3 符合预期 5。',
};

function roleSkills(task, nodeId) {
  const roleId = task.workflow.nodes.find(node => node.id === nodeId).agentId;
  return task.roles.find(role => role.id === roleId).skills || [];
}

function checkSnapshot(task, skill, enabled) {
  for (const id of [...Object.keys(documents), 'implement']) {
    const attached = roleSkills(task, id).filter(item => item.name === skill.name);
    const expected = enabled && id !== 'implement' ? [[skill.id, skill.revision]] : [];
    assert.deepEqual(attached.map(item => [item.id, item.revision]), expected, id + ' 自动技能绑定及去重');
  }
}

async function runFlow(runtime, id) {
  const gates = [];
  runtime.start({ id });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const task = runtime.get(id);
    if (task.status === 'waiting') {
      const node = task.nodes[task.cursor].id;
      assert(!gates.includes(node), '重复复核 ' + node);
      gates.push(node);
      await runtime.review({ id, expectedReviewId: task.reviewId, decision: 'approve' });
    } else if (task.status === 'completed') {
      assert.deepEqual(gates, ['requirements_check', 'design_check', 'development_check', 'accept']);
      return task;
    } else if (task.status !== 'running' && !advanceDevelopmentFixture(runtime, task)) {
      throw Error(task.error || '流程意外停止于 ' + task.nodes[task.cursor]?.name + ' ' + task.status);
    }
    await delay(25);
  }
  runtime.stop({ id });
  throw Error('等待生命周期技能验收超时');
}

async function verify(root) {
  const app = { getPath: () => root };
  const seen = new Set();
  const rule = '按需求编号逐项追踪至测试结果';
  const aiService = { async chat({ messages }) {
    const action = factorySopModelReply(messages);
    if (action.action === 'write' && fixtureDocs[action.path]) {
      assert(messages[0].content.includes(rule), action.path + ' 的模型未收到生命周期规范');
      const request = JSON.parse(messages[1].content).task;
      for (const label of stageRules[action.path]) {
        assert(request.includes(label), action.path + ' 缺少对应的阶段规则 ' + label);
      }
      action.content = fixtureDocs[action.path];
      for (const usage of action.skillUsage || []) {
        if (usage.id === skill.id) usage.purpose = '按 REQ-001 核对 ' + action.path + ' 的需求与验收依据';
      }
      seen.add(action.path);
    }
    if (action.action === 'write' && action.path === 'unit-test-description.md') {
      action.content = '# 单元测试说明\nTC-001 验证 DES-001。加载 sum.cjs，调用 sum(2, 3) 并断言返回 5。未执行。';
    }
    if (action.action === 'write' && action.path === 'development-plan.md') {
      const modules = [{ id:'sum', name:'后端加法模块', layers:['backend'], scope:'实现加法、测试和脚本入口', acceptance:'验证 2 + 3 等于 5', dependencies:[] }];
      action.content = '```json\n' + JSON.stringify({ modules }) + '\n```';
    }
    return JSON.stringify(action);
  }};
  const projects = createFactoryProjects({ app, aiService });
  const runtime = createFactoryRequirements({ app, projects });
  const { assets, sopTemplates } = runtime;
  const skill = assets.skillSave({ name:'software-lifecycle-docs', description:'生命周期文档', content:'# 文档规范\n' + rule });

  checkSnapshot(runtime.get(runtime.create(spec)), skill, false);
  const id = runtime.create(spec, undefined, { skillSnapshots:[skill] });
  checkSnapshot(runtime.get(id), skill, true);

  const template = sopTemplates.copy({ id: spec.workflowId });
  const { draft, revision } = sopTemplates.get(template);
  const roleId = draft.workflow.nodes.find(node => node.id === 'design').agentId;
  draft.roles.find(role => role.id === roleId).skills = [skill];
  const saved = sopTemplates.save({ id:template, draft, expectedRevision:revision });
  sopTemplates.publish({ id:template, expectedRevision:saved.revision });
  const manual = runtime.create({ ...spec, workflowId:template });
  assert.equal(roleSkills(runtime.get(manual), 'design').filter(item => item.id === skill.id).length, 1, '手选技能不应重复绑定');

  const task = await runFlow(runtime, id);
  assert.deepEqual([...seen].sort(), Object.values(documents).sort());
  for (const [nodeId, file] of Object.entries(documents)) {
    const doc = task.artifacts.find(item => item.nodeId === nodeId && item.path === file);
    assert(doc?.content.includes('REQ-001'), file + ' 缺少需求追踪');
    const run = task.workspace.runs.find(item => item.id === doc.runId);
    const loads = (run.loadedSkills || []).filter(item => item.id === skill.id);
    assert.deepEqual(loads.map(item => [item.revision, item.mode]), [[skill.revision, 'preload']], nodeId + ' 缺少预加载记录');
    const usage = (run.skillUsage || []).filter(item => item.id === skill.id);
    assert.equal(usage.length, 1, nodeId + ' 需有一条应用证据');
    assert.equal(usage[0].revision, skill.revision);
    assert.equal(usage[0].evidence?.target, file);
    assert(run.events.some(event => event.action === 'write' && event.phase === 'completed' && event.success &&
      event.turn === usage[0].evidence.turn && event.path === file), nodeId + ' 技能声明须关联成功的实际写入');
  }
  const delivery = task.workspace.runs.find(run=>run.artifactPath==='delivery.md');
  assert.match(delivery.request,/交付依据.*test-report\.md.*review\.md/);
  assert(delivery.request.includes(JSON.stringify(fixtureDocs['test-report.md'])), '交付节点直接收到本次测试报告');
  const builds = task.workspace.runs.filter(item => item.artifactPath === 'implementation.md');
  assert(builds.length > 0);
  for (const run of builds) {
    assert(!run.loadedSkills?.some(item => item.id === skill.id));
    assert(!run.skillUsage?.some(item => item.id === skill.id));
    assert(run.loadedSkills?.some(item => item.name === 'backend-development'), '保留开发阶段原有后端技能');
  }
  const test = task.artifacts.find(item => item.nodeId === 'test');
  const run = task.workspace.runs.find(item => test.checkRunIds.includes(item.id) && item.script === 'test');
  assert.equal(run?.exitCode, 0);
  assert.match(run.output, /(?:#|ℹ) pass 1\b/);

  const duplicate = assets.skillSave({ name:skill.name, description:'另一套文档规范', content:'# 另一套文档规范' });
  checkSnapshot(runtime.get(runtime.create(spec)), skill, false);
  const explicit = runtime.get(runtime.create({ ...spec, workflowId:template }));
  assert.deepEqual(roleSkills(explicit, 'design').filter(item => item.name === skill.name).map(item => item.id), [skill.id],
    '多个同名技能只使用角色中明确指定的版本');
  assets.skillState({ id:duplicate.id, expectedRevision:duplicate.revision, enabled:false });
  checkSnapshot(runtime.get(runtime.create(spec)), skill, false);
  assets.skillState({ id:skill.id, expectedRevision:skill.revision, enabled:false });
  checkSnapshot(runtime.get(runtime.create(spec)), skill, false);
  checkSnapshot(runtime.get(id), skill, true);
  console.log('生命周期文档技能验收通过，覆盖新建流程、四阶段预加载与写入证据、开发隔离、手选去重、禁用后新旧任务及真实 npm test。');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), '工厂生命周期技能-'));
verify(root).catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive:true, force:true }));
