// 在独立桌面实例中验证编辑窗的模型参数反馈。使用固定离线应答，避免访问真实模型服务。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '参数提示桌面-');
const client = path.resolve(__dirname, '..');
const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1324, height: 880, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  const web = win.webContents;
  const errors = [];
  web.on('console-message', ({ level, message }) => {
    if (level === 'error' && !message.includes('Content Security Policy')) errors.push(message.slice(0, 240));
  });
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const mock = (channel, callback) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, callback); };
  mock('app:get-latest-version', () => null);
  mock('agent:get-status', () => ({ enabled: false }));
  const lookups = [];
  mock('config:get-model-info', async (_event, name) => {
    lookups.push(name);
    await pause(name.startsWith('slow') ? 850 : 180);
    if (name === 'offline') throw Error('模型信息服务暂时不可用');
    if (name.endsWith('success')) return { success: true, model: {
      reasoningEfforts: ['low', 'high'], context: 32768, output: 4096, concurrencyLimit: 4,
      imageInputStatus: 'supported', temperatureStatus: 'unsupported', requestMode: 'stream',
    } };
    return { success: false, model: null, message: `未找到 ${name} 的模型信息，请手动录入` };
  });
  const js = code => web.executeJavaScript(code, true);
  const wait = async expression => {
    for (let i = 0; i < 125; i++) {
      if (await js(`Boolean(${expression})`)) return;
      await pause(30);
    }
    throw Error('等待超时 ' + expression + '\n' + await js('document.body.innerText.slice(-650)'));
  };
  const html = path.join(client, 'dist/index.html');
  await win.loadFile(html);
  const config = await js('window.yibiao.config.load()');
  const preset = { provider: 'custom', model_name: 'spark-x2.6', api_key: 'offline', base_url: 'https://example.invalid/v1',
    context_length_limit: 0, output_token_limit: 0, concurrency_limit: 10, request_mode: 'stream', status: 'available' };
  config.text_model_provider = 'custom';
  config.text_model_profiles.custom = preset;
  config.text_model_presets = { entries: [{ id: 'sample', name: '测试模型', config: preset, models: [] }], active_id: 'sample' };
  mock('config:load', () => config);
  const click = async selector => {
    const el = `one(${JSON.stringify(selector)})`;
    await wait(`${el} && !${el}.disabled && ${el}.getClientRects().length`);
    await js(`${el}.click()`);
    await pause(24);
  };
  const fill = async value => {
    await js(`(() => {
      const input = one('[aria-label="模型名称"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await pause(25);
  };
  const shot = async key => {
    const dir = process.env.SETTINGS_SCREENSHOTS;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await pause(120);
    fs.writeFileSync(path.join(dir, key + '.png'), (await web.capturePage()).resize({ width: win.getContentSize()[0] }).toPNG());
  };
  const button = '[aria-label="自动填充高级参数"]';
  const edit = async () => {
    await click('.settings-model-card-actions button');
    await click('.settings-model-advanced-toggle');
    await js('one(".settings-model-advanced-header").scrollIntoView({ block: "center", behavior: "instant" })');
    assert.equal(await js('one(\'[aria-label="模型名称"]\').value'), 'spark-x2.6');
  };
  const open = async (appearance = 'modern', theme = 'light', width = 1324, height = 880) => {
    win.setContentSize(width, height);
    await js(`localStorage.setItem('yudubid-modern-welcome-v2','seen');
      localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${theme}')`);
    await win.loadFile(html, { query: { section: 'settings' } });
    await js(`window.one = s => document.querySelector(s);
      window.textTab = () => Array.from(document.querySelectorAll('.modern-settings-index nav button,.settings-tab')).find(b => b.innerText.trim() === '文本模型'); true`);
    await wait('textTab() && !textTab().disabled');
    await js('textTab().click()');
    await edit();
  };

  const limits = () => js("Array.from(document.querySelectorAll('.settings-model-advanced-limits input'), el => Number(el.value))");
  const notice = '.settings-model-editor .settings-parameter-feedback';
  const feedback = async (status, message) => {
    await wait(`one('${notice}')?.dataset.status === '${status}' && one('${notice}').textContent.includes(${JSON.stringify(message)})`);
    const visible = await js(`(() => {
      const element = one('${notice}'), box = element.getBoundingClientRect();
      const area = one('.settings-model-editor-body').getBoundingClientRect();
      return !element.closest('[aria-hidden=true]') && box.top >= area.top && box.bottom <= area.bottom + 1 &&
        element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) &&
        element.scrollWidth <= element.clientWidth + 1 && !one('.app-toast');
    })()`);
    assert.ok(visible, '结果要在弹窗内可见，不能被遮罩或滚动区域裁掉');
  };
  try {
    await open();
    const old = await limits();
    await click(button);
    assert.ok(await js("one('.settings-model-advanced-header .inline-action').disabled"));
    await js("one('.settings-model-advanced-header .inline-action').click()");
    await feedback('info', '未找到 spark-x2.6 的模型信息，请手动录入');
    assert.deepEqual(await limits(), old);
    await shot('自动填充-未找到');
    await click('.settings-model-editor-close');
    await wait("!one('.settings-model-editor')");
    assert.ok(await js("!one('.app-toast')"));
    await edit();
    assert.equal(await js(`one('${notice}').textContent`), '');
    await fill('');
    await click(button);
    await feedback('info', '请先填写文本模型名称');
    assert.deepEqual(lookups, ['spark-x2.6']);
    await fill('offline');
    await click(button);
    await feedback('error', '模型信息服务暂时不可用');
    assert.deepEqual(await limits(), old);
    await fill('slow-success');
    await click(button);
    await fill('spark-x2.6');
    await click(button);
    await feedback('info', '未找到 spark-x2.6');
    await pause(910);
    assert.deepEqual(await limits(), old);
    await feedback('info', '未找到 spark-x2.6');
    await fill('slow-failure');
    await click(button);
    await click('.settings-model-editor-close');
    await edit();
    await fill('test-success');
    await click(button);
    await feedback('success', '已填充高级参数');
    await pause(910);
    await feedback('success', '已填充高级参数');
    assert.deepEqual(await limits(), [32768, 4096, 4]);
    assert.ok(await js("!one('.settings-model-editor-actions .primary-action').disabled"));
    await shot('自动填充-成功');
    await click(button);
    await feedback('success', '当前参数与查询结果一致');
    await click('.settings-model-editor-close');
    await wait("!one('.settings-model-editor')");
    assert.ok(await js("!one('.app-toast')"));
    for (const [appearance, theme, width, height] of [
      ['modern', 'dark', 1120, 760], ['modern', 'light', 740, 610], ['classic', 'classic', 1040, 720],
      ['classic', 'aurora', 860, 660], ['classic', 'dark', 1280, 750],
    ]) {
      await open(appearance, theme, width, height);
      await click(button);
      await feedback('info', '未找到 spark-x2.6');
      await shot(appearance + '-' + theme + '-' + width);
      await click('.settings-model-editor-close');
      assert.ok(await js("!one('.app-toast')"));
    }
    assert.deepEqual(errors, []);
    console.log('自动填充的等待、未找到、空名称、失败、成功、无需修改、过期请求、关闭重开和五套主题可见性通过。');
  } catch (error) {
    await shot('检查失败');
    console.error(await js("document.body.innerText.slice(-310)"), errors);
    throw error;
  } finally {
    win.destroy();
  }
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
