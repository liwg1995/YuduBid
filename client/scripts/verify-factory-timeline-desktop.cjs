// npm run build 后运行 node scripts/verify-factory-timeline-desktop.cjs。FACTORY_UI_SHOTS 可指定截图目录。
// 使用独立的 Electron 用户目录和真实 preload。仅注入任务快照，禁止联网、调用模型和打开外部预览。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pause = require('node:timers/promises').setTimeout;
const root = require('./bid-test-directory.cjs')(__filename, '工厂流程进度-');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const client = path.resolve(__dirname, '..');
const index = path.join(process.env.FACTORY_DESKTOP_DIST || path.join(client, 'dist'), 'index.html');
const shots = process.env.FACTORY_UI_SHOTS;
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('use-mock-keychain');

const id = 'timeline';
const nodes = Object.entries({
  clarify: '需求规格说明', requirements_check: '复核需求规格', design: '软件设计说明', design_check: '复核软件设计',
  test_design: '测试方案与用例设计', development_check: '复核用例并确认开始开发', implement: '开发实现',
  review: '独立评审', test: '测试验证', accept: '交付复核', mr: '准备交付说明', deliver: '交付汇总',
}).map(([id, name]) => ({ id, name, type: id.endsWith('_check') || id === 'accept' ? 'approval' : 'agent' }));
const time = minutes => new Date(2026, 11, 1, 14, minutes).toISOString();
const title = '学生成绩管理系统 · 需求到交付完整流程';
function snapshot(status) {
  const cursor = status === 'completed' ? nodes.length : status === 'waiting' ? 9 : 6;
  const attempts = [], runs = [], artifacts = [];
  for (const [i, node] of nodes.entries()) {
    if (i > cursor || node.type === 'approval') continue;
    for (let round = 1; round <= (node.id === 'implement' ? 8 : 1); round++) {
      const runId = node.id + '-' + round;
      const at = time(i * 20 + round * 2);
      const state = node.id === 'implement' && round < 8 ? (round % 3 === 1 ? 'waiting' : 'passed') : i === cursor ? status : 'passed';
      attempts.push({ runId, nodeId: node.id, round, at });
      runs.push({ id: runId, kind: 'coding', status: state, startedAt: at, events: [] });
    }
    if (i < cursor) artifacts.push({ id: node.id, nodeId: node.id, name: node.name, path: node.id + '.md',
      at: time(i * 20 + 18), content: '# ' + node.name + '\n\n支持学生信息管理、成绩录入、统计分析与导出。' });
  }
  return {
    id, title, status, cursor, nodes, attempts, artifacts, roles: [], progressSnapshot: true, updatedAt: attempts.at(-1).at,
    description: '支持学生信息管理、成绩录入、统计分析与导出。', workflow: { id, name: '个人完整交付流程' },
    error: status === 'interrupted' ? '上次流程已中断，请核对工作区后重试当前节点。' : undefined,
    workspace: { id, runs, root: '/workspace/grades' }, executor: 'model', sourceMode: 'new', reviewId: 'review',
    previews: [{ id: 'web', nodeId: 'implement', createdAt: time(123), entry: 'index.html', bytes: 38342 }],
  };
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1512, height: 882, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  let task = snapshot('interrupted');
  const previews = [], details = [];
  for (const [channel, handler] of Object.entries({
    'app:get-latest-version': () => null,
    'factory:requirement-list': () => [task],
    'factory:requirement-get': () => task,
    'factory:requirement-progress': () => task,
    'factory:requirement-preview-open': (_, input) => { previews.push(input); },
    'factory:requirement-run-details': (_, { runId }) => {
      details.push(runId);
      return { run: { ...task.workspace.runs.find(r => r.id === runId), output: '正在核对成绩录入',
        events: [{ action: 'read', path: 'src/grades.ts', phase: 'completed', turn: 1, success: true, output: '成绩查询' }] }, related: [] };
    },
    'factory:deliverables-location': () => ({ kind: 'folder' }),
    'factory:deliverables-list': () => task.artifacts.map(a => ({ ...a, stage: a.name, file: a.path, hash: a.id, version: 'v1', status: 'current' })),
    'factory:deliverables-read': (_, { documentId }) => task.artifacts.find(a => a.id === documentId),
  })) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }

  const js = source => win.webContents.executeJavaScript(source);
  async function wait(condition) {
    for (let i = 0; i < 100; i++) {
      if (await js('Boolean(' + condition + ')')) return;
      await pause(50);
    }
    throw Error(condition + '\n' + await js('document.body.innerText.slice(-600)'));
  }
  async function click(selector) {
    const element = 'document.querySelector(' + JSON.stringify(selector) + ')';
    await wait(element + '?.getClientRects().length && !' + element + '.disabled');
    await js(element + '.click()');
  }
  async function inspect(name) {
    await pause(140);
    const overflow = await js(`[...document.querySelectorAll('.factory-req-detail,.factory-task-overview,.factory-req-timeline,.factory-req-run-layout,.factory-req-runs,[role=dialog]')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)`);
    assert.deepEqual(overflow, [], name + ' 不应横向溢出');
    if (shots) fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG());
  }
  const timeline = '.factory-req-timeline > details';
  async function checkSteps() {
    await wait("document.querySelectorAll('.factory-req-timeline li[data-state]').length===12");
    assert.equal(await js("document.querySelectorAll('.factory-req-timeline li[data-state=done]').length"), task.cursor);
    assert.equal(await js("document.querySelectorAll('.factory-timeline-icon > svg:first-child').length"), 12);
    const done = task.status === 'completed';
    const step = done ? nodes.length : task.cursor + 1;
    const current = `document.querySelector('.factory-req-timeline li:nth-child(${step}) button')`;
    assert.equal(await js("document.querySelectorAll('.factory-req-timeline button[aria-current=step]').length"), done ? 0 : 1);
    assert.equal(await js(current + ".getAttribute('aria-current')"), done ? null : 'step');
    assert((await js(current + ".getAttribute('aria-label')")).includes(nodes[step - 1].name));
    assert(await js("document.querySelector('.factory-req-timeline summary').textContent.includes(" +
      JSON.stringify(done ? '已完成全部 12 步' : '第 ' + step + ' / 12 步') + ")"));
    await wait(`(()=>{const button=${current}, rect=button.getBoundingClientRect(), box=button.closest('ol').getBoundingClientRect();
      return rect.width>0 && rect.left>=Math.max(0,box.left)-1 && rect.right<=Math.min(innerWidth,box.right)+1;})()`);
  }
  async function preview(label) {
    await click('.factory-task-preview-trigger');
    await wait("document.querySelector('[role=dialog]')?.innerText.includes('index.html')");
    await inspect('应用预览-' + label);
    const count = previews.length;
    await js("[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent.includes('打开应用预览')).click()");
    for (let i = 0; i < 50 && previews.length === count; i++) await pause(30);
    assert.deepEqual(previews.slice(count), [{ id, previewId: 'web' }]);
    await click('[role=dialog] .app-dialog-close');
    await wait("!document.querySelector('[role=dialog]')");
    await checkSteps();
  }
  async function open(status, theme, width) {
    task = snapshot(status);
    win.setContentSize(width, width === 520 ? 760 : 882);
    await js(`localStorage.setItem('yudubid-modern-theme','${theme}');localStorage.setItem('factory-active-requirement','${id}');`);
    await win.loadFile(index, { query: { section: 'factory-tasks' } });
    await wait("document.querySelector('.factory-task-overview')?.innerText.includes(" + JSON.stringify(title) + ")");
    await js("document.fonts.ready.then(()=>true)");
    assert.equal(await js('document.documentElement.dataset.uiTheme'), theme);
    await checkSteps();
  }

  if (shots) fs.mkdirSync(shots, { recursive: true });
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen');localStorage.setItem('yudubid-ui-appearance','modern')");
  for (const [theme, label] of [['light','日间'], ['dark','夜间']]) {
    await open('interrupted', theme, 1512);
    const height = await js("document.querySelector('.factory-task-overview').getBoundingClientRect().height");
    assert(height <= 100, '任务操作区过高 ' + height);
    console.log(label, '任务操作区', height, 'px');
    await wait("document.querySelectorAll('.factory-run-row').length===8");
    assert(await js("document.querySelector('.factory-task-overview').innerText.includes('已中断')"));
    await inspect('流程任务-' + label);
    for (const [selector, text] of [['.factory-task-error', task.error], ['.factory-task-info-trigger', task.workflow.name]]) {
      await click(selector);
      await wait(`document.querySelector('.factory-task-popup')?.innerText.includes(${JSON.stringify(text)})`);
      await click('.factory-task-popup .app-dialog-close');
      await wait("!document.querySelector('[role=dialog]')");
    }
    await preview(label);
    await click(timeline + ' > summary');
    await wait("!document.querySelector('.factory-req-timeline details').open");
    await click(timeline + ' > summary');
    await checkSteps();
    await click('.factory-req-timeline li:nth-child(7) button');
    await wait("document.querySelector('.factory-node-details h3')?.textContent==='开发实现'");
    await inspect('开发实现-' + label);
    await js("[...document.querySelectorAll('.factory-req-tabs button')].find(b=>b.textContent.includes('执行记录')).click()");
    await wait("document.querySelectorAll('.factory-run-row').length===8");
    await click('nav[aria-label=执行记录分页] [aria-label=下一页]');
    await wait("document.querySelectorAll('.factory-run-row').length===3");
    await click('nav[aria-label=执行记录分页] [aria-label=上一页]');
    await wait("document.querySelectorAll('.factory-run-row').length===8");
    await click('.factory-run-row');
    await wait("document.querySelector('.factory-operation-dialog')?.innerText.includes('grades.ts')");
    assert.equal(details.at(-1), 'implement-8');
    await click('.factory-operation-dialog .app-dialog-close');
    await wait("!document.querySelector('[role=dialog]')");
    await open('interrupted', theme, 520);
    await inspect('流程任务-窄窗-' + label);
    await preview('窄窗-' + label);
    const position = "document.querySelector('.factory-req-timeline ol').scrollLeft";
    const initial = await js(position);
    await click('.factory-req-timeline button[aria-label=向左查看步骤]');
    await wait(position + '<' + initial);
    const left = await js(position);
    await click('.factory-req-timeline button[aria-label=向右查看步骤]');
    await wait(position + '>' + left);
  }
  for (const [status, label] of [['running','执行中'], ['waiting','待你复核'], ['completed','已交付']]) {
    await open(status, 'light', 1280);
    await inspect('流程任务-' + label);
    const moving = "[...document.querySelectorAll('.factory-timeline-icon > i')].filter(i=>getComputedStyle(i).animationName!=='none').length";
    const allowMotion = await js("!matchMedia('(prefers-reduced-motion:reduce)').matches && document.documentElement.dataset.reduceMotion !== 'true'");
    assert.equal(await js(moving), status === 'running' && allowMotion ? 1 : 0);
    if (status === 'running' && allowMotion) {
      const ring = "document.querySelector('[aria-current=step] .factory-timeline-icon i')";
      const angle = await js('getComputedStyle(' + ring + ').transform');
      await pause(140);
      assert.notEqual(await js('getComputedStyle(' + ring + ').transform'), angle);
      await js("document.documentElement.dataset.reduceMotion='true'");
      assert.equal(await js(moving), 0);
      await js("delete document.documentElement.dataset.reduceMotion");
    }
    if (status === 'waiting') {
      await js("[...document.querySelectorAll('.factory-task-overview button')].find(b=>b.textContent.includes('进行复核')).click()");
      await wait("document.querySelector('.factory-req-review')");
      await click('.factory-review-decision .app-dialog-close');
    }
  }
  console.log('流程任务桌面检查通过，覆盖 12 个节点、折叠定位、横向浏览、应用预览、执行记录、复核窗口、日夜和窄窗。');
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
