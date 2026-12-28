'use strict';
// 在独立 Electron 窗口中测试与 WebView2 宿主相同的 UI 资源和消息协议，不调用安装引擎。
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yudubid-orbit-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
app.on('quit', () => {
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.warn('临时测试目录仍被占用', profile, error.message);
  }
});

function stub() {
  const host = new EventTarget();
  window.chrome.webview = host;
  host.commands = [];
  host.postMessage = (message) => host.commands.push(JSON.parse(message));
  host.deliver = (type, data = {}) => host.dispatchEvent(new MessageEvent('message', { data: { type, ...data } }));
}

async function exercise(reduced, timeline) {
  const host = window.chrome.webview;
  const send = host.deliver;
  const last = () => host.commands.at(-1);
  const q = (k) => document.querySelector('.yd-' + k);
  const click = (k) => q(k).click();
  const mode = () => q('window').dataset.mode;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const until = async (predicate) => {
    const limit = performance.now() + 4500;
    while (!predicate()) {
      check(performance.now() < limit, '超时 ' + predicate);
      await pause(20);
    }
  };
  check(last()?.type === 'ready', '缺少安装程序握手');
  const productName = '禹都AI解决方案助手';
  const path = 'D:\\投标 材料\\' + productName;
  send('init', { path, desktop: true, version: '2.1.3-beta.1', productName, machine: timeline });
  await until(() => mode() === 'ready');
  check(document.title === productName + '安装程序', '安装程序标题应使用产品全称');
  check(document.getElementById('product').textContent === productName, '安装页应使用产品全称');
  check(q('end .yd-meta').textContent === productName + '已就绪', '完成页应使用产品全称');
  const area = q('window').getBoundingClientRect();
  check(Math.abs(area.width - innerWidth) < 2 && Math.abs(area.height - innerHeight) < 2, '缩放异常');
  check(q('version').textContent.includes('2.1.3-beta.1'), '版本号未更新');
  check(getComputedStyle(q('system')).color !== getComputedStyle(q('version')).color, '系统和版本未分色');
  check(q('logo').naturalWidth > 0, '图标没有加载');
  if (timeline) {
    check(q('go').textContent.trim() === '立即升级', '未正确识别全机升级');
    click('custom');
    check(q('location input').readOnly && q('browse').disabled, '全机升级必须保留原目录');
    check(q('location input').value === path && !q('classic').disabled, '升级选项缺失');
    click('back');
    // 立即点击，验证准备阶段进度停在 30% 时不会自行递增或延缓真实完成。
    click('go');
    const labels = new Map();
    const start = performance.now();
    const sweeps = new Set();
    let sentHold = false;
    while (performance.now() - start < 6000) {
      const t = performance.now() - start;
      const p =
        t < 1000
          ? (30 * t) / 1000
          : t < 4000
            ? 30
            : t < 5500
              ? 30 + (48 * (t - 4000)) / 1500
              : 78 + (21 * (t - 5500)) / 500;
      if (!sentHold || t >= 4000) send('progress', { percent: Math.floor(p), cancellable: p < 30 });
      if (p >= 30) sentHold = true;
      const item = q('feature');
      if (!item.hidden && Number(getComputedStyle(item).opacity) >= 0.85) {
        const label = item.innerText.trim();
        if (!labels.has(label)) {
          check(item.dataset.edge === (labels.size % 2 ? 'right' : 'left'), '功能图标未左右交替');
          labels.set(label, Math.round(t));
        }
      }
      if (t > 1800 && t < 4000) {
        check(q('percent').textContent === '30%', '进度条不应在无宿主事件时自动推进');
        sweeps.add(q('track > div').style.getPropertyValue('--sweep'));
      }
      await pause(45);
    }
    check(sweeps.size > 2, '等待期间流光停止');
    check(labels.size === 6, '功能轮播不完整 ' + JSON.stringify([...labels.keys()]));
    send('done');
    check(mode() === 'affection' && q('feature').hidden, '未及时响应完成事件');
    await until(() => mode() === 'done');
    click('exit');
    check(last().type === 'close', '稍后再说未结束安装');
    return [...labels];
  }
  click('custom');
  q('location input').value = 'A'.repeat(5000);
  click('save');
  check(!document.getElementById('path-error').hidden, '应在发送前拒绝超长目录');
  click('back');
  click('custom');
  click('browse');
  check(last().type === 'browse' && last().path === path, '浏览目录未带初始路径');
  send('path', { path: path + ' 2026' });
  click('option input');
  click('save');
  click('go');
  check(last().type === 'install' && last().path === path + ' 2026' && !last().desktop, '安装参数未保存');
  send('error', { message: '<不可写入>', retryable: true });
  check(q('message').textContent === '<不可写入>', '错误文本异常');
  click('save');
  click('back');
  click('go');
  send('progress', { percent: 28, status: '准备文件', cancellable: true });
  await until(() => q('percent').textContent === '28%');
  send('close');
  check(last().type === 'pause' && q('overlay').hidden, '应等待宿主暂停');
  send('paused');
  check(!q('overlay').hidden, '暂停后应显示退出确认');
  if (reduced) {
    click('save');
    check(last().type === 'cancel', '取消事件未发送');
    return;
  }
  click('back');
  check(last().type === 'resume', '继续事件未发送');
  const first = getComputedStyle(q('percent')).color;
  send('progress', { percent: 49, status: '写入程序', cancellable: false });
  send('progress', { percent: 20, cancellable: false });
  await until(() => q('percent').textContent === '49%');
  check(q('status').textContent === '写入程序' && getComputedStyle(q('percent')).color !== first, '状态或颜色异常');
  send('close');
  check(last().type === 'resume' && q('cancel').disabled && q('close').disabled, '写入时不应允许退出');
  const cat = q('cat').getBoundingClientRect(),
    fill = q('track > div').getBoundingClientRect();
  check(Math.abs(cat.left + cat.width / 2 - fill.right) < 0.1, '小猫未跟随进度条');
  send('progress', { percent: 100, status: '完成注册', cancellable: false });
  await until(() => q('percent').textContent === '99%');
  check(mode() === 'run', '未收到宿主完成通知不应展示成功');
  send('done');
  check(mode() === 'affection' && q('feature').hidden && q('percent').textContent === '100%', '完成动画异常');
  click('startup');
  check(last().type !== 'launch', '应先收拢再启动');
  await until(() => last().type === 'launch');
  send('error', { message: '未检测到主窗口', retryable: false });
  check(!q('window').inert && !q('overlay').hidden && q('message').textContent === '未检测到主窗口',
    '主窗口未能打开时应恢复安装窗口');
  click('save');
  check(last().type === 'close', '启动失败时应允许关闭');
}

