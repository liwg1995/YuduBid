// 同一 Electron 实例下按注册顺序清理工厂服务，包括多次创建的执行器。
const handlers = new WeakMap();
function onFactoryShutdown(app, cleanup) {
  if (!app?.once) return;
  let queue = handlers.get(app);
  if (!queue) {
    queue = [];
    handlers.set(app, queue);
    app.once('before-quit', () => {
      handlers.delete(app);
      for (const run of queue) {
        try {
          run();
        } catch (error) {
          console.warn('[factory] 退出清理失败', error);
        }
      }
    });
  }
  queue.push(cleanup);
}
module.exports = { onFactoryShutdown };
