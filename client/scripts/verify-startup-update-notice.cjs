// npm run build 后执行 node scripts/verify-startup-update-notice.cjs。只使用临时数据与模拟版本。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '启动更新提示-');
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');
const client = path.resolve(__dirname, '..');
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, useContentSize: true, width: 1280, height: 800,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false } });
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const mock = (channel, handler) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, handler); };
  const release = { version: '0.14.6', name: '版本 0.14.6', body: '优化了流程模板。', published_at: '2026-12-17T00:00:00Z',
    source: 'github', html_url: 'https://example.invalid/release', download_url: 'https://example.invalid/installer' };
  let latest, checks = 0;
  const actions = [];
  mock('app:get-version', () => '0.14.5');
  mock('app:get-latest-version', () => { checks++; return latest; });
  mock('app:get-release-history', () => [release]);
  for (const channel of ['app:download-release-installer', 'app:install-downloaded-release', 'app:open-external']) {
    mock(channel, () => { actions.push(channel); });
  }

  const js = source => win.webContents.executeJavaScript(source);
  const wait = async check => {
    for (let i = 0; i < 160; i++) {
      if (await check()) return;
      await delay(50);
    }
    throw Error('等待超时 ' + check + ' ' + await js('document.body.innerText.slice(-240)'));
  };
  const index = path.join(client, 'dist/index.html');
  const notice = "document.querySelector('.startup-update-notice')";
  const open = async (appearance, theme, response) => {
    await js(`localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('yudubid-${appearance === 'modern' ? 'modern' : 'ui'}-theme','${theme}')`);
    latest = response;
    const count = checks;
    await win.loadFile(index);
    await wait(() => checks > count);
    await js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    assert.equal(await js('document.documentElement.dataset.uiAppearance'), appearance);
    assert.equal(await js('document.documentElement.dataset.uiTheme'), theme);
  };
  const exits = new Map();
  const activateNotice = async (preview, reduced) => {
    // 在渲染进程内采集首帧，避免跨进程轮询错过短动画。退场时尝试相反操作，验证不会重复响应。
    const exit = preview ? 'details' : 'later';
    const motion = await js(`(async () => {
      const card = ${notice};
      await Promise.allSettled(card.getAnimations().filter(a => a.animationName === 'startup-update-arrive').map(a => a.finished));
      card.querySelector('${preview ? '.is-now' : '.is-later'}').click();
      for (let frame = 0; frame < 6 && card.isConnected && (${reduced} || !card.dataset.exit); frame++) {
        await new Promise(requestAnimationFrame);
      }
      if (!card.isConnected) return null;
      const animation = card.getAnimations().find(a => a.playState === 'running');
      const result = { exit: card.dataset.exit, name: animation?.animationName };
      card.querySelector('${preview ? '.is-later' : '.is-now'}').click();
      return result;
    })()`);
    if (reduced) {
      assert.equal(motion, null, '减少动态效果时应直接关闭提醒');
    } else {
      assert.equal(motion?.exit, exit, '关闭前应保留对应的退场状态');
      assert(motion.name && motion.name !== 'startup-update-arrive', '卡片应播放退场动画');
      exits.set(exit, motion.name);
    }
    await wait(() => js('!' + notice));
    if (preview) {
      await wait(() => js("document.querySelector('.release-detail-body')?.innerText.includes('优化了流程模板')"));
      const animation = await js("getComputedStyle(document.querySelector('.release-dialog')).animationName");
      assert.equal(animation === 'none', reduced, '详情入场动画应遵循减少动态效果设置');
    } else {
      assert(!await js("!!document.querySelector('.release-detail-card')"), '稍后更新不应打开详情');
    }
  };
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  const systemReduced = await js("matchMedia('(prefers-reduced-motion: reduce)').matches");
  for (const response of [{ ...release, version: '0.14.5' }, { ...release, version: '0.14.4' }, { ...release, syncPending: true }]) {
    await open('modern', 'light', response);
    assert(!await js('!!' + notice), '相同版本、旧版本及同步中的版本不应提示');
  }
  for (const [appearance, theme] of [['modern','light'], ['modern','dark'], ['classic','classic'], ['classic','aurora'], ['classic','dark']]) {
    const preview = theme === 'light' || theme === 'aurora';
    await open(appearance, theme, theme === 'aurora' ? { ...release, download_url: undefined } : release);
    await wait(() => js(notice + "?.innerText.includes('0.14.6')"));
    await wait(() => js(notice + ".getAnimations().every(a => a.playState !== 'running')"));
    for (const width of [320, 420, 1280]) {
      win.setContentSize(width, 760);
      await wait(() => js('innerWidth === ' + width));
      assert(await js(`(() => {
        const r = ${notice}.getBoundingClientRect();
        const bars = document.querySelectorAll('.modern-topbar, .modern-compact-navigation, .main-topbar');
        return innerWidth - r.right <= 32 && r.top < innerHeight / 4 && bars.length > 0 &&
          [...bars].every(bar => bar.getBoundingClientRect().bottom <= r.top);
      })()`), appearance + ' ' + theme + ' ' + width + ' 提醒应在右上角且避开顶部导航');
      assert(await js(`[${notice}, ...${notice}.querySelectorAll('button')].every(el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1;
      })`), appearance + ' ' + theme + ' ' + width + ' 更新提示溢出');
    }
    const orbit = notice + ".querySelector('.startup-update-orbit')";
    const details = notice + ".querySelector('.is-now')";
    assert(await js(orbit + "?.getBoundingClientRect().width > 0"), 'Logo 周围应显示星轨');
    if (!systemReduced) {
      assert.equal(await js(`getComputedStyle(${orbit}).animationIterationCount`), 'infinite');
      const animations = await js(`${details}.getAnimations({ subtree: true }).map(a => a.animationName)`);
      assert(animations.includes('startup-update-shine') && animations.includes('startup-update-glow'), '查看详情应有扫光和光晕');
      assert.equal(await js(`${notice}.querySelector('.is-later').getAnimations({ subtree: true }).length`), 0);
      const transform = `getComputedStyle(${orbit}).transform`;
      const start = await js(transform);
      await wait(async () => (await js(transform)) !== start);
    } else {
      assert.equal(await js(`getComputedStyle(${orbit}).animationName`), 'none', '应遵循系统减少动态效果设置');
    }
    await js("document.documentElement.dataset.reduceMotion = 'true'");
    assert.equal(await js(`${notice}.getAnimations({ subtree: true }).length`), 0, '开启减少动态效果后应停止所有提醒动效');
    await js("document.documentElement.dataset.reduceMotion = 'false'");
    const versionLine = await js(notice + ".querySelector('.startup-update-versions').innerText");
    assert.match(versionLine, /v0\.14\.5\s*v0\.14\.6/);
    assert.equal(await js(notice + ".querySelector('.is-now').innerText.trim()"), '查看详情');
    if (process.env.FACTORY_UI_SHOTS) {
      await delay(280);
      const area = await js(`(() => {
        const { x, y, width, height } = ${notice}.getBoundingClientRect();
        return { x: Math.round(x) - 32, y: Math.round(y) - 24, width: Math.round(width) + 52, height: Math.round(height) + 56 };
      })()`);
      fs.mkdirSync(process.env.FACTORY_UI_SHOTS, { recursive: true });
      fs.writeFileSync(path.join(process.env.FACTORY_UI_SHOTS, appearance+'-'+theme+'.png'), (await win.webContents.capturePage(area)).toPNG());
    }
    await activateNotice(preview, systemReduced);
    if (theme === 'aurora') assert(await js("!!document.querySelector('.release-detail-build-state')"));
  }
  if (!systemReduced) assert.notEqual(exits.get('details'), exits.get('later'), '查看详情与稍后更新应使用不同的退场动效');
  await js("localStorage.setItem('yudubid-reduce-motion','true')");
  for (const preview of [false, true]) {
    await open('modern', 'dark', release);
    await wait(() => js('!!' + notice));
    assert.equal(await js('document.documentElement.dataset.reduceMotion'), 'true');
    await activateNotice(preview, true);
  }
  assert.deepEqual(actions, [], '查看详情或稍后更新不应触发下载、安装或打开浏览器');
  console.log('启动更新提示通过，覆盖新旧版本、等待同步、五套主题、窄屏、右上角定位、星轨与扫光、减少动态效果、差异化退场、防重复操作、详情入场与暂无安装包。');
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
