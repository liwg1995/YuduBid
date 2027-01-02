// npm run build && npm run verify:software-copyright:desktop
// 设置 SOFTWARE_SCREENSHOTS 以保留窗口截图。测试使用隔离目录、真实 preload / IPC 和离线模型。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const temp = require('./bid-test-directory.cjs')(__filename, '软件著作桌面验收-');
const { app, BrowserWindow, dialog, ipcMain, protocol, session } = require('electron');
const { getSoftwareCopyrightDir } = require('../electron/utils/paths.cjs');
const { createMockAiService, createVerifyFields } = require('./software-copyright-fixture.cjs');
const root = path.resolve(__dirname, '..');
const out = process.env.SOFTWARE_SCREENSHOTS;
app.setPath('userData', temp);
app.setAppPath(root);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Runs in the same sandbox as the renderer, without Node or direct file access.
function helpers() {
  window.one = selector => document.querySelector(selector);
  window.all = selector => Array.from(document.querySelectorAll(selector));
  window.button = (text, parent = '') => all(parent + ' button').find(item => item.getClientRects().length &&
    (item.ariaLabel === text || item.innerText.trim() === text || item.querySelector('strong')?.textContent === text));
  window.fill = (selector, value) => {
    const input = one(selector);
    if (!input || input.disabled) throw Error(selector + ' 无法输入');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  window.tick = () => new Promise(done => requestAnimationFrame(() => done(performance.now())));
  window.timing = async label => {
    const start = await tick();
    button(label, '.sc-steps').click();
    const first = await tick();
    let last = first, max = first - start;
    do {
      const now = await tick();
      max = Math.max(max, now - last);
      last = now;
    } while (last - start < 120);
    if (document.querySelectorAll('.sc-stage').length !== 1 || !button(label, '.sc-steps').ariaCurrent) throw Error(label);
    return [Math.round(first - start), Math.round(max)];
  };
  window.overflow = () => all('.sc-projects,.sc-table-wrap,.sc-page,.sc-panel,.sc-stage,.sc-bar,.sc-steps,.sc-doc-bar,.sc-form,.sc-result,.app-dialog-card,.sc-dialog-body,.app-dialog-actions,.sc-application,.code-source-tree,.code-source-order-list')
    .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
    .map(el => [el.className, el.scrollWidth, el.clientWidth]);
}

async function run() {
  await app.whenReady();
  if (out) fs.mkdirSync(out, { recursive: true });
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const work = getSoftwareCopyrightDir(app);
  protocol.handle('yibiao-asset', async request => {
    const url = new URL(request.url);
    const dir = { 'software-copyright-screenshots': 'manual-screenshots', 'software-copyright-ai-images': 'ai-illustrations' }[url.hostname];
    const name = path.basename(decodeURIComponent(url.pathname));
    if (!dir || !name.endsWith('.png')) return new Response(null, { status: 404 });
    return new Response(await fs.promises.readFile(path.join(work, dir, name)), { headers: { 'Content-Type': 'image/png' } });
  });
  const fields = { ...createVerifyFields(), softwareName: '青禾文档管理系统', shortName: '青禾文档',
    copyrightOwner: '青禾软件工作室', developmentPurpose: '方便团队整理、检索和归档文档', industry: '企业文档管理',
    mainFunctions: '按项目归档文档，通过关键词和标签检索文件。\n支持预览、版本对比和批量导出，保留操作记录。',
    technicalFeatures: '使用本地索引检索文档，按版本保存修改记录，支持离线预览和批量导出。' };
  const src = path.join(temp, '青禾文档');
  fs.mkdirSync(path.join(src, 'src'), { recursive: true });
  const fileCount = 1300;
  for (let i = 0; i < fileCount; i++) {
    const filename = i ? 'module' + String(i).padStart(4, '0') + '.ts' : 'index.ts';
    fs.writeFileSync(path.join(src, 'src', filename), Array.from({ length: 31 }, (_, k) =>
      'export function findRecord' + i + '_' + k + '(id: number) { return id + ' + k + ' }').join('\n'), 'utf8');
  }
  const images = ['项目首页', '材料登记'].map(name => path.join(temp, name + '.png'));
  const win = new BrowserWindow({ width: 1440, height: 880, show: false, useContentSize: true, webPreferences: {
    preload: path.join(root, 'electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false,
  } });
  const web = win.webContents;
  const errors = [];
  web.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message.slice(0, 280)); });
  const counts = {};
  const host = require('../electron/services/softwareCopyrightService.cjs');
  const create = host.createSoftwareCopyrightService;
  let service, rejectSave = false;
  host.createSoftwareCopyrightService = options => {
    service = create({ ...options, aiService: createMockAiService(fields, app) });
    const wrapped = {};
    for (const [name, method] of Object.entries(service)) {
      wrapped[name] = (...args) => {
        counts[name] = (counts[name] || 0) + 1;
        if (rejectSave && name === 'saveFields') throw Error('测试保存失败，请重试');
        return method.apply(service, args);
      };
    }
    return wrapped;
  };
  dialog.showOpenDialog = async (...args) => ({
    canceled: false, filePaths: args.at(-1).properties.includes('openDirectory') ? [src] : images,
  });
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  for (const [channel, value] of [['app:get-latest-version', null], ['config:load', { base_url: 'https://offline.invalid', model_name: 'sample', api_key: 'demo' }], ['agent:get-status', { enabled: false }]]) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => value);
  }

  const js = code => web.executeJavaScript(code, true);
  const until = async condition => {
    for (let i = 0; i < 240; i++) {
      if (await js('Boolean(' + condition + ')')) return;
      await wait(35);
    }
    throw Error(condition + ' 等待超时\n' + await js('document.body.innerText.slice(-600)'));
  };
  const click = async expression => {
    await until(`(${expression}) && !(${expression}).disabled`);
    await js(`(${expression}).click()`);
  };
  const press = (name, parent = '') => click(`button('${name}', '${parent}')`);
  const fill = (selector, value) => js(`fill('${selector}', ${JSON.stringify(value)})`);
  const capture = async name => {
    await js('document.fonts.ready.then(tick).then(tick)');
    if (out) {
      await js("all('.app-toast-close').forEach(el => el.click())");
      await wait(240);
      const photo = await web.capturePage();
      fs.writeFileSync(path.join(out, name + '.png'), photo.resize({ width: win.getContentSize()[0] }).toPNG());
    }
    assert.deepEqual(await js('overflow()'), [], name + ' 出现横向溢出');
  };
  const open = async (appearance = 'modern', theme = 'light') => {
    const load = () => win.loadFile(path.join(root, 'dist/index.html'), { query: { section: 'software-copyright' } });
    await load();
    await js(`localStorage.setItem('yudubid-modern-welcome-v2', 'seen');localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${theme}');localStorage.setItem('yudubid-ui-appearance','${appearance}')`);
    await load();
    await js(`(${helpers.toString()})();true`);
    await until("one('.sc-projects .yb-project-list-header .yb-project-create-button')");
  };
  const closed = () => until("!one('.sc-dialog')");
  const stage = id => until(`one('[data-workflow-section="${id}"]')`);
  const step = async (name, id) => {
    await press(name, '.sc-steps');
    await stage(id);
  };
  const times = new Map();
  let last = performance.now(), action = '';
  function measure(label) {
    // Exclude renderer captures and PNG encoding from the main-thread timer.
    last = performance.now();
    action = label;
  }
  const timer = setInterval(() => {
    const now = performance.now();
    if (action && !out) times.set(action, Math.max(times.get(action) || 0, Math.round(now - last)));
    last = now;
  }, 10);
  const verifyChecks = async () => {
    const marks = ".sc-dialog input[type=checkbox]";
    await until(`all('${marks}').length >= 2`);
    await js(`all('${marks}').filter(el => !el.checked).forEach(el => el.click())`);
  };
  try {
    await open();
    await press('新建项目');
    assert.equal(await js("all('#sc-project input').filter(el => !el.closest('details:not([open])') && el.checkVisibility()).length"), 1);
    await until("one('#sc-project input')");
    await fill('#sc-project input', fields.softwareName);
    await capture('01-新建项目');
    await press('创建并进入');
    await stage('source');
    assert.equal(service.listCases().cases.length, 1);
    await capture('02-项目源码');
    fs.writeFileSync(images[0], (await web.capturePage()).toPNG());
    measure('选择源码');
    const start = performance.now();
    await press('选择源码目录');
    await until("button('筛选与排序')");
    console.log('扫描、刷新窗口', fileCount, '个文件', Math.round(performance.now() - start), 'ms');
    action = '';
    await capture('03-识别源码');
    await press('筛选与排序');
    await until("one('.code-source-order-row')");
    assert(await js("all('.code-source-order-row').length < 40"));
    await capture('04-筛选源码');
    await fill('.code-source-tree-panel input[aria-label]', 'module1200');
    await until("one('.code-source-tree-row.is-file[title$=\"module1200.ts\"]')");
    await click("one('.code-source-tree-row.is-file input')");
    await press('全选匹配');
    await until("one('.code-source-tree-row.is-file input')?.checked");
    await press('移除匹配');
    await until("!one('.code-source-tree-row.is-file input').checked");
    await press('路径排序');
    await press('应用文件范围');
    await closed();
    assert.equal(service.loadState().codeGeneration.summary.selectedCount, fileCount - 1);

    await press('填写登记信息');
    await stage('fields');
    assert.equal(await js("all('.sc-form input,.sc-form textarea').length"), 4);
    assert.equal(await js("one('#sc-input-softwareName').value"), fields.softwareName);
    const enterFields = async keys => {
      for (const key of keys) await fill('#sc-input-' + key, fields[key]);
    };
    await enterFields(['version', 'copyrightOwner', 'developmentCompletedDate']);
    await capture('05-基本信息');
    fs.writeFileSync(images[1], (await web.capturePage()).toPNG());
    await press('分类、权利与发表');
    await until("one('#sc-input-shortName')");
    await enterFields(['shortName', 'category', 'developmentMode', 'rightsScope', 'rightsAcquisition', 'softwareDescription', 'publishStatus']);
    rejectSave = true;
    await press('核对草稿', '.sc-steps');
    await until("one('.sc-task-error')");
    assert.equal(await js("one('#sc-input-copyrightOwner').value"), fields.copyrightOwner, '保存失败也要保留输入');
    rejectSave = false;
    await press('运行环境', '.sc-switch');
    await until("one('#sc-input-developmentHardware')");
    await enterFields(['developmentHardware', 'developmentOs', 'developmentTools', 'runningHardware', 'runningPlatform', 'runtimeSupport']);
    await capture('06-运行环境');
    await press('功能说明', '.sc-switch');
    await until("one('#sc-input-mainFunctions')");
    await enterFields(['programmingLanguage', 'developmentPurpose', 'industry', 'mainFunctions', 'technicalFeatures']);
    await press('保存修改');
    await until("one('.sc-form small[role=status]')");
    await capture('07-功能说明');
    measure('生成草稿');
    await press('生成草稿');
    await until("one('.sc-application dt')");
    assert.equal(await js("all('.sc-application dt').length"), 25);
    assert.equal(service.loadState().fields.softwareName, fields.softwareName);
    assert(await js(`all('.sc-application dd').some(el => el.textContent === ${JSON.stringify(fields.mainFunctions)})`));
    action = '';
    await capture('08-核对申请表');
    await press('代码前 30 页', '.sc-doc-nav');
    await until("one('.sc-doc-hint')?.innerText.includes('正式代码')");

    await press('操作手册', '.sc-doc-nav');
    await until("one('.sc-document table')");
    await capture('09-操作手册');
    await press('章节');
    const body = '.software-copyright-structure-body textarea';
    await until(`one('${body}')`);
    const initial = await js(`one('${body}').value`);
    await fill(body, initial + '\n\n');
    assert.equal(await js(`one('${body}').value`), initial + '\n\n');
    await fill(body, initial + '\n\n请先核对资料版本。');
    await capture('10-章节编辑');
    await press('申请表', '.sc-doc-nav');
    await press('继续编辑');
    assert(await js(`one('${body}').value.endsWith('请先核对资料版本。')`));
    await press('保存草稿');
    await until("button('草稿工具')");
    await press('历史');
    await until("one('.software-copyright-version-diff')");
    await capture('11-历史对比');
    await press('恢复此版本');
    await press('确认恢复');
    await until("one('.sc-document table')");
    assert(!(await js("one('.sc-document').innerText.includes('请先核对资料版本。')")));

    await press('手册配图', '.sc-doc-bar');
    await press('本地截图', '.sc-dialog');
    await press('导入截图', '.sc-dialog');
    await until("all('.sc-thumbnail img').filter(el => el.naturalWidth).length === 2");
    await press('下移第 1 张');
    await until("!button('图注与位置')?.disabled");
    await press('图注与位置');
    await until("one('.sc-assets-dialog .sc-dialog-body input')");
    await fill('.sc-assets-dialog .sc-dialog-body input', '登记信息录入界面');
    await press('保存图注');
    await until("one('.sc-assets-dialog')?.innerText.includes('登记信息录入界面')");
    await capture('12-手册配图');
    await click("one('.sc-thumbnail')");
    await until("one('.sc-image-large')?.naturalWidth");
    await press('返回', '.sc-dialog');
    await press('核对图片');
    await verifyChecks();
    await press('确认配图');
    await closed();

    measure('核对与抽取');
    await press('核对代码', '.sc-bar');
    await until("one('.sc-code-paper')");
    await js("one('.sc-code-dialog .sc-dialog-body').scrollTop = 480");
    assert(await js("one('.sc-code-dialog .sc-dialog-body').scrollTop > 200"));
    await press('后 30 页');
    await until("one('.sc-pager select')?.value === '31'");
    assert.equal(await js("one('.sc-code-dialog .sc-dialog-body').scrollTop"), 0);
    assert.equal(await js("all('.sc-code-paper li').length"), 50);
    await capture('13-代码核对');
    await press('抽取设置');
    await capture('14-抽取设置');
    await press('重新抽取', '.sc-dialog');
    await press('重新抽取', '.app-action-dialog-actions');
    await until("one('.sc-code-paper')");
    await press('查看审查结果');
    await capture('15-代码审查');
    await press('人工核对', '.app-dialog-actions');
    await verifyChecks();
    await press('确认代码材料');
    await closed();
    await press('检查并确认草稿');
    await until("one('.sc-summary')");
    action = '';
    await capture('16-检查草稿');
    measure('确认草稿');
    await press('确认草稿');
    await stage('result');
    await until("button('开始复核')");
    action = '';
    await capture('17-复核导出');
    await press('开始复核');
    await until("button('确认复核')");
    assert(await js("button('确认复核').disabled"));
    await verifyChecks();
    await capture('18-人工复核');
    await press('确认复核');
    await closed();
    await press('导出正式资料');
    await until("button('确认导出') && !button('确认导出').disabled");
    assert.equal(await js("all('.sc-export input').length"), 4);
    await js("all('.sc-export input:checked').forEach(el => el.click())");
    assert(await js("button('确认导出').disabled"));
    await verifyChecks();
    await capture('19-导出选项');
    measure('导出');
    await press('确认导出');
    await until("button('再次导出')");
    action = '';
    await capture('20-正式资料');
    const submitted = service.loadState();
    assert(submitted.outputs.some(file => /\.zip$/i.test(file.name)));
    assert(submitted.outputs.every(file => fs.existsSync(file.path)));
    assert.equal(counts.exportFinal, 1);
    await press('填报字段');
    await until("one('.sc-mapping')");
    await capture('21-填报字段');
    await press('关闭', '.sc-dialog');
    await closed();
    await press('申报说明');
    await press('生成说明文件');
    await until("button('打开目录', '.sc-dialog')");
    await press('关闭', '.sc-dialog');
    await closed();
    await press('项目操作');
    await press('历史交付批次', '.sc-menu');
    await until("one('.software-copyright-batch-list article')");
    await capture('22-交付批次');
    await press('关闭弹窗', '.sc-dialog');
    await closed();

    // 长稿修改会撤销确认。下次进入应回到草稿，且不预取手册或批次。
    const manual = service.readDraft('manual').content;
    const more = Array.from({ length: 170 }, (_, i) =>
      '\n\n## ' + (i + 9) + '、材料核对\n\n' + '按日期核对文件归档记录。'.repeat(14) +
      '\n\n| 功能 | 说明 |\n|---|---|\n| 归档 | 按日期分类 |\n| 检索 | 关键词查询 |').join('');
    service.saveDraft({ key: 'manual', content: manual + more });
    assert(!service.loadState().draftConfirmed);
    await press('软著项目', '.sc-head');
    await until("one('.yb-project-list-actions button')");
    await capture('23-项目列表');
    const enter = () => press(fields.softwareName, '.sc-projects');
    const baseline = { ...counts };
    await enter();
    await until("one('.sc-application dt')");
    const timings = [];
    for (const label of ['项目源码', '登记信息', '核对草稿', '复核导出', '核对草稿', '登记信息', '核对草稿']) {
      timings.push(await js(`timing('${label}')`));
    }
    assert.equal(counts.readDraft - baseline.readDraft, 1);
    for (const method of ['getSubmissionReview', 'listExportBatches', 'readCodeManifest']) {
      assert.equal(counts[method], baseline[method], '切换步骤不应预取 ' + method);
    }
    console.log('步骤切换首帧与最大帧间隔 (ms)', JSON.stringify(timings));
    await press('操作手册', '.sc-doc-nav');
    await until("all('.sc-document table').length >= 170");
    await js("one('.sc-doc-scroll').scrollTop = one('.sc-doc-scroll').scrollHeight");
    assert(await js("one('.sc-doc-scroll').scrollTop > 10000"));
    await press('编辑', '.sc-doc-bar');
    await until("one('.sc-editor textarea')");
    assert((await js("one('.sc-editor textarea').value.length")) > 30000);
    await press('申请表', '.sc-doc-nav');
    await press('操作手册', '.sc-doc-nav');
    await until("all('.sc-document table').length >= 170");
    assert.equal(counts.readDraft - baseline.readDraft, 2);
    await press('手册配图', '.sc-doc-bar');
    await press('AI 示意图', '.sc-dialog');
    await press('新建示意图');
    await until("one('.sc-assets-dialog textarea')");
    await fill('.sc-assets-dialog textarea', '归档流程示意图');
    await press('生成示意图', '.app-dialog-actions');
    await until("one('.sc-image-large')?.naturalWidth");
    await press('调整后重绘');
    await press('重新生成', '.app-dialog-actions');
    await until("one('.sc-image-large')?.naturalWidth");
    await press('返回', '.sc-dialog');
    await press('不配图', '.sc-dialog');
    await press('关闭', '.sc-dialog');
    await closed();
    assert.equal(service.loadState().manualScreenshots.length, 2);
    assert.equal(service.loadState().aiIllustrations.length, 1);

    for (const [appearance, theme, width, height] of [
      ['modern', 'dark', 1280, 750], ['modern', 'light', 820, 630],
      ['classic', 'classic', 1040, 720], ['classic', 'aurora', 860, 660], ['classic', 'dark', 1190, 740],
    ]) {
      const file = [appearance, theme, width].join('-');
      win.setContentSize(width, height);
      await open(appearance, theme);
      await capture(file + '-列表');
      await enter();
      await until("one('.sc-application dt')");
      await capture(file + '-草稿');
      await step('登记信息', 'fields');
      await capture(file + '-登记');
      await step('项目源码', 'source');
      await press('筛选与排序');
      await until("one('.code-source-order-row')");
      await capture(file + '-筛选');
      await press('取消', '.sc-dialog');
      await closed();
      await step('复核导出', 'result');
      await capture(file + '-复核');
    }

    // 复制后退出，对原项目执行归档和恢复，只删除隔离目录中的副本。
    await press('软著项目', '.sc-head');
    const menuAction = async (project, action) => {
      await press(project + '的更多操作');
      await click(`all('[role=menuitem]').find(el => el.getClientRects().length && el.innerText.trim() === '${action}')`);
    };
    await menuAction(fields.softwareName, '复制项目');
    await until("one('#sc-project input')");
    await fill('#sc-project input', '青禾副本');
    await press('确定', '.sc-dialog');
    await closed();
    await until("button('青禾副本')");
    await menuAction(fields.softwareName, '归档项目');
    await press('确认归档');
    await closed();
    await until("!button('青禾文档管理系统')");
    await click("one('.sc-projects input[type=checkbox]')");
    await menuAction(fields.softwareName, '恢复项目');
    await until("button('青禾文档管理系统')");
    await enter();
    await until("one('.sc-application dt')");
    await press('软著项目', '.sc-head');
    await menuAction('青禾副本', '重命名');
    await until("one('#sc-project input')");
    await fill('#sc-project input', '副本 V2');
    await press('确定', '.sc-dialog');
    await closed();
    await menuAction('副本 V2', '删除项目');
    await until("button('永久删除')");
    assert(await js("button('永久删除').disabled"));
    await fill('.sc-dialog input', '副本 V2');
    await press('永久删除');
    await closed();
    assert.equal(service.listCases().cases.length, 1);
    await press('新建项目');
    await until("one('#sc-project input')");
    await click("one('#sc-project summary')");
    await capture('24-新建另一项目');
    await press('取消', '.yb-project-create-dialog');
    assert.deepEqual(errors, []);
    console.log('[software-copyright-desktop] passed');
  } catch (error) {
    if (out) fs.writeFileSync(path.join(out, 'error.png'), (await web.capturePage()).toPNG());
    console.error('窗口', await js('document.body.innerText.slice(-440)'), errors);
    throw error;
  } finally {
    clearInterval(timer);
    if (!out) console.log('主进程定时器最大间隔 (ms)', Object.fromEntries(times));
    win.destroy();
  }
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