async function verify(reduced, timeline = false) {
  const ses = session.fromPartition('orbit-' + reduced + '-' + timeline, { cache: false });
  const base = 'https://orbit.invalid/';
  const files = {
    'index.html': 'text/html',
    'icon.png': 'image/png',
    'orbit.css': 'text/css',
    'kitten.js': 'text/javascript',
    'orbit.js': 'text/javascript',
  };
  ses.protocol.handle('https', (request) => {
    const name = request.url.slice(base.length);
    if (!request.url.startsWith(base) || !Object.hasOwn(files, name)) return new Response(null, { status: 404 });
    const file = path.resolve(
      __dirname,
      '..',
      name === 'icon.png' ? 'assets/icon_256.png' : 'installer-assets/orbit/ui/' + name
    );
    const source = fs.readFileSync(file);
    const bytes = name === 'kitten.js' ? '(' + stub.toString() + ')();' + source.toString('utf8') : source;
    return new Response(bytes, { headers: { 'Content-Type': files[name] } });
  });
  const win = new BrowserWindow({
    width: reduced ? 495 : 660,
    height: reduced ? 308 : 410,
    show: false,
    frame: false,
    webPreferences: {
      session: ses,
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      offscreen: true,
      backgroundThrottling: false,
    },
  });
  const web = win.webContents;
  try {
    await win.loadURL('about:blank');
    web.debugger.attach('1.3');
    await web.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
    });
    await win.loadURL(base + 'index.html');
    const seen = await web.executeJavaScript('(' + exercise.toString() + ')(' + reduced + ',' + timeline + ')');
    if (timeline) console.log('六秒安装期间显示的功能', seen);
    assert.equal(web.getURL(), base + 'index.html');
  } finally {
    win.destroy();
  }
}

const deadline = setTimeout(() => {
  console.error('安装界面验证超时');
  app.exit(1);
}, 30000);
app
  .whenReady()
  .then(async () => {
    await Promise.all([verify(true), verify(false), verify(false, true)]);
    clearTimeout(deadline);
    console.log('星轨安装界面通过常规及减少动效检查');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
