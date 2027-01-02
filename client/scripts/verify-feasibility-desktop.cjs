// cd client && npm run build && node scripts/verify-feasibility-desktop.cjs
// 在隔离的 Electron 窗口走正式入口、preload、IPC 和 SQLite，禁止外网请求。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '可研桌面-');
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
  const output = path.join(root, '可研报告验收.docx');
  require('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
  const images = require('../electron/utils/paths.cjs').getGeneratedImagesDir(app);
  protocol.handle('yibiao-asset', request => {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.slice(1));
    if (url.hostname !== 'generated-images' || !/^[a-z0-9_.-]+\.png$/i.test(name)) return new Response(null, {status:404});
    return new Response(fs.readFileSync(path.join(images, name)), {headers: {'Content-Type':'image/png'}});
  });
  const win = new BrowserWindow({
    width: 1360, height: 810, show: false, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling:false, contextIsolation:true },
  });
  require('../electron/ipc/index.cjs').registerIpcHandlers({app, mainWindow: win});
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = code => win.webContents.executeJavaScript(code);
  const load = () => win.loadFile(path.join(client,'dist/index.html'), { query: { section: 'feasibility-report' } });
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
    const dir = process.env.FEASIBILITY_SCREENSHOTS;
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
  const projectId = await js(`(async()=>{
    localStorage.setItem('yudubid-modern-welcome-v2','seen');
    const api=window.yibiao.feasibilityReport;
    const {project}=await api.createProject({projectName:'滨江科创园智慧能源管理平台建设项目'});
    const projectId=project.id;
    await api.saveProjectInfo({projectId,projectInfo:{
      projectName:project.name,projectType:'enterprise',constructionUnit:'滨江科创园运营中心',
      location:'示范区滨江科创园',industry:'园区综合能源服务',totalInvestment:'1,200 万元',
      fundingSource:'企业自筹',constructionPeriodYears:'2',operationPeriodYears:'10',
      constructionContent:'建设能耗监测与分项计量系统，覆盖园区研发楼、实验楼及公用设施。'
    }});
    await api.saveAnalysis({projectId,markdown:'## 建设目标\\n\\n建设能源数据采集、分析及调度平台，分期接入园区重点用能设施。\\n\\n## 待核实事项\\n\\n- 表计接口与采样周期\\n- 施工窗口及停电安排'});
    await api.saveOutlineConfig({projectId,outlineTemplate:'enterprise',targetWords:30000,referenceDocumentIds:[]});
    await api.saveOutline({projectId,outlineData:{project_name:project.name,outline:[
      {id:'A',title:'项目概况',children:[{id:'A1',title:'项目背景与建设目标',description:'说明现状、范围和目标。'},{id:'A2',title:'建设单位与实施条件'}]},
      {id:'B',title:'建设方案',children:[{id:'B1',title:'计量设备与采集网络'},{id:'B2',title:'平台架构与数据处理流程'}]},
      {id:'C',title:'实施进度与组织安排'},{id:'D',title:'投资估算与资金筹措'},{id:'E',title:'效益分析与风险应对'},
    ]}});
    await api.saveKeyParameters({projectId,markdown:'## 项目指标\\n\\n| 指标 | 取值 |\\n|---|---|\\n| 建设周期 | 2 年 |\\n| 总投资 | 1,200 万元 |'});
    await api.saveChapterContent({projectId,nodeId:'A1',content:'园区现有表计分散在研发楼、实验楼与公共设施。各楼宇分别统计用电量，月末再由运营中心汇总，难以及时定位异常负荷。\\n\\n### 建设目标\\n\\n通过统一采集、分项分析和异常告警，建立园区用能台账。\\n\\n- 采集终端读取表计数据，核验完整性。\\n- 平台按楼宇和设备汇总，标记异常。\\n- 运维人员核查并记录处理结果。'});
    await api.updateStep({projectId,step:'materials'});
    return projectId;
  })()`);
  async function open(mode, theme, step) {
    await js(`localStorage.setItem('yudubid-ui-appearance','${mode}');localStorage.setItem('${mode==='modern'?'yudubid-modern-theme':'yudubid-ui-theme'}','${theme}');window.yibiao.feasibilityReport.updateStep({projectId:'${projectId}',step:'${step}'})`);
    await load();
    await wait(find('[data-project-id]'));
    assert.equal(await js('document.documentElement.dataset.uiTheme'), theme);
    if (step==='materials') await shot(mode+'-'+theme+'-projects');
    await click('[data-project-id]');
    await wait(find('.feasibility-step-content > :not([role=status])'));
  }
  await open('modern','light','materials');
  for(const [index,id] of ['materials','sources','analysis','outline','parameters','content'].entries()){
    if(index) await click('[aria-label="可研报告步骤"] button:nth-child('+(index+1)+')');
    await wait(find('[aria-label="可研报告步骤"] button:nth-child('+(index+1)+')[aria-current="step"]'));
    await shot('modern-light-'+id);
  }
  console.log('可研六步切换通过');
  await press('.feasibility-content-actions button', '补写正文');
  await wait(find('.fr-config-dialog'));
  await shot('generation');
  for(const label of ['SVG 矢量图','Visio 图']) await press('.fr-config-body label', label);
  await shot('generation-enabled');
  await press('.fr-config-dialog button','保存配置');
  await wait('!'+find('.fr-config-dialog'));
  const read = () => js(`window.yibiao.feasibilityReport.loadState({projectId:'${projectId}'})`);
  const options = (await read()).contentGenerationOptions;
  assert.equal(options.useSvgImages, true);
  assert.equal(options.useVisioImages, true);
  const tools = async () => {
    await press('.feasibility-content-reading button','SVG / Visio');
    await wait(find('.bid-figure-dialog'));
  };
  await tools();
  await shot('drawing');
  await press('.figure-create button', '新建 SVG');
  await wait(find('.figure-kind-card button'));
  await shot('svg-type');
  await click('.figure-kind-card button[value="flow"]');
  await wait(find('.svg-studio'));
  const setInput = async (selector, value) => {
    await wait(find(selector));
    await js(`(() => {
      const field = ${find(selector)};
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)});
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
  };
  for (const [index, title] of ['分项计量','数据汇总','异常处置'].entries()) {
    await js(`(() => {
      const field = document.querySelector('.svg-studio select[aria-label="选择编辑项"]');
      field.value=String(${index});
      field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await setInput('.svg-studio input[aria-label="节点名称"]', title);
    await setInput('.svg-studio input[aria-label="说明"]', ['采集楼宇表计读数', '校验并汇总能耗', '核查负荷并记录'][index]);
  }
  await press('.svg-studio-foot button','取消编辑');
  await press('.app-action-dialog-card button','继续编辑');
  assert.equal(await js(find('.svg-studio input[aria-label="节点名称"]')+'.value'), '异常处置');
  await wait(find('.svg-studio-foot .primary-action:not(:disabled)'));
  await shot('svg');
  await press('.svg-studio-foot button','应用图稿');
  await press('.bid-figure-dialog .app-dialog-actions button','保存修改');
  await wait('!'+find('.bid-figure-dialog'));
  const chapter = async () => (await read()).outlineData.outline[0].children[0].content;
  assert.match(await chapter(), /generated-images\/figure-/);
  await tools();
  await js(`(() => {const select=document.querySelector('select[aria-label="选择图片"]');
    select.selectedIndex=select.options.length-1;select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await press('.bid-figure-dialog button','新增 Visio 配图');
  await press('.vs-actions button','载入示例');
  await click('.vs-dialog .app-dialog-close');
  await press('.app-action-dialog-card button','继续编辑');
  await wait(find('.vs-preview img'));
  if (process.env.FEASIBILITY_SCREENSHOTS) await pause(2400);
  await shot('visio');
  await press('.vs-dialog .app-dialog-actions button','应用图稿');
  await wait('!'+find('.vs-dialog'));
  await press('.bid-figure-dialog .app-dialog-actions button','保存修改');
  await wait('!'+find('.bid-figure-dialog'));
  assert.match(await chapter(), /generated-images\/visio-/);
  await open('modern','dark','content');
  await wait('document.querySelectorAll(".feasibility-analysis-preview img").length===2');
  await wait('[...document.querySelectorAll(".feasibility-analysis-preview img")].every(i=>i.naturalWidth>0)');
  await shot('modern-dark-content');
  console.log('可研自动图配置、手动 SVG 与 Visio 插图、跨主题重开通过');
  await press('.feasibility-content-reading button', '更多');
  await press('.fr-action-list button','Word 预览');
  await wait('document.querySelectorAll(".content-word-page img").length>=2');
  await shot('preview');
  await click('.content-word-dialog-head button');
  await click('.fr-footer .primary-action');
  await shot('export');
  await click('.bid-export-choice-card .content-regenerate-actions .primary-action');
  await press('[role=dialog] button', '继续导出');
  await wait(find('.export-progress-card .export-file-path'));
  const zip = new (require('adm-zip'))(output);
  const parts = zip.getEntries().map(item => item.entryName);
  assert.ok(parts.some(name=>name.endsWith('.svg')), '导出缺少 SVG');
  assert.ok(parts.some(name=>name.startsWith('word/embeddings/')), '导出缺少可编辑图稿');
  await press('.export-progress-card button','知道了');
  console.log('双图 Word 桌面预览及实际 DOCX 导出通过');
  await click('[data-content-edit]');
  const editor = '.feasibility-content-reading textarea';
  await wait(find(editor));
  await js(`(() => { const field = ${find(editor)};
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,field.value+'\\n\\n自动保存保护测试');
    field.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await wait(find('.fr-footer .is-dirty'));
  assert.ok(await js(find('.fr-footer .primary-action')+'.disabled'));
  await click('.fr-steps button:first-child');
  await press('.app-action-dialog-card button','继续编辑');
  assert.ok(await js(find(editor)+'.value.includes("自动保存保护测试")'));
  await press('.feasibility-content-reading button','保存本节');
  await wait(find('[data-content-edit]'));
  assert.match(await chapter(),/自动保存保护测试/);
  await setInput('.feasibility-content-nav input', '建设目标');
  for (const number of ['1.2','2.1','2.2','3','4','5','1.2']) {
    await press('.feasibility-content-nav button', '定位待写');
    assert.equal(await js(find('.feasibility-content-section-number')+'.textContent'), number);
    assert.equal(await js(find('.feasibility-content-nav [data-current-section] .feasibility-outline-node-number')+'.textContent'), number);
  }
  console.log('正文及图稿离开保护、跨章节定位与循环检查通过');
  await click('.fr-steps button:first-child');
  const original = await chapter();
  const newName = '滨江科创园智慧能源管理平台项目';
  await setInput('.field-projectName input',newName);
  await press('.feasibility-materials-panel button','保存项目资料');
  await wait(find('.fr-context h1')+'.textContent === '+JSON.stringify(newName));
  assert.equal(await chapter(), original);
  await setInput('.field-industry input','智慧园区服务');
  await press('.feasibility-materials-panel button','保存项目资料');
  await press('.app-action-dialog-card button','继续编辑');
  await press('.feasibility-materials-panel button','撤销修改');
  assert.equal(await chapter(), original);
  await click('.fr-back');
  await wait(find('.feasibility-project-title:not(:disabled)'));
  await wait(find('[data-project-id]')+'.textContent.includes('+JSON.stringify(newName)+')');
  console.log('仅修订名称保留正文与配图，实质变更确认及撤销通过');
  await press('.feasibility-projects-heading button','新建项目');
  await wait(find('#feasibility-create-form input'));
  assert.equal(await js(find('.yb-project-create-dialog .primary-action')+'.disabled'),true);
  assert.equal(await js('document.activeElement === '+find('#feasibility-create-form input')),true);
  await shot('validation');
  await press('.app-dialog-actions button','取消');
  console.log('草稿离开确认、保存与表单错误提示通过');
  for (const [mode,theme,width,height] of [['modern','light',860,660],['modern','dark',1090,720],
    ['classic','classic',1280,800],['classic','aurora',1060,710],['classic','dark',910,660]]) {
    win.setContentSize(width,height);
    await open(mode,theme,'materials');
    for(const [index,id] of ['materials','sources','analysis','outline','parameters','content'].entries()) {
      if(index) await click('.fr-steps button:nth-child('+(index+1)+')');
      await wait(find('.fr-steps button:nth-child('+(index+1)+')[aria-current="step"]'));
      await pause(140);
      if (id==='content' && await js(find('.feasibility-content-pane-toggle')+'.offsetWidth>0')) {
        await click('.feasibility-content-pane-toggle button');
      }
      await shot([mode,theme,width,id].join('-'));
      assert.ok(await js(`['.fr-workspace','.fr-steps','.feasibility-step-content'].every(selector => document.querySelector(selector)?.clientWidth > 0)`), [mode,theme,width,id,'工作区宽度异常'].join(' '));
      const errors = await js(`[...document.querySelectorAll('.fr-workspace,.fr-context,.fr-steps,.feasibility-step-content,.fr-footer,.feasibility-content-columns,.feasibility-content-actions,.feasibility-analysis-document,.feasibility-analysis-viewbar')].filter(el=>el.clientWidth && el.scrollWidth > el.clientWidth+3).map(el=>el.className)`);
      assert.deepEqual(errors,[],[mode,theme,width,id,errors].join(' '));
      assert.ok(await js(`${find('.fr-footer')}.getBoundingClientRect().bottom <= innerHeight+1`));
    }
    console.log('布局通过',mode,theme,width,height);
  }
}
run().then(()=>app.exit(0), error=>{console.error(error);app.exit(1);});
