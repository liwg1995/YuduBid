'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { copyWorkspaceFile, copyWorkspaceFileSync } = require('../electron/utils/workspaceCopy.cjs');
const { createRenderWindowQueue } = require('../electron/services/renderWindowQueue.cjs');

async function checkFiles() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '只读副本-'));
  const source = path.join(dir, '只读原文件.docx');
  const target = path.join(dir, '副本.docx');
  try {
    fs.writeFileSync(source, '原文');
    fs.chmodSync(source, 0o400);
    fs.writeFileSync(target, '旧副本');
    for (const copy of [copyWorkspaceFileSync, copyWorkspaceFile]) {
      await assert.rejects(async () => copy(source, source), /与原文件路径相同/);
      fs.chmodSync(target, 0o400);
      await copy(source, target);
      assert.equal(fs.readFileSync(target, 'utf8'), '原文');
      assert(fs.statSync(target).mode & 0o200);
      if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o077, 0);
      fs.writeFileSync(target, '修改后的内容');
      assert.equal(fs.statSync(source).mode & 0o200, 0);
      assert.equal(fs.readFileSync(source, 'utf8'), '原文');
    }
    await assert.rejects(copyWorkspaceFile(path.join(dir, '缺失文件'), target));
    assert.equal(fs.readFileSync(target, 'utf8'), '修改后的内容');
    assert.equal(fs.readdirSync(dir).length, 2);
  } finally {
    if (fs.existsSync(source)) fs.chmodSync(source, 0o600);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function checkRendering() {
  const windows = [];
  const createWindow = () => {
    const win = new EventEmitter();
    win.webContents = new EventEmitter();
    win.isDestroyed = win.webContents.isDestroyed = () => win.dead === true;
    win.webContents.isCrashed = () => false;
    win.destroy = () => { win.dead = true; win.emit('closed'); };
    windows.push(win);
    return win;
  };
  const queue = createRenderWindowQueue(createWindow, { label: '测试图', timeoutMs: 90, idleMs: 60 });
  const stalled = () => new Promise(() => {});
  const first = await queue.run(win => win);
  assert.equal(await queue.run(win => win), first);
  await assert.rejects(queue.run(stalled), /超时/);
  const second = await queue.run(win => win);
  assert(first.dead && first !== second);
  // 前一个任务迟到的失败不能回收下个任务的窗口。
  queue.dispose(first);
  assert.equal(second.isDestroyed(), false);
  const crash = queue.run(win => { win.webContents.emit('render-process-gone'); return stalled(); });
  const after = queue.run(win => win);
  await assert.rejects(crash, /已关闭/);
  const third = await after;
  assert(second.dead && second !== third);
  assert.equal(second.webContents.listenerCount('render-process-gone'), 0);
  const controller = new AbortController();
  const aborted = queue.run(() => { controller.abort(); return stalled(); }, controller.signal);
  await assert.rejects(aborted, { name: 'AbortError' });
  const last = await queue.run(win => win);
  assert(third.dead);
  await delay(100);
  assert(last.dead);
  queue.shutdown();
  await assert.rejects(queue.run(stalled), /退出/);
}

(async () => {
  await checkFiles();
  await checkRendering();
  console.log('只读副本、渲染窗口复用、超时、崩溃恢复、取消和空闲释放测试通过');
})().catch(error => { console.error(error); process.exitCode = 1; });
