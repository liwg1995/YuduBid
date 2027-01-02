const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryRequirements } = require('../electron/services/factoryRequirements.cjs');
const { factorySopModelReply, advanceDevelopmentFixture } = require('./factory-sop-model-fixture.cjs');
const evidence = require('../electron/services/factoryStageEvidence.cjs');

function verifyReceipts() {
  const earlier = '已执行 npm run test:tickets，通过。';
  assert.deepEqual(evidence.newScriptClaims(earlier+'\n实际执行 `npm run test:flow`，退出码 0，全部通过。', earlier), ['test:flow']);
  assert.deepEqual(evidence.newScriptClaims('下一阶段 npm test 需通过。npm run build 未执行。npm test 未通过。'), []);
  assert.deepEqual(evidence.newScriptClaims('npm test 已通过；npm run test:ui 通过'), ['test','test:ui']);
  assert.deepEqual(evidence.newScriptClaims('npm test 脚本本身被环境拒绝，实际执行 node --test 通过。'), []);
  const ok = { id: 'test-ok', script: 'test', exitCode: 0, status: 'passed', sourceHashBefore: 'A', sourceHashAfter: 'A' };
  const checks = runs => evidence.currentChecks(runs, 'A');
  assert.deepEqual(checks([ok]), [ok]);
  assert.deepEqual(checks([ok, { ...ok, status: 'failed', exitCode: 1 }]), []);
  assert.deepEqual(checks([{ ...ok, sourceHashBefore: 'B' }]), []);
  assert.deepEqual(checks([{ ...ok, sourceHashAfter: 'B' }]), []);
  assert.deepEqual(checks([{ ...ok, script: 'lint' }]), []);
  assert.deepEqual(checks([{ ...ok, command: 'echo passed' }]), []);
  assert.deepEqual(checks([{ ...ok, output: 'TAP version 13\n1..0\n# tests 0\n# pass 0\n' }]), []);
  assert.deepEqual(checks([{ ...ok, output: '# tests 1\n# pass 0\n# skipped 1\n' }]), []);
  assert.deepEqual(checks([{ ...ok, output: '# tests 2\n# pass 1\n# fail 1\n' }]), []);
  assert(evidence.rejectsApproval('## 评审结论：**REJECT**'));
  assert(evidence.rejectsApproval('## 结论\n\n**REJECT（需修复后重新评审）**。'));
  assert(!evidence.rejectsApproval('未发现需要 REJECT 的阻断项。'));
  assert(evidence.rejectsApproval('decision: changes（非阻塞）'));
  assert(!evidence.rejectsApproval('## Changes made'));
  const scope = { implementation:['source/sum.cjs'], test:['source/sum.test.cjs'] };
  assert.equal(evidence.reviewIssues(scope, ['requirement.md', 'source/package.json']).length, 2);
  assert.equal(evidence.reviewIssues(scope, ['source/sum.cjs']).length, 1);
  assert.equal(evidence.reviewIssues(scope, ['./source/sum.cjs', 'source/sum.test.cjs']).length, 0);
}

function verifyFullStackReview(root) {
  const projectRoot = path.join(root, '联调项目');
  const server = 'source/server.cjs', ui = 'source/server/public/app.js', test = 'source/server.test.cjs';
  const page = 'source/public/index.html', style = 'source/public/styles.css';
  const run = {
    id:'development',
    writtenFiles:[server, test, page, style, 'source/public/removed.js'],
    events:[{ action:'command', fileChanges:[{ file:ui, after:'document.querySelector("main")' }] }],
  };
  const task = {
    workflow:{ nodes:[{ id:'implement' }] },
    artifacts:[{ id:'report', nodeId:'implement', runId:run.id }],
  };
  function scope(runs) {
    return evidence.reviewScope(task, { root:projectRoot, runs });
  }
  for (const file of [server, ui, test, page, style, 'source/public/globe.png', 'source/lib/math.js', 'source/lib/helper.ts']) {
    const target = path.join(projectRoot, file);
    fs.mkdirSync(path.dirname(target), { recursive:true });
    fs.writeFileSync(target, '// fixture', 'utf8');
  }
  const full = scope([run]);
  assert.deepEqual(full.implementation.slice(0,2), [ui, server], '向评审模型优先提示两端实际源码');
  assert.equal(evidence.reviewIssues(full, ['source/package.json']).length, 3);
  assert.match(evidence.reviewIssues(full, [server, test, page, style])[0], /前端实现源码.*public\/app\.js/);
  assert.match(evidence.reviewIssues(full, [ui, test])[0], /后端实现源码.*server\.cjs/);
  assert.match(evidence.reviewIssues(full, [server, ui])[0], /测试用例/);
  assert.deepEqual(evidence.reviewIssues(full, [server, './'+ui, test]), []);
  const inline = scope([{ id:run.id, writtenFiles:run.writtenFiles }]);
  assert.deepEqual(evidence.reviewIssues(inline, [server, page, test]), [], '内联脚本可核对页面本身');
  const generic = scope([{ id:run.id, writtenFiles:['source/lib/math.js', 'source/lib/helper.ts', 'source/public/globe.png', test] }]);
  assert.deepEqual(evidence.reviewIssues(generic, ['source/lib/math.js', test]), [], '不能只凭 JS 或 TS 的扩展名推断前后端');
  assert.equal(evidence.reviewIssues(generic, ['source/public/globe.png', test]).length, 1);
  task.developmentPlan = {
    modules:[{ id:'ui', layers:['frontend'] }, { id:'api', layers:['backend'] }],
    batches:[{ id:'a', moduleIds:['ui'] }, { id:'b', moduleIds:['api'] }],
  };
  task.attempts = [{ nodeId:'implement', batchId:'a', runId:run.id }, { nodeId:'implement', batchId:'b', runId:'server' }];
  task.artifacts.push({ id:'report2', nodeId:'implement', runId:'server' });
  const split = scope([{ id:run.id, writtenFiles:['source/lib/helper.ts'] }, { id:'server', writtenFiles:['source/lib/math.js', test] }]);
  assert.match(evidence.reviewIssues(split, ['source/lib/math.js', test])[0], /前端实现源码.*helper\.ts/);
  assert.deepEqual(evidence.reviewIssues(split, ['source/lib/helper.ts', 'source/lib/math.js', test]), []);
}

