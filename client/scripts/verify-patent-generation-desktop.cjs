// npm run build && npm run verify:patent-generation:desktop
// 设置 PATENT_SCREENSHOTS 以保留窗口截图。测试使用隔离目录、真实 preload / IPC 和离线模型。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const temp = require('./bid-test-directory.cjs')(__filename, '专利生成桌面验收-');
const { app, BrowserWindow, dialog, ipcMain, protocol, session } = require('electron');
const AdmZip = require('adm-zip');
const { createMockAiService, writeFixtureProject } = require('./patent-fixture.cjs');
const root = path.resolve(__dirname, '..');
const out = process.env.PATENT_SCREENSHOTS;
app.setPath('userData', temp);
app.setAppPath(root);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Runs in the same sandbox as the renderer, without Node or direct file access.
function helpers() {
  window.one = selector => document.querySelector(selector);
  window.all = selector => Array.from(document.querySelectorAll(selector));
  window.button = (text, parent = '') => all(parent + ' button').find(item => item.getClientRects().length &&
    (item.ariaLabel === text || item.innerText.trim() === text || (item.closest('.pt-steps') && item.innerText.trim().endsWith(text)) || item.querySelector('strong')?.textContent === text));
  window.fill = (selector, value) => {
    const input = one(selector);
    if (!input || input.disabled) throw Error(selector + ' 无法输入');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  window.tick = () => new Promise(done => requestAnimationFrame(() => done(performance.now())));
  window.timing = async label => {
    const start = await tick();
    button(label, '.pt-steps').click();
    const first = await tick();
    let last = first, max = first - start;
    do {
      const now = await tick();
      max = Math.max(max, now - last);
      last = now;
    } while (last - start < 120);
    if (document.querySelectorAll('.pt-workspace').length !== 1 || !button(label, '.pt-steps').ariaCurrent) throw Error(label);
    return [Math.round(first - start), Math.round(max)];
  };
  window.overflow = () => all('.pt-projects,.pt-workspace,.pt-head,.pt-body,.pt-steps,.pt-doc,.pt-doc-bar,.pt-form,.pt-dialog,.pt-actions,.app-dialog-actions,.pt-detail,.pt-compose,.pt-reading,.pt-center')
    .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
    .map(el => [el.className, el.scrollWidth, el.clientWidth]);
}

async function run() {
  await app.whenReady();
  if (out) fs.mkdirSync(out, { recursive: true });
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const src = path.join(temp, '智能投标核验系统');
  writeFixtureProject(src);
  const fileCount = 1800;
  for (let i = 0; i < fileCount; i++) {
    const code = `export const step = "核对条款 ${i}";\n`.repeat(240);
    fs.writeFileSync(path.join(src, 'src', 'services', 'check' + i + '.ts'), code, 'utf8');
  }
  const word = path.join(temp, '技术交底书.docx');
  const win = new BrowserWindow({ width: 1440, height: 880, show: false, useContentSize: true, webPreferences: {
    preload: path.join(root, 'electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false,
  } });
  const web = win.webContents;
  const errors = [];
  web.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message.slice(0, 280)); });
  const counts = {};
  const host = require('../electron/services/patentGenerationService.cjs');
  const create = host.createPatentGenerationService;
  let service, rejectSave = false, cancelled = false, modelCalls = 0;
  host.createPatentGenerationService = options => {
    const ai = createMockAiService();
    const original = ai.collectJsonResponse;
    ai.collectJsonResponse = async request => {
      modelCalls++;
      const response = await original(request);
      if (response.points) {
        assert.match(JSON.stringify(request.messages), /src\/services\/check\d+\.ts/);
        const first = response.points[0];
        response.topic = '投标风险识别与标注';
        response.points.push(...[
          ['一种多文档中的条款证据定位方法', '依据文档锚点定位多份投标文件中的响应内容，保留来源与版本。'],
          ['一种基于项目规则的风险分级装置', '将规则适用范围与条款优先级组合并输出分级结果。'],
          ['投标文件版本差异的追踪方法及系统', '比对段落的语义索引，记录发生变更的响应项。'],
          ['一种核验报告的生成方法', '从核验记录生成可追溯的风险报告。'],
        ].map(([title, innovation], i) => ({ ...first, title, innovation, score: 85 - i })));
        await wait(240);
      }
      return response;
    };
    const originalChat = ai.chat;
    ai.chat = async request => {
      const result = await originalChat(request);
      if (request.logTitle.includes('查新')) return '```markdown\n' + result + '\n\n|资料|差异|\n|---|---|\n|公开方案|依赖关键词|\n```';
      if (request.logTitle.endsWith('章节扩写-1')) return result.replace('### 9.9 （一）章节要点', [
        '投标文件通常包括技术方案与多份响应附件。核对时，审查人员需要逐项确认招标要求、响应说明和证明材料之间的对应关系。',
        '### 1. 条款与证据的对应关系',
        '同一条款可能在正文中说明，并由附件中的表格、检查记录或证书作为依据。文件更新后，原先记录的页码也可能发生变化。',
      ].join('\n\n'));
      return result;
    };
    service = create({ ...options, aiService: ai });
    const wrapped = {};
    for (const [name, method] of Object.entries(service)) {
      wrapped[name] = (...args) => {
        counts[name] = (counts[name] || 0) + 1;
        if (rejectSave && name === 'saveDisclosureDraft') throw Error('测试保存失败，请重试');
        return method.apply(service, args);
      };
    }
    return wrapped;
  };
  dialog.showOpenDialog = async () => ({ canceled: cancelled, filePaths: cancelled ? [] : [src] });
  dialog.showSaveDialog = async () => ({ canceled: cancelled, filePath: word });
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
    const load = () => win.loadFile(path.join(root, 'dist/index.html'), { query: { section: 'patent-projects' } });
    await load();
    await js(`localStorage.setItem('yudubid-modern-welcome-v2', 'seen');localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${theme}');localStorage.setItem('yudubid-ui-appearance','${appearance}')`);
    await load();
    await js(`(${helpers.toString()})();true`);
    await until("one('.pt-projects .yb-project-list-header .yb-project-create-button')");
  };
  const closed = () => until("!one('.pt-dialog')");
  const stage = id => until(`one('[data-section="patent-${id}"]')`);
  const step = async (name, id) => {
    await press(name, '.pt-steps');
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
  try {
    await open();
    const project = '投标文件风险核验';
    await press('新建项目');
    await fill('#pt-project-edit input', project);
    await capture('01-新建项目');
    await press('创建并进入');
    await stage('mining');
    assert.equal(counts.loadState || 0, 0);
    assert.equal(counts.subscribe, 1);
    await capture('02-选择资料');
    cancelled = true;
    await press('选择项目文件夹');
    await until("button('选择项目文件夹') && !button('选择项目文件夹').disabled");
    assert.equal(service.loadState().project, null);
    cancelled = false;
    measure('扫描');
    await press('选择项目文件夹');
    await until("button('开始挖掘')");
    measure('');
    assert.equal(modelCalls, 0);
    assert(service.loadState().materials.some(file => file.file_path === 'docs/technical-design.md'));
    await capture('03-准备挖掘');
    await press('查看清单');
    await fill('#pt-file-search', 'docs');
    await until("all('.pt-files-list > div').length === 1");
    await capture('04-目录清单');
    await press('完成');
    await closed();
    await press('开始挖掘');
    await press('暂停');
    await until("button('继续挖掘') && !button('继续挖掘').disabled");
    await step('查新分析', 'prior-art');
    await fill('.pt-input-box textarea', '临时查新资料');
    assert(await js("button('生成查新分析').disabled"), '不能覆盖暂停中的挖掘');
    await step('专利挖掘', 'mining');
    await press('继续挖掘');
    await press('停止');
    await until("button('开始挖掘') && !button('开始挖掘').disabled");
    assert.equal(service.loadState().task.status, 'stopped');
    await press('开始挖掘');
    await until("all('.pt-candidate-list button').length === 5");
    assert.equal(service.loadState().selectedPatentPointId, '');
    await capture('05-候选专利点');
    await click("all('.pt-candidate-list button')[1]");
    await until("one('.pt-detail h2').innerText.includes('多文档')");
    await click("all('.pt-candidate-list button')[0]");
    await click("one('.pt-evidence summary')");
    await until("one('.pt-excerpt')");
    await capture('06-核对来源');
    await click("one('.pt-actions .pt-link')");
    await press('AI 给出建议');
    await until("one('.pt-suggestion')");
    assert(await js("button('确认并保存').disabled && !one('.pt-facts textarea').value"));
    await capture('07-核对事实');
    await fill('.pt-facts textarea', '项目按风险等级配置阈值，取值由负责人根据样本核对后录入。');
    await press('确认并保存');
    await closed();
    assert.equal(service.loadState().miningResult[0].missingFacts.length, 0);
    await press('确认主专利点');
    await stage('disclosure');
    await press('案件信息');
    await press('AI 提炼');
    await until("one('#pt-topic').value === '投标文件风险项智能检查'");
    await press('取消', '.pt-case');
    await closed();
    assert.equal(service.loadState().caseInfo.topic, '投标风险识别与标注');
    await press('案件信息');
    await press('采用主专利点名称');
    await click("one('.pt-contact summary')");
    await capture('08-案件信息');
    await press('保存', '.pt-case');
    await closed();
    await capture('09-准备交底书');
    const reference = '参考材料一，公开的多文档核验方法。\n现有方案基于关键词和人工对照，逐项检查投标响应材料和证明文件。';
    await step('查新分析', 'prior-art');
    await fill('.pt-input-box textarea', '公开资料'.repeat(20001));
    await until("one('.pt-input-box .pt-warn')?.innerText.includes('80,000')");
    await fill('.pt-input-box textarea', reference);
    await step('技术交底书', 'disclosure');
    assert.equal(service.loadState().priorArtSourceText, reference);
    await step('查新分析', 'prior-art');
    assert.equal(await js("one('.pt-input-box textarea').value"), reference);
    measure('查新');
    await press('生成查新分析');
    await until("one('.pt-reading table')");
    await capture('10-查新分析');
    await press('编辑', '.pt-doc');
    await fill('.markdown-editor-textarea', service.loadState().priorArtMarkdown + '\n\n已核实公开资料。');
    await press('保存并预览');
    await until("one('.pt-reading')?.textContent.includes('已核实公开资料')");
    await press('去交底书');
    await stage('disclosure');
    measure('生成交底书');
    await press('生成交底书');
    await until("one('.pt-reading h1')");
    await until("!one('.pt-reading [aria-busy=true]')");
    console.log('交底书正文、首屏可见字数', await js("[one('.pt-reading').textContent.length, one('.pt-reading').innerText.length]"));
    assert(await js("one('.pt-reading').textContent.length > 12000"));
    await capture('11-交底书预览');
    const first = service.readDisclosureDraft();
    assert.equal(first.id, service.loadState().activeDraftId);

    measure('切换步骤');
    const results = [];
    const startCounts = { ...counts };
    for (let i = 0; i < 3; i++) {
      for (const label of ['查新分析', '修订版本', '专利挖掘', '技术交底书']) {
        results.push([label, ...await js(`timing('${label}')`)]);
      }
    }
    console.log('切页 12 次，起始到首帧与最大帧间隔 (ms)', JSON.stringify(results));
    for (const method of ['subscribe', 'loadState', 'readDisclosureDraft']) assert.equal(counts[method], startCounts[method], method);
    await until("one('.pt-reading h1')");
    await press('编辑', '.pt-doc');
    await until("one('.markdown-editor-textarea')");
    measure('手动编辑');
    const edited = first.content + '\n\n补充核验记录。';
    await fill('.markdown-editor-textarea', edited);
    rejectSave = true;
    await press('修订版本', '.pt-steps');
    await until("one('.pt-notice')?.innerText.includes('输入已保留')");
    assert.equal(await js("one('.markdown-editor-textarea').value"), edited);
    assert.equal(service.readDisclosureDraft().content, first.content);
    rejectSave = false;
    await press('保存并预览');
    await until("one('.pt-reading')?.textContent.includes('补充核验记录')");
    assert.match(service.readDisclosureDraft().content, /补充核验记录/);
    // 在真实渲染器中滚到图示处，等待可视区域内的 Mermaid 完成。
    await until("one('.mermaid-preview-card')");
    await js("one('.mermaid-preview-card').scrollIntoView({block:'center'})");
    await until("one('.mermaid-preview-card.is-success')");
    await capture('12-技术图示');
    await js("one('.pt-doc-body').scrollTop=0");
    cancelled = true;
    await press('导出 Word');
    await until("!one('.pt-progress') && button('导出 Word', '.pt-doc')");
    assert(!fs.existsSync(word));
    cancelled = false;
    measure('Word 导出');
    await press('导出 Word');
    await until("button('打开文件位置')");
    measure('');
    const doc = new AdmZip(word);
    assert.match(doc.readAsText('word/document.xml'), /补充核验记录/);
    assert(doc.getEntries().some(entry => entry.entryName.startsWith('word/media/')));
    await capture('13-导出成功');
    await press('关闭提示');
    await step('修订版本', 'iteration');
    await press('纠正错误');
    await press('纠正技术事实');
    assert.match(await js("one('.pt-input-box textarea').value"), /以下材料/);
    const correction = '将人工设置的分级阈值改为按项目规则配置，在实施例中说明阈值的来源和校验步骤。';
    await fill('.pt-input-box textarea', correction);
    await step('专利挖掘', 'mining');
    assert.equal(service.loadState().revisionInstruction, correction);
    assert.equal(service.loadState().revisionKind, 'correct');
    await step('修订版本', 'iteration');
    await capture('14-修订版本');
    measure('修订');
    await press('生成修订版');
    await stage('disclosure');
    measure('');
    await until("one('.pt-reading')?.textContent.includes('新增实施例')");
    assert.equal(service.loadState().disclosureDrafts.length, 2);
    assert.equal(service.loadState().revisionInstruction, '');
    await press('交底书更多操作');
    await press('版本记录', '.pt-menu');
    await until("all('.pt-versions-list button').length===2");
    await capture('15-版本记录');
    await click("all('.pt-versions-list button')[1]");
    await until("one('.pt-version-preview .pt-reading h1')");
    await press('设为当前版本');
    await closed();
    assert.equal(service.loadState().activeDraftId, first.id);
    await until("one('.pt-reading')?.textContent.includes('补充核验记录')");
    await press('专利项目', '.pt-head');
    await until("one('.yb-project-list-actions button')");
    await capture('16-专利项目');

    for (const [appearance, theme, width, height] of [
      ['modern', 'dark', 1280, 750], ['modern', 'light', 820, 630],
      ['classic', 'classic', 1040, 720], ['classic', 'aurora', 860, 660], ['classic', 'dark', 1190, 740],
    ]) {
      const id = [appearance, theme, width].join('-');
      win.setContentSize(width, height);
      await open(appearance, theme);
      await capture(id + '-列表');
      assert(await js(`(() => {
        const actions = one('.yb-project-list-actions');
        const body = one('.yb-project-list-table .ant-table-content, .yb-project-list-table .ant-table-body');
        return actions.scrollWidth <= actions.clientWidth + 2 && body.scrollWidth <= body.clientWidth + 2;
      })()`), id + ' 不应截掉时间或把操作挤到下一行');
      await press('进入项目');
      await stage('disclosure');
      await until("one('.pt-reading h1')");
      await capture(id + '-交底书');
      await step('专利挖掘', 'mining');
      await capture(id + '-候选点');
      if (await js("!!one('.pt-candidate-select').getClientRects().length")) {
        assert.equal(await js("one('.pt-candidate-select').options.length"), 5);
        await fill('.pt-candidate-select', await js("one('.pt-candidate-select').options[3].value"));
      } else {
        await click("all('.pt-candidate-list button')[3]");
      }
      await until("one('.pt-detail h2').innerText.includes('追踪')");
      await press('案件信息');
      await click("one('.pt-contact summary')");
      await capture(id + '-案件信息');
      assert(await js(`(() => {
        const last = one('#pt-email').getBoundingClientRect();
        const head = one('.pt-case .app-dialog-title-row').getBoundingClientRect();
        return last.bottom <= one('.pt-case .app-dialog-actions').getBoundingClientRect().top &&
          head.top > 0 && last.top > head.bottom && last.bottom < innerHeight;
      })()`), id + ' 联系信息应完整显示');
      await press('取消', '.pt-case');
      await closed();
      await step('查新分析', 'prior-art');
      await until("one('.pt-reading table')");
      await capture(id + '-查新');
      await step('修订版本', 'iteration');
      await capture(id + '-修订');
      await press('版本记录');
      await capture(id + '-历史');
      await press('关闭弹窗', '.pt-versions');
      await closed();
    }

    await press('专利项目', '.pt-head');
    await until("one('.yb-project-list-actions button')");
    const menuAction = async (projectName, action) => {
      await press(projectName + '的更多操作');
      await click(`all('[role=menuitem]').find(el => el.getClientRects().length && el.innerText.trim() === '${action}')`);
    };
    await press('新建项目');
    await until("one('#pt-project-edit input')");
    await fill('#pt-project-edit input', '空白项目');
    // 在临时项目开启助手，确认用户取消时没有后台挖掘，自动推进仍停在人工选择步骤。
    for (const [channel, result] of [
      ['agent:get-status', { enabled: true }],
      ['agent:get-continuous-run', null], ['agent:save-continuous-run', true],
      ['agent:run-shadow', { shadowEvaluation: { agentAction: 'start-mining' }, recommendation: '挖掘专利点' }],
    ]) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => result);
    }
    await press('创建并进入');
    await stage('mining');
    await step('修订版本', 'iteration');
    await press('去专利挖掘');
    await stage('mining');
    await press('选择项目文件夹');
    await until("button('开始挖掘')");
    const callsBeforeAgent = modelCalls;
    await press('展开专利生成 Agent');
    await press('规划下一步');
    await press('执行建议');
    await press('取消', '.app-dialog-actions');
    assert.equal(modelCalls, callsBeforeAgent);
    await press('自动推进材料');
    await press('开始自动推进');
    await until("button('确认后继续') && one('.pt-detail')");
    assert.equal(modelCalls, callsBeforeAgent + 1);
    assert.equal(service.loadState().selectedPatentPointId, '');
    await press('收起专利生成 Agent');
    await step('查新分析', 'prior-art');
    await fill('.pt-input-box textarea', '重置案件时清除此条');
    const oldCase = service.loadState().caseId;
    await press('项目更多操作');
    await press('重置案件', '.pt-menu');
    await press('重置案件', '.app-action-dialog-actions');
    await stage('mining');
    assert.notEqual(service.loadState().caseId, oldCase);
    assert.equal(service.loadState().caseInfo.caseName, '空白项目');
    assert.equal(service.loadState().priorArtSourceText, '');
    await press('专利项目', '.pt-head');
    await menuAction('空白项目', '重命名');
    await until("one('#pt-project-edit input')");
    await fill('#pt-project-edit input', '测试新项目');
    await press('保存名称');
    await closed();
    await menuAction('测试新项目', '归档项目');
    await until("!button('测试新项目')");
    await click("one('.yb-project-list-toolbar input[type=checkbox]')");
    await menuAction('测试新项目', '恢复项目');
    await until("button('测试新项目')");
    await menuAction('测试新项目', '删除项目');
    await press('确认删除');
    await closed();
    assert.equal(service.listProjects().projects.length, 1);
    await press('进入项目');
    await stage('disclosure');
    assert.equal(service.loadState().activeDraftId, first.id);
    assert.deepEqual(errors, []);
    console.log('[patent-generation-desktop] passed');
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
