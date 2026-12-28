// 安装器收拢后只展开新建的首个主窗口。窗口保持原尺寸，避免反复缩放导致页面重排。
const DURATION = 1350;
// A first run under Windows ARM x64 emulation can take over 6s to paint.
// Leave headroom within the installer's 30s launch watchdog.
const READY_TIMEOUT = 15000;

// 与安装器预览的 cubic-bezier(.31, 0, .23, 1) 共用时间曲线。
function expansion(progress) {
  let start = 0;
  let end = 1;
  for (let i = 0; i < 12; i++) {
    const t = (start + end) / 2;
    const x = 3 * (1 - t) * t * (.31 * (1 - t) + .23 * t) + t ** 3;
    if (x < progress) start = t;
    else end = t;
  }
  return end * end * (3 - 2 * end);
}

// 只对当前页面根节点执行一次动画，不替换启动页或首次使用引导。
const animateRoot = `(() => {
  const root = document.getElementById('root');
  if (!root || document.documentElement.dataset.reduceMotion === 'true'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const animation = root.animate([{ transform: 'scale(0)' }, { transform: 'scale(1)' }], {
    duration: ${DURATION}, easing: 'cubic-bezier(.31,0,.23,1)'
  });
  return animation.ready.then(() => true);
})()`;

function revealInstallerLaunch(win, systemPreferences, logger) {
  const contents = win.webContents;
  let finished = false;
  let clipped = false;
  let frame;
  const watchdog = setTimeout(() => finish('timeout'), READY_TIMEOUT);

  function finish(reason) {
    if (finished) return;
    finished = true;
    clearTimeout(watchdog);
    clearTimeout(frame);
    win.removeListener('ready-to-show', start);
    win.removeListener('show', shown);
    win.removeListener('closed', closed);
    win.removeListener('minimize', interrupt);
    win.removeListener('will-resize', interrupt);
    win.removeListener('maximize', interrupt);
    contents.removeListener('did-fail-load', failed);
    contents.removeListener('render-process-gone', interrupt);
    if (win.isDestroyed()) return;
    if (clipped) {
      try {
        win.setShape([]);
      } catch (error) {
        logger.warning('installer-launch-reset-failed', { name: error.name });
      }
    }
    if (!win.isVisible() && !win.isMinimized()) win.show();
    logger.info('installer-launch-window', { reason });
  }

  function shown() { finish('already-visible'); }
  function closed() { finish('closed'); }
  function interrupt() { finish('interrupted'); }
  function failed(_event, code, _description, _url, isMainFrame) {
    if (isMainFrame && code !== -3) finish('load-failed');
  }

  async function start() {
    try {
      const settings = systemPreferences.getAnimationSettings();
      if (settings.prefersReducedMotion || !settings.shouldRenderRichAnimation || !win.setShape) {
        finish('reduced-motion');
        return;
      }
      const animated = await contents.executeJavaScript(animateRoot);
      if (finished || win.isDestroyed()) return;
      if (!animated) {
        finish('reduced-motion');
        return;
      }
      clearTimeout(watchdog);
      const [width, height] = win.getSize();
      const started = performance.now();
      function expand() {
        if (finished || win.isDestroyed()) return;
        const progress = (performance.now() - started) / DURATION;
        if (progress >= 1) {
          finish('complete');
          return;
        }
        const scale = expansion(progress);
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));
        try {
          win.setShape([{ x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h }]);
          clipped = true;
          frame = setTimeout(expand, 16);
        } catch {
          finish('shape-unavailable');
        }
      }
      win.removeListener('show', shown);
      expand();
      if (finished) return;
      win.show();
      win.once('will-resize', interrupt);
      win.once('maximize', interrupt);
      win.once('minimize', interrupt);
    } catch {
      finish('animation-unavailable');
    }
  }

  win.once('ready-to-show', start);
  win.once('show', shown);
  win.once('closed', closed);
  contents.on('did-fail-load', failed);
  contents.once('render-process-gone', interrupt);
}

module.exports = { revealInstallerLaunch };
