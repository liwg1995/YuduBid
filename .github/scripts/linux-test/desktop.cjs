// 通过安装包的 Electron 运行时启动，独立于客户端源码及开发依赖。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');

const [output, version] = process.argv.slice(2);
const profile = process.env.YIBIAO_USER_DATA_DIR;
const port = 9374; // 每台测试容器独享断网的网络命名空间。
const done = name => fs.writeFileSync(path.join(output, name + '.ok'), 'ok\n');
let browser;
let socket;
let sequence = 0;
const pending = new Map();
const exceptions = [];

async function until(label, check) {
  for (let i = 0; i < 100; i++) {
    if (browser.exitCode !== null || browser.signalCode) throw new Error(`${label}时客户端退出，退出码 ${browser.exitCode}，信号 ${browser.signalCode}`);
    const result = await check();
    if (result) return result;
    await delay(250);
  }
  throw new Error(label + '超时');
}

async function connect() {
  const target = await until('查找客户端窗口', async () => {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!response?.ok) return;
    return (await response.json()).find(tab => tab.type === 'page' && tab.url.includes('/app.asar/dist/index.html'));
  });
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('无法连接客户端窗口'));
  });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      exceptions.push(details.exception?.description || details.text);
    }
    pending.get(message.id)?.(message);
  };
  await send('Runtime.enable');
  await send('Page.enable');
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => reject(new Error(method + ' 超时')), 10000);
    pending.set(id, message => {
      clearTimeout(timer);
      pending.delete(id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
}

async function capture(name) {
  await evaluate('document.fonts.ready.then(() => true)');
  await delay(600);
  const png = Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  fs.writeFileSync(path.join(output, name + '.png'), png);
  assert(png.length > 5000 && png.readUInt32BE(16) >= 1000, '截图尺寸或内容异常');
}

async function run() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // 仅在断网、无特权的 Docker 测试进程中使用，安装包和桌面入口不带这些参数。
  const flags = process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : ['--use-mock-keychain'];
  browser = spawn(process.execPath, [...flags, '--remote-debugging-port=' + port], { env, stdio: 'inherit' });
  browser.once('exit', (code, signal) => console.log('客户端进程结束', { code, signal }));
  await connect();
  await until('等待首页', () => evaluate(`(() => {
    document.querySelector('.modern-welcome-start:not(:disabled)')?.click();
    return document.querySelector('.modern-home, .home-page')?.innerText.length > 20;
  })()`));
  assert.equal(await evaluate('window.yibiao.platform'), process.platform);
  assert.equal(await evaluate('window.yibiao.getVersion()'), version);
  await capture('01-home');
  done('startup');

  assert(await evaluate("window.yibiao.technicalPlan.listProjects('technical-plan').then(r => Array.isArray(r.projects))"));
  const db = new DatabaseSync(path.join(profile, 'workspace', 'yibiao.sqlite'), { readOnly: true });
  try {
    assert(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n > 0);
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  } finally {
    db.close();
  }
  done('sqlite');

  await evaluate("document.querySelector('.modern-rail-settings, .settings-trigger').click()");
  await until('等待设置页', () => evaluate("document.querySelector('.settings-page')?.innerText.length > 20"));
  await capture('02-settings');
  assert.deepEqual(exceptions, [], '渲染进程发生未捕获异常');
  done('settings');
}

run().catch(async error => {
  console.error(error, exceptions);
  process.exitCode = 1;
  if (socket?.readyState === WebSocket.OPEN) await capture('failure').catch(console.error);
}).finally(() => {
  socket?.close();
  if (browser?.pid && browser.exitCode === null) {
    browser.kill();
    setTimeout(() => browser.kill('SIGKILL'), 4000).unref();
  }
});
