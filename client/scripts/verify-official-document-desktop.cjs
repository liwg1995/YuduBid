// cd client && npm run build && node scripts/verify-official-document-desktop.cjs
// 在隔离的 Electron 窗口走正式入口、preload、公文 IPC 与本地存储，禁止外网请求。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '公文桌面-');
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
  // index.cjs 初始化时解构服务工厂，必须在载入它之前替换模型。公文存储、事件和 Word 导出均使用真实服务。
  const office = require('../electron/services/officialDocumentService.cjs');
  const createOffice = office.createOfficialDocumentService;
  const config = {
    api_key: 'offline-test', base_url: 'https://offline.invalid', model_name: 'offline',
    file_parser: { provider: 'local' },
  };
  const subject = '开展园区公共设施巡查';
  const facts = '各管理站逐项检查照明设施和公共标识。\n请于 5 月 20 日前向综合办公室报送问题清单，注明位置、责任人和整改期限。';
  const original = [
    '# 关于开展园区公共设施巡查的通知', '各管理站：',
    '为完善园区公共设施维护记录，请各站组织开展本次巡查，具体安排如下。',
    '一、巡查范围', '逐项检查园区照明设施和公共标识，登记故障位置及整改责任人。',
    '二、报送要求', '请于 5 月 20 日前向综合办公室报送问题清单，列明整改期限。',
    '滨江科创园运营中心', '2026 年 5 月 12 日',
  ].join('\n\n');
  const polished = original.replace('请各站组织开展本次巡查，具体安排如下。','请各站按以下安排开展巡查。');
  const rewritten = polished.replace('二、报送要求', '二、明确责任和报送时限');
  const review = [
    '## 文种与结构', '通知适用于本次工作部署。标题、主送单位、正文和落款齐全。',
    '## 需要确认', '- 核实报送日期是否包含当天。\n- 确认各管理站是否使用同一份问题清单。',
    '## 修改建议', '将报送要求单列，并注明问题位置、责任人和整改期限。',
  ].join('\n\n');
  const replies = { 公文写作: original, 公文检查: review, 公文润色: polished, 公文改写: rewritten };
  const calls = [];
  const aiService = {
    async chat({ logTitle, messages }) {
      const action = logTitle.split('-')[0];
      assert.ok(Object.hasOwn(replies, action), logTitle);
      calls.push(action);
      const prompt = messages.at(-1).content;
      if (action === '公文写作') assert.ok(prompt.includes(facts) && prompt.includes('约 600 字'));
      if (action === '公文改写') assert.ok(prompt.includes('突出责任和时限') && prompt.includes(polished));
      await pause(120);
      if (action === '公文改写' && calls.filter(name => name === action).length === 1) return '';
      return replies[action];
    },
    async requestJson({ progressLabel, messages }) {
      assert.equal(progressLabel, '公文要素提取');
      assert.match(messages.at(-1).content, /档案移交/);
      calls.push(progressLabel);
      return { documentType: '通知', scenario: '档案移交', issuer: '综合办公室', facts: '各站于六月底前移交档案。' };
    },
  };
  office.createOfficialDocumentService = options => createOffice({ ...options, aiService, configStore: { load: () => config } });
  require('../electron/ipc/index.cjs').registerIpcHandlers({app, mainWindow: win});
  ipcMain.removeHandler('config:load');
  ipcMain.handle('config:load', () => config);
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = code => win.webContents.executeJavaScript(code);
  const load = () => win.loadFile(path.join(client,'dist/index.html'), { query: { section: 'official-document-drafting' } });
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
    const dir = process.env.OFFICIAL_SCREENSHOTS;
    if (dir) {
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,name+'.png'),(await win.webContents.capturePage()).resize({ width: win.getContentSize()[0] }).toPNG());
    }
  };
  const press = async (selector, title) => {
    const el = `[...document.querySelectorAll('${selector}')].find(b=>b.innerText.trim()===${JSON.stringify(title)} && b.offsetWidth && !b.disabled)`;
    await wait(el);
    await js(el+'.click()');
    await pause(220);
  };
  await load();
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  const open = async (mode='modern',theme='light',w=1360,h=810) => {
    win.setContentSize(w,h);
    await js(`localStorage.setItem('yudubid-ui-appearance','${mode}');localStorage.setItem('${mode==='modern'?'yudubid-modern-theme':'yudubid-ui-theme'}','${theme}')`);
    await load();
    await wait(find('.modern-official-stages button'));
    await pause(230);
  };
  const names = ['drafting','check','polish','templates'];
  const go = async (step) => {
    const selector = '.modern-official-stages button:nth-child('+(names.indexOf(step)+1)+')';
    await click(selector);
    await wait(find(selector+'.is-active'));
  };
  const draft = 'textarea[aria-label="公文草稿"]';
  const read = () => js('window.yibiao.officialDocument.loadState()');
  const value = selector => js(find(selector)+'.value');
  const edit = async (selector, text) => {
    await wait(find(selector)+' && !'+find(selector)+'.matches(":disabled")');
    await js(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(text)});
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}));
    })()`);
    await wait(find(selector)+'?.value === '+JSON.stringify(text));
  };
  const bar = title => press('.od-bar button',title);
  const footer = title => press('.od-footer button',title);
  const modal = title => press('.od-dialog button',title);
  const confirm = title => press('.official-document-confirm-dialog button',title);
  const more = async title => {
    await click('.od-more');
    await press('.od-menu button',title);
  };
  const close = async () => {
    await click('.od-dialog .app-dialog-close');
    await wait('!'+find('.od-dialog'));
  };
  const checkLayout = async name => {
    // 先关闭瞬时提示，避免截图和按钮命中检测受 Toast 动画干扰。
    await js('document.querySelectorAll(".app-toast-close").forEach(b=>b.click())');
    await shot(name);
    const result = await js(`(() => {
      const desk = document.querySelector('.od-desk');
      const dialog = document.querySelector('.od-dialog');
      const scope = dialog || desk;
      const controls = [...scope.querySelectorAll(dialog
        ? '.app-dialog-actions button, .app-dialog-close, .od-library-actions button'
        : '.modern-official-stages button, .od-bar button, .od-footer button, .od-library-actions button'
      )].filter(b=>b.offsetWidth && !b.disabled);
      const blocked = controls.filter(b=>{
        const box = b.getBoundingClientRect();
        return box.height < 28 || !b.contains(document.elementFromPoint(box.x+box.width/2, box.y+box.height/2));
      }).map(b=>b.innerText || b.getAttribute('aria-label'));
      const containers = [scope, ...scope.querySelectorAll('.od-bar,.od-form,.od-editor,.od-pane,.od-footer,.od-library,.od-library-content,.modern-official-stages')];
      const overflow = containers.filter(e=>e.clientWidth && e.scrollWidth > e.clientWidth + 2).map(e=>e.className);
      const rect = scope.getBoundingClientRect();
      return {width:rect.width, height:rect.height, buttons:controls.length, blocked, overflow};
    })()`);
    assert.ok(result.width>0 && result.height>60 && result.buttons>0,name+' 工作区不可见');
    assert.deepEqual(result.overflow,[],name+' 水平溢出 '+result.overflow);
    assert.deepEqual(result.blocked,[],name+' 按钮被遮挡 '+result.blocked);
  };

  await open();
  await wait(find('#od-facts'));
  await checkLayout('empty');
  assert.ok(await js(find('#od-facts')+'.clientHeight > 200'), '材料输入应充分利用可用高度');
  await footer('生成草稿');
  await wait(find('#od-facts')+'?.getAttribute("aria-invalid")==="true"');
  assert.equal(await js('document.activeElement.id'),'od-facts');
  assert.deepEqual(calls,[]);
  await go('check');
  await wait(find(draft));
  assert.equal(await value(draft),'');
  assert.equal(await js(find('.od-original .od-pane-tools')),null,'空稿不需要预览和复制');
  await go('templates');
  await checkLayout('templates');
  const search = '.od-library-search input';
  await edit(search,'无匹配的文种');
  await press('.od-library-empty button','清除搜索');
  await edit(search,'部署通知');
  await click('.od-library-templates .od-library-list button');
  await press('.od-library-actions button','使用模板');
  await wait(find('#od-facts')+'?.value.includes("〔")');
  assert.match((await read()).input.scenario,/部署/);
  const type = '.od-form select';
  const relation = '.od-form .od-field:nth-child(2) select';
  await edit(type,'请示');
  assert.equal(await value(relation),'上行');
  await edit(relation,'平行');
  await edit(type,'通知');
  assert.equal(await value(relation),'平行');
  await edit(relation,'下行');
  await edit('.od-form .od-form-row input',subject);
  await edit('.od-form .od-pair input','滨江科创园运营中心');
  await edit('.od-form .od-pair label:last-child input','各管理站');
  await edit('#od-facts',facts);
  await click('.od-footer .od-options');
  await wait(find('.od-dialog-fields input'));
  const length = '.od-dialog-fields input';
  const previousLength = await value(length);
  await edit(length,'取消后不应保存');
  await modal('取消');
  await click('.od-footer .od-options');
  await wait(find('.od-dialog-fields input'));
  assert.equal(await value(length),previousLength);
  await edit(length,'约 600 字');
  await edit('.od-dialog-fields textarea','分条列明巡查范围与报送要求。');
  await checkLayout('options');
  await modal('应用');
  await more('查看起草指令');
  await wait(find('.od-dialog')+'?.textContent.includes("约 600 字")');
  await checkLayout('prompt');
  await close();
  await bar('保存');
  await wait('!'+find('.modern-official-draft-status'));
  assert.equal((await read()).input.facts,facts);
  await checkLayout('drafting');
  await more('写作参考');
  await wait(find('.od-guide'));
  await checkLayout('reference');
  await close();
  await footer('生成草稿');
  await wait(find('.od-reading')+'?.textContent.includes("巡查范围")');
  assert.equal((await read()).draft,original);
  await checkLayout('generated');
  console.log('空稿校验、模板搜索与套用、行文关系、写作要求、指令预览和起草通过');

  await footer('去检查');
  await wait(find('.od-content.is-check'));
  await footer('开始检查');
  await wait(find('.od-review .od-reading')+'?.textContent.includes("报送日期")');
  assert.equal((await read()).review,review);
  await checkLayout('check');
  // 同一份带检查意见的公文在各主题下切换阶段，窄屏需可访问审阅意见。
  for (const [mode,theme,w,h] of [['modern','dark',1280,780], ['modern','light',860,660],
    ['classic','classic',1280,800], ['classic','aurora',1060,710], ['classic','dark',910,660]]) {
    await open(mode,theme,w,h);
    assert.equal(await js('document.documentElement.dataset.uiTheme'),theme);
    for (const name of names) {
      await go(name);
      await checkLayout([mode,theme,w,name].join('-'));
      if (name==='check' && await js(find('.od-pane-tabs')+'?.offsetWidth>0')) {
        await wait(find('.od-review')+'?.offsetWidth>0');
        await click('.od-pane-tabs button:first-child');
        await click('.od-pane-tabs button:last-child');
        await wait(find('.od-review')+'?.offsetWidth>0');
        await click('.od-pane-tabs button:first-child');
        await wait(find('.od-original')+'?.offsetWidth>0');
      }
    }
    console.log('四阶段布局通过',mode,theme,w,h);
  }

  await open();
  await go('check');
  await press('.od-original button','编辑');
  const edited = original+'\n\n附件：公共设施巡查表';
  await edit(draft,edited);
  const toPolish = '.modern-official-stages button:nth-child(3)';
  await click(toPolish);
  await checkLayout('leave');
  assert.equal(await js('document.activeElement.innerText.trim()'),'继续编辑','离开确认默认不能放弃修改');
  await confirm('继续编辑');
  assert.equal(await value(draft),edited);
  await click(toPolish);
  await confirm('保存并继续');
  await wait(find(toPolish+'.is-active'));
  assert.equal((await read()).draft,edited);
  assert.equal((await read()).review,'','已保存的手工修改应使旧检查意见失效');
  await edit(draft,'这是一段不应保存的临时文字');
  await click('.modern-official-stages button:nth-child(2)');
  await confirm('放弃修改');
  await wait(find('.od-original .od-reading')+'?.textContent.includes("公共设施巡查表")');
  await go('polish');
  assert.equal(await value(draft),edited);
  await checkLayout('polish');
  await more('保存为版本');
  assert.ok((await read()).revisions.some(item=>item.content===edited && item.type==='manual'));
  await footer('润色正文');
  await wait(find(draft)+'?.value === '+JSON.stringify(polished));
  await footer('按要求改写');
  await press('.od-examples button','突出责任和时限');
  await checkLayout('rewrite');
  await modal('开始改写');
  await wait(find('.od-issue')+'?.textContent.includes("有效内容")');
  assert.equal((await read()).draft,polished);
  await footer('按要求改写');
  assert.equal(await value('.od-dialog-fields textarea'),'突出责任和时限','失败后再次改写应保留要求');
  await modal('开始改写');
  await wait(find(draft)+'?.value === '+JSON.stringify(rewritten));
  await more('版本历史');
  await wait(find('.od-library-revisions'));
  const index = (await read()).revisions.findIndex(item=>item.content===edited);
  assert.ok(index>=0,'原稿应在历史版本中保留');
  await click('.od-library-revisions .od-library-list button:nth-child('+(index+1)+')');
  await wait(find('.od-library-revisions .od-library-preview')+'?.textContent.includes("公共设施巡查表")');
  await checkLayout('history');
  await press('.od-library-revisions button','恢复此版本');
  await confirm('确认恢复');
  await wait(find(draft)+'?.value === '+JSON.stringify(edited));
  assert.ok((await read()).revisions.some(item=>item.content===rewritten),'恢复前的版本应保留');
  console.log('检查、编辑、草稿保护、润色、改写以及历史恢复通过');

  const { dialog } = require('electron');
  const docx = path.join(root,'公共设施巡查通知.docx');
  dialog.showSaveDialog = async () => ({ canceled:false, filePath:docx });
  await js(`window.eventsForTest=[]; window.stopWordListener=window.yibiao.export.onWordExportProgress(e=>window.eventsForTest.push(e)); void 0`);
  await bar('导出 Word');
  await wait('window.eventsForTest.some(e=>e.phase==="success" && e.progress===100)');
  await js('void window.stopWordListener()');
  const text = (await require('mammoth').extractRawText({path:docx})).value;
  assert.match(text,/公共设施巡查表/);
  assert.doesNotMatch(text,/明确责任和报送时限|报送日期/);

  const source = path.join(root,'档案移交通知.md');
  fs.writeFileSync(source,'# 关于档案移交的通知\n\n各站于六月底前移交档案。','utf8');
  dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[source] });
  await go('drafting');
  await bar('导入草稿');
  await confirm('选择文件');
  await wait(find('.od-reading')+'?.textContent.includes("档案移交")');
  await more('从正文提取要素');
  await confirm('提取要素');
  await wait(find('#od-facts')+'?.value.includes("六月底")');
  assert.equal((await read()).input.scenario,'档案移交');
  assert.deepEqual(calls,['公文写作','公文检查','公文润色','公文改写','公文改写','公文要素提取']);
  await more('清空');
  await confirm('取消');
  assert.match((await read()).draft,/档案移交/);
  await more('清空');
  await confirm('确认清空');
  const cleared = await read();
  assert.equal(cleared.draft,'');
  assert.equal(cleared.input.facts,'');
  assert.equal(cleared.revisions.length,0);
  assert.ok(fs.statSync(docx).size>0);
  console.log('恢复稿 Word 正文、导出进度、导入、要素提取和清空保护通过');

  // 缺少模型时仍可手写、保存和导出，提交模型任务前才提示设置。
  config.api_key = '';
  await open('classic','dark',910,660);
  await wait(find('.od-footer .od-link'));
  await edit('#od-facts','保留这条材料');
  assert.ok(await js(`(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain','文'.repeat(60001));
    return !document.querySelector('#od-facts').dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  })()`), '过长材料应整次拒绝并提示');
  await footer('生成草稿');
  await wait(find('.od-dialog')+'?.textContent.includes("API Key")');
  await checkLayout('model');
  await modal('继续编辑');
  assert.equal(await value('#od-facts'),'保留这条材料');
  await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'s',ctrlKey:true,cancelable:true}))`);
  await wait('!'+find('.modern-official-draft-status'));
  assert.equal((await read()).input.facts,'保留这条材料');
  await go('templates');
  await press('.od-library-actions button','使用模板');
  await confirm('返回模板库');
  assert.equal((await read()).input.facts,'保留这条材料');
  await go('check');
  await edit(draft,'请各站按期交回清单。');
  await bar('保存');
  await bar('导出 Word');
  await wait('!'+find('.official-document-export-feedback'));
  assert.match((await require('mammoth').extractRawText({path:docx})).value,/请各站按期交回清单/);
  assert.equal(calls.length,6);
  console.log('超长粘贴、未配置模型、快捷保存、取消套用模板与手写稿导出通过');
}
run().then(()=>app.exit(0), error=>{console.error(error);app.exit(1);});
