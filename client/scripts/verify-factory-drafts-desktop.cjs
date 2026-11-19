const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const client = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工程桌面联调-'));
let vite;
let electron;
let socket;
let send;
let evaluate;
let processLog = '';

async function waitFor(check, label) {
  for (let i = 0; i < 150; i += 1) {
    if (await check()) return;
    await delay(200);
  }
  throw Error('等待超时 · ' + label);
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function child(command, args, env = {}) {
  const process = spawn(command, args, { cwd: client, env: { ...global.process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('data', (data) => { processLog = (processLog + data.toString()).slice(-12000); });
  }
  return process;
}

async function stop(process) {
  if (!process || process.exitCode !== null || process.signalCode !== null) return;
  const closed = once(process, 'exit');
  process.kill();
  await closed;
}

async function connect(debugPort) {
  let page;
  await waitFor(async () => {
    try {
      page = (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find((item) => item.type === 'page' && item.url.startsWith('http://127.0.0.1:5184'));
      return Boolean(page);
    } catch { return false; }
  }, '桌面页面');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { socket.removeEventListener('message', listener); reject(Error('CDP 超时 · ' + method)); }, 30000);
    function listener(event) {
      const value = JSON.parse(event.data);
      if (value.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', listener);
      if (value.error || value.result?.exceptionDetails) reject(Error(JSON.stringify(value.error || value.result.exceptionDetails)));
      else resolve(value.result);
    }
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id, method, params }));
  });
  evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
}

const uiWait = (expression) => waitFor(() => evaluate('Boolean(' + expression + ')'), expression);
const button = async (label) => { await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()===' + JSON.stringify(label) + ')'); return evaluate('Array.from(document.querySelectorAll(".factory-page button")).find(button=>button.textContent.trim()===' + JSON.stringify(label) + ').click()'); };

async function openTask() {
  await uiWait('document.querySelector(".modern-welcome-start") || document.querySelector(".modern-shell")');
  await evaluate('document.querySelector(".modern-welcome-start")?.click()');
  await evaluate('document.querySelector(".modern-rail button[aria-label=工作台]")?.click()');
  await uiWait('document.querySelector(".modern-home .module-factory-tasks")');
  await evaluate('document.querySelector(".modern-home .module-factory-tasks").click()');
  await uiWait('document.querySelector(".factory-page")');
  await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click()');

}

(async () => {
  try {
    const portCheck = net.createServer();
    await new Promise((resolve, reject) => {
      portCheck.once('error', reject);
      portCheck.listen(5184, '127.0.0.1', resolve);
    });
    await new Promise((resolve) => portCheck.close(resolve));
    const debugPort = await freePort();
    vite = child(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5184', '--strictPort']);
    await waitFor(async () => {
      if (vite.exitCode !== null) throw Error('Vite 启动失败');
      try { return (await fetch('http://127.0.0.1:5184')).ok; } catch { return false; }
    }, '开发服务');
    const launch = () => child(require('electron'), ['--remote-debugging-port=' + debugPort, '.'], {
      ELECTRON_RENDERER_URL: 'http://127.0.0.1:5184', YIBIAO_USER_DATA_DIR: root,
    });
    electron = launch();
    await connect(debugPort);
    await openTask();
    async function templates() {
      await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="流程模板").click()');
      await uiWait('document.querySelector(".factory-template-catalog")');
    }
    async function name(value) {
      await evaluate(`(() => { const field=document.querySelector('input[name="template-name"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)}); field.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    }
    const target = {sourceId:'software-design',sourceVersion:1,mode:'copy'};
    const read = () => evaluate('window.yibiao.factory.loadTemplateDraft(' + JSON.stringify(target) + ')');
    await templates();
    await button('查看流程');
    await button('复制此版本');
    await uiWait('document.querySelector("input[name=template-name]")');
    await button('保存草稿');
    await waitFor(async () => (await read()).revision === 1, '未修改草稿手动保存');
    await name('自动保存重启联调');
    await waitFor(async () => (await read()).data?.name === '自动保存重启联调', '自动保存');
    socket.close();
    await stop(electron);
    electron = launch();
    await connect(debugPort);
    await openTask();
    await templates();
    await button('继续编辑');
    await uiWait('document.querySelector("input[name=template-name]")?.value === "自动保存重启联调"');
    await name('离开立即保存');
    await button('保存并返回');
    await uiWait('!document.querySelector("input[name=template-name]")');
    assert.equal((await read()).data.name, '离开立即保存');
    await button('返回模板目录');
    await button('继续编辑');
    await uiWait('document.querySelector("input[name=template-name]")?.value === "离开立即保存"');
    await button('创建副本 v1');
    await uiWait('!document.querySelector("input[name=template-name]")');
    assert.equal((await read()).data, null);
    assert.equal(await evaluate('window.yibiao.factory.listTemplateDrafts().then(items=>items.length)'),0);
    assert(await evaluate('window.yibiao.factory.listTemplates().then(items=>items.some(item=>item.name==="离开立即保存"))'));
    console.log('模板草稿桌面联调通过 · 真实 IPC、输入自动保存、关闭重启恢复、离开立即保存、目录继续编辑及发布清理。');
  } catch (error) {
    console.error(error);
    console.error(processLog);
    process.exitCode = 1;
  } finally {
    socket?.close();
    await stop(electron);
    await stop(vite);
    fs.rmSync(root, { recursive: true, force: true });
  }
})();
