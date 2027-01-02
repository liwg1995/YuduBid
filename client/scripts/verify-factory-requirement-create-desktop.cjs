// 先运行 npm run build。真实页面和本地任务存储，目录选择器与模型清单使用隔离样本。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = require('./bid-test-directory.cjs')(__filename, '工厂新建需求-');
const { app, BrowserWindow, session, ipcMain, protocol } = require('electron');
const client = path.resolve(__dirname, '..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{scheme:'yibiao-asset', privileges:{standard:true, secure:true, supportFetchAPI:true}}]);

async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, cb) => cb({cancel:true}));
  const win = new BrowserWindow({show:false, width:1280, height:800, useContentSize:true,
    webPreferences:{preload:path.join(client,'electron/preload.cjs'), backgroundThrottling:false, contextIsolation:true}});
  const errors = [];
  win.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message.slice(0, 260)); });
  const hooks = new Map();
  let submissions = 0;
  let starts = 0;
  const handle = ipcMain.handle;
  ipcMain.handle = function(channel, handler) {
    if (!channel.startsWith('factory:')) return handle.call(this, channel, handler);
    return handle.call(this, channel, (...args) => {
      if (channel === 'factory:requirement-create') submissions++;
      if (channel === 'factory:requirement-start') { starts++; throw Error('本测试不应启动真实任务'); }
      return (hooks.get(channel) || handler)(...args);
    });
  };
  require('../electron/ipc/index.cjs').registerIpcHandlers({app,mainWindow:win});
  ipcMain.handle = handle;
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);

  const js = source => win.webContents.executeJavaScript(source);
  const wait = async expression => {
    for (let i = 0; i < 140; i++) {
      if (errors.length) throw Error(errors.join('\n'));
      if (await js('Boolean('+expression+')')) return;
      await pause(50);
    }
    throw Error(expression+' '+await js('document.body.innerText.slice(-450)'));
  };
  const go = async page => {
    await win.loadFile(path.join(client, 'dist/index.html'), {query:{section:'factory-'+page}});
    await js(`window.findButton=(name,scope='body')=>[...document.querySelectorAll(scope+' button')].find(b=>b.innerText.trim()===name && b.getClientRects().length);
      window.field=(name)=>document.querySelector('[aria-label="'+name+'"]');
      window.change=(name,value)=>{const f=field(name);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f),'value').set.call(f,value);f.dispatchEvent(new Event(f.tagName==='SELECT'?'change':'input',{bubbles:true}));};
      true`);
  };
  const click = async (name,scope='body') => {
    const target = 'findButton('+JSON.stringify(name)+','+JSON.stringify(scope)+')';
    await wait(target+' && !'+target+'.disabled');
    await js(target+'.click()');
  };
  async function snapshot(name) {
    await pause(250);
    const overflow = await js(`[...document.querySelectorAll('.factory-req-dialog, .factory-req-create-form, .factory-flow-fields, .factory-req-source-selection, .app-dialog-actions')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)`);
    assert.deepEqual(overflow, [],name+' 横向溢出');
    const dir = process.env.FACTORY_CREATE_SCREENSHOTS;
    if (dir) {
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,name+'.png'),(await win.webContents.capturePage()).toPNG());
    }
  }

  const models = () => ({options:[{id:'default',modelName:'本地样例模型',available:true}]});
  hooks.set('factory:conversation-models',models);
  await go('tasks');
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen');localStorage.setItem('yudubid-ui-appearance','modern');localStorage.setItem('yudubid-modern-theme','light')");
  await go('tasks');
  await click('新建需求');
  await wait("field('需求标准流程')?.value==='personal-full-delivery'");
  await wait("document.querySelector('.factory-req-preview')?.textContent.includes('本地样例模型')");
  assert.equal(await js("document.activeElement?.getAttribute('aria-label')"),'需求标题');
  assert.match(await js("document.querySelector('.factory-req-preview summary').innerText"), /4 次人工复核/);
  assert.equal(await js("findButton('创建需求').disabled"),true);
  await snapshot('新建需求');
  await js("change('需求标题','保留我的标题')");
  await click('用示例填入空白项');
  assert.equal(await js("field('需求标题').value"),'保留我的标题');
  assert.match(await js("field('需求描述').value"),/运行.*测试/);
  await wait("!findButton('创建需求').disabled");

  await js("document.querySelector('.factory-harness-options > summary').click()");
  await js("change('Token 预算','-1')");
  await wait("findButton('创建需求').disabled");
  await js("change('需求标题','工单列表按负责人筛选');change('需求描述','在工单列表中，支持按负责人筛选和按标题搜索。清空筛选后恢复全部工单，保留既有的排序方式。')");
  await js("change('Token 预算','60000');change('验收条件','选择负责人后仅显示该成员的工单\\n按标题搜索时保留负责人筛选\\n清空筛选后恢复全部工单')");
  await wait("!findButton('创建需求').disabled");
  win.setContentSize(1512,982);
  await js("document.querySelector('.factory-req-create-form').scrollTop=0");
  await snapshot('验收条件与预算');
  await js("document.querySelector('.factory-harness-options > summary').click()");

  let late;
  const selected = {id:'new',name:'项目',root:'/项目组/待办事项/项目'};
  const folders = [{id:'old',name:'项目',root:'/归档资料/项目'}, selected,
    {id:'managed',name:'受管工作区',root:'/受管工作区',managedWorkspace:true}];
  hooks.set('factory:project-list',()=>new Promise(resolve=>{late=resolve;}));
  hooks.set('factory:project-open',()=>selected);
  await js("change('需求标准流程','issue-fix-production')");
  await wait("field('已有源码') && findButton('创建需求').disabled");
  for (let i=0; i<50 && !late; i++) await pause(30);
  assert(late);
  hooks.set('factory:project-list',()=>folders);
  await click('选择本地源码目录');
  await wait("field('已有源码').value==='new' && !findButton('创建需求').disabled");
  late([]);
  await pause(150);
  assert.equal(await js("field('已有源码').value"),'new','先前的目录列表不应清空新选项');
  assert.equal(await js("field('已有源码').options.length"),3,'排除流程管理工作区');
  assert.match(await js("document.querySelector('.factory-req-source-path').innerText"),/待办事项/);
  win.setContentSize(430,650);
  await js("document.querySelector('.factory-req-source-selection').scrollIntoView({block:'center'})");
  await snapshot('窄窗源码选择');
  win.setContentSize(1280,800);
  await js("change('需求标准流程','personal-full-delivery')");
  await wait("document.querySelector('.factory-req-source input')?.checked && !field('已有源码')");
  console.log('下方故意模拟源码目录和模型读取失败，验证恢复路径。');
  hooks.set('factory:project-list',()=>{throw Error('离线模拟目录读取失败');});
  await js("document.querySelectorAll('.factory-req-source input')[1].click()");
  await wait("findButton('重新加载','.factory-req-source-selection') && findButton('创建需求').disabled");
  hooks.set('factory:project-list',()=>[]);
  await click('重新加载','.factory-req-source-selection');
  await wait("field('已有源码')?.options.length===1 && findButton('创建需求').disabled");
  await js("document.querySelector('.factory-req-source input').click()");
  await wait("!findButton('创建需求').disabled");
  console.log('完整流程默认选择、示例保留手写内容、选源切换、失效来源拦截与迟到目录响应通过');

  await js("findButton('创建需求').click();findButton('创建需求')?.click()");
  await wait("findButton('启动流程')");
  assert.equal(submissions,1);
  const [task] = await js('window.yibiao.factory.requirementList()');
  const detail = await js('window.yibiao.factory.requirementGet('+JSON.stringify(task.id)+')');
  assert.equal(detail.workflow.id,'personal-full-delivery');
  assert.equal(detail.sourceMode,'new');
  assert.equal(detail.sourceProjectId,undefined);
  assert.equal(detail.status,'ready');
  assert.equal(detail.tokenBudget,60000);
  assert.equal(detail.criteria.length,3);
  assert.equal(detail.criteria[2].text,'清空筛选后恢复全部工单');
  await wait("document.querySelector('.factory-req-information')?.innerText.includes('AC-3')");
  await click('启动流程');
  await wait("document.querySelector('.app-action-dialog-actions')");
  assert.match(await js("document.querySelector('[role=dialog]').innerText"),/复核需求规格/);
  await click('取消','.app-action-dialog-actions');
  assert.equal(starts,0);
  console.log('重复提交保护、真实需求创建、首次复核引导和取消启动通过');

  hooks.set('factory:conversation-models',()=>{throw Error('离线模拟模型读取失败');});
  await go('templates');
  await wait("document.querySelectorAll('.factory-req-template').length>=5");
  await js(`[...document.querySelectorAll('.factory-req-template')].find(item=>item.querySelector('h2').textContent.includes('产品方案')).querySelector('.factory-primary').click()`);
  await wait("field('需求标准流程')?.value==='generic-product-delivery'");
  await js("document.querySelector('.factory-req-preview summary').click()");
  await wait("findButton('重新加载','.factory-req-preview')");
  hooks.set('factory:conversation-models',models);
  await click('重新加载','.factory-req-preview');
  await wait("document.querySelector('.factory-req-preview').innerText.includes('本地样例模型')");
  assert.doesNotMatch(await js("document.querySelector('.factory-req-preview').innerText"),/开发 ·/);
  assert.match(await js("document.querySelector('.factory-req-source').innerText"),/无需源码/);
  await click('用示例填入空白项');
  assert.match(await js("field('需求描述').value"),/只输出方案文档/);
  await click('创建需求');
  await wait("findButton('启动流程')");
  assert.match(await js("document.querySelector('.factory-req-detail').innerText"),/会议室预约方案/);
  assert.equal(starts,0);
  console.log('从模板创建、模型配置失败重试、方案流程示例与跨页跳转通过');

  // 模拟父流程等待子流程确认开发批次。只验证 UI 与导航，不提交启动指令。
  const child = {id:'sample',title:'待办清单模块',workflowName:'开发子流程',version:1,status:'paused',stage:'开发实现'};
  const parent = {...detail,status:'running',children:[child,{...child,id:'pausing',status:'pausing',title:'暂停中的子流程'}]};
  const plan = {revision:1,status:'ready',mode:'step',batches:[],
    modules:[{id:'module1',name:'待办清单',scope:'本地存储',acceptance:'刷新后保留',dependencies:[],status:'pending'}]};
  const subTask = {...detail,...child,parentRequirementId:detail.id,developmentPlan:plan,
    cursor:detail.nodes.findIndex(item=>item.id==='implement'),developmentAction:'select'};
  hooks.set('factory:requirement-progress',(_,id)=>id===child.id?subTask:parent);
  await js("localStorage.setItem('factory-active-requirement',"+JSON.stringify(detail.id)+")");
  await go('tasks');
  await wait("findButton('继续处理','.factory-sub-sop-runs')");
  const labels = await js("document.querySelector('.factory-sub-sop-runs').innerText");
  assert.match(labels,/已暂停/);
  assert.match(labels,/正在暂停/);
  assert.doesNotMatch(labels,/paused|pausing/);
  await click('继续处理','.factory-sub-sop-runs');
  await wait("document.querySelector('.factory-sub-sop-parent') && findButton('选择模块')");
  await click('选择模块');
  await wait("document.querySelector('.factory-development-modes')");
  await click('返回任务','.factory-development-dialog');
  await click('返回父流程');
  await wait("findButton('继续处理','.factory-sub-sop-runs')");
  assert.equal(starts,0);
  console.log('子流程暂停提示、继续处理、选择模块与返回父流程通过');
}
run().then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
