// npm run build 后运行 node scripts/verify-release-details.cjs。
// RELEASE_DETAIL_SHOTS 保存窗口截图，RELEASE_DETAIL_FRAMES 保存 25 fps 下载区序列帧。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '版本详情-');
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');
const client = path.resolve(__dirname, '..');
const shots = process.env.RELEASE_DETAIL_SHOTS;
const frames = process.env.RELEASE_DETAIL_FRAMES;
const MB = 1024 * 1024;
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const notes = [
  '## 软件工厂',
  '- **流程任务** 支持横向查看执行步骤，运行中的节点会显示当前进度。',
  '- **交付档案** 可按阶段查看成果，并在独立窗口中阅读报告。',
  '- **角色库** 现在会突出显示交付文件与关联技能。',
  '', '## 界面与交互',
  '- 版本提醒移到右上角，可直接查看更新详情。',
  '- 调整深色模式下的文字层次，改善小窗口里的按钮排列。',
  '', '## 问题修复',
  '- 修复暂停任务恢复后，等待时间仍计入执行时长的问题。',
  '', '> 安装前请保存当前工作。',
  '', '| 交付物 | 说明 |', '| --- | --- |', '| 需求文档 | `requirement.md` |',
  '', '```text', 'workspace/' + 'software-factory/'.repeat(20) + 'delivery.md', '```',
  '', '构建标识 ' + 'abc123'.repeat(50), '', '<span data-raw-release>原始 HTML</span>',
].join('\n');
const fileName = 'YuDuBid-0.14.6-' + process.arch + ({ darwin: '.dmg', win32: '.exe', linux: '.deb' }[process.platform] || '.zip');
const downloadUrl = 'https://github.com/liwg1995/YuduBid/releases/download/v0.14.6/' + fileName;
const release = {
  version: '0.14.6', name: '禹都 AI 解决方案助手 v0.14.6', published_at: '2026-12-17T00:00:00Z',
  source: 'github', html_url: 'https://example.invalid/release', body: notes, manifest: true,
  download_url: downloadUrl, download_name: fileName, arch: process.arch, platform: process.platform,
  assets: [{ name: fileName, browser_download_url: downloadUrl, size: 200 * MB }],
  history: [
    { version: '0.14.4', name: '交付说明', body: '新增交付报告。', published_at: '2026-12-05T00:00:00Z' },
    { version: '0.14.5', name: '流程模板', body: '可以编辑个人流程副本。', published_at: '2026-12-11T00:00:00Z' },
  ],
};

