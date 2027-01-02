// cd client && npm run build && node scripts/verify-presales-desktop.cjs
// 在隔离的 Electron 窗口走正式入口、preload、IPC 和 SQLite，禁止外网请求。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '售前桌面-');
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
  require('../electron/ipc/index.cjs').registerIpcHandlers({app, mainWindow: win});
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = code => win.webContents.executeJavaScript(code);
  const load = (section='presales-workbench') => win.loadFile(path.join(client,'dist/index.html'), { query: { section } });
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
    const dir = process.env.PRESALES_SCREENSHOTS;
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
  await load('presales-projects');
  const call = (method, payload={}) => js('window.yibiao.presalesWorkbench.'+method+'('+JSON.stringify(payload)+')');
  assert.deepEqual((await call('listProjects')).projects,[]);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen')");
  const open = async (mode='modern',theme='light',w=1360,h=810) => {
    win.setContentSize(w,h);
    await js(`localStorage.setItem('yudubid-ui-appearance','${mode}');localStorage.setItem('${mode==='modern'?'yudubid-modern-theme':'yudubid-ui-theme'}','${theme}')`);
    await load();
    await wait(find('.modern-presales-flow nav button'));
    await pause(240);
  };
  const go = async n=>click('.modern-presales-flow nav button:nth-child('+n+')');
  const names=['project','materials','analysis','research','architecture','diagrams','presentation'];
  await call('createProject',{projectName:'滨江科创园智慧能源管理平台'});
  await open();
  const fill = async () => {
    await call('saveProfile',{projectName:'滨江科创园智慧能源管理平台',customerName:'滨江科创园运营中心',industry:'园区综合能源服务',owner:'陈晓',currentStage:'需求调研',keyBackground:'打通表计和分项能耗数据，为运维人员提供统一的用能监测与告警平台。'});
    await call('saveManualMaterial',{title:'现场调研纪要',meetingNotes:'园区希望分栋查看能耗，按月对账。试点范围为三栋研发楼。',currentSituation:'目前人工抄表，使用电子表格汇总。',openQuestions:'现场已有的电表能否接入网关？'});
    await call('saveAnalysisResult',{markdown:'## 客户现状与需求\n\n滨江科创园运营中心负责三栋研发楼的能源管理，各楼宇每月独立抄表后再汇总。\n\n### 业务痛点\n\n- 月末对账耗时，无法及时发现异常负荷。\n- 设备型号不一，表计数据需要人工核对。\n\n### 调研重点\n\n| 事项 | 需要确认 |\n| --- | --- |\n| 采集范围 | 表计数量和接口协议 |\n| 费用分摊 | 公共区域计费规则 |\n| 异常告警 | 触发阈值和处理时限 |'});
    await call('savePresentationResult',{markdown:['现状与挑战','项目建设目标','平台架构','实施路线','下一步行动'].map((t,i)=>'## 第 '+(i+1)+' 页：'+t+'\n\n- '+['各楼宇人工抄表，月末对账耗时。','集中采集能耗数据，及时发现异常。','按采集、平台和应用三层建设。','先接入一栋研发楼，验收后逐步推广。','核对表计清单并确认试点范围。'][i]).join('\n\n')});
  };
  const setField = async (selector,value) => {
    await wait(find(selector));
    await js(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,${JSON.stringify(value)});
      field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
    })()`);
  };
  const checkLayout = async (key, requireFit=false) => {
    const info = await js(`(() => {
      const content = document.querySelector('.ps-body');
      const list = [...document.querySelectorAll('.ps-heading,.ps-footer,.ps-body,.ps-fields,.ps-materials,.ps-reader,.ps-sheet,.ps-diagrams')];
      const overflow = list.filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2).map(el=>el.className);
      const blocked = [...document.querySelectorAll('.modern-presales-flow nav button, .ps-heading button,.ps-footer button')].filter(b=>{
        const rect=b.getBoundingClientRect();
        return rect.height<28 || !b.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
      }).map(b=>b.innerText);
      return {width: content.clientWidth, top:content.getBoundingClientRect().top, height:content.clientHeight, scrollHeight:content.scrollHeight, overflow, blocked};
    })()`);
    if(requireFit) console.log(key,info.width,info.height,info.scrollHeight);
    assert.ok(info.width>0 && info.height>60,key+' 工作区不可见');
    assert.deepEqual(info.overflow,[],key+' 水平溢出 '+info.overflow);
    assert.deepEqual(info.blocked,[],key+' 按钮被遮挡 '+info.blocked);
    if(requireFit) assert.ok(info.scrollHeight<=info.height+1,key+' 默认表单应一屏可见');
  };
  for (const [i,name] of names.entries()) {
    await go(i+1);
    await shot(name);
    await checkLayout(name,true);
  }
  await go(1);
  await setField('.ps-body .ps-fields label:nth-child(2) input','测试客户');
  await go(3);
  await setField('.ps-body textarea','优先核实采集范围');
  await click('.ps-back');
  await press('.app-action-dialog-card button','继续编辑');
  assert.equal(await js(find('.ps-body textarea')+'.value'),'优先核实采集范围');
  await press('.ps-footer button','保存设置');
  await go(1);
  assert.equal(await js(find('.ps-body .ps-fields label:nth-child(2) input')+'.value'),'测试客户');
  await press('.ps-footer button','保存并继续');
  await wait(find('.ps-body.is-materials'));
  await press('.ps-body button','手动录入');
  await setField('#ps-note input','试点范围');
  await setField('#ps-note textarea','先在三栋楼试点。');
  await press('.ps-dialog button','保存材料');
  await wait(find('.ps-materials article')+'?.innerText.includes("三栋楼")');
  assert.equal((await js('window.yibiao.presalesWorkbench.loadState()')).analysisInput.rawNotes,'优先核实采集范围');
  console.log('阶段草稿保留、返回确认、手动材料和预览通过');
  await fill();
  await open();
  await go(3);
  await shot('report');
  await wait(find('.ps-body.is-result'));
  await press('.ps-footer button','调整设置');
  await press('.ps-footer button','返回成果');
  await wait(find('.ps-body.is-result'));
  await go(7);
  await shot('outline');
  await press('.ps-footer button','页纲检查');
  await wait(find('.ps-structure li'));
  assert.equal(await js('document.querySelectorAll(".ps-structure li").length'),5);
  await click('.ps-dialog .app-dialog-close');
  await press('.ps-footer button','编排页纲');
  await shot('arrange');
  await setField('.ps-arrange input','能耗现状');
  await press('.ps-arrange button','下移');
  await press('.ps-footer button','保存页纲');
  await wait(find('.ps-body.is-result'));
  const read = () => js('window.yibiao.presalesWorkbench.loadState()');
  assert.match((await read()).presentationResult.markdown,/第 2 页：能耗现状/);
  const exportMenu = async label => {
    await click('.ps-heading [aria-haspopup="dialog"]');
    await press('.ps-export-menu button',label);
  };
  const output = path.join(root,'输出');
  fs.mkdirSync(output);
  require('electron').dialog.showOpenDialog = async () => ({ canceled:false,filePaths:[output] });
  require('electron').dialog.showSaveDialog = async () => ({ canceled:false,filePath:path.join(output,'汇报页纲.md') });
  await exportMenu('演示文稿 · PPTX / HTML');
  await shot('format');
  assert.equal(await js(find('.ps-visuals input')+'.checked'),false);
  await setField('.ps-exports select','internal');
  await press('.ps-exports button','取消');
  await wait(find('.ps-body.is-result'));
  await exportMenu('演示文稿 · PPTX / HTML');
  assert.equal(await js(find('.ps-exports select')+'.value'),'customer');
  await click('.ps-exports .ps-diagrams label:nth-child(2) input');
  await press('.ps-exports button','确定导出');
  await wait(find('.presales-export-path-list'));
  assert.ok(fs.readdirSync(output).some(file=>file.endsWith('.pptx')));
  assert.ok(fs.readdirSync(output).some(file=>file.endsWith('.html')));
  await press('.presales-ppt-export-dialog button','知道了');
  await exportMenu('汇报页纲 · Markdown');
  await wait(find('.presales-export-path-list'));
  assert.match(fs.readFileSync(path.join(output,'汇报页纲.md'),'utf8'),/能耗现状/);
  await press('.presales-ppt-export-dialog button','知道了');
  const docx = path.join(output,'售前方案.docx');
  require('electron').dialog.showSaveDialog = async () => ({ canceled:false,filePath:docx });
  await exportMenu('售前方案 · Word');
  await wait(find('.presales-export-path-list'));
  assert.ok(fs.statSync(docx).size>0);
  await press('.presales-ppt-export-dialog button','知道了');
  await exportMenu('导出记录');
  await wait(find('.ps-history'));
  await click('.ps-dialog .app-dialog-close');
  await click('.ps-package');
  await wait(find('.presales-package-preview-body'));
  await click('.presales-package-preview-head button');
  console.log('已有成果、汇报编排、检查、项目包预览、PPTX / HTML / Markdown / Word 与导出记录通过');
  for(const [mode,theme,w,h] of [['modern','dark',1280,780],['modern','light',860,660],['classic','classic',1280,800],
    ['classic','aurora',1060,710],['classic','dark',910,660]]) {
    await open(mode,theme,w,h);
    assert.equal(await js('document.documentElement.dataset.uiTheme'),theme);
    for (const [i,name] of names.entries()) {
      const key=[mode,theme,w,name].join('-');
      await go(i+1);
      await shot(key);
      await checkLayout(key);
    }
    console.log('布局通过',mode,theme,w,h);
  }
  const longOutline = Array.from({length:101},(_,i)=>'## 第 '+(i+1)+' 页：主题 '+(i+1)+'\n\n- 本页内容 '+(i+1)).join('\n\n');
  await call('savePresentationResult',{markdown:'# 原始页纲说明\n\n'+longOutline});
  await open();
  await go(7);
  await press('.ps-footer button','编排页纲');
  assert.equal(await js('document.querySelectorAll(".ps-arrange input").length'),101);
  await setField('.ps-arrange input','首页修改');
  await press('.ps-footer button','保存页纲');
  const final=(await read()).presentationResult.markdown;
  for(const line of ['原始页纲说明','第 1 页：首页修改','第 101 页：主题 101','本页内容 101']) assert.ok(final.includes(line),line);
  console.log('长页纲编辑保存完整性通过');

  const currentId = (await read()).projectId;
  const initialName = (await read()).profile.projectName;
  const projects = async () => (await call('listProjects')).projects;
  const newButton = '.ps-projects .yb-project-list-header .yb-project-create-button';
  const actions = '.ps-profile-dialog .app-dialog-actions button, .yb-project-create-dialog .app-dialog-actions button';
  const discard = '.app-action-dialog-card button';
  const name = '#ps-project-form [name=projectName]';
  const customer = '#ps-project-form [name=customerName]';
  const decisionDate = '#ps-project-form [name=decisionDate]';
  const search = '.yb-project-list-toolbar input';
  const openAction = async (title, action) => {
    await click('[aria-label="'+title+'的更多操作"]');
    await press('.ant-dropdown-menu-item', action);
  };
  const edit = title => openAction(title, '编辑资料');
  const remove = async title => {
    await openAction(title, '删除项目');
    await press('.yb-project-delete-dialog button','确认删除');
    await wait('!'+find('.yb-project-delete-dialog'));
  };
  await click('.ps-back');
  await wait(find('.yb-project-list-actions'));
  assert.equal((await projects()).length,1);
  assert.equal(await js('!!'+find(name)),false);
  await click(newButton);
  await wait('document.activeElement === '+find(name));
  assert.equal(await js(find(name)+'.value'),'');
  assert.equal(await js(find('#ps-project-form details')+'.open'),false);
  await press(actions,'取消');
  await wait('!'+find(name));
  await click(newButton);
  await setField(name,'   ');
  await wait(find('.yb-project-create-dialog .primary-action')+'.disabled');
  await setField(name,'临时项目');
  await click('.yb-project-create-dialog summary');
  await setField(decisionDate,'2027-02-08');
  await press(actions,'取消');
  await press(discard,'继续编辑');
  assert.equal(await js(find(decisionDate)+'.value'),'2027-02-08');
  await click('.yb-project-create-dialog .app-dialog-close');
  await press(discard,'放弃新建');
  await wait('!'+find(name));
  assert.equal((await projects()).length,1);
  assert.equal((await read()).projectId,currentId);
  console.log('空名称校验、草稿保留、取消新建不写入通过');

  const otherName = '图书馆阅览区改造';
  await setField(search,'不存在的项目');
  await wait('document.body.innerText.includes("没有匹配的项目")');
  await click(newButton);
  await setField(name,'  '+otherName+'  ');
  await press(actions,'仅创建');
  await wait('!'+find(name)+' && '+find(search)+'.value === ""');
  const list = await projects();
  assert.equal(list.length,2);
  assert.equal(list[0].name,otherName);
  const otherId = list[0].id;
  const cards = '[aria-label="卡片视图"]';
  const table = '[aria-label="列表视图"]';
  await shot('projects');
  await click(cards);
  await wait('document.querySelectorAll(".yp-card").length === 2');
  await shot('project-cards');
  await click('.yp-sort');
  await press('.ant-dropdown-menu-item','升序');
  await wait(find('.yp-card [data-project-id]')+'.dataset.projectId === '+JSON.stringify(currentId));
  await click('.yp-tabs button:nth-child(2)');
  await setField(search,'图书馆阅览区');
  await wait('document.querySelectorAll(".yp-card").length === 1');
  await click(table);
  assert.equal(await js(find(search)+'.value'),'图书馆阅览区');
  assert.equal(await js(find('.yp-tabs button:nth-child(2)')+'.ariaPressed'),'true');
  assert.equal(await js(find('.yb-project-list-name button')+'.dataset.projectId'),otherId);
  assert.match(await js(find('.yp-sort')+'.ariaLabel'),/升序/);
  await click('.yp-criteria button');
  await wait('document.querySelectorAll(".yp-identity").length === 2');
  console.log('列表与卡片切换保留时间范围、关键词、排序条件，清除筛选恢复全部项目通过');
  await edit(initialName);
  await setField(customer,'未保存的修改');
  await press(actions,'取消');
  await press(discard,'放弃修改');
  await wait('!'+find(name));
  assert.equal((await read()).projectId,otherId);
  assert.notEqual((await call('loadState',currentId)).profile.customerName,'未保存的修改');
  await edit(initialName);
  const edited = '滨江科创园运营中心（试点）';
  await setField(customer,edited);
  await press(actions,'保存修改');
  await wait('!'+find(name));
  assert.equal((await call('loadState',currentId)).profile.customerName,edited);
  assert.equal((await call('loadState',otherId)).profile.customerName,'');
  await press('.yb-project-list-name button',otherName);
  await wait(find('.ps-body.is-project'));
  assert.equal((await read()).projectId,otherId);
  await click('.ps-back');
  console.log('搜索后仅创建、编辑指定项目、通过项目名称进入通过');

  const entered = '教学楼照明改造';
  await click(newButton);
  await setField(name,entered);
  await setField(customer,'青禾中学');
  await click('.yb-project-create-dialog summary');
  await setField('#ps-project-form [name=owner]','林涛');
  await press(actions,'创建并进入');
  await wait(find('.ps-body.is-materials'));
  assert.equal((await read()).profile.projectName,entered);
  assert.equal((await read()).profile.owner,'林涛');
  assert.equal((await projects()).length,3);
  await open('classic','classic',910,660);
  await click('.ps-back');
  await edit(entered);
  await wait(find('#ps-project-form details')+'.open');
  await setField(decisionDate,'2027-02-08');
  await press(actions,'保存修改');
  await wait('!'+find(name));
  await setField(search,'林涛');
  await wait('document.querySelectorAll(".yb-project-list-actions").length === 1');
  await press('.yb-project-list-actions button','进入项目');
  await wait(find('.ps-body'));
  assert.equal((await read()).profile.decisionDate,'2027-02-08');
  await click('.ps-back');
  await remove(otherName);
  await remove(entered);
  await remove(initialName);
  await wait(find('.yb-project-list-empty'));
  await load('presales-projects');
  await wait(find('.yb-project-list-empty'));
  assert.deepEqual(await call('listProjects'),{activeProjectId:'',projects:[]});
  console.log('创建并进入、经典窄窗口编辑、按负责人检索、删除后空列表重载通过');

  await click('.yb-project-list-empty button');
  await wait('document.activeElement === '+find(name));
  await setField(name,'首个售前项目');
  win.webContents.focus();
  for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Escape'});
  await press(discard,'继续编辑');
  await wait('document.activeElement === '+find(name));
  for (const type of ['keyDown','char','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Enter'});
  await wait(find('.ps-body.is-project'));
  assert.deepEqual((await projects()).map(project=>project.name),['首个售前项目']);
  console.log('空列表首次创建、Esc 保留草稿、回车进入项目资料通过');
}
run().then(()=>app.exit(0), error=>{console.error(error);app.exit(1);});
