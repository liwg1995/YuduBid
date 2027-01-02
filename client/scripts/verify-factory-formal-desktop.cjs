// 先 npm run build，再 node scripts/verify-factory-formal-desktop.cjs。
// 隔离桌面数据，走真实 Renderer、preload 与正式文档 IPC。模拟任务和服务，禁止联网、调用模型或打开外部文件。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '工厂正式文档-');
const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
const client = path.resolve(__dirname, '..');
const index = path.join(process.env.FACTORY_DESKTOP_DIST || path.join(client, 'dist'), 'index.html');
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const id = 'ticket';
const nodes = Object.entries({
  clarify: '需求规格', design: '软件设计', test_design: '测试设计', implement: '开发实现', review: '独立评审',
  test: '测试验证', accept: '交付验收', mr: '交付准备', deliver: '交付汇总',
}).map(([id, name]) => ({ id, name }));
const task = {
  id, title: '工单台', description: '支持工单的创建和分配', status: 'completed', updatedAt: '2026-11-01T08:00:00Z',
  workflow: { id: 'personal-full-delivery', name: '个人全流程交付' }, workflowName: '个人全流程交付',
  executor: 'model', workspace: { id, runs: [] }, sourceMode: 'new', nodes, cursor: nodes.length, artifacts: [], attempts: [], roles: [],
};
for (let index = 0; index < 126; index++) {
  const runId = 'run-' + index;
  task.attempts.push({ runId, nodeId: index < 3 ? 'design' : 'implement', round: index + 1, at: new Date(Date.UTC(2026, 11, 1, 8, index * 4)).toISOString() });
  task.workspace.runs.push({ id: runId, kind: index === 110 ? 'script' : 'coding', status: index % 10 ? 'waiting' : 'passed', events: [] });
}
task.progressSnapshot = true;
const detailReads = [];
const events = Array.from({ length: 132 }, (_, i) => {
  const turn = i + 1;
  const path = 'src/components/work-order-' + turn + '.tsx';
  return [
    { turn, action: 'commentary', content: '核对工单组件 ' + turn + ' 的操作权限与状态更新' },
    { turn, action: 'read', path, phase: 'started' },
    { turn, action: 'read', path, phase: 'completed', success: true, output: '组件内容 ' + turn },
  ];
}).flat();
const baseline = { softwareName: task.title, version: '1.0.0', requirements: 6, unit: 4, integration: 13, system: 9, source: 'model' };
const files = 'SRS SDD UTP UTD UTR ITP ITD ITR STP STD STN STR'.split(' ').map(code => ({
  code, name: code + '.docx', bytes: 8192, issues: [],
}));
const idle = { id, status: 'idle', skill: 'software-lifecycle-docs', stage: '', progress: 0 };
let state = idle;
const starts = [];
const reviews = [];
const opened = [];
let reads = 0;
const formal = {
  status(input) { assert.equal(input, id); reads++; return state; },
  prepare(input) { assert.equal(input, id); return state = { ...idle, status: 'preparing', progress: 14 }; },
  select(input) { assert.equal(input, id); return state = { ...idle, status: 'ready', baseline: { ...baseline, source: 'import' } }; },
  start(input) { starts.push(input); return state = { ...state, status: 'running', stage: '检查版式与追踪关系', progress: 84 }; },
  review(input) {
    reviews.push(input);
    return state = { ...state, status: 'running', stage: '逐页复核', progress: 76, review: { status: 'running', requested: input.engine, engine: input.engine } };
  },
  cancel(input) { assert.equal(input, id); return state = { ...state, status: 'cancelled', progress: 0 }; },
  open(input) { assert.equal(input.id, id); opened.push(input.code || 'folder'); },
};

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  require('../electron/services/factoryFormal.cjs').createFactoryFormal = () => formal;
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  ipcMain.removeHandler('factory:requirement-run-details');
  ipcMain.handle('factory:requirement-run-details', (_, { runId }) => {
    detailReads.push(runId);
    const run = task.workspace.runs.find(r => r.id === runId);
    if (run.kind === 'script') return { run: { ...run, command: 'node check.cjs', exitCode: 0, output: '工单状态校验通过' }, related: [] };
    return { run: { ...run, events, output: '完整日志 ' + runId,
      loadedSkills: [{ id: 'front', name: '前端开发', revision: 1 }] }, related: [] };
  });
  const tasks = [task];
  const conversations = [];
  for (const [channel, response] of Object.entries({
    'app:get-latest-version': null, 'factory:requirement-list': tasks, 'factory:requirement-progress': task,
    'factory:conversation-deliveries-list': conversations,
    'factory:requirement-get': task, 'factory:deliverables-location': { kind: 'folder' }, 'factory:deliverables-list': [],
  })) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => response);
  }
  const js = source => win.webContents.executeJavaScript(source).catch(error => {
    console.error('桌面验证执行失败', source.slice(0, 180));
    throw error;
  });
  const wait = async expr => {
    for (let i = 0; i < 130; i++) {
      if (await js('Boolean(' + expr + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(expr + ' ' + await js('document.body.innerText.slice(-500)'));
  };
  const go = async section => {
    await win.loadFile(index, { query: { section: 'factory-' + section } });
    await js(`window.btn=(label,scope='.factory-formal')=>[...document.querySelectorAll(scope+' button')]
      .find(b=>b.textContent.trim()===label && b.getClientRects().length); true`);
    await wait(section === 'review' ? "document.querySelector('.factory-awaiting-review')" : "btn('正式文档','body')");
  };
  const click = async (label, scope = '.factory-formal') => {
    const button = 'btn(' + JSON.stringify(label) + ',' + JSON.stringify(scope) + ')';
    await wait(button + ' && !' + button + '.disabled');
    await js(button + '.click()');
  };
  const layout = async () => {
    const overflow = await js(`[...document.querySelectorAll('.factory-formal, .factory-formal-body, .factory-formal-choice, .factory-formal-results, .factory-formal .app-dialog-actions, .factory-formal-engine')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)`);
    assert.deepEqual(overflow, [], '正式文档弹窗出现横向溢出');
  };
  const setEngine = value => js(`{
    const selector = document.querySelector('.factory-formal-engine select');
    selector.value = ${JSON.stringify(value)};
    selector.dispatchEvent(new Event('change', {bubbles:true}));
  }`);

  await win.loadFile(index);
  await js(`localStorage.setItem('yudubid-modern-welcome-v2','seen'); localStorage.setItem('yudubid-ui-appearance','modern');
    localStorage.setItem('yudubid-modern-theme','light');localStorage.setItem('factory-active-requirement','ticket')`);
  await go('tasks');
  assert.equal(await js('document.documentElement.dataset.uiTheme'), 'light');
  assert.equal(reads, 0, '打开任务时不应提前读取文档状态');
  const capture = async name => {
    if (!process.env.FACTORY_UI_SHOTS) return;
    const fs = require('node:fs');
    fs.mkdirSync(process.env.FACTORY_UI_SHOTS, { recursive: true });
    await new Promise(resolve => setTimeout(resolve, 150));
    fs.writeFileSync(path.join(process.env.FACTORY_UI_SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  const runs = '.factory-req-runs';
  const count = n => wait("document.querySelectorAll('.factory-req-runs > .factory-run-row').length===" + n);
  await js("document.querySelectorAll('.factory-req-tabs button').forEach(b=>{if(b.textContent.includes('执行记录'))b.click()})");
  await count(8);
  await wait("document.querySelector('.factory-req-runs .yb-collection-pagination')?.innerText.includes('1 / 16')");
  const firstTime = () => js("document.querySelector('.factory-run-info small').textContent");
  const latest = await firstTime();
  await capture('执行记录-日间');
  await js("document.documentElement.dataset.uiTheme='dark'");
  await capture('执行记录-夜间');
  await js("document.querySelector('.factory-req-runs [aria-label=下一页]').click()");
  await wait("document.querySelector('.factory-req-runs .yb-collection-pagination')?.innerText.includes('2 / 16')");
  assert.notEqual(await firstTime(),latest);
  assert.deepEqual(detailReads, [], '翻页不能提前加载执行详情');
  const position = () => js("document.querySelector('.factory-run-row').getBoundingClientRect().top");
  const top = await position();
  await js("document.querySelector('.factory-run-row').click()");
  await wait("document.querySelector('.factory-operation-tools')?.innerText.includes('1 / 17')");
  assert.deepEqual(detailReads, ['run-117']);
  assert.equal(await js("document.querySelectorAll('.factory-req-runs .factory-execution-operation').length"), 0);
  assert.equal(await js("document.querySelectorAll('.factory-operation-dialog .factory-execution-operation').length"), 8);
  assert(await js("document.querySelector('.factory-operation-dialog .factory-tool-target').textContent.endsWith('132.tsx')"));
  await capture('操作记录-夜间');
  await js("document.documentElement.dataset.uiTheme='light'");
  await capture('操作记录-日间');
  await js("document.querySelector('.factory-operation-dialog .factory-tool-receipt summary').click()");
  await wait("document.querySelector('.factory-tool-receipt[open]')?.innerText.includes('组件内容 132')");
  await js("document.querySelector('.factory-operation-scroll').scrollTop=400;document.querySelector('.factory-operation-tools [aria-label=下一页]').click()");
  await wait("document.querySelector('.factory-operation-tools')?.innerText.includes('2 / 17')");
  assert.equal(await js("document.querySelector('.factory-operation-scroll').scrollTop"), 0);
  assert(await js("document.querySelector('.factory-operation-dialog .factory-execution-note').textContent.includes('组件 124 ')"));
  await js(`{
    const el=document.querySelector('.factory-operation-tools input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'work-order-71.tsx');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await wait("document.querySelectorAll('.factory-operation-dialog .factory-execution-operation').length===1");
  assert(await js("document.querySelector('.factory-operation-dialog .factory-execution-note').textContent.includes('组件 71 ')"));
  await js("document.querySelector('.factory-execution-raw summary').click()");
  await wait("document.querySelector('.factory-execution-raw pre')?.innerText.includes('run-117')");
  await js("document.querySelector('.factory-operation-dialog .app-dialog-close').click()");
  await wait("document.activeElement===document.querySelector('.factory-run-row')");
  assert.equal(await position(), top, '弹窗不应改变父列表滚动位置');
  assert(await js("document.querySelector('.factory-run-tools').innerText.includes('2 / 16')"));
  await js("document.querySelector('.factory-run-row[data-kind=script]').click()");
  await wait("document.querySelector('.factory-operation-dialog .factory-project-log')?.textContent.includes('工单状态校验通过')");
  assert(await js("document.querySelector('.factory-operation-dialog').innerText.includes('node check.cjs · 退出码 0')"));
  assert.deepEqual(detailReads, ['run-117','run-110']);
  await js("document.querySelector('.factory-operation-dialog .app-dialog-close').click()");
  await wait("!document.querySelector('.factory-operation-dialog')");
  win.setContentSize(520, 720);
  await js("document.querySelector('.factory-run-row').click()");
  await wait("document.querySelector('.factory-operation-tools')?.innerText.includes('1 / 17')");
  await js("const sort=document.querySelector('.factory-operation-tools select');sort.value='first';sort.dispatchEvent(new Event('change',{bubbles:true}))");
  await wait("document.querySelector('.factory-operation-dialog .factory-tool-target')?.textContent.endsWith('order-1.tsx')");
  await capture('操作记录-窄屏');
  assert(await js("[...document.querySelectorAll('.factory-operation-dialog,.factory-operation-scroll,.factory-operation-tools')].every(el=>el.scrollWidth<=el.clientWidth+1)"));
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await wait("!document.querySelector('.factory-operation-dialog')");
  win.setContentSize(1280,800);
  console.log('126 条执行记录、132 项操作的独立翻页、搜索、排序、输出、关闭与焦点恢复通过');
  for(let page = 3; page <= 16; page++) {
    await js("document.querySelector('.factory-req-runs [aria-label=下一页]').click()");
    await wait("document.querySelector('.factory-req-runs .yb-collection-pagination')?.innerText.includes('"+page+" / 16')");
  }
  await count(6);
  assert(await js("document.querySelector('.factory-req-runs [aria-label=下一页]').disabled"));
  const setFilter = (label, value) => js("(()=>{const el=document.querySelector('[aria-label="+label+"]');el.value='"+value+"';el.dispatchEvent(new Event('change',{bubbles:true}))})()");
  await setFilter('筛选执行状态','passed');
  await count(8);
  await setFilter('筛选执行阶段','design');
  await count(3);
  await setFilter('筛选执行阶段','');
  await count(8);
  assert.equal(await firstTime(),latest);
  win.setContentSize(740,780);
  await capture('执行记录-窄屏');
  assert(await js("document.querySelector('"+runs+"').scrollWidth<=document.querySelector('"+runs+"').clientWidth+1"));
  win.setContentSize(1280,800);
  await js("document.documentElement.dataset.uiTheme='light'");
  await click('正式文档', '.factory-req-runbar');
  await click('从任务整理');
  await wait("document.querySelector('.factory-formal progress')?.value === 14");
  state = { ...idle, status: 'ready', baseline };
  await wait("btn('生成并审计')?.disabled && document.body.innerText.includes('模型整理')");
  await layout();
  await click('查看基线');
  await click('导入基线');
  await wait("document.body.innerText.includes('本地导入')");
  assert.equal(await js("document.querySelectorAll('.factory-formal input:checked').length"), 0);
  await js("document.querySelector('.factory-formal input[name=unit]').click()");
  assert.equal(await js("btn('生成并审计').disabled"), true, '三项截图模式需要全部明确选择');
  await click('全部自动');
  assert.equal(await js("document.querySelector('.factory-formal-engine select').value"), 'auto');
  await capture('正式文档-配置');
  await js("document.querySelectorAll('.factory-formal input[name=system]')[1].click()");
  await click('生成并审计');
  await wait("document.querySelector('.factory-formal progress')?.value === 84");
  assert.deepEqual(starts, [{ id, unit: 'auto', integration: 'auto', system: 'blank', engine:'auto' }]);
  await click('取消任务');
  await wait("document.body.innerText.includes('任务已取消')");
  await click('全部留空');
  await setEngine('off');
  await click('生成并审计');
  await click('转到后台');
  await wait("!document.querySelector('.factory-formal')");
  assert.deepEqual(starts[1], { id, unit: 'blank', integration: 'blank', system: 'blank', engine:'off' });
  assert.equal(state.status, 'running');

  await js("localStorage.setItem('yudubid-modern-theme','dark')");
  win.setContentSize(880, 680);
  await go('archive');
  assert.equal(await js('document.documentElement.dataset.uiTheme'), 'dark');
  assert.ok(await js('innerWidth <= 880'), '交付档案应在窄屏下进行验证');
  await click('正式文档', '.factory-archive-card');
  await wait("document.body.innerText.includes('检查版式与追踪关系')");
  state = { ...state, status: 'completed', progress: 100, output: root, files, traceLinks: 164, evidence: { verified: 26, pending: 0, failed: 0 } };
  await wait("document.body.innerText.includes('审计通过') && document.body.innerText.includes('已核验 26')");
  await layout();
  assert.equal(await js("document.querySelectorAll('.factory-formal-results li button:enabled').length"), 12);
  await js("document.querySelector('.factory-formal-results li button').click()");
  await click('质量报告');
  await click('追踪矩阵 · 164 条');
  await click('打开文件夹');
  await click('重新配置');
  await wait("btn('返回结果')");
  await layout();
  await click('返回结果');
  await wait("btn('质量报告')");
  assert.deepEqual(opened, ['baseline', 'SRS', 'quality', 'trace', 'folder']);

  // 老批次只完成了原件审计。复核可独立重试，不应二次生成或再次整理任务资料。
  assert.equal(await js("Boolean(btn('打开终稿'))"), false);
  await setEngine('wps');
  await click('开始复核');
  await wait("btn('取消复核') && document.querySelector('.factory-formal progress')?.value === 76");
  state = { ...state, status:'completed', review:{ status:'pending', requested:'wps', message:'WPS 未响应，请检查软件是否可用。' } };
  await wait("btn('重试复核') && document.body.innerText.includes('已保留原件') && document.body.innerText.includes('WPS 未响应')");
  assert.equal(await js("Boolean(btn('逐页报告') || btn('打开终稿'))"), false);
  await layout();
  await capture('正式文档-重试');
  await setEngine('word');
  await click('重试复核');
  await wait("btn('取消复核')");
  state = { ...state, status:'completed', progress:100, review:{ status:'passed', requested:'word', engine:'word', pages:349, repairs:2 } };
  await wait("btn('打开终稿') && document.body.innerText.includes('349 页') && document.body.innerText.includes('目录已更新')");
  await layout();
  await capture('正式文档-终稿');
  await click('打开终稿');
  await click('逐页报告');
  await click('原件目录');
  assert.deepEqual(reviews, [{ id, engine:'wps' }, { id, engine:'word' }]);
  assert.equal(starts.length, 2);
  assert.deepEqual(opened.slice(-3), ['final','pages','folder']);

  const approved = state;
  assert.equal(await js("Boolean(btn('仅复核原件'))"), false);
  await click('重新配置');
  await wait("btn('仅复核原件') && btn('生成并审计')?.disabled");
  await setEngine('off');
  assert(await js("btn('仅复核原件').disabled"));
  await setEngine('wps');
  await layout();
  await capture('正式文档-换引擎');
  await click('仅复核原件');
  await wait("btn('取消复核')");
  assert.deepEqual(reviews.at(-1), { id, engine:'wps' });
  assert.equal(starts.length, 2, '切换软件复核原件不应重新生成文档');
  state = { ...approved, review:{ ...approved.review, message:'本次 WPS 无法刷新目录' } };
  await wait("btn('打开终稿') && document.body.innerText.includes('本次 WPS 无法刷新目录') && document.body.innerText.includes('已保留上次终稿')");
  await click('打开终稿');
  await click('逐页报告');
  assert.deepEqual(opened.slice(-2), ['final', 'pages']);

  state = { ...state, status: 'failed', files: [{ ...files[0], bytes: 0, issues: ['文件缺失'] }, ...files.slice(1)] };
  await go('archive');
  await click('正式文档', '.factory-archive-card');
  await wait("document.body.innerText.includes('审计未通过') && document.body.innerText.includes('11 份 Word 文档')");
  assert.equal(await js("document.querySelector('.factory-formal-results li button').disabled"), true);
  state = { ...idle, skill: undefined, error: '请启用受信任的技能' };
  await go('archive');
  await click('正式文档', '.factory-archive-card');
  await wait("document.body.innerText.includes('请启用受信任的技能')");
  assert.equal(await js("Boolean(btn('导入基线') || btn('从任务整理'))"), false);
  await click('关闭');

  // 同时存在多种来源时只渲染当前分类。翻页和切换复核意见不能触发生成。
  const counts = { starts: starts.length, reviews: reviews.length };
  task.confirmedArtifacts = [{ id: 'srs', stage: '需求规格', nodeId: 'clarify', path: 'requirement.md' }];
  const titles = ['工单分派', '处理时限', '移动端受理', '服务质量', '工单附件', '到期提醒', '分组查询', '用户反馈'];
  titles.forEach((title, i) => tasks.push({ ...task, id: 'done-' + i, title, confirmedArtifacts: [] }));
  conversations.push({ id:'chat-1', title:'工单受理界面', status:'waiting', updatedAt:task.updatedAt, acceptedCount:0, submissionCount:1 });
  ipcMain.removeHandler('factory:conversation-deliveries-get');
  ipcMain.handle('factory:conversation-deliveries-get', () => ({
    ...conversations[0], revision:1, linkedRequirements:[], submissions:[{
      id:'v1', at:task.updatedAt, status:'pending', note:'待核验手机端交互。', messages:[], runIds:[], checks:[],
    }],
  }));
  win.setContentSize(1280, 800);
  await go('archive');
  await wait("document.querySelectorAll('.factory-archive-card').length===8");
  await capture('流程交付');
  await js("document.querySelector('.factory-delivery-archive .ant-pagination-next button, .factory-delivery-archive [aria-label=下一页]').click()");
  await wait("document.querySelectorAll('.factory-archive-card').length===1");
  await setFilter('交付状态','merged');
  await wait("document.querySelector('.factory-delivery-archive')?.textContent.includes('没有匹配的交付')");
  await setFilter('交付状态','all');
  await wait("document.querySelectorAll('.factory-archive-card').length===8");
  const group = label => js("[...document.querySelectorAll('.factory-delivery-toolbar nav button')].find(b=>b.textContent.startsWith("+JSON.stringify(label)+")).click()");
  await group('阶段成果');
  await wait("document.querySelector('.factory-archive-stages')?.innerText.includes('requirement.md')");
  await capture('阶段成果');
  await group('对话产出');
  await wait("document.querySelector('.factory-conversation-delivery-row')");
  assert.equal(await js("document.querySelectorAll('.factory-archive-card,.factory-archive-stage').length"), 0);
  await capture('对话产出');
  Object.assign(task, { status:'waiting', stage:'交付验收', cursor:6, reviewId:'gate',
    artifacts: files.map((file, index) => ({ id: file.code, path:file.code+'.md', nodeId:nodes[index%6].id,
      at:task.updatedAt, content:'# 工单台', hash:file.code })),
  });
  await go('review');
  await capture('待我复核');
  await group('对话复核');
  await wait("document.querySelector('.factory-conversation-delivery-row')");
  await js("document.querySelector('.factory-conversation-delivery-row').click()");
  await wait("document.querySelector('.factory-delivery-ack input')");
  assert(await js("btn('验收并归档','.factory-conversation-delivery-dialog').disabled"));
  await capture('对话复核');
  await click('关闭详情', '.factory-conversation-delivery-dialog');
  await group('流程复核');
  await js("document.querySelector('.factory-awaiting-review').click()");
  await click('进行复核', '.factory-req-runbar');
  await wait("document.querySelectorAll('.factory-review-decision .factory-evidence-list > details').length===8");
  assert(await js("btn('退回修改','.factory-review-decision').disabled"));
  await capture('流程复核');
  await js("document.querySelector('.factory-review-decision [aria-label=下一页]').click()");
  await wait("document.querySelectorAll('.factory-review-decision .factory-evidence-list > details').length===4");
  win.setContentSize(520, 710);
  await capture('流程复核-窄屏');
  assert(await js("[...document.querySelectorAll('.factory-review-decision,.factory-review-material,.factory-review-notes')].every(el=>el.scrollWidth<=el.clientWidth+1)"));
  assert.deepEqual({ starts: starts.length, reviews: reviews.length }, counts);
  win.setContentSize(880, 680);
  await win.loadFile(index, { query: { section: 'factory-resources' } });
  await wait("document.querySelector('.factory-role-instructions')");
  await js("document.documentElement.dataset.uiTheme='dark'");
  assert(!await js("document.querySelector('.factory-role-instructions').innerText.includes('{{input}}')"));
  assert.equal(await js("getComputedStyle(document.querySelector('.factory-role-row[aria-current=true]')).boxShadow"), 'none');
  await capture('角色库');
  await js("window.yibiao.factory.roleSkillSave({name:'software-lifecycle-docs',description:'从本地Skill目录导入',content:'# 文档技能界面测试'})");
  await js("[...document.querySelectorAll('.factory-resource-nav button')].find(b=>b.textContent.includes('技能与 MCP')).click()");
  await wait("document.querySelector('.factory-skill-usage')?.innerText.includes('手动选用')");
  assert(!await js("document.body.innerText.includes('自动应用')"));
  await capture('技能与MCP');
  console.log('正式文档桌面验证通过，覆盖基线与配图、后台恢复、12 份文档、引擎选项与重试、终稿入口、异常处理、档案与复核分类和分页、日夜与窄屏。');
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
