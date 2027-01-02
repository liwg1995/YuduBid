// node --test scripts/verify-blind-engine-close.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const childProcess = require('node:child_process');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '暗标进程-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = { getPath: () => root, getAppPath: () => root };
  const rid = { darwin: 'osx', win32: 'win' }[process.platform] || 'linux';
  const dir = path.join(root, 'vendor', 'openxmlhelper', rid + '-' + process.arch);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, process.platform === 'win32' ? 'openxmlhelper.exe' : 'openxmlhelper'), '', 'utf8');
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: () => child.emit('close', null, 'SIGTERM'),
  });
  t.mock.method(childProcess, 'spawn', () => child);
  const enginePath = require.resolve('../electron/services/blind-check-upstream/engine.cjs');
  delete require.cache[enginePath];
  t.after(() => { delete require.cache[enginePath]; });
  const engine = require(enginePath).createBlindEngine({ app });
  const jobs = path.join(root, 'workspace', 'openxml-jobs');
  return { engine, child, jobs };
}

test('暗标引擎先退出且写管道断开时，等待最后的中文错误信息，隐藏路径和凭据', async t => {
  const { engine, child, jobs } = setup(t);
  const task = engine.runBlindCheck({});
  child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  child.emit('exit', 9);
  await new Promise(resolve => setImmediate(resolve));
  const diagnostic = Buffer.from('无法加载组件 C:\\内部\\投标书.docx\n失败位置 /Users/test/报价.docx\nAuthorization: Bearer sample');
  child.stderr.write(diagnostic.subarray(0, 1));
  child.stderr.end(diagnostic.subarray(1));
  child.emit('close', 9);
  await assert.rejects(task, error => {
    assert.match(error.message, /退出码 9.*无法加载组件/);
    assert.doesNotMatch(error.message, /内部|投标书|报价|sample|Users/);
    return true;
  });
  assert.deepEqual(fs.readdirSync(jobs), []);
});

test('异常信号和过长的诊断信息不会淹没错误提示', async t => {
  const { engine, child } = setup(t);
  const task = engine.runBlindCheck({});
  child.stderr.end('故障信息'.repeat(3000) + '\n最后一条原因');
  child.emit('close', null, 'SIGILL');
  await assert.rejects(task, error => /SIGILL.*最后一条原因/.test(error.message) && error.message.length < 550);
});

test('用户取消优先于进程退出错误，并清除任务文件', async t => {
  const { engine, jobs } = setup(t);
  const controller = new AbortController();
  const task = engine.runBlindCheck({}, { signal: controller.signal });
  controller.abort(new Error('用户已取消检查'));
  await assert.rejects(task, /用户已取消检查/);
  assert.deepEqual(fs.readdirSync(jobs), []);
});
