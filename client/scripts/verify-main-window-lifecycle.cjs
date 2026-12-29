const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

async function verifyWindow(platform, argv, expectTransition, cachedTheme) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-window-lifecycle-'));
  const windows = [];
  let quitCount = 0;
  let registeredIpc = false;
  let cleanups = 0;

  class MockWindow extends EventEmitter {
    constructor(options) {
      super();
      const expectedTheme = platform === 'win32' ? cachedTheme || 'dark' : 'system';
      assert.equal(electron.nativeTheme.themeSource, expectedTheme, '创建窗口前应恢复对应平台的标题栏主题');
      this.visible = options.show !== false;
      windows.push(this);
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.destroyed = false;
      this.focused = false;
    }

    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    isVisible() { return this.visible; }
    show() {
      this.visible = true;
      this.emit('show');
    }
    focus() { this.focused = true; }
    close() {
      this.destroyed = true;
      windows.splice(windows.indexOf(this), 1);
      this.emit('closed');
    }
  }
  MockWindow.getAllWindows = () => windows;

  const app = new EventEmitter();
  app.isPackaged = true;
  app.getPath = () => userDataDir;
  app.setPath = () => {};
  app.requestSingleInstanceLock = () => true;
  app.isReady = () => true;
  app.whenReady = () => Promise.resolve();
  app.quit = () => {
    quitCount += 1;
    app.emit('before-quit');
  };

  const electron = {
    app,
    BrowserWindow: MockWindow,
    nativeTheme: {},
    shell: {},
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    net: {},
  };
  const modulePath = path.join(__dirname, '../electron/main.cjs');
  const requireFromMain = createRequire(modulePath);
  const source = fs.readFileSync(modulePath, 'utf8');
  const mocks = {
    electron,
    './ipc/index.cjs': { registerIpcHandlers: () => { registeredIpc = true; } },
    './services/updateService.cjs': {},
    './services/windowsUpdateCache.cjs': {
      cleanupWindowsUpdateCache(instance) {
        assert.equal(instance, app);
        cleanups++;
      },
    },
    './utils/paths.cjs': {},
    './utils/appLogger.cjs': require('../electron/utils/appLogger.cjs'),
  };
  const requireMock = (name) => mocks[name] || requireFromMain(name);

  try {
    if (cachedTheme) fs.writeFileSync(path.join(userDataDir, 'window-theme.txt'), cachedTheme, 'utf8');
    vm.runInNewContext(source, {
      require: requireMock,
      __dirname: path.dirname(modulePath),
      process: { env: { YIBIAO_USER_DATA_DIR: userDataDir }, platform, argv, pid: 1234 },
      console,
      URL,
      Response,
    }, { filename: modulePath });
    await Promise.resolve();

    assert.equal(registeredIpc, true, '主窗口应完成初始化');
    assert.equal(windows.length, 1);
    const mainWindow = windows[0];
    assert.equal(cleanups, 0);
    mainWindow.webContents.emit('did-finish-load');
    mainWindow.webContents.emit('did-finish-load');
    assert.equal(cleanups, platform === 'win32' ? 1 : 0, '仅 Windows 安装版首次加载后检查更新缓存');
    assert.equal(mainWindow.visible, !expectTransition);
    windows.push({ hidden: true }); // 导出或绘图服务保留的隐藏窗口

    app.emit('second-instance');
    assert.equal(mainWindow.focused, true, '重复启动时应聚焦已有主窗口');
    assert.equal(mainWindow.visible, true, '重复启动应直接显示当前窗口');
    assert.equal(mainWindow.listenerCount('ready-to-show'), 0, '已有实例不再播放展开动效');

    mainWindow.close();
    assert.equal(windows.length, 1, '隐藏窗口仍然存在，window-all-closed 不会触发');
    if (platform === 'darwin') {
      assert.equal(quitCount, 0);
      return;
    }
    assert.equal(quitCount, 1, '关闭 Windows 主窗口时应主动退出进程并释放单实例锁');

    const dayDirectory = fs.readdirSync(path.join(userDataDir, 'logs')).find((name) => /^\d{4}-\d{2}-\d{2}$/.test(name));
    assert.ok(dayDirectory);
    const log = fs.readFileSync(path.join(userDataDir, 'logs', dayDirectory, 'info.log'), 'utf8');
    assert.match(log, /"event":"main-window-closed","remainingWindows":1/);
    assert.match(log, /"event":"before-quit","remainingWindows":1/);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

function verifyWindowTheme() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yibiao-window-theme-'));
  const app = { getPath: () => userDataDir };
  const logger = { info() {}, warning: assert.fail };
  const nativeTheme = { themeSource: 'system', get shouldUseDarkColors() { return this.themeSource === 'dark'; } };
  const platform = { platform: 'win32' };
  const service = { exports: {} };
  try {
    const filename = require.resolve('../electron/services/windowThemeService.cjs');
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module: service, process: platform, require }, { filename });
    const { readWindowTheme, setWindowTheme } = service.exports;
    fs.writeFileSync(path.join(userDataDir, 'window-theme.txt'), 'invalid', 'utf8');
    assert.equal(readWindowTheme(app, logger), 'dark');
    for (const source of ['dark', 'light', 'dark', 'system']) {
      assert.equal(setWindowTheme(app, nativeTheme, source, logger), source === 'dark');
      assert.equal(nativeTheme.themeSource, source);
      assert.equal(readWindowTheme(app, logger), source);
    }
    setWindowTheme(app, nativeTheme, 'invalid', logger);
    assert.equal(nativeTheme.themeSource, 'system');
    platform.platform = 'darwin';
    setWindowTheme(app, nativeTheme, 'dark', logger);
    assert.equal(nativeTheme.themeSource, 'system');
    assert.equal(readWindowTheme(app, logger), 'system');
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function verifyTransition(scenario) {
  const { revealInstallerLaunch } = require('../electron/services/installerLaunch.cjs');
  const win = new EventEmitter();
  const shapes = [];
  const animations = [];
  let visible = false;
  let reason;
  win.webContents = new EventEmitter();
  win.webContents.executeJavaScript = async (source) => vm.runInNewContext(source, {
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      documentElement: { dataset: { reduceMotion: String(scenario === 'preference') } },
      getElementById: () => ({
        animate(frames, options) {
          animations.push({ frames, options });
          return { ready: Promise.resolve() };
        },
      }),
    },
  });
  win.isDestroyed = () => false;
  win.isMinimized = () => false;
  win.isVisible = () => visible;
  win.getSize = () => [1440, 920];
  win.show = () => { visible = true; win.emit('show'); };
  win.setShape = (rects) => {
    if (scenario === 'unsupported') throw new Error('不支持窗口裁剪');
    shapes.push(rects);
  };
  const settings = { shouldRenderRichAnimation: true, prefersReducedMotion: scenario === 'system' };
  revealInstallerLaunch(win, { getAnimationSettings: () => settings }, {
    info: (_, details) => { reason = details.reason; },
  });
  assert.equal(visible, false);
  if (scenario === 'error') win.webContents.emit('did-fail-load', {}, -2, '', '', true);
  else win.emit('ready-to-show');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(visible, true, '动效失败或被禁用时仍应正常显示窗口');
  if (scenario === 'complete') {
    assert.equal(animations[0].options.duration, 1350);
    await new Promise(resolve => setTimeout(resolve, 1450));
    assert.equal(reason, 'complete');
    assert.ok(shapes.length > 2);
    assert.equal(shapes[0][0].width, 1);
    let width = 0;
    for (const [rect] of shapes.slice(0, -1)) {
      assert.ok(rect.width >= width);
      assert.ok(Math.abs(2 * rect.x + rect.width - 1440) <= 1);
      assert.ok(Math.abs(2 * rect.y + rect.height - 920) <= 1);
      width = rect.width;
    }
    assert.deepEqual(shapes.at(-1), [], '展开后应撤回窗口裁剪');
  } else if (scenario === 'interrupt') {
    win.emit('maximize');
    assert.deepEqual(shapes.at(-1), [], '最大化时应立即撤回窗口裁剪');
  } else {
    assert.equal(shapes.length, 0);
    if (scenario !== 'unsupported') assert.equal(animations.length, 0);
  }
  assert.ok(reason);
  assert.equal(win.listenerCount('ready-to-show'), 0);
  assert.equal(win.webContents.listenerCount('render-process-gone'), 0);
}

async function main() {
  const installer = ['app.exe', '--yudubid-orbit-launch'];
  verifyWindowTheme();
  await verifyWindow('win32', ['app.exe'], false);
  await verifyWindow('win32', ['app.exe', '--updated'], false, 'light');
  await verifyWindow('win32', installer, true, 'system');
  await verifyWindow('darwin', installer, false, 'dark');
  for (const scenario of ['system', 'preference', 'error', 'unsupported', 'interrupt', 'complete']) {
    await verifyTransition(scenario);
  }
  console.log('主窗口主题、关闭、单实例与安装启动入口验证通过');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
