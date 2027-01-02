// cd client && npm run build && npm run verify:thesis-tutor:desktop
// 使用正式渲染器、IPC、存储和 Word 导出。模型和文件对话框只接触离线样本。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '论文导师桌面-');
const client = path.resolve(__dirname, '..');
const { app, BrowserWindow, ipcMain, session, protocol, dialog } = require('electron');
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const title = '分层作业对初中数学学习投入的影响研究';
const source = '每周安排两次分层练习，连续记录两个班级的作业完成时间和订正情况。';
const plan = [
  '# 六周开题计划', '',
  '> **今天先做**　整理一份能拿到的作业记录，确认能否看到学生订正前后的差异。', '',
  '## 本周安排', '', '| 任务 | 时间 | 完成标志 |', '| --- | --- | --- |',
  '| 盘点可用材料 | 2 小时 | 列出已有记录和缺失字段 |',
  '| 初步检索文献 | 4 小时 | 整理相关研究的问题与方法 |',
  '| 缩小研究范围 | 2 小时 | 准备两个可与导师讨论的题目 |', '',
  '## 开题前还需确认', '', '向导师确认选题范围，向学校确认可使用的匿名记录和开题要求。',
].join('\n');
const draft = [
  '~~~markdown', '# 分层作业的研究设计', '',
  '> **研究问题**　调整练习难度后，不同学习基础的学生如何分配作业时间？', '',
  '## 一、观察对象', '', '选取同年级两个平行班，在相同教学进度下，记录学生的练习、反馈与订正情况。', '',
  '## 二、数据采集', '', '| 观察内容 | 记录方式 | 采集频率 |', '| --- | --- | --- |',
  '| 作业投入 | 完成时间、独立完成比例 | 每次练习 |',
  '| 反馈质量 | 订正率、同类题错误率 | 每周汇总 |',
  '| 学习感受 | 访谈与匿名问卷 | 每个单元结束 |', '',
  '## 三、下一步', '', '先在两个班进行小范围试测，再根据访谈反馈调整题项。', '~~~',
].join('\n');

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1400, height: 850, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true } });
  const web = win.webContents;
  const errors = [];
  web.on('console-message', ({ level, message }) => {
    if (level === 'error' && !message.includes('Content Security Policy')) errors.push(message.slice(0, 240));
  });
  const config = { api_key: 'offline', model_name: 'offline', base_url: 'https://offline.invalid', file_parser: { provider: 'local' } };
  const host = require('../electron/services/thesisTutorService.cjs');
  const create = host.createThesisTutorService;
  const prompts = [];
  let service, target, incoming, fail = true, delay = true, failGeneration = false;
  host.createThesisTutorService = options => {
    const aiService = { async chat(request) {
      prompts.push(request.messages.at(-1).content);
      await pause(240);
      if (failGeneration) { failGeneration = false; throw Error('模拟模型暂不可用'); }
      return prompts.at(-1).includes('当前二级模块：写作计划') ? plan : draft;
    } };
    service = create({ ...options, aiService, configStore: { load: () => config } });
    return { ...service, saveEdits: async (edits, sender) => {
      if (edits[0].input === '模拟写入失败' && fail) { fail = false; throw Error('模拟写入失败'); }
      const receipt = service.saveEdits(edits, sender);
      if (edits[0].input === '第一句' && delay) { delay = false; await pause(450); }
      return receipt;
    } };
  };
  dialog.showSaveDialog = async () => target ? { filePath: target } : { canceled: true };
  dialog.showOpenDialog = async () => incoming ? { filePaths: [incoming] } : { canceled: true };
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  const mock = (channel, callback) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, callback); };
  mock('app:get-latest-version', () => null);
  mock('config:load', () => config);
  mock('agent:get-status', () => ({ enabled: false }));
  mock('thesis-tutor:lookup-doi', (_event, doi) => ({
    doi, title: '数学作业反馈与学习习惯', authors: '陈林', year: '2024', source: '教学研究', url: 'https://example.invalid/paper',
  }));
  const js = code => web.executeJavaScript(code, true);
  const wait = async condition => {
    for (let i = 0; i < 180; i++) {
      if (await js(`Boolean(${condition})`)) return;
      await pause(35);
    }
    throw Error('等待超时 ' + condition + ' ' + await js('document.body.innerText.slice(-380)') + ' ' + errors.join('\n'));
  };
  const shot = async filename => {
    const destination = process.env.THESIS_SCREENSHOTS;
    if (!destination) return;
    fs.mkdirSync(destination, { recursive: true });
    await js("all('.app-toast-close').forEach(button => button.click())");
    await pause(260);
    const capture = await web.capturePage();
    fs.writeFileSync(path.join(destination, filename + '.png'), capture.resize({ width: win.getContentSize()[0] }).toPNG());
  };
  const q = JSON.stringify;
  const click = async selector => {
    const expr = selector.startsWith('@') ? `byName(${q(selector.slice(1))})` : `one(${q(selector)})`;
    await wait(`${expr} && !${expr}.disabled && ${expr}.getClientRects().length`);
    await js(`${expr}.click()`);
    await pause(45);
  };
  const fill = async (selector, value) => {
    await wait(`one(${q(selector)}) && !one(${q(selector)}).disabled`);
    await js(`setText(one(${q(selector)}), ${q(value)})`);
  };
  const checkLayout = async () => {
    const overflow = await js(`all('.tt-page,.tt-bar,.tt-stages,.tt-tools,.tt-start,.tt-document-head,.tt-document-foot,.tt-actions,.tt-box,.tt-input-tools,.tt-dialog,.tt-tabs,.tt-fields,.tt-library-tools,.tt-prose,.tt-agent')
      .filter(e=>e.clientWidth && (e.scrollWidth > e.clientWidth + 2 || e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().bottom > innerHeight + 1))
      .map(e=>[e.className,e.clientWidth,e.scrollWidth])`);
    assert.deepEqual(overflow, []);
    assert.equal(await js('document.documentElement.scrollHeight <= innerHeight + 1'), true);
  };
  const index = path.join(client, 'dist/index.html');
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  async function open(section = 'thesis-diagnosis', appearance = 'modern', theme = 'light', width = 1400, height = 850) {
    win.setContentSize(width, height);
    await js(`localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${theme}')`);
    await win.loadFile(index, { query: { section } });
    await js(`window.one = selector => document.querySelector(selector);
      window.all = selector => Array.from(document.querySelectorAll(selector));
      window.byName = name => all('button').findLast(el => !el.closest('[aria-hidden=true]') && el.getClientRects().length && el.innerText.trim() === name);
      window.setText = (el, value) => {
        el.focus();
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', {bubbles:true}));
      }; true`);
    await wait(section === 'home' ? "one('.modern-home,.home-page')" : "one('.tt-page')");
  }
  const entry = '#tt-requirement';
  const editor = '.tt-editor textarea';
  const saveNow = () => js("window.dispatchEvent(new KeyboardEvent('keydown', {key:'s', ctrlKey:true}))");
  const saved = () => wait("one('.tt-saved')?.textContent === '已保存'");
  const close = () => click('.tt-dialog .app-dialog-close');
  const more = () => click('.tt-bar .tt-icon');
  const library = () => click('.tt-bar [aria-label="资料库"]');
  const groups = {
    '开始与选题': ['写作计划', '选题与开题'],
    '文献与研究': ['文献综述', '研究设计', '数据与实证'],
    '论文写作': ['自动成稿', '逐章写作', '图表与模型图'],
    '修改与答辩': ['评审与答辩', '格式与查重'],
  };
  const groupNav = '.modern-navigation nav';
  const selected = name => wait(`one('.tt-stage[aria-current="page"]')?.textContent === ${q(name)}`);
  const stage = async name => {
    const group = Object.keys(groups).find(key => groups[key].includes(name));
    if (!await js(`one('.tt-stages').ariaLabel === ${q(group)}`)) await click(`${groupNav} [aria-label="${group}"]`);
    await wait(`one('.tt-stages').ariaLabel === ${q(group)}`);
    assert.deepEqual(await js(`all('.tt-stage').map(el => el.textContent)`), groups[group]);
    await click(`.tt-stage:nth-child(${groups[group].indexOf(name) + 1})`);
    await selected(name);
    assert.equal(await js(`one('${groupNav} [aria-current]').ariaLabel`), group);
  };
  const state = () => service.loadState();
  try {
    await open('home');
    await click('.modern-workspace-card[data-space="thesis-tutor"] .modern-card-open');
    await selected('写作计划');
    assert.deepEqual(await js(`all('${groupNav} button').map(el => el.ariaLabel)`), Object.keys(groups));
    await checkLayout();
    assert.equal(await js("all('.tt-page :is(input,select,textarea)').length"), 1);
    assert.ok(await js("all('.tt-page button').length <= 10"));
    await shot('写作计划');
    for (const name of Object.values(groups).flat()) {
      await stage(name);
      assert.ok(await js("one('#tt-request-guide').innerText.length > 12"));
      assert.equal(await js("one('#tt-requirement').value"), '');
      assert.ok(await js("one('#tt-requirement').placeholder.length > 20 && byName('填入示例')"));
      await checkLayout();
      if (['文献综述', '逐章写作', '评审与答辩'].includes(name)) await shot(name);
    }
    await click('.modern-navigation nav [aria-label="论文写作"]');
    await selected('图表与模型图');
    await fill('.modern-navigation-search input', '自动成稿');
    await click('.modern-navigation nav [aria-label="自动成稿"]');
    await selected('自动成稿');
    assert.equal(await js("one('.modern-navigation-search input').value"), '');
    await click('.modern-rail-items [aria-label="工作台"]');
    await wait("one('.modern-home')");
    await click('.modern-rail-items [aria-label="论文导师"]');
    await selected('自动成稿');
    await fill('.modern-navigation-search input', '启动诊断');
    await wait("one('.modern-navigation nav [aria-label=写作计划] small')?.textContent === '论文导师'");
    await click('.modern-navigation nav [aria-label="写作计划"]');
    await selected('写作计划');
    await click('.modern-navigation-toggle');
    await wait("all('.modern-compact-navigation button').length === 4");
    await click('.modern-compact-navigation button:nth-child(2)');
    await selected('数据与实证');
    await click('.modern-navigation-toggle');
    await wait("!one('.modern-compact-navigation')");
    assert.equal(prompts.length, 0, '切换任务本身不发起模型请求');
    await stage('写作计划');
    await click('@填入示例');
    assert.ok(await js("one('#tt-requirement').value.includes('硕士') && document.activeElement === one('#tt-requirement') && !one('.tt-example')"));
    assert.equal(prompts.length, 0, '填写示例不自动生成');
    await shot('填入示例');
    await click('@制定计划');
    await wait("one('.tt-preview h1')?.textContent === '六周开题计划'");
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes('六周开题') && prompts[0].includes('启动诊断'));
    assert.equal(state().history[0].panelLabel, '写作计划');
    assert.equal(state().panelResults.diagnosis.panelLabel, '写作计划');
    await shot('计划与下一步');
    await click('.tt-document-foot .primary-action');
    await selected('选题与开题');
    await stage('写作计划');
    await click('@调整要求');
    assert.ok(await js("one('#tt-requirement').value.includes('六周开题')"));
    console.log('从首页直达、四组十个任务、收窄导航、搜索旧名称、返回上次任务、填写示例、制定计划和下一步通过。');
    await library();
    await click('@章节');
    await click('@填写目录');
    await wait("one('textarea[name=outlinePlan]')");
    await close();
    await fill(entry, '第一句');
    await saveNow();
    await wait("one('.tt-saved').textContent === '保存中…'");
    await fill(entry, '回执返回前补充第二句');
    await saved();
    assert.equal(state().panelResults.diagnosis.input, '回执返回前补充第二句');
    await fill(entry, '模拟写入失败');
    await saveNow();
    await wait("byName('保存失败，重试')");
    assert.equal(await js("one('#tt-requirement').value"), '模拟写入失败');
    await click('@保存失败，重试');
    await saved();
    assert.equal(state().panelResults.diagnosis.input, '模拟写入失败');
    await fill(entry, '目前已有两组学生的作业记录，还需要怎样补充研究设计？');
    await click('@论文档案');
    await fill('input[name=title]', title);
    await fill('input[name=discipline]', '教育学');
    await fill('input[name=direction]', '数学教育');
    await shot('论文档案');
    await click('@目录与文献');
    await fill('textarea[name=outlinePlan]', '第一章 绪论\n第二章 研究设计\n第三章 教学实践');
    await click('@保存并锁定');
    await wait("!one('.tt-dialog')");
    assert.equal(state().chapters.length, 3);
    await click('.tt-bar [aria-label="论文档案"]');
    assert.ok(await js("one('input[name=title]').disabled"));
    await click('@解锁档案');
    await fill('input[name=title]', '不保存本次修改');
    await close();
    await click('@继续编辑');
    assert.equal(await js("one('input[name=title]').value"), '不保存本次修改');
    await click('@取消');
    assert.equal(state().profile.title, title);
    console.log('要求暂存、延迟回执、保存重试、档案锁与取消修改通过。');

    await click('.tt-input-tools .tt-btn');
    incoming = path.join(root, '调研材料.md');
    fs.writeFileSync(incoming, '# 研究方案\n\n' + source, 'utf8');
    await click('@导入文件');
    await wait("one('.tt-dialog .tt-prose h1')");
    assert.equal(state().sourceText, '');
    await shot('材料预览');
    await click('@保存材料');
    await wait("!one('.tt-dialog')");
    assert.ok(state().sourceText.includes(source));
    await click('.tt-input-tools .tt-btn');
    await click('@编辑');
    await fill('.tt-text', '临时文本');
    await click('@取消');
    assert.ok(state().sourceText.includes(source));
    await stage('研究设计');
    await click('@数据预检');
    assert.equal(await js("one('.tt-tabs [aria-pressed=true]').textContent"), '数据预检');
    await click('@论文档案');
    await wait("one('textarea[name=methodologyNotes]')");
    await close();
    await fill(entry, '给出两组学生的研究设计，明确作业反馈的记录方式。');
    await click('.tt-actions .primary-action');
    await wait("one('.tt-running')");
    assert.ok(await js("all('.tt-input-tools button:disabled').length === 2"));
    await wait("one('.tt-preview table')");
    assert.ok(await js("all('.tt-preview').length === 1 && one('.tt-preview').clientHeight >= one('.tt-document').clientHeight - 1"), '工作稿预览应占满正文高度，避免重复留白');
    await click('.tt-document-foot .primary-action');
    await selected('数据与实证');
    await click('.tt-stage[data-panel=methodology]');
    await selected('研究设计');
    await wait("one('.tt-preview table')");
    assert.ok(prompts.at(-1).includes(source));
    assert.ok(prompts.at(-1).includes('明确作业反馈'));
    assert.ok(await js("!one('.tt-preview pre') && !one('.tt-editor') && one('.tt-preview blockquote strong').textContent === '研究问题'"));
    await checkLayout();
    await shot('工作稿预览');
    await click('@对照');
    await wait("one('.tt-editor textarea')");
    await checkLayout();
    await shot('对照编辑');
    await fill(editor, draft.replace('研究问题', '实际问题'));
    await wait("one('.tt-preview blockquote strong')?.innerText === '实际问题'");
    await click('@预览');
    for (const report of [false, true]) {
      target = path.join(root, report ? '工作报告.docx' : '工作稿.docx');
      await click('.tt-bar [aria-label="导出"]');
      await click(report ? '@含资料的报告 Word' : '@工作稿 Word');
      await wait("!one('.tt-activity')");
      const raw = (await require('mammoth').extractRawText({ path: target })).value;
      assert.ok(raw.includes('实际问题'));
      assert.ok(!raw.includes('~~~markdown'));
      assert.equal(raw.includes('论文档案与本次任务'), report);
      assert.equal(raw.includes(source), report);
      assert.ok((await require('mammoth').convertToHtml({ path: target })).value.includes('<table>'));
    }
    await more();
    await click('@历史版本');
    await click('.tt-list-line .tt-btn');
    assert.ok(state().history[0].important);
    await click('.tt-list-line .tt-item');
    await click('@恢复此版本');
    await click('@恢复版本');
    await wait("!one('.tt-dialog') && one('.tt-preview blockquote strong')?.innerText === '研究问题'");
    assert.ok(state().history.some(v => v.content.includes('实际问题')));
    console.log('材料导入与取消、生成、Markdown 预览与对照、Word 文件内容、历史恢复通过。');

    await stage('逐章写作');
    await click('@手动撰写');
    await fill(editor, '第一章原稿');
    await click('.tt-document-head .tt-chapter');
    await click('.tt-list-line:nth-child(2) .tt-accent');
    await wait("one('#tt-requirement')");
    await fill(entry, '分析两个班的反馈');
    await click('@手动撰写');
    await fill(editor, '第二章独立稿');
    await stage('自动成稿');
    await click('@手动撰写');
    await fill(editor, '整篇论文初稿');
    await saveNow();
    await saved();
    assert.equal(state().chapters[0].draft, '第一章原稿');
    assert.equal(state().chapters[1].input, '分析两个班的反馈');
    assert.equal(state().chapters[1].draft, '第二章独立稿');
    assert.equal(state().panelResults.drafting.content, '整篇论文初稿');
    await stage('文献综述');
    await library();
    incoming = path.join(root, '题录.ris');
    fs.writeFileSync(incoming, 'TY  - JOUR\nTI  - 分层作业与学生参与度\nAU  - 王芳\nPY  - 2024\nER  - \n', 'utf8');
    await click('@导入 RIS / BibTeX');
    await click('@导入所选（1）');
    await wait("one('.tt-list-line')");
    await click('@新增文献');
    await fill('input[name=doi]', '10.1234/offline');
    await click('@联网核对 DOI');
    await click('@采用候选题录');
    await click('@核验');
    await fill('input[name=evidenceLocator]', '第 12 页');
    await click('@关联章节');
    await click('.tt-choice input');
    await click('@保存文献');
    await wait("all('.tt-list-line').length === 2");
    assert.equal(state().references[1].verificationStatus, 'unverified');
    assert.equal(state().references[1].relatedChapterIds[0], state().chapters[0].id);
    await shot('资料库');
    await click('@导师反馈');
    await click('@新增反馈');
    await fill('[name=title]', '补充对照组的选取依据');
    await click('@保存反馈');
    await wait("one('.tt-list-line')");
    await click('@终稿检查');
    await click('@补充检查清单');
    await click('@补充检查项');
    await wait("all('.tt-list-line').length > 6");
    await checkLayout();
    await close();
    await stage('图表与模型图');
    await click('@图表模板');
    await click('.tt-choice input');
    await click('.tt-dialog .primary-action');
    await wait("one('.tt-preview .mermaid-preview-card.is-success img')?.naturalWidth > 0");
    assert.ok(state().panelResults.charts.content.includes('mermaid'));
    await shot('图表模板');
    console.log('章节切换、独立成稿、题录导入、DOI 候选、关联章节、反馈、检查清单与图表通过。');

    for (const [appearance, theme, width, height] of [
      ['modern', 'light', 740, 610], ['modern', 'light', 860, 660], ['modern', 'dark', 1400, 850],
      ['classic', 'classic', 1040, 720], ['classic', 'aurora', 860, 660], ['classic', 'dark', 1280, 750],
    ]) {
      const prefix = appearance + '-' + theme + '-' + width;
      await open('thesis-methodology', appearance, theme, width, height);
      await wait("one('.tt-preview table')");
      if (appearance === 'modern' && width <= 1100) {
        assert.equal(await js("all('.modern-compact-navigation button').length"), 4);
        await click('.modern-compact-navigation button:last-child');
        await selected('评审与答辩');
        await click('.modern-compact-navigation button:nth-child(2)');
        await selected('研究设计');
        await wait("one('.tt-preview table')");
        assert.ok(await js("all('.tt-tools button span').every(el => el.getClientRects().length)"));
      }
      if (appearance === 'classic') {
        assert.equal(await js("all('#nav-group-thesis-tutor button').length"), 4);
        assert.equal(await js("one('#nav-group-thesis-tutor [aria-current]')?.ariaLabel"), '文献与研究');
        await wait(`all('#nav-group-thesis-tutor .nav-copy strong').every(label => {
          const viewport = one('.sidebar-nav').getBoundingClientRect();
          const box = label.getBoundingClientRect();
          return box.width > 0 && box.top >= viewport.top - 1 && box.bottom <= viewport.bottom + 1 &&
            box.left >= viewport.left - 1 && box.right <= viewport.right + 1;
        })`);
      }
      await checkLayout();
      await shot(prefix + '-正文');
      await click('.tt-document-head [aria-label="工作稿视图"] button:last-child');
      await checkLayout();
      await click('.tt-document-head .tt-accent');
      await checkLayout();
      await shot(prefix + '-要求');
      await click('.tt-bar [aria-label="论文档案"]');
      await checkLayout();
      await click('@研究与数据');
      await checkLayout();
      await close();
      await library();
      await checkLayout();
      await click('.tt-item');
      await checkLayout();
      await close();
      await close();
      await click('.tt-input-tools .tt-btn');
      await checkLayout();
      await click('@从工作稿添加');
      await click('@论文初稿');
      await wait("one('.tt-dialog .tt-prose')?.innerText.includes('整篇论文初稿')");
      await click('@取消');
      await more();
      await click('@写作检查');
      await checkLayout();
      await close();
    }
    await open('home', 'classic', 'classic');
    await click('.home-feature-trigger[aria-label="查看论文导师功能"]');
    await selected('写作计划');
    await click('#nav-group-thesis-tutor [aria-label="论文写作"]');
    await selected('自动成稿');
    await wait("one('.tt-preview')?.innerText.includes('整篇论文初稿')");
    console.log('两套界面、五个主题、窄窗及材料追加与取消通过。');
    await open('thesis-format');
    await click('@手动撰写');
    await fill(editor, '最新稿件 [证据:missing]');
    await click('@导出工作稿');
    await click('@返回核对');
    await click('@证据核对');
    await wait("one('.tt-item')?.innerText.includes('missing')");
    await close();
    target = path.join(root, '最新论文.zip');
    await click('.tt-bar [aria-label=导出]');
    await click('@项目包 ZIP');
    await wait("!one('.tt-activity')");
    assert.ok(fs.statSync(target).size > 0);
    await more();
    await click('@清空论文工作区');
    await click('.thesis-tutor-clear-card .danger-action');
    await selected('写作计划');
    await wait("one('#tt-requirement')");
    assert.equal(state().history.length, 0);
    incoming = target;
    await more();
    await click('@导入备份或项目包');
    await click('@选择文件');
    await wait("one('.tt-preview')?.innerText.includes('最新稿件')");
    assert.equal(state().chapters[0].draft, '第一章原稿');
    assert.equal(state().references.length, 2);
    console.log('引用核对、项目包恢复、最新稿件回读通过。');

    const actions = [];
    mock('agent:get-status', () => ({ enabled: true }));
    mock('agent:get-continuous-run', () => null);
    mock('agent:save-continuous-run', (_event, value) => { actions.push(value); return value; });
    mock('agent:run-shadow', () => ({ shadowEvaluation: { agentAction: 'generate-topic' } }));
    const requests = prompts.length;
    await open();
    await click('.tt-agent .agent-floating-trigger');
    await click('@规划下一步');
    await click('@执行建议');
    await click('@取消');
    assert.equal(prompts.length, requests);
    await click('@执行建议');
    await click('@确认执行');
    await selected('选题与开题');
    await wait("one('.tt-preview table')");
    assert.equal(prompts.length, requests + 1);
    assert.ok(state().panelResults.topic.content.startsWith('# 分层作业'));
    await click('@连续执行');
    await click('@开始连续执行');
    await wait("one('.tt-running')");
    await click('@暂停连续执行');
    await wait("!one('.tt-running') && byName('继续执行')");
    await pause(420);
    assert.equal(prompts.length, requests + 2, '暂停后不再发起新任务');
    assert.equal(actions.at(-1)?.status, 'paused');
    failGeneration = true;
    await click('@继续执行');
    await click('@开始连续执行');
    await wait("one('.tt-activity[role=alert]') && byName('继续执行')");
    assert.equal(actions.at(-1)?.status, 'blocked');
    assert.equal(prompts.length, requests + 3);
    await click('@继续执行');
    await click('@开始连续执行');
    await wait("one('.tt-running')");
    await click('@暂停连续执行');
    await wait("!one('.tt-running') && byName('继续执行')");
    assert.equal(actions.at(-1)?.status, 'paused');
    assert.equal(prompts.length, requests + 4);
    assert.deepEqual(errors.filter(s => !/模拟写入失败|模拟模型暂不可用/.test(s)), []);
    console.log('助手规划、取消、确认执行建议、连续执行暂停及失败后重试通过。');
  } catch (error) {
    await shot('检查失败');
    console.error(await js("document.body.innerText.slice(-360)"), errors);
    throw error;
  } finally {
    win.destroy();
  }
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
