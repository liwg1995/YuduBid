const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { parsePlan } = require('../electron/services/factoryDevelopmentBatches.cjs');
const { progressRun } = require('../electron/services/factoryProgressSnapshot.cjs');
const { reviewScope, reviewIssues } = require('../electron/services/factoryStageEvidence.cjs');
const { factorySopModelReply } = require('./factory-sop-model-fixture.cjs');

function verifyPlanChecks() {
  const module = { id:'quotes', name:'报价', scope:'整数运算', acceptance:'核对报价边界' };
  const parse = checks => parsePlan(JSON.stringify({ modules:[{ ...module, checks }] })).modules[0].checks;
  assert.deepEqual(parse([' npm test ', 'npm run test:unit', 'test', 'test:unit', 'lint']),
    ['test', 'test:unit', 'lint'], '仅保留脚本名，规范化后再去重');
  for (const command of ['npm test && npm run lint', 'npm run test:unit; npm test',
    'npm test | npm run build', 'npm test\nnpm run lint', 'npm run test:unit -- --watch']) {
    assert.throws(() => parse([command]), /checks.*脚本名/, command);
  }
}

function verifyProgress() {
  const at = '2026-01-02T03:04:05.000Z';
  const started = { action:'model', phase:'started', at };
  const tool = { action:'read', phase:'completed', success:true, path:'source/quotes.cjs' };
  const snapshot = (events, status = 'running') => progressRun({ id:'run', status, events });
  const pending = snapshot([tool, started]);
  assert.equal(pending.modelPendingSince, at, '轻量快照必须保留当前模型等待起点');
  assert.equal(pending.eventCount, 1);
  assert.deepEqual(pending.events.map(event => event.action), ['read']);
  assert.equal(snapshot([started, { ...started, phase:'completed' }]).modelPendingSince, undefined);
  assert.equal(snapshot([started, tool]).modelPendingSince, undefined);
  assert.equal(snapshot([started], 'interrupted').modelPendingSince, undefined);
  assert.equal(snapshot([]).modelPendingSince, undefined);
}

function verifyResumedReview(root) {
  const folder = path.join(root, '分批续写');
  fs.mkdirSync(path.join(folder, 'source'), { recursive:true });
  const runs = [
    ['previous', 'older', 'passed', 'source/previous.cjs'],
    ['superseded', 'active', 'passed', 'source/superseded.cjs'],
    ['interrupted', 'active', 'interrupted', 'source/quotes.cjs', 'source/quotes.test.cjs'],
    ['resumed', 'active', 'passed', 'implementation.md'],
  ];
  const project = { root:folder, runs:runs.map(([id, , status, ...writtenFiles]) => {
    for (const file of writtenFiles) fs.writeFileSync(path.join(folder, file), 'module.exports = 1;', 'utf8');
    return { id, status, writtenFiles };
  }) };
  const task = {
    workflow:{ nodes:[{ id:'implement' }] },
    attempts:runs.map(([runId, batchId]) => ({ nodeId:'implement', runId, batchId })),
    artifacts:runs.filter(([, , status]) => status === 'passed')
      .map(([runId]) => ({ id:'doc-' + runId, nodeId:'implement', runId })),
    invalidatedArtifactIds:['doc-previous', 'doc-superseded'],
  };
  const scope = reviewScope(task, project);
  assert.deepEqual(scope, { implementation:['source/quotes.cjs'], test:['source/quotes.test.cjs'] },
    '续写只补报告时应沿用同批次中断前的源码和用例，排除仍在磁盘上的失效记录');
  assert.equal(reviewIssues(scope, ['implementation.md', 'source/superseded.cjs']).length, 2);
  assert.deepEqual(reviewIssues(scope, ['source/quotes.cjs', 'source/quotes.test.cjs']), []);
}

async function verify(root) {
  verifyPlanChecks();
  verifyProgress();
  verifyResumedReview(root);
  const app = { getPath: () => root };
  let missing = true, correction = false, sawReturn = false, downstream = false;
  const note = '核对整数范围，只改需求说明';
  const aiService = { async chat({ messages, progressLabel }) {
    const { task } = JSON.parse(messages[1].content);
    if (task.startsWith('当前节点：需求规格说明')) {
      assert.equal(progressLabel, '需求规格');
      if (missing) {
        missing = false;
        return JSON.stringify({ action: 'finish', summary: '已生成需求说明' });
      }
      if (messages.at(-1).content.includes('本轮尚未保存完整的阶段文档：requirement.md')) correction = true;
      if (task.includes(note)) sawReturn = true;
    } else if (task.startsWith('当前节点：软件设计说明')) {
      downstream = true;
      assert(!task.includes(note), '上次已复核的返工要求不应再约束后续节点');
    }
    const action = factorySopModelReply(messages);
    if (action.action === 'write' && action.path === 'requirement.md') {
      if (task.includes(note)) {
        assert(messages[0].content.includes('已有，先 read'));
        action.expectedHash = '@read';
      } else {
        assert(messages[0].content.includes('新建，write'));
        action.expectedHash = 'null';
      }
    }
    return JSON.stringify(action);
  }};
  const projects = createFactoryProjects({ app, aiService });
  const runtime = createFactoryRequirements({ app, projects });
  const id = runtime.create({ title: '报价核验', description: '仅开发后端报价模块', workflowId:'personal-full-delivery', sourceMode:'new', executor:'model' });
  async function wait(stage) {
    for (let i = 0; i < 400; i++) {
      const task = runtime.get(id);
      if (task.status !== 'running') {
        assert.equal(task.status, 'waiting', task.error);
        assert.equal(task.nodes[task.cursor].id, stage);
        return task;
      }
      await delay(25);
    }
    throw Error('等待阶段超时 '+stage);
  }
  runtime.start({ id });
  const first = await wait('requirements_check');
  assert(correction);
  assert.equal(first.attempts.length, 1, '缺件后应原地补写');
  assert(first.workspace.runs[0].events.some(event => event.action==='delivery-check' && !event.success));
  assert(first.artifacts[0].content.trim());
  await runtime.review({ id, expectedReviewId:first.reviewId, decision:'return', note });
  const second = await wait('requirements_check');
  assert(sawReturn);
  await runtime.review({ id, expectedReviewId:second.reviewId, decision:'approve' });
  const design = await wait('design_check');
  assert(downstream);
  assert.equal(design.reviews[0].note, note);
  assert(!design.note);
  assert.equal(design.nodes.find(node => node.id === 'mr').name, '准备交付说明');
  runtime.stop({id});
  console.log('已验证开发计划脚本规范、模型等待进度、分批中断续写后的评审范围、单文档缺件补写、阶段标签、返工约束及历史意见保留。');
}

const root = fs.mkdtempSync(path.join(os.tmpdir(),'工厂阶段产物-'));
verify(root).catch(error => { console.error(error);process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive:true, force:true }));