async function run() {
  await app.whenReady();
  // 使用仓库中的同版截图验证图文排版，其他 HTTP(S) 请求全部拦截。
  const images = new Map(['home-dark.png', 'home-light.png'].map(name => [
    'https://raw.githubusercontent.com/liwg1995/YuduBid/v0.14.6/docs/images/releases/v0.14.6/' + name,
    path.resolve(client, '../docs/images/releases/v0.14.6', name),
  ]));
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !images.has(request.url) }));
  protocol.handle('https', ({ url }) => new Response(fs.readFileSync(images.get(url)), { headers: { 'Content-Type': 'image/png' } }));
  const win = new BrowserWindow({ show: false, useContentSize: true, width: 1280, height: 840,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false } });
  const web = win.webContents;
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const mock = (channel, handler) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, handler); };
  let currentVersion = '0.14.5', latest, download, install, opened = 0;
  const requests = [];
  const links = [];
  mock('app:get-version', () => currentVersion);
  mock('app:get-latest-version', () => latest);
  mock('app:get-release-history', () => latest?.history || []);
  mock('app:open-external', (_, url) => { links.push(url); return { success: true }; });
  mock('app:show-downloaded-release', () => { opened++; return { success: true }; });
  mock('app:download-release-installer', (_, source, version) => {
    requests.push({ source, version });
    download = Promise.withResolvers();
    return download.promise;
  });
  mock('app:cancel-release-installer-download', () => {
    download.resolve({ success: false, canceled: true });
    return { success: true, canceled: true };
  });
  mock('app:install-downloaded-release', () => {
    install = Promise.withResolvers();
    return install.promise;
  });

  const js = code => web.executeJavaScript(code);
  const wait = async (condition, reason) => {
    for (let i = 0; i < 160; i++) {
      if (await (typeof condition === 'string' ? js(condition) : condition())) return;
      await delay(50);
    }
    throw Error('等待超时 ' + (reason || condition) + ' ' + await js('document.body.innerText.slice(-450)'));
  };
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const card = query('.release-detail-card');
  const body = query('.release-detail-card .release-detail-body');
  const primary = query('.release-detail-actions .primary-action');
  const bar = query('.release-download-progress.is-downloading [role=progressbar]');
  const history = "Array.from(document.querySelectorAll('.release-version-route button[aria-pressed]'))";
  const idle = `${primary} && !${primary}.disabled && !${query('.release-download-progress.is-downloading')}`;
  const settle = () => js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  const screenshot = async name => {
    if (!shots) return;
    fs.mkdirSync(shots, { recursive: true });
    await delay(300);
    fs.writeFileSync(path.join(shots, name + '.png'), (await web.capturePage()).toPNG());
  };
  const layout = async (name, width, height) => {
    win.setContentSize(width, height);
    await wait(`innerWidth === ${width} && innerHeight === ${height}`);
    await settle();
    const invalid = await js(`[${card}, ${body}, ${query('.release-reading')}, ${query('.release-detail-close')}, ${query('.release-detail-actions')},
      ...document.querySelectorAll('.release-banner-info, .release-package, .release-detail-actions button')]
      .filter(el => {
        if (!el) return true;
        const r = el.getBoundingClientRect();
        return r.width <= 0 || r.height <= 0 || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 ||
          r.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth + 1;
      }).map(el => [el?.className, el?.scrollWidth, el?.clientWidth, el?.getBoundingClientRect().toJSON()])`);
    assert.deepEqual(invalid, [], name + ' 的弹窗、内容、关闭或操作区不在可用范围 ' + JSON.stringify(invalid));
    await screenshot(name);
  };
  const index = path.join(client, 'dist/index.html');
  const open = async (appearance, theme, info, current = '0.14.3') => {
    currentVersion = current;
    latest = info;
    await js(`localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('yudubid-${appearance === 'modern' ? 'modern' : 'ui'}-theme','${theme}')`);
    await win.loadFile(index);
    await wait(`!!${query('.startup-update-notice .is-now')}`);
    await js(`${query('.startup-update-notice .is-now')}.click()`);
    await wait(`${body}?.innerText.length > 0`);
    await delay(340);
    assert.equal(await js('document.documentElement.dataset.uiAppearance'), appearance);
    assert.equal(await js('document.documentElement.dataset.uiTheme'), theme);
    await wait(idle);
    const colors = await js(`['.release-meta-current b', '.release-meta-date', '.release-meta-device', '.release-meta-source', '.release-package-name']
      .map(selector => getComputedStyle(document.querySelector(selector)).color)`);
    assert.equal(new Set(colors).size, colors.length, `${appearance}/${theme} 的版本、日期、设备、来源、包名颜色重复 ${colors}`);
    assert.equal(await js(`${query('.release-meta-source')}.textContent.trim()`), info.source === 'gitcode' ? 'GitCode' : 'GitHub');
    for (const scope of ['.release-meta-source', '.pref-release-state']) {
      const icon = query(scope + ' .git-platform-icon');
      assert.equal(await js(`${icon}?.dataset.platform`), info.source, scope + ' 应使用实际来源图标');
      if (info.source === 'gitcode') {
        assert(await js(`${icon}.naturalWidth > 0 && /^(file|data):/.test(${icon}.src)`), 'GitCode 图标应在离线时可见');
      }
    }
    assert.equal(await js(`${query('.release-package-name')}.textContent`), info.download_name);
    if (info.assets.length) {
      const size = query('.release-package-size');
      assert.equal(await js(`${size}.textContent.trim()`), info.assets[0].size / MB + ' MB');
      assert.notEqual(await js(`getComputedStyle(${size}).color`), colors.at(-1), '安装包大小和包名应分色');
    }
  };
  const close = async () => {
    await js(`${query('.release-detail-close')}.click()`);
    await wait('!' + card);
  };
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  const bodyText = fs.readFileSync(path.resolve(client, '../.github/release-notes/v0.14.6.md'), 'utf8');
  const macFile = 'YuDuBid-0.14.6-mac-arm64.dmg';
  const macUrl = 'https://gitcode.com/oleime/YuduBid/releases/download/v0.14.6/' + macFile;
  const gitcodeRelease = {
    ...release, name: bodyText.split('\n')[0].replace(/^# /, ''), body: bodyText, history: [],
    source: 'gitcode', published_at: '2026-12-30T04:00:00Z', platform: 'darwin', arch: 'arm64',
    download_url: macUrl, download_name: macFile,
    assets: [{ name: macFile, browser_download_url: macUrl, size: 189 * MB }],
  };
  for (const theme of ['light', 'dark']) {
    await open('modern', theme, gitcodeRelease, '0.14.5');
    assert(await js("document.querySelector('.version-new-badge[data-status=new]')?.textContent.includes('有新版本')"),
      '当前版本旁应显示新版入口');
    assert(await js(`${body}.innerText.includes('日间模式')`));
    await wait(`${body}.querySelectorAll('img').length === 2 && [...${body}.querySelectorAll('img')].every(img => img.naturalWidth > 0)`, '本地预览图');
    await layout('modern-' + theme + '-real', 1280, 840);
    await layout('modern-' + theme + '-real-narrow', 360, 620);
    await js("document.querySelector('.release-languages button:last-child').click()");
    await wait(`${body}.innerText.includes('Introducing Light Mode') && !${body}.innerText.includes('全新日间模式')`);
    await layout('modern-' + theme + '-english-narrow', 320, 620);
    await layout('modern-' + theme + '-english', 1280, 840);
    await js("document.querySelector('.release-languages button').click()");
    await wait(`${body}.innerText.includes('全新日间模式')`);
    await close();
  }
  for (const [appearance, theme] of [['classic','classic'], ['classic','aurora'], ['classic','dark'], ['modern','light'], ['modern','dark']]) {
    const name = appearance + '-' + theme;
    await open(appearance, theme, name === 'modern-dark' ? { ...release, assets: [] } : release);
    assert(await js(`['li','table','pre code'].every(tag => !!${body}.querySelector(tag)) && !${body}.querySelector('[data-raw-release]')`), '更新内容应保留 Markdown 格式且禁用原始 HTML');
    await layout(name, 1280, 840);
    await layout(name + '-narrow', 420, 650);
    win.setContentSize(1280, 840);
    if (name !== 'modern-dark') await close();
  }

  const select = async (version, text) => {
    const target = `${history}.find(el => el.innerText.includes('${version}'))`;
    await wait(`!!${target}`);
    await js(`${target}.click()`);
    await wait(`${target}.getAttribute('aria-pressed') === 'true' && ${body}.innerText.includes('${text}')`);
  };
  await select('0.14.5', '个人流程副本');
  assert.equal(await js(`${body}.querySelector('time')?.dateTime`), release.history[1].published_at);
  assert(await js(`${primary}.innerText.includes('0.14.6')`), '下载按钮应指明最新版');
  await screenshot('dark-history');
  assert.deepEqual(requests, [], '查看记录不能启动下载');
  const start = async () => {
    const count = requests.length;
    await wait(idle);
    await js(`${primary}.click()`);
    await wait(() => requests.length > count, '下载请求');
    assert.deepEqual(requests.slice(count), [{ source: 'auto', version: release.version }], '查看旧版说明也只能下载最新版');
    await wait(`!!${bar}`);
  };
  const progress = (percent, total = 200 * MB, version = release.version) => web.send('app:update-progress', {
    version, fileName, percent, total, transferred: total ? total * percent / 100 : 3 * MB, bytesPerSecond: 40 * MB,
  });
  const dismissToasts = async () => {
    await js("document.querySelectorAll('.app-toast-close').forEach(b => b.click())");
    await wait("!document.querySelector('.app-toast')");
  };
  await start();
  progress(0, 0);
  await wait(`${bar} && !${bar}.hasAttribute('aria-valuenow')`);
  await wait(`${card}.innerText.includes('3.0 MB')`);
  assert(!await js(`${card}.innerText.includes('0%')`));
  await screenshot('dark-unknown');
  const cancel = `Array.from(${card}.querySelectorAll('button')).find(el => el.innerText.includes('取消下载'))`;
  await js(`${cancel}.click()`);
  await wait(idle);
  await dismissToasts();
  await select('0.14.6', '流程任务');
  await start();
  progress(62);
  await wait(`${bar}?.getAttribute('aria-valuenow') === '62'`);
  assert(await js(`${card}.innerText.includes('124 MB / 200 MB') && ${card}.innerText.includes('40 MB/s')`), '同时显示下载量、总量与速度');
  await close();
  assert.equal(await js("document.querySelector('.version-new-badge')?.textContent"), '下载中 62%');
  assert.equal(await js("document.querySelectorAll('.pref-channel-options input:disabled').length"), 3, '下载中锁定更新渠道');
  await js("document.querySelector('.version-new-badge').click()");
  await wait(`${bar}?.getAttribute('aria-valuenow') === '62'`, '关闭重开后保持下载进度');
  progress(86, 200 * MB, '0.14.5');
  await delay(250);
  assert.equal(await js(`${bar}.getAttribute('aria-valuenow')`), '62', '忽略其它版本的进度事件');
  const animating = `${query('.release-download-progress')}.getAnimations({subtree:true}).some(a => a.effect.getTiming().iterations === Infinity)`;
  if (!await js("matchMedia('(prefers-reduced-motion: reduce)').matches")) assert(await js(animating), '下载中应有动效');
  await js("document.documentElement.dataset.reduceMotion = 'true'");
  assert(!await js(animating), '减少动态效果时停用下载动效');
  await js("document.documentElement.dataset.reduceMotion = 'false'");
  await layout('dark-progress-narrow', 420, 650);
  await layout('dark-progress', 1280, 840);

  download.resolve({ success: false, message: '网络连接中断，请检查网络后重试。' });
  await wait(`${idle} && ${card}.innerText.includes('网络连接中断')`);
  await dismissToasts();
  await screenshot('dark-failure');
  await start();
  if (frames) {
    fs.mkdirSync(frames, { recursive: true });
    progress(20);
    await wait(`${bar}?.getAttribute('aria-valuenow') === '20'`);
    await delay(350);
    const area = await js(`(() => {
      const r = document.querySelector('.release-footer').getBoundingClientRect();
      return { x: Math.floor(r.left) - 12, y: Math.floor(r.top), width: Math.ceil(r.width) + 24, height: Math.ceil(r.height) + 12 };
    })()`);
    for (let frame = 0; frame <= 75; frame++) {
      const percent = 20 + Math.round(frame * 60 / 75);
      progress(percent);
      await wait(`${bar}?.getAttribute('aria-valuenow') === '${percent}'`);
      await js(`for (const a of ${card}.getAnimations({subtree:true})) {
        if (a.effect.getTiming().iterations === Infinity) { a.pause(); a.currentTime = ${frame * 40}; }
        else a.finish();
      }`);
      await settle();
      fs.writeFileSync(path.join(frames, String(frame).padStart(3, '0') + '.png'), (await web.capturePage(area)).toPNG());
    }
  }
  progress(100);
  await settle();
  assert(!await js(`${primary} && !${primary}.disabled && /安装/.test(${primary}.innerText)`), '主进程未确认完成之前不能安装');
  assert(!install);
  download.resolve({ success: true, downloaded: true, source: 'github', version: release.version, fileName, path: path.join(root, fileName) });
  await wait(`${idle} && /安装/.test(${primary}.innerText)`);
  await dismissToasts();
  await layout('dark-ready', 1280, 840);
  assert.equal(await js("document.querySelector('.version-new-badge')?.textContent"), '待安装');
  await layout('dark-ready-narrow', 420, 650);
  await js("document.querySelector('.release-package button').click()");
  await wait(() => opened === 1, '打开安装包位置');
  await dismissToasts();
  win.setContentSize(1280, 840);
  assert(!install, '下载完成不能自动安装');
  await js(`${primary}.click()`);
  await wait(() => !!install, '用户点击安装');
  await screenshot('dark-installing');
  install.resolve({ success: true });
  assert.deepEqual(links, [], '上述操作不能触发浏览器');
  console.log('版本详情通过，覆盖五套主题的信息分色、GitCode 和 GitHub、真实发布说明、窄窗、历史版本、下载动效、取消、失败重试及安装确认。');
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
