// 在隔离的 Electron 目录中测试真实托管预览、验收凭据、任务筛选和复核界面。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pause = require('node:timers/promises').setTimeout;
const { randomUUID } = require('node:crypto');
const root = require('./bid-test-directory.cjs')(__filename, '工厂验收-');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const client = path.resolve(__dirname, '..');
app.setPath('userData', root);
app.setAppPath(client);
app.commandLine.appendSwitch('use-mock-keychain');

async function fixture() {
  const projects = require('../electron/services/factoryProjects.cjs').createFactoryProjects({app});
  const staticPreviews = require('../electron/services/factoryStaticPreview.cjs').createFactoryStaticPreview({app});
  projects.workbench = require('../electron/services/factoryWorkbench.cjs').createFactoryWorkbench({app, projects, staticPreviews});
  const manager = projects.workbench.preparation;
  const service = require('../electron/services/factoryRequirements.cjs').createFactoryRequirements({app, projects, staticPreviews});
  const id = service.create({
    title:'工单列表按负责人筛选', description:'支持按负责人筛选工单、搜索标题与清空筛选。',
    workflowId:'personal-full-delivery', sourceMode:'new', executor:'model', runtime:'native',
    acceptanceCriteria:['选择负责人后仅显示该成员的工单', '按标题搜索时保留负责人筛选', '清空筛选后恢复全部工单'],
  });
  const project = await projects.sop.prepare(id);
  const file = path.join(root,'workspace','factory-requirements',id+'.json');
  const task = JSON.parse(fs.readFileSync(file,'utf8'));
  Object.assign(task, {status:'waiting', reviewId:randomUUID(), cursor:service.get(id).nodes.findIndex(n=>n.id==='accept'), projectId:project.id});
  assert(task.cursor>0);
  fs.writeFileSync(file, JSON.stringify(task), 'utf8');
  const write = (name,text) => fs.writeFileSync(path.join(project.root,'source',name),text,'utf8');
  write('index.html',`<!doctype html><meta charset="UTF-8"><title>工单列表</title>
    <h1>工单列表</h1><select id="owner"><option value="">全部</option><option value="li">小李</option></select>
    <input id="term" type="text"><button id="clear">清空</button><p id="result">请选择筛选条件</p><script src="app.js"></script>`);
  write('app.js',`const $=id=>document.getElementById(id);
    $('owner').onchange=()=>{ $('result').textContent=$('owner').value==='li'?'小李 4 条':'全部工单'; };
    $('term').oninput=()=>{ $('result').textContent=$('owner').value==='li'&&$('term').value==='工单'?'小李 2 条':'全部工单'; };
    $('clear').onclick=()=>{if($('result').textContent==='小李 2 条') $('result').textContent='全部 12 条工单';
      $('owner').value=''; $('term').value='';};`);
  const {sourceHash} = await service.acceptance({id,action:'inspect'});
  // 这里只构造有独立评审和测试产物的等待节点，产物生成流程由 requirement-evidence 校验。
  task.artifacts = ['review','test'].map(nodeId=>({
    id:randomUUID(), nodeId, sourceHash, path:nodeId+'.md', at:new Date().toISOString(),
    content:nodeId==='review'?'工单筛选功能通过独立评审。':'负责人、标题和清空条件均已测试。', checkRunIds:nodeId==='test'?['test-run']:undefined,
  }));
  fs.writeFileSync(file, JSON.stringify(task), 'utf8');
  const verify = (caseId,actions,expected) => service.acceptance({
    id,action:'browser',caseId,expectedHash:sourceHash,expectedReviewId:task.reviewId,plan:{route:'/',actions,expected}
  });
  await assert.rejects(verify('AC-1','','工单列表'),/托管预览/);
  const input = {id:project.id};
  manager.start({...input,mode:'static'});
  try {
    for(let i=0;i<100 && manager.state(input).status==='preparing';i++) await pause(50);
    const preview = manager.state(input);
    assert.equal(preview.status,'ready',JSON.stringify(preview));
    const first = '选择 #owner li';
    const second = first+'\n输入 #term 工单';
    const third = second+'\n点击 #clear';
    const a = await verify('AC-1',first,'小李 4 条');
    assert(a.criteria[0].history[0].passed,JSON.stringify(a.criteria));
    const b = await verify('AC-2',second,'小李 2 条');
    assert(b.criteria[1].history[0].passed,JSON.stringify(b.criteria));
    const c = await verify('AC-3',third,'全部 10 条工单');
    assert.equal(c.criteria[2].history[0].passed,false);
    const d = await verify('AC-3',third,'全部 12 条工单');
    const receipt = d.criteria[2].history.at(-1);
    assert(receipt.passed,receipt.actual);
    const result = await service.acceptance({id,action:'screenshot',caseId:'AC-3',receiptId:receipt.id});
    assert.match(result.image,/^data:image\/jpeg;base64,\/9j/);
    await assert.rejects(service.acceptance({id,action:'screenshot',caseId:'AC-1',receiptId:receipt.id}),/截图/);
  } finally {
    await manager.stop(input);
  }
  return {id,service};
}

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
  const win = new BrowserWindow({show:false,width:1512,height:882,useContentSize:true,
    webPreferences:{preload:path.join(client,'electron/preload.cjs'),backgroundThrottling:false,contextIsolation:true}});
  const {id,service} = await fixture();
  require('../electron/ipc/index.cjs').registerIpcHandlers({app,mainWindow:win});
  const item = service.list().find(row=>row.id===id);
  const other = (title,status,extra) => ({...item,id:randomUUID(),title,status, ...extra});
  const rows = [item,
    other('周报导出','completed',{repository:{category:'attention',status:'failed'}}),
    other('成员权限管理','completed',{repository:{category:'changed',status:'pushed'}}),
    other('帮助文档','completed',{repository:{category:'local',status:'local'}}),
    other('工作台快捷入口','paused',{cursor:6,stage:'开发实现',developmentAction:'select'}),
    other('导出权限检查','paused',{cursor:0,stage:'需求确认',pendingDecision:true}),
    other('月报打印样式','waiting',{cursor:1,stage:'复核需求规格'})];
  for (const [name,fn] of Object.entries({'app:get-latest-version':()=>null,'factory:requirement-list':()=>rows})) {
    ipcMain.removeHandler(name);
    ipcMain.handle(name,fn);
  }
  const js = code => win.webContents.executeJavaScript(code);
  const index = path.join(process.env.FACTORY_DESKTOP_DIST || path.join(client,'dist'),'index.html');
  async function wait(code) {
    for(let n=0;n<120;n++) {
      if(await js('Boolean('+code+')')) return;
      await pause(55);
    }
    throw Error(code+'\n'+await js('document.body.innerText.slice(-1000)'));
  }
  async function inspect(name) {
    await pause(260);
    const overflow = await js(`[...document.querySelectorAll('.factory-desk,.factory-req-detail,.factory-task-overview,.factory-case,.factory-review-material,.factory-req-list-panel,.factory-req-list-toolbar,.factory-requirement-row,[role=dialog]')].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)`);
    assert.deepEqual(overflow,[],name+' 不应横向溢出');
    if (process.env.FACTORY_UI_SHOTS) {
      fs.mkdirSync(process.env.FACTORY_UI_SHOTS,{recursive:true});
      fs.writeFileSync(path.join(process.env.FACTORY_UI_SHOTS,name+'.png'),(await win.webContents.capturePage()).toPNG());
    }
  }
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen');localStorage.setItem('yudubid-ui-appearance','modern')");
  for(const theme of ['light','dark']) {
    win.setContentSize(1512,882);
    await js(`localStorage.setItem('yudubid-modern-theme','${theme}');localStorage.removeItem('factory-active-requirement')`);
    await win.loadFile(index,{query:{section:'factory-tasks'}});
    await wait("document.querySelectorAll('.factory-requirement-row').length===7");
    await js("document.querySelectorAll('.factory-task-groups button')[1].click()");
    await wait("document.querySelectorAll('.factory-requirement-row').length===6");
    const text = await js("[...document.querySelectorAll('.factory-requirement-row')].map(n=>n.innerText).join(' ')");
    for(const tag of ['交付失败','远程提交变化','补充信息','选择模块']) assert(text.includes(tag),text);
    assert(!text.includes('帮助文档'));
    await inspect('filter-'+theme);
    await js("document.querySelector('.factory-requirement-row').click()");
    await wait("document.querySelectorAll('.factory-case').length===3 && document.querySelector('.factory-queue-item')");
    await wait("document.querySelectorAll('.factory-case summary .yb-indicator').length===3 && document.querySelector('.factory-case summary').innerText.includes('已通过')");
    await inspect('acceptance-'+theme);
    await js("document.querySelectorAll('.factory-case > summary')[2].click()");
    await wait("document.querySelector('.factory-case[open] .factory-application-preview')");
    assert.equal(await js("document.querySelectorAll('.factory-case .factory-application-preview').length"),1);
    await js("document.querySelector('.factory-case[open]').scrollIntoView({block:'start'})");
    await inspect('case-'+theme);
    win.setContentSize(1024,720);
    await inspect('compact-'+theme);
    win.setContentSize(1512,882);
    await js("[...document.querySelectorAll('.factory-req-runbar button')].find(b=>b.textContent==='进行复核').click()");
    const approve="document.querySelector('[role=dialog] .app-dialog-actions button.factory-primary')";
    await wait(approve+' && !'+approve+'.disabled');
    await inspect('review-'+theme);
    if(theme==='dark') {
      const {workspace} = service.get(id);
      fs.appendFileSync(path.join(workspace.root,'source','app.js'),'\\n// 验证工作区发生变化', 'utf8');
      await js("document.querySelector('[role=dialog] .factory-case-bar button').click()");
      await wait(approve+".disabled && document.querySelector('[role=dialog]').innerText.includes('需复测')");
      await wait("document.querySelector('[role=dialog] .factory-case-list .factory-harness-warning')?.innerText.includes('退回修改')");
      assert.equal(await js("document.querySelectorAll('[role=dialog] .factory-case-editor').length"),0);
      const current = await service.acceptance({id,action:'inspect'});
      await assert.rejects(service.acceptance({id,action:'manual',caseId:'AC-1',expectedReviewId:item.reviewId||service.get(id).reviewId,
        expectedHash:current.sourceHash,actual:'新版未核对独立评审',passed:true}),/独立评审/);
      await inspect('stale-'+theme);
    }
  }
  console.log('验收桌面检查通过，覆盖三种交互、失败复测、截图隔离、交付异常筛选、日夜及窄窗。');
  await require('./factory-task-list-desktop.cjs')({ win, index, ipcMain, js, wait, inspect, item, detail: service.get(id) });
}
run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
