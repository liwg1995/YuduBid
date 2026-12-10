const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { batchChecks, checkpointForModule, deferredScriptForOperation } = require('../electron/services/factoryDevelopmentBatches.cjs');
const { runFactoryModelCoding } = require('../electron/services/factoryModelCoding.cjs');
const { proposeRecovery, blockedRecovery } = require('../electron/services/factoryExecutionRecovery.cjs');
const { factoryExecutionEnvironment } = require('../electron/services/factoryExecutionEnvironment.cjs');
const { createFullAccessTools } = require('../electron/services/factoryFullAccessTools.cjs');

(async () => {
  const task = { runtime: 'native', workflow: { nodes: [{ id: 'test', type: 'agent' }] },
    developmentPlan: { modules: [{ id: 'headteacher-frontend', previewRoute: '/head-teacher/scores' }] } };
  const batch = { moduleIds: ['headteacher-frontend'] };
  const scripts = ['build', 'test:e2e', 'test:headteacher-frontend'].map(name => ({ name }));
  const policy = batchChecks(task, batch, scripts);
  assert.deepEqual(policy, { scripts: ['test:headteacher-frontend', 'build'], retry: [], deferred: ['test:e2e'] }, '旧计划没有 checks/checksToRetry 也必须识别全项目测试');
  const oldFailure = { action: 'run', script: 'test:e2e', output: '教师端断言失败', exitCode: 1 };
  const old = { lastFailure: oldFailure, recovery: { reason: '连续32次操作未保存有效产物', diagnosticCode: 'FACTORY_FOCUSED_VERIFICATION', evidence: { lastFailure: oldFailure } },
    operations: [{ action: 'run', script: 'test:e2e' }, { action: 'read', path: 'source/frontend/HeadTeacher.vue' }] };
  const cleaned = checkpointForModule(old, policy, { sourceHash: 'current-source' });
  assert.equal(cleaned.lastFailure, undefined);
  assert.equal(cleaned.historicalFailure, undefined, '延期检查不能经历史提示再次带回本批');
  assert.equal(cleaned.recovery, undefined);
  assert.equal(cleaned.operations.length, 1);
  assert.equal(old.lastFailure, oldFailure, '不改写原始历史记录');
  assert.equal(deferredScriptForOperation({ command: 'npm run test:e2e -- --runInBand' }, policy.deferred), 'test:e2e');
  assert.equal(deferredScriptForOperation({ command: 'npm run test:e2e -- --testNamePattern "TC-HEAD"' }, policy.deferred), undefined, '本批定向检查仍可执行');
  assert.equal(deferredScriptForOperation({ command: 'npm run test:e2e; echo --testNamePattern TC-HEAD' }, policy.deferred), 'test:e2e', '后续命令不能伪装成定向参数');
  assert.equal(deferredScriptForOperation({ command: 'npx jest --config test/jest-e2e.json -t TC-HEAD' }, policy.deferred), undefined);
  assert.deepEqual(batchChecks({ ...task, workflow: { nodes: [] } }, batch, scripts).deferred, [], '没有后续测试阶段时不自动延期');
  const scopedFailure = { action: 'run', script: 'test:headteacher-frontend', sourceHashBefore: 'before', sourceHashAfter: 'before', output: '本批断言失败' };
  const scopedCheckpoint = { lastFailure: scopedFailure, recovery: { diagnosticCode: 'FACTORY_FOCUSED_VERIFICATION', evidence: { lastFailure: scopedFailure } } };
  assert.equal(checkpointForModule(scopedCheckpoint, policy, { sourceHash: 'before' }).lastFailure, scopedFailure);
  const stale = checkpointForModule(scopedCheckpoint, policy, { sourceHash: 'after' });
  assert.equal(stale.lastFailure, undefined);
  assert.equal(stale.recovery, undefined);
  assert.equal(stale.historicalFailure, scopedFailure);
  const targetedFailure={action:'command',command:'npm run test:e2e -- --testNamePattern TC-HEAD',sourceHashBefore:'before',sourceHashAfter:'before'};
  const targetedCheckpoint={lastFailure:targetedFailure,recovery:{focusFile:'source/test/e2e.spec.ts',evidence:{lastFailure:targetedFailure}}};
  assert(checkpointForModule(targetedCheckpoint,policy,{sourceHash:'before'}).recovery,'当前版本的定向失败和相关测试文件定位必须保留');

  let content = 'function updateScore() {\n  return false;\n}\n', writes = 0, turns = 0;
  const tools = {
    read: file => ({ file, hash: writes ? 'after' : 'current', content }),
    write: action => { assert.equal(action.expectedHash, 'current'); content = action.content; writes++; return { file: action.path, hash: 'after', content }; },
  };
  const result = await runFactoryModelCoding({ request: '修复当前模块', automaticRoutine: true, signal: new AbortController().signal, onStep: () => {}, tools,
    aiService: { chat: async ({ messages }) => {
      switch (++turns) {
        case 1: return JSON.stringify({ action: 'replace', path: 'service.ts', expectedHash: 'old', find: 'return wrong;', replacement: 'return true;' });
        case 2: {
          assert.equal(writes, 0);
          const receipt = JSON.parse(messages.at(-1).content).toolResult;
          assert.equal(receipt.editRecovery.hash, 'current');
          assert(receipt.editRecovery.candidates.some(item => item.excerpt.includes('return false;')));
          return JSON.stringify({ action: 'replace', path: 'service.ts', expectedHash: 'current', find: 'return false;', replacement: 'return true;' });
        }
        default: return JSON.stringify({ action: 'finish', summary: '已按实际原文修正' });
      }
    } },
  });
  assert.equal(result, '已按实际原文修正'); assert.equal(writes, 1); assert(content.includes('return true;'));
  let attempts = 0, checkpoint;
  await assert.rejects(runFactoryModelCoding({ request: '修复当前模块', automaticRoutine: true, signal: new AbortController().signal,
    onStep: () => {}, onCheckpoint: value => { checkpoint = value; },
    tools: { read: file => ({ file, hash: 'v1', content: 'actual();\nactual();\n' }), write: () => { throw Error('失败替换不得调用写入'); } },
    aiService: { chat: async () => JSON.stringify({ action: 'replace', path: 'repeat.ts', expectedHash: 'v1', find: ++attempts === 1 ? 'missing();' : 'actual();', replacement: 'changed();' }) },
  }), error => error.code === 'FACTORY_ROUTINE_BLOCKED' && error.recovery.diagnosticCode === 'FACTORY_EDIT_BLOCKED' && error.message.includes('修改未保存'));
  assert.equal(attempts, 3, '连续失败在三次内停止，不再重启一轮无效修复');
  assert.equal(checkpoint.editFailures[0][1].count, 3);

  const wait = await proposeRecovery({ error: Object.assign(Error('本轮未取得进展'), { code: 'FACTORY_STALLED' }), automaticRoutine: true,
    previousFailure: oldFailure, events: [{ action: 'command', phase: 'completed', success: false, command: 'npm test', exitCode: 127, output: 'npm: command not found' }] });
  assert.equal(wait.question.recovery.diagnosticCode, 'FACTORY_RUNNER_MISSING');
  assert(blockedRecovery(wait, { routineDecisionMode: 'delegate' }, true).message.includes('运行环境异常'));

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), '命令环境 中文-'));
  try {
    const guiEnvironment = { ...process.env, PATH: process.platform === 'win32' ? process.env.PATH : '/usr/bin:/bin' };
    const env = factoryExecutionEnvironment(guiEnvironment);
    if (process.platform !== 'win32') assert(env.PATH.split(path.delimiter).includes('/usr/local/bin'));
    const shell = createFullAccessTools({ root: directory, signal: new AbortController().signal, environment: guiEnvironment });
    const receipt = await shell.command({ command: 'node --version && npm --version' });
    assert.equal(receipt.status, 'passed', receipt.output || receipt.error);
    const windows = factoryExecutionEnvironment({ Path: 'C:\\Node;C:\\Node', APPDATA: 'C:\\用户\\AppData' }, { platform: 'win32', home: 'C:\\用户' });
    assert.equal(Object.keys(windows).filter(key => key.toLowerCase() === 'path').length, 1);
    assert(windows.PATH.includes('C:\\用户\\AppData\\npm'));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  console.log('停滞回归通过：旧计划范围过滤、旧源码回执隔离、定向测试保留、实际片段修正、修改失败有界停止、环境错误分类及 GUI PATH 下真实 node/npm 命令。');
})().catch(error => { console.error(error); process.exitCode = 1; });
