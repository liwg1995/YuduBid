const { fork, spawn } = require('node:child_process');

// 每轮独占一个子进程。旧格式文档转换还会派生 Office/LibreOffice 进程。
function stopTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') {
    const kill = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    kill.once('error', () => child.kill());
    kill.once('exit', code => { if (code) child.kill(); });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

function runDuplicateProcess({ app, signal, input, onSection }) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = fork(__filename, [], {
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    let failure;
    let status;
    let stopping = false;
    let fallback;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      stopTree(child);
      fallback = setTimeout(() => child.kill('SIGKILL'), 3000);
      fallback.unref();
    };
    const fail = error => {
      failure ??= error;
      stop();
    };
    child.once('error', fail);
    // 等退出后再释放任务锁，避免重新查重与上一轮文件写入交叉。
    child.once('close', (code) => {
      clearTimeout(fallback);
      signal?.removeEventListener('abort', stop);
      app.removeListener?.('before-quit', stop);
      if (signal?.aborted) return reject(signal.reason);
      if (failure) return reject(failure);
      if (code !== 0 || !status || stopping) return reject(new Error('查重进程异常退出，请重新查重。'));
      resolve(status);
    });
    child.on('message', message => {
      if (stopping || status) return;
      try {
        if (message.type === 'section') onSection(message.key, message.partial);
        else if (message.type === 'done') status = message.status;
        else fail(new Error('查重分析中断，请重新查重。'));
      } catch (error) { fail(error); }
    });
    signal?.addEventListener('abort', stop, { once: true });
    app.once?.('before-quit', stop);
    child.send(input, error => { if (error) fail(error); });
  });
}

if (require.main === module && process.send) {
  process.on('disconnect', () => process.exit(1));
  process.once('message', async input => {
    try {
      const { analyzeFiles } = require('./duplicateCheckService.cjs');
      const status = await analyzeFiles(input, (key, partial) => process.send({ type: 'section', key, partial }));
      process.send({ type: 'done', status }, () => process.exit(0));
    } catch (error) {
      console.warn('[duplicate-check] 子进程中断', error.code || error.name);
      process.exit(1);
    }
  });
}

module.exports = { runDuplicateProcess };
