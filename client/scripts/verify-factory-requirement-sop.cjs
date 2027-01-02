const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { factorySopModelReply } = require('./factory-sop-model-fixture.cjs');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '需求SOP回归-'));
  const app = { getPath: () => root };
  const aiService = { chat: async ({ messages }) => JSON.stringify(factorySopModelReply(messages)) };
  const projects = createFactoryProjects({ app, aiService });
  const req = createFactoryRequirements({ app, projects });

  // 只推进开发计划与分批确认。交付复核必须停下来，由各用例显式决定通过或退回。
  async function wait(id) {
    for (let n = 0; n < 600; n++) {
      const task = req.get(id);
      const plan = task.developmentPlan;
      if (task.status === 'paused' && plan && !task.pendingDecision) {
        assert.equal(task.nodes[task.cursor].id, 'implement');
        const expectedRevision = plan.revision;
        if (plan.status === 'ready') {
          assert.equal(task.attempts.at(-1).kind, 'development-plan');
          assert(fs.existsSync(path.join(task.workspace.root, 'development-plan.md')));
          assert(plan.modules.length >= 2);
          await req.developmentUpdate({ id, expectedRevision, action: 'start', mode: 'all' });
        } else {
          assert.equal(plan.status, 'review', task.error);
          assert.equal(plan.batches.at(-1).status, 'review');
          await req.developmentUpdate({ id, expectedRevision, action: 'approve' });
        }
      } else if (task.status !== 'running') {
        return task;
      }
      await delay(30);
    }
    throw Error('等待需求流程超时');
  }

  function verifyDevelopment(task) {
    assert.equal(task.status, 'waiting', task.error);
    assert.equal(task.nodes[task.cursor].id, 'accept');
    assert(task.reviewId);
    const plan = task.developmentPlan;
    assert.equal(plan.status, 'completed');
    assert(plan.modules.every(item => item.status === 'completed'));
    assert(plan.batches.length >= 2);
    assert(plan.batches.every(item => item.status === 'completed' && item.decision === 'approve'));
    assert(task.workspace.runs.some(item => item.skillUsage?.length));
    assert(task.workspace.runs.some(item => item.parentRunId && item.script === 'test' && item.exitCode === 0));
    assert.equal(fs.readFileSync(path.join(task.workspace.root, 'source', 'sum.cjs'), 'utf8'), 'module.exports=(a,b)=>a+b;');
  }

  try {
    const backend = req.workflows()[0];
    assert.deepEqual(backend.nodes.map(node => node.id), ['clarify', 'design', 'implement', 'review', 'test', 'accept', 'mr', 'deliver']);
    assert.equal(backend.nodes[5].name, '交付复核');
    assert.throws(() => req.create({ title: '修复', description: '修复错误', workflowId: 'issue-fix-production', sourceMode: 'new' }), /必须/);

    const id = req.create({ title: '从零实现加法', description: '编写可测试的加法模块', workflowId: 'generic-backend-delivery', sourceMode: 'new' });
    assert.equal(req.get(id).workspace, undefined);
    req.start({ id });
    let task = await wait(id);
    verifyDevelopment(task);
    assert.deepEqual(task.artifacts.map(item => item.nodeId), [
      'clarify', 'design', ...task.developmentPlan.batches.map(() => 'implement'), 'review', 'test',
    ]);
    assert.throws(() => projects.startCoding({ id: task.workspace.id, request: '绕过需求运行' }), /需求标准流程/);

    const firstReview = task.reviewId;
    const firstTests = task.workspace.runs.filter(item => item.script === 'test').map(item => item.id);
    await req.review({ id, expectedReviewId: firstReview, decision: 'return', note: '重新核对实现与测试' });
    task = await wait(id);
    verifyDevelopment(task);
    assert.equal(task.attempts.filter(item => item.nodeId === 'clarify').length, 1);
    assert.equal(task.reviews.at(-1).targetNodeId, 'implement');
    assert(task.workspace.runs.some(item => item.script === 'test' && item.exitCode === 0 && !firstTests.includes(item.id)));
    assert.notEqual(task.reviewId, firstReview);
    await assert.rejects(req.review({ id, expectedReviewId: firstReview, decision: 'approve' }), /复核阶段已更新/);
    await req.review({ id, expectedReviewId: task.reviewId, decision: 'approve', note: '个人复核通过' });
    task = await wait(id);
    assert.equal(task.status, 'completed', task.error);
    assert.equal(task.artifacts.at(-2).path, 'mr-body.md');
    assert.equal(task.artifacts.at(-1).path, 'delivery.md');
    assert(task.artifacts.at(-2).content.includes('未推送'));

    const product = req.create({ title: '产品方案', description: '编制方案', workflowId: 'generic-product-delivery', sourceMode: 'new' });
    req.start({ id: product });
    let productTask = await wait(product);
    assert.equal(productTask.status, 'waiting', productTask.error);
    assert(!productTask.attempts.some(item => ['implement', 'test'].includes(item.nodeId)));
    await req.review({ id: product, expectedReviewId: productTask.reviewId, decision: 'approve' });
    productTask = await wait(product);
    assert.equal(productTask.status, 'completed', productTask.error);
    assert(!productTask.artifacts.some(item => item.nodeId === 'mr'));

    const source = path.join(root, '原项目');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'existing.txt'), '原始源码', 'utf8');
    fs.writeFileSync(path.join(source, '.env'), 'secret', 'utf8');
    const selecting = createFactoryProjects({ app, aiService, dialog: { showOpenDialog: async () => ({ filePaths: [source] }) } });
    const sourceProject = await selecting.open();
    const second = req.create({
      title: '修改已有项目', description: '增加加法模块', workflowId: 'generic-backend-delivery',
      sourceMode: 'existing', sourceProjectId: sourceProject.id,
    });
    req.start({ id: second });
    const other = await wait(second);
    verifyDevelopment(other);
    assert.equal(fs.readFileSync(path.join(source, 'existing.txt'), 'utf8'), '原始源码');
    assert.equal(fs.readFileSync(path.join(other.workspace.root, 'source', 'existing.txt'), 'utf8'), '原始源码');
    assert(!fs.existsSync(path.join(other.workspace.root, 'source', '.env')));
    assert(!fs.existsSync(path.join(source, 'sum.cjs')));
    req.stop({ id: second });
    console.log('需求流程回归通过，覆盖模板顺序、源码隔离、分批开发、真实 npm 测试、复核退回与重新验收、过期复核保护和本地交付。');
  } finally {
    for (const item of req.list()) {
      if (['running', 'waiting'].includes(item.status)) {
        try { req.stop({ id: item.id }); } catch { /* 可能已结束 */ }
      }
    }
    await delay(100);
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