async function verifyFlow(root) {
  const app = { getPath: () => root };
  let edited = false;
  let deliveryWrite = false;
  let serverCreated = false;
  const aiService = {
    chat: async ({ messages, responseMetaCallback }) => {
      responseMetaCallback?.({ usage:{ prompt_tokens:60,completion_tokens:10,total_tokens:70 } });
      const task = JSON.parse(messages[1].content).task;
      const phase = task.match(/当前节点：([^。]+)/)?.[1];
      if (phase === '独立评审') assert(task.includes('在评审通过后才执行全量测试'));
      if (phase === '测试验证') assert(task.includes('与编码前的测试用例编号逐项对应'));
      const actions = messages.filter(message => message.role === 'assistant').map(message => JSON.parse(message.content));
      // 第一次评审只读文档便尝试批准，收到拒绝回执后再读源文件。
      const firstApproval = phase === '独立评审' && !actions.some(item => item.action === 'finish');
      const action = factorySopModelReply(firstApproval
        ? messages.map(message => ({ ...message, content: message.content.replace('本次代码评审', '评审') }))
        : messages);
      if (phase === '开发实现' && !serverCreated) {
        serverCreated = true;
        return JSON.stringify({ action:'write', path:'source/server.cjs', expectedHash:null, content:"module.exports = require('./sum.cjs');" });
      }
      if (phase === '独立评审') {
        // 复评仅读到旧报告，不能把已修复的问题直接判为本轮阻塞项。
        if (edited && firstApproval && action.action === 'finish') {
          return JSON.stringify({ action:'finish', summary:'旧报告需返工', decision:'changes', issues:['只读了旧报告'] });
        }
        if (action.action === 'read_many') action.files.push({ path:'source/server.cjs' });
        if (edited && actions.filter(item => item.action === 'finish').length === 2 &&
            !actions.some(item => item.path === 'source/public/calc.js')) {
          return JSON.stringify({ action:'read', path:'source/public/calc.js' });
        }
      }
      if (action.action === 'write' && action.path === 'source/package.json') {
        action.content = JSON.stringify({ scripts: { 'test:unit':'node --test sum.test.cjs', lint:'node --check sum.cjs' } });
      }
      if (phase === '测试验证') {
        if (!edited) {
          edited = true;
          return JSON.stringify({ action:'write', path:'source/public/calc.js', expectedHash:null, content:'document.title = "加法";' });
        }
        if (action.action === 'run') action.script = 'lint';
        if (action.action === 'finish' && actions.some(item => item.action === 'finish')) {
          if (!actions.some(item => item.script === 'test:unit')) return JSON.stringify({ action:'run', script:'test:unit' });
        }
      }
      if (phase === '交付汇总' && !deliveryWrite) {
        assert(!task.includes('代码已由「发起 MR」节点提交'));
        assert(task.includes('"script":"test:unit","exitCode":0'));
        deliveryWrite = true;
        return JSON.stringify({ action:'write', path:'source/forbidden.cjs', expectedHash:null, content:'module.exports = 0;' });
      }
      return JSON.stringify(action);
    },
  };
  const projects = createFactoryProjects({ app, aiService });
  const runtime = createFactoryRequirements({ app, projects });
  const id = runtime.create({ title:'校验加法模块', description:'实现加法并验证', acceptanceCriteria:['相加结果正确'], tokenBudget:1, workflowId:'generic-backend-delivery', sourceMode:'new', executor:'model' });
  let checkedPendingBatch = false;
  async function wait() {
    for (let n = 0; n < 900; n++) {
      const task = runtime.get(id);
      if (!checkedPendingBatch && task.status === 'paused' && task.developmentPlan?.status === 'review') {
        const stale = path.join(task.workspace.root, 'source', 'stale.cjs');
        fs.writeFileSync(stale, 'module.exports = 13;', 'utf8');
        assert.throws(() => runtime.developmentUpdate({ id, expectedRevision:task.developmentPlan.revision, action:'approve' }), /源码在核验后发生变化/);
        fs.unlinkSync(stale);
        checkedPendingBatch = true;
      }
      if (task.status !== 'running' && !advanceDevelopmentFixture(runtime,task)) return task;
      await delay(30);
    }
    throw Error('流程未能在预期时间内结束');
  }
  runtime.start({ id });
  let task = await wait();
  assert.equal(task.budgetPause,true,task.error || task.status);
  assert(task.metrics.total>=70);
  assert.throws(()=>runtime.start({id}),/调整预算/);
  runtime.start({id,tokenBudget:0});
  task=await wait();
  assert.equal(task.status, 'waiting', task.error);
  assert(checkedPendingBatch);
  const failures = task.workspace.runs.flatMap(run => run.events || [])
    .filter(event => event.action === 'delivery-check' && event.success === false);
  assert(failures.some(event => event.output.includes('实现源码')), '未读实现便批准必须被拒绝');
  assert(failures.some(event => event.output.includes('前端实现源码') && !event.output.includes('后端实现源码')),
    '测试修复引入前端实现后，重审仅读后端及用例不应获批');
  assert(failures.some(event => event.output.includes('test:unit')), '只有 lint 不算完成测试');
  const reviews = task.artifacts.filter(item => item.nodeId === 'review');
  const tests = task.artifacts.filter(item => item.nodeId === 'test');
  assert.equal(reviews.length, 2);
  assert.equal(tests.length, 2);
  assert(task.invalidatedArtifactIds.includes(reviews[0].id));
  assert(task.invalidatedArtifactIds.includes(tests[0].id));
  assert.notEqual(reviews[0].sourceHash, reviews[1].sourceHash);
  assert.equal(reviews[1].sourceHash, tests[1].sourceHash);
  assert.throws(() => evidence.assertTested(task, reviews[0].sourceHash), /独立评审/);
  for (const test of tests) {
    const receipts = task.workspace.runs.filter(run => test.checkRunIds.includes(run.id));
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].script, 'test:unit');
    assert.equal(receipts[0].exitCode, 0);
    assert.match(receipts[0].output, /sum/);
  }
  const changed = path.join(task.workspace.root, 'source', 'changed.cjs');
  fs.writeFileSync(changed, 'module.exports = 42;', 'utf8');
  const approve = () => runtime.review({ id, expectedReviewId:task.reviewId, decision:'approve' });
  await assert.rejects(approve(), /工作区已变化/);
  fs.unlinkSync(changed);
  await assert.rejects(approve(), /AC-1/);
  const snapshot=await runtime.acceptance({id,action:'inspect'});
  const entry={id,action:'manual',expectedHash:snapshot.sourceHash,caseId:'AC-1',expectedReviewId:task.reviewId,actual:'1 + 2 = 3'};
  await assert.rejects(runtime.acceptance({...entry,passed:true,expectedReviewId:'old'}),/交付复核/);
  await assert.rejects(runtime.acceptance({...entry,passed:true,expectedHash:'old'}),/源码已变化/);
  await runtime.acceptance({...entry,passed:false,actual:'需要重新验证'});
  await assert.rejects(approve(), /AC-1/);
  await runtime.acceptance({...entry,passed:true});
  assert.equal(runtime.progress(id).criteria[0].history.length,2);
  await approve();
  task = await wait();
  assert.equal(task.status, 'completed', task.error);
  assert(deliveryWrite);
  assert(!fs.existsSync(path.join(task.workspace.root, 'source', 'forbidden.cjs')));
  assert.equal(task.reviewedSourceHash, tests[1].sourceHash);
  console.log('交付证据校验通过，覆盖无源码评审、前后端漏读、测试脚本选择及空回执、测试修复后重审重测、过期验收和交付阶段只写报告。');
}

(async () => {
  verifyReceipts();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工厂交付证据-'));
  try {
    verifyFullStackReview(root);
    await verifyFlow(root);
  }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
