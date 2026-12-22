const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { stamp, inspect } = require('./bidStorageScan.cjs');

function scan(root) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'bidStorageScan.cjs'), { workerData: { bidStorageRoot: root } });
    const timer = setTimeout(() => {
      reject(Error('核对方案文件超时，已保留全部文件。'));
      void worker.terminate();
    }, 120000);
    worker.once('message', (result) => (result.error ? reject(Error(result.error)) : resolve(result)));
    worker.once('error', (error) => {
      console.warn('[bid-storage] 扫描失败', error.code || error.name);
      reject(Error('检查方案文件失败，已保留全部文件。'));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(Error('检查方案文件意外结束，已保留全部文件。'));
    });
  });
}

const identity = (row) => createHash('sha256').update(JSON.stringify(row.files)).digest('hex');
const changed = () => Error('文件或项目引用已变化，未执行清理。请重新扫描。');

function createBidStorage({ root, taskService, shell }) {
  let preview;
  function idle() {
    if ((taskService.peekActiveTasks?.() ?? taskService.getActiveTasks()).length)
      throw Error('有后台任务运行中，请在任务结束后重新扫描。');
  }
  async function previewFiles() {
    preview = undefined;
    idle();
    const { rows, warning } = await scan(root);
    idle();
    const token = randomUUID();
    const allowed = new Set();
    const items = rows.map((row) => {
      const id = identity(row);
      const reason = row.reason || (warning ? '引用核对未完成' : '');
      if (!reason) allowed.add(id);
      return {
        id,
        kind: row.kind,
        project: row.project,
        bytes: row.bytes,
        reason,
        files: row.files.map((file) => ({ name: path.basename(file.path), bytes: file.size })),
      };
    });
    preview = { token, allowed };
    return { token, items, warning };
  }

  async function trashFiles(request) {
    const previous = preview;
    if (
      !previous ||
      request?.token !== previous.token ||
      !Array.isArray(request.ids) ||
      !request.ids.length ||
      request.ids.length > previous.allowed.size ||
      request.ids.some((id) => !previous.allowed.has(id))
    ) {
      throw Error('只能清理本次预览中可选的文件，请重新扫描。');
    }
    preview = undefined;
    idle();
    if (typeof shell?.trashItem !== 'function') throw Error('系统回收站不可用，已保留全部文件。');
    const ids = new Set(request.ids);
    const { rows, watched, warning } = await scan(root);
    if (warning) throw Error(warning);
    const selected = rows.filter((row) => !row.reason && ids.has(identity(row)));
    if (selected.length !== ids.size) throw changed();
    idle();
    // 第二次扫描到移动期间若有写入则整体失效。校验和暂存之间不让出主进程事件循环。
    for (const [file, value] of watched) {
      if (stamp(inspect(root, file)) !== value) throw changed();
    }
    const files = selected.flatMap((row) => row.files);
    const staging = fs.mkdtempSync(path.join(root, '待回收方案文件-'));
    const moved = [];
    try {
      for (const { path: file, stamp: expected } of files) {
        if (stamp(inspect(root, file)) !== expected) throw changed();
        const to = path.join(staging, path.relative(root, file));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(file, to);
        moved.push({ file, to });
      }
      // 整批作为一个目录放入系统回收站，保留原目录层级，绝不降级为永久删除。
      await shell.trashItem(staging);
    } catch (error) {
      let retained = false;
      for (const { file, to } of moved.reverse()) {
        try {
          if (inspect(root, file)) throw changed();
          fs.renameSync(to, file);
        } catch {
          retained = true;
        }
      }
      if (retained) throw Error('部分文件未能放回原处，已保留在数据目录下的「' + path.basename(staging) + '」中。');
      // 只移除本次创建的空目录，保留意外写入的其他文件。
      const folders = new Set([staging]);
      for (const { to } of moved) {
        for (let dir = path.dirname(to); dir !== staging; dir = path.dirname(dir)) folders.add(dir);
      }
      for (const dir of [...folders].sort((a, b) => b.length - a.length)) {
        try {
          fs.rmdirSync(dir);
        } catch {
          /* 目录已不存在或非空 */
        }
      }
      throw Error('无法将文件移至系统回收站，原文件已保留。请重新扫描。');
    }
    return { files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) };
  }
  return { previewFiles, trashFiles };
}
module.exports = { createBidStorage };
