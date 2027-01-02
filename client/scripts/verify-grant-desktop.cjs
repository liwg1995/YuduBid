// cd client && npm run build && node scripts/verify-grant-desktop.cjs
// 在隔离的 Electron 窗口走正式入口、preload、IPC 和本地课题文件，禁止外网请求。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '课题桌面-');
const fs = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const client = path.resolve(__dirname, '..');

const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
protocol.registerSchemesAsPrivileged([{scheme: 'yibiao-asset', privileges: {standard:true, secure:true, supportFetchAPI:true}}]);
async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, cb) => cb({cancel:true}));
  const win = new BrowserWindow({
    width: 1360, height: 810, show: false, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling:false, contextIsolation:true },
  });
  const errors = [];
  win.webContents.on('console-message', ({ level, message }) => {
    if (level === 'error' && !message.includes('Content Security Policy')) errors.push(message);
  });
  const grant = require('../electron/services/grantApplicationService.cjs');
  const make = grant.createGrantApplicationService;
  const config = { api_key: 'offline', model_name: 'offline', base_url: 'https://offline.invalid', file_parser: { provider: 'local' } };
  const projectName = '初中数学分层作业设计与学习反馈研究';
  const proposal = [
    '## 课题名称', projectName,
    '## 研究背景', '课堂作业反映了学生的解题过程，但单一的作业难度很难兼顾不同的学习起点。课题组计划结合错题记录和课后访谈，观察学生如何利用反馈调整解题策略。',
    '## 研究目标', '建立包含基础练习、变式应用和开放探究的作业设计方案，比较不同反馈方式下的订正质量。',
    '## 研究内容', '选择七年级两个班级，按单元设计分层任务。每周汇总一次学习记录，重点追踪同类问题再次出现的频率。',
    '## 研究方法', '结合课堂观察、学生访谈和作业样本分析，对照不同任务下的解题过程。样本数量待核验。',
    '## 实施计划', '| 阶段 | 主要任务 |\n| --- | --- |\n| 准备 | 选取样本并制定记录表 |\n| 实施 | 每周汇总反馈记录 |',
  ].join('\n\n');
  const calls = [];
  const defense = '# 答辩问题与参考回答\n\n> **提示**：请核对材料。\n\n| 评价维度 | 评分 |\n|---|---|\n| 课堂反馈 | 8.5 |\n\n如何判断学习反馈有效？可跟踪同类错题的复现频率。';
  const fenced = '```markdown\n' + defense + '\n```';
  let delay = 110;
  const aiService = { async chat({ logTitle, messages }) {
    const prompt = messages.at(-1).content;
    calls.push({ logTitle, prompt });
    await pause(delay);
    if (/生成启动诊断工作稿/.test(logTitle)) return '## 材料缺口\n\n请补充团队分工和样本范围。';
    if (/生成选题与政策工作稿/.test(logTitle)) return '## 推荐题目\n\n' + projectName;
    if (/生成申报书撰写工作稿/.test(logTitle)) return proposal;
    if (/答辩.*工作稿/.test(logTitle)) return fenced;
    if (/八维检测/.test(logTitle)) return '## 八维检测\n\n文本质量参考分：85\n\n请核实样本来源。';
    if (/检查/.test(logTitle)) return '## 自查结论\n\n参考分：89\n\n建议补充课堂观察记录。';
    if (/润色/.test(logTitle)) return '润色后的章节内容。';
    return '建议观察分层练习与个别反馈对学生解题方式的影响。';
  } };
  grant.createGrantApplicationService = options => {
    const real = make({ ...options, aiService, configStore: { load: () => config } });
    let refused = false;
    return { ...real, saveWorkspace: async payload => {
      if (!refused && payload.input.taskText === '模拟保存失败时的最后一次输入') {
        refused = true;
        throw Error('离线测试模拟写入失败');
      }
      const saved = real.saveWorkspace(payload);
      if (payload.input.taskText === '延迟写入的前半句') await pause(450);
      return saved;
    } };
  };
  const { dialog } = require('electron');
  const material = path.join(root, '申报指南.txt');
  fs.writeFileSync(material, '研究周期为一学年。', 'utf-8');
  const template = path.join(root, '课题申请表.md');
  fs.writeFileSync(template, '## 课题名称\n\n## 研究背景\n\n## 研究目标\n\n## 研究方法\n\n## 保障条件', 'utf-8');
  dialog.showOpenDialog = async options => ({ filePaths: [options.title.includes('模板') ? template : material] });
  let target;
  const raw = async () => (await require('mammoth').extractRawText({path:target})).value;
  dialog.showSaveDialog = async () => target ? { filePath: target } : { canceled: true };
  require('../electron/ipc/index.cjs').registerIpcHandlers({app, mainWindow: win});
  ipcMain.removeHandler('config:load');
  ipcMain.handle('config:load', () => config);
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = code => win.webContents.executeJavaScript(code);
  const load = () => win.loadFile(path.join(client,'dist/index.html'), { query: { section: 'grant-projects' } });
  const wait = async condition => {
    for (let i=0; i<160; i++) {
      if (await js('Boolean(' + condition + ')')) return;
      await pause(60);
    }
    throw Error('等待超时 ' + condition + ' ' + await js('document.body.innerText.slice(-400)'));
  };
  const find = s => 'document.querySelector(' + JSON.stringify(s) + ')';
  const click = async s => {
    await wait(find(s)+' && !'+find(s)+'.disabled');
    await js(find(s)+'.click()');
    await pause(100);
  };
  const shot = async name => {
    await pause(240);
    const dir = process.env.GRANT_SCREENSHOTS;
    if (dir) {
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,name+'.png'),(await win.webContents.capturePage()).resize({ width: win.getContentSize()[0] }).toPNG());
    }
  };
  const press = async (selector, title) => {
    const el = `[...document.querySelectorAll('${selector}')].find(b=>b.innerText.trim()===${JSON.stringify(title)} && b.offsetWidth && !b.disabled)`;
    await wait(el);
    await js(el+'.focus();'+el+'.click()');
    await pause(220);
  };
  await load();
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  const open = async (mode='modern',theme='light',w=1360,h=810,section='grant-projects') => {
    win.setContentSize(w,h);
    await js(`localStorage.setItem('yudubid-ui-appearance','${mode}');localStorage.setItem('${mode==='modern'?'yudubid-modern-theme':'yudubid-ui-theme'}','${theme}')`);
    await win.loadFile(path.join(client, 'dist/index.html'), {query:{section}});
    await wait(find(section==='grant-projects'?'.modern-grant-list .ant-table':'.modern-grant-journey button'));
    await pause(230);
  };
  const bridge = 'window.yibiao.grantApplication.';
  const read = () => js(bridge+'loadState()');
  const call = (method, args) => js(bridge+method+'('+JSON.stringify(args)+')');
  const edit = async (selector, text) => {
    await wait(find(selector)+' && !'+find(selector)+'.matches(":disabled")');
    await js(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(text)});
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
    })()`);
    await wait(find(selector)+'?.value === '+JSON.stringify(text));
  };
  const go = async index => {
    const selector = '.ga-steps button:nth-child('+index+')';
    await click(selector);
    await wait(find(selector+'.is-active'));
  };
  const key = async code => {
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:code});
    await pause(140);
  };
  const ready = () => wait(`!document.querySelector('.ga-progress, [aria-busy=true].ga-dialog, .app-action-dialog-card')`);
  const inView = async selector => {
    await wait(find(selector));
    assert.ok(await js(`(() => {
      const element = ${find(selector)};
      const r = element.getBoundingClientRect();
      return r.width && r.height && r.top>=0 && r.bottom<=innerHeight && r.left>=0 && r.right<=innerWidth
        && element.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2));
    })()`), selector + ' 必须完整显示并能点击');
  };
  const checkSheet = async (name, selector) => {
    await shot(name);
    await inView(selector);
    const overflow = await js(`[...document.querySelectorAll('.ga-desk, .ga-sheet, .ga-project, .ga-steps, .ga-footer, .ga-chapter-content, .ga-editor-bar, .ga-brief, .ga-dialog, .ga-form')]
      .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth])`);
    assert.deepEqual(overflow, [], name+' 横向溢出');
  };
  const close = async () => { await click('.ga-dialog .app-dialog-close'); await wait('!'+find('.ga-dialog')); };
  const dialogButton = label => press('.ga-dialog button',label);
  const confirmButton = label => press('.app-action-dialog-card button',label);
  const action = label => press('.ga-desk button',label);
  const menu = label => press('.ga-menu button',label);
  const scope = '.yb-project-create-form input[name=projectName]';
  const chapter = '.ga-chapters nav button:nth-child(2)';
  await open();
  await press('button','新建项目');
  await shot('create');
  assert.equal(await js(`[...document.querySelectorAll('.yb-project-create-form :is(input,select,textarea)')].filter(field=>!field.closest('details:not([open])') && field.checkVisibility()).length`),1);
  assert.ok(await js(`document.activeElement===${find(scope)}`));
  await edit(scope,'取消后不应写入的名称');
  await click('.yb-project-create-more summary');
  await edit('.yb-project-create-grid select','省级');
  await shot('create-expanded');
  await key('Escape');
  await confirmButton('放弃新建');
  await wait('!'+find('.yb-project-create-dialog'));
  assert.equal(await js('document.activeElement.textContent'),'新建项目');
  await press('button','新建项目');
  assert.equal(await js(find(scope)+'.value'),'');
  await edit(scope,projectName);
  await press('.yb-project-create-dialog button','创建并进入');
  await wait(find('.ga-task'));
  const created = await read();
  assert.equal(created.profile.direction, projectName);
  assert.equal(created.profile.level,'市级');
  await click('.ga-back');
  await wait(find('.modern-grant-list .ant-table'));
  await shot('projects');
  for (const stage of ['diagnosis','topic-policy','proposal','review-defense']) {
    await open('modern','light',1360,810,'grant-'+stage);
    await checkSheet(stage,'.ga-generate');
    const metrics = await js(`(() => {
      const root=document.querySelector('.modern-content');
      return {
        buttons:[...root.querySelectorAll('button')].filter(b=>b.offsetWidth).length,
        inputs:[...root.querySelectorAll('input,textarea,select')].filter(b=>b.offsetWidth).length,
        scroll:[...root.querySelectorAll('*')].filter(el=>el.clientHeight && el.scrollHeight>el.clientHeight+2 && getComputedStyle(el).overflowY==='auto').map(el=>el.className),
      };
    })()`);
    assert.equal(metrics.inputs,1);
    assert.deepEqual(metrics.scroll,[]);
    console.log(stage,metrics);
  }
  await go(1);
  await action('课题档案');
  await dialogButton('显示更多');
  await edit('.ga-form select','省级');
  await edit('.ga-form textarea','已有两年课堂观察记录。');
  await checkSheet('profile','.ga-dialog .primary-action');
  await dialogButton('保存档案');
  assert.equal((await read()).profile.level,'省级');
  await edit('.ga-task','评估材料是否齐全');
  const formPosition = () => js(`['.ga-brief-head', '.ga-composer', '.ga-generate'].map(s => {
    const { x,y,width,height } = document.querySelector(s).getBoundingClientRect();
    return [x,y,width,height];
  })`);
  const before = await formPosition();
  await action('导入材料');
  await wait(find('.ga-material-reader')+'?.textContent.includes("一学年")');
  assert.deepEqual(await formPosition(), before, '材料窗口不能挤压或移动原表单');
  assert.match(await js(find('.ga-material')+'.textContent'),/申报指南.txt/);
  assert.doesNotMatch(await js(find('.ga-material-reader')+'.textContent'),/## 导入材料/);
  assert.match((await read()).inputs.diagnosis.materialText,/一学年/);
  await dialogButton('编辑');
  await wait(find('.ga-material textarea')+' === document.activeElement');
  await dialogButton('预览');
  await key('Escape');
  await wait('!'+find('.ga-material'));
  await action('参考材料');
  await close();
  assert.equal(await js(find('.ga-toggle')+' === document.activeElement'), true);
  await click('.ga-generate');
  await wait(find('.ga-reader'));
  await click('.ga-next');
  await wait(find('.ga-task'));
  await click('.ga-generate');
  await wait(find('.ga-reader'));
  assert.match(calls.at(-1).prompt,/补充团队分工/);
  await click('.ga-next');
  await wait(find('.ga-task'));
  await edit('.ga-task','以七年级学生为研究对象，突出课堂观察。');
  await action('参考材料');
  assert.equal(await js('document.querySelectorAll(".ga-references button").length'),3);
  await wait(find('.ga-material-reader')+'?.textContent.includes("推荐题目")');
  await click('.ga-references button:nth-child(2)');
  await wait(find('.ga-material-reader')+'?.textContent.includes("补充团队分工")');
  assert.equal(await js('document.querySelectorAll(".ga-material .ga-prose").length'),1);
  await dialogButton('我的材料');
  await edit('.ga-material textarea','按学校要求分准备、实施和总结三个阶段。');
  await checkSheet('expanded','.ga-material .primary-action');
  await dialogButton('完成');
  await click('.ga-generate');
  await wait(find('.ga-reader'));
  assert.equal((await read()).outputs.proposal,proposal);
  assert.match(calls.at(-1).prompt,/三个阶段/);
  await checkSheet('draft','.ga-next');
  await action('编辑');
  const revised = proposal.replace('课堂作业反映','课堂实践记录反映');
  await edit('.ga-editor textarea',revised);
  await click('.ga-chapter-entry');
  await click(chapter);
  assert.equal((await read()).outputs.proposal,revised);
  await edit('.ga-editor textarea','分章手动修订背景。');
  await click('.ga-chapters nav button:nth-child(3)');
  assert.equal((await read()).proposalModules.background,'分章手动修订背景。');
  assert.equal((await read()).outputs.proposal,revised);
  await action('生成本章');
  await wait(find('.ga-reader'));
  await checkSheet('chapters','.ga-footer .primary-action');
  await action('检查本章');
  await wait(find('.ga-report'));
  await shot('chapter-check');
  await close();
  target=path.join(root,'单独章节.docx');
  await click('.ga-project [aria-label="导出"]');
  await menu('当前章节 Word');
  await ready();
  assert.match(await raw(),/建议观察分层练习/);
  assert.doesNotMatch(await raw(),/课堂实践记录反映|分章手动修订背景/);
  await action('润色本章');
  await confirmButton('保留原文');
  assert.match((await read()).proposalModules.goals,/建议观察/);
  await action('润色本章');
  await confirmButton('确认润色');
  await ready();
  assert.equal((await read()).proposalModules.goals,'润色后的章节内容。');
  assert.equal((await read()).outputs.proposal,revised);
  await action('合并到整稿');
  await confirmButton('保留整稿');
  assert.equal((await read()).outputs.proposal,revised);
  await action('批量处理');
  await menu('补齐空白章节（8）');
  delay=1100;
  await confirmButton('开始生成 8 章');
  await action('完成当前项后停止');
  await ready();
  delay=110;
  assert.equal(Object.values((await read()).proposalModules).filter(Boolean).length,3);
  await action('返回整稿');
  await wait(find('.ga-reader'));
  console.log('项目、档案、生成、切页、章节保护与批量停止通过');
  await action('检查整稿');
  await wait(find('.ga-report'));
  await close();
  assert.equal((await read()).proposalFinalReview.score,89);
  target=path.join(root,'独立定稿.docx');
  await click('.ga-project [aria-label="导出"]');
  await menu('申报书定稿包 Word');
  await ready();
  assert.match(await raw(),/课堂实践记录反映/);
  assert.match(await raw(),/建议补充课堂观察记录/);
  assert.doesNotMatch(await raw(),/章节质量摘要|润色后的章节内容/);
  await action('模板填报');
  await wait(find('.ga-fill-detail'));
  await checkSheet('fields','.ga-fill .primary-action');
  target=path.join(root,'通用填报包.docx');
  await dialogButton('导出填报包 Word');
  await ready();
  assert.match(await raw(),/课堂实践记录反映/);
  await dialogButton('申报模板');
  await dialogButton('导入模板');
  await wait(find('.ga-file'));
  await click('.ga-fill-body nav button:nth-child(2)');
  await checkSheet('template','.ga-fill .primary-action');
  assert.match(await js(find('.ga-fill-detail')+'.innerText'),/课堂实践记录反映/);
  await close();
  await click('.ga-project [aria-label="更多操作"]');
  await menu('分章插图设置');
  await click('.ga-choices label:last-child input');
  await dialogButton('保存设置');
  await ready();
  assert.equal((await read()).proposalVisualSettings.useAiImage,true);
  await click('.ga-project [aria-label="导出"]');
  target=path.join(root,'整稿.docx');
  await menu('当前正文 Word');
  await ready();
  assert.match(await raw(),/课堂实践记录反映/);
  await click('.ga-next');
  await wait(find('.ga-task'));
  await action('八维检测');
  await wait(find('.ga-report'));
  await dialogButton('完成');
  await click('.ga-generate');
  await wait(find('.ga-reader'));
  assert.match((await read()).reviewDefenseReport,/八维检测/);
  assert.equal((await read()).outputs['review-defense'],defense);
  await call('saveOutput',{ panel:'review-defense',output:fenced });
  await open('modern','light',1360,810,'grant-review-defense');
  await wait(find('.ga-reader table td'));
  assert.equal(await js(find('.ga-reader h1')+'.textContent'),'答辩问题与参考回答');
  assert.equal(await js(find('.ga-reader blockquote strong')+'.textContent'),'提示');
  assert.equal(await js(find('.ga-reader pre')),null);
  assert.equal((await read()).outputs['review-defense'],fenced,'预览不得改写已有文件');
  target=path.join(root,'答辩稿.docx');
  await action('导出答辩稿');
  await ready();
  assert.match(await raw(),/答辩问题/);
  assert.doesNotMatch(await raw(),/八维检测/);
  const xml = new (require('adm-zip'))(target).readAsText('word/document.xml');
  assert.match(xml,/<w:tbl>/);
  assert.doesNotMatch(xml,/```markdown/);
  console.log('整稿检查、字段与模板、插图设置、答辩报告分离和 Word 内容通过');
  await click('.ga-back');
  await wait(find('.yb-project-list-name button'));
  await click('.yb-project-list-name button');
  await wait(find('.ga-steps button:nth-child(4).is-active'));
  await wait(find('.ga-reader'));
  await click('.ga-project [aria-label="更多操作"]');
  await menu('清空当前课题');
  await wait(find('.app-action-dialog-card'));
  assert.equal(await js('document.activeElement.textContent'),'取消');
  await key('Escape');
  assert.equal((await read()).outputs.proposal,revised);
  const veryLong = '示例课题项目名称'.repeat(11);
  await call('renameProject',{projectId:created.projectId, name:veryLong});
  for (const [mode,theme,width,height] of [
    ['modern','dark',1360,810],['modern','light',860,660],['classic','classic',1040,720],
    ['classic','aurora',860,660],['classic','dark',1100,720],
  ]) {
    const prefix=mode+'-'+theme;
    await open(mode,theme,width,height,'grant-proposal');
    await wait(find('.ga-reader'));
    await checkSheet(prefix+'-draft','.ga-next');
    await action('调整要求');
    await checkSheet(prefix+'-input','.ga-generate');
    await action('参考材料');
    await checkSheet(prefix+'-more','.ga-material .app-dialog-close');
    await close();
    await click('.ga-chapter-entry');
    await checkSheet(prefix+'-chapters','.ga-footer .primary-action');
    await action('课题档案');
    await dialogButton('显示更多');
    await checkSheet(prefix+'-dialog','.ga-dialog .primary-action');
    await close();
    await action('返回整稿');
    await action('模板填报');
    await wait(find('.ga-fill-detail'));
    await checkSheet(prefix+'-template','.ga-fill .primary-action');
    await close();
    await click('.ga-back');
    await wait(find('.modern-grant-list .ant-table'));
    await shot(prefix+'-list');
    console.log('主题和窄窗口通过',prefix,width,height);
  }
  await open();
  await call('createProject',{projectName:'切页与保存顺序测试'});
  await open('modern','light',1040,720,'grant-diagnosis');
  delay=850;
  await edit('.ga-task','先生成诊断，再去申报书页面');
  await click('.ga-generate');
  await wait(find('.ga-progress'));
  await go(3);
  await ready();
  const late = await js(`({
    tab: document.querySelector('.ga-steps .is-active')?.innerText,
    brief: !!document.querySelector('.ga-task'),
    editor: document.querySelector('.ga-editor textarea')?.getAttribute('aria-label'),
    report: document.querySelector('.ga-report')?.innerText,
  })`);
  console.log('延迟生成完成后',late);
  assert.ok(late.brief, '前一阶段回执不能切换当前阶段的正文视图');
  assert.equal((await read()).outputs.proposal,'');
  assert.match((await read()).outputs.diagnosis,/材料缺口/);
  delay=110;
  await go(1);
  await wait(find('.ga-reader'));
  await action('调整要求');
  await edit('.ga-task','延迟写入的前半句');
  await pause(520);
  await edit('.ga-task','延迟写入的前半句和最后几个字');
  await go(2);
  assert.equal((await read()).inputs.diagnosis.taskText,'延迟写入的前半句和最后几个字');
  await go(1);
  await action('调整要求');
  assert.equal(await js(find('.ga-task')+'.value'),'延迟写入的前半句和最后几个字');
  await edit('.ga-task','模拟保存失败时的最后一次输入');
  await click('.ga-steps button:nth-child(3)');
  await wait(find('.ga-save')+'?.textContent.includes("重试")');
  assert.ok(await js('!!document.querySelector(".ga-steps button:nth-child(1).is-active")'));
  assert.equal(await js(find('.ga-task')+'.value'),'模拟保存失败时的最后一次输入');
  await click('.ga-save');
  await go(2);
  assert.equal((await read()).inputs.diagnosis.taskText,'模拟保存失败时的最后一次输入');
  console.log('跨阶段迟到结果、保存回执期间继续输入、失败阻止离开和重试通过');
  await go(3);
  await action('手动撰写');
  await edit('.ga-editor textarea', proposal);
  await click('.ga-chapter-entry');
  const beforeExtract = calls.length;
  await action('从整稿提取');
  await wait(find('.ga-reader'));
  assert.equal(calls.length,beforeExtract,'从整稿提取不应调用模型');
  assert.equal((await read()).proposalModules.project_name,projectName);
  assert.match((await read()).proposalModules.plan,/准备/);
  await action('编辑');
  await edit('.ga-editor textarea','独立章节名称');
  await action('返回整稿');
  assert.equal((await read()).outputs.proposal,proposal);
  await click('.ga-chapter-entry');
  await action('合并到整稿');
  await confirmButton('替换整稿');
  await wait(find('.ga-reader'));
  assert.match((await read()).outputs.proposal,/独立章节名称/);
  assert.equal((await read()).proposalIndependent,false);
  console.log('手动撰写、提取与确认合并通过');
  await click('.ga-back');
  const search = '.yb-project-list-toolbar input';
  const more = '.yb-project-list-actions [aria-haspopup="menu"]';
  await edit(search,'查不到这个名称');
  await press('.yb-project-list-empty button','清空搜索');
  assert.ok(await js('document.activeElement==='+find(search)));
  await edit(search,'切页与保存顺序测试');
  await click(more);
  await press('.ant-dropdown-menu-item','重命名');
  await edit('.yb-project-list-name input','切页与保存顺序测试修订版');
  await key('Enter');
  await wait(find('.yb-project-list-name button')+'?.textContent.includes("修订版")');
  await click(more);
  await press('.ant-dropdown-menu-item','删除项目');
  await wait(find('.yb-project-delete-dialog'));
  assert.equal(await js('document.activeElement.textContent'),'取消');
  await key('Escape');
  assert.match((await read()).outputs.proposal,/独立章节名称/);
  await click(more);
  await press('.ant-dropdown-menu-item','删除项目');
  await press('.yb-project-delete-dialog button','确认删除');
  await wait(find('.yb-project-list-empty'));
  assert.equal((await read()).projectId,created.projectId);
  assert.equal((await read()).outputs.proposal,revised);
  console.log('列表搜索、空结果恢复焦点、回车重命名、取消和确认删除、保留其他项目通过');
  assert.deepEqual(errors,[]);
  console.log('所有课题桌面场景已通过。离线模型调用',calls.length);
}
run().then(()=>app.exit(0), error=>{console.error(error);app.exit(1);});
