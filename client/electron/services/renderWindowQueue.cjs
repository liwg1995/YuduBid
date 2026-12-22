// 每种图独立排队，不能把不同权限、页面和脚本的渲染窗口混用。
function createRenderWindowQueue(createWindow, { label, timeoutMs = 30000, idleMs = 180000 } = {}) {
  let queue = Promise.resolve();
  let cached;
  let idle;
  let interrupt;
  let quitting = false;

  function dispose(expected = cached) {
    // 上次超时的操作可能晚于下一张图返回，不能误关新窗口。
    if (expected !== cached) return;
    clearTimeout(idle);
    const win = cached;
    cached = undefined;
    interrupt?.();
    if (win && !win.isDestroyed()) win.destroy();
  }

  function shutdown() {
    quitting = true;
    dispose();
  }

  async function execute(operation, signal) {
    signal?.throwIfAborted();
    if (quitting) throw new Error('应用正在退出');
    clearTimeout(idle);
    const fresh = !cached || cached.isDestroyed() || cached.webContents.isDestroyed() || cached.webContents.isCrashed();
    if (fresh) {
      dispose();
      cached = createWindow();
    }
    const win = cached;
    const contents = win.webContents;
    let timer;
    const failed = new Promise((_, reject) => {
      function stop(message) {
        reject(Object.assign(new Error(label + message), { code: 'RENDER_WINDOW_FAILED' }));
      }
      interrupt = () => stop('渲染窗口已关闭');
      timer = setTimeout(() => stop('渲染超时，请重试'), timeoutMs);
    });
    const onGone = interrupt;
    const onAbort = () => interrupt?.();
    win.once('closed', onGone);
    contents.once('render-process-gone', onGone);
    contents.once('destroyed', onGone);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      // loadURL、脚本执行、字体加载和截图共用同一时限。
      return await Promise.race([failed, Promise.resolve().then(() => operation(win, fresh))]);
    } catch (error) {
      // 校验失败时页面仍可复用，进程异常或超时才丢弃窗口。
      if (error?.code === 'RENDER_WINDOW_FAILED' || win.isDestroyed() || contents.isDestroyed() || contents.isCrashed()) {
        dispose(win);
        if (!quitting && !signal?.aborted) console.warn('[render-window] 已释放异常窗口', { label, code: error?.code });
      }
      signal?.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timer);
      interrupt = undefined;
      win.removeListener('closed', onGone);
      contents.removeListener('render-process-gone', onGone);
      contents.removeListener('destroyed', onGone);
      signal?.removeEventListener('abort', onAbort);
      if (cached === win) {
        idle = setTimeout(dispose, idleMs);
        idle.unref();
      }
    }
  }

  function run(operation, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const pending = queue.then(() => execute(operation, signal));
    queue = pending.catch(() => {});
    if (!signal) return pending;
    let abort;
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    return Promise.race([pending, cancelled]).finally(() => signal.removeEventListener('abort', abort));
  }

  return { run, dispose, shutdown };
}

module.exports = { createRenderWindowQueue };
