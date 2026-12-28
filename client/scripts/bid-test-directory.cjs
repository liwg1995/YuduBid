const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

// Windows 在 Electron 的 quit 回调之后才释放 Chromium 缓存。由创建临时目录的父进程负责回收。
module.exports = function bidTestDirectory(script, prefix) {
  if (process.versions.electron && process.argv[2]) {
    const dir = process.argv[2];
    if (!dir || path.dirname(dir) !== os.tmpdir() || !path.basename(dir).startsWith(prefix))
      throw Error('测试必须在独立的临时目录中运行。');
    return dir;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    const executable = process.versions.electron ? process.execPath : require('electron');
    const run = spawnSync(executable, [script, dir], { stdio: 'inherit', timeout: 180000 });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exit(process.exitCode);
};
