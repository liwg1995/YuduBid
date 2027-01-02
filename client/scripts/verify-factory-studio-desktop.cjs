// 先运行 npm run build。隔离用户数据并禁用网络，使用真实页面与本地 IPC。
const assert = require('node:assert/strict');
const path = require('node:path');
const root = require('./bid-test-directory.cjs')(__filename, '工厂工作区-');
const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
const client = path.resolve(__dirname, '..');
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{scheme: 'yibiao-asset', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);


const fs = require('node:fs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const output = process.env.FACTORY_STUDIO_SCREENSHOTS;
const calls = new Map();
const stubs = new Map();
async function run() {
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, cb) => cb({cancel:true}));
  const win = new BrowserWindow({show:false, width:1360, height:820, useContentSize:true,
    webPreferences:{preload:path.join(client,'electron/preload.cjs'), backgroundThrottling:false, contextIsolation:true}});
  const handle = ipcMain.handle;
  ipcMain.handle = function(channel, handler) {
    if (!channel.startsWith('factory:')) return handle.call(this, channel, handler);
    return handle.call(this, channel, (...args) => {
      calls.set(channel, (calls.get(channel) || 0) + 1);
      return (stubs.get(channel) || handler)(...args);
    });
  };
  // 在临时工作区直接向本次注册的复核服务发起申请，走真实通知与决定链路。
  let reviews;
  const module = require('../electron/services/factoryMcpReviews.cjs');
  const create = module.createFactoryMcpReviews;
  module.createFactoryMcpReviews = options => {
    const instance = create(options);
    const subscribe = instance.subscribe;
    instance.subscribe = listener => { reviews = instance; return subscribe(listener); };
    return instance;
  };
  require('../electron/ipc/index.cjs').registerIpcHandlers({app,mainWindow:win});
  module.createFactoryMcpReviews = create;
  ipcMain.handle = handle;
  ipcMain.removeHandler('app:get-latest-version');
  ipcMain.handle('app:get-latest-version', () => null);
  const js = s => win.webContents.executeJavaScript(s);
  const index = path.join(client,'dist/index.html');
  const wait = async expr => {
    for(let i=0;i<130;i++) {
      if(await js('Boolean('+expr+')')) return;
      await pause(55);
    }
    throw Error(expr+' '+await js('document.body.innerText.slice(-520)'));
  };
  const go = async section => {
    await win.loadFile(index, {query:{section:'factory-'+section}});
    await js(`window.btn=(label,scope='body')=>[...document.querySelectorAll(scope+' button')].find(b=>b.innerText.trim()===label && b.getClientRects().length);true`);
    await wait("document.querySelector('.factory-page')");
  };
  const click = async (label,scope='body') => {
    const selector = `btn(${JSON.stringify(label)},${JSON.stringify(scope)})`;
    await wait(selector+' && !'+selector+'.disabled');
    await js(selector+'.click()');
  };
  const type = async (label, value) => {
    const selector = JSON.stringify('input[aria-label="'+label+'"]');
    await wait(`document.querySelector(${selector})`);
    await js(`(() => {
      const input = document.querySelector(${selector});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', {bubbles:true}));
    })()`);
  };
  const snap = async name => {
    await pause(230);
    const overflow = await js(`Array.from(document.querySelectorAll('.factory-page, .factory-page main, .factory-resource-scroll'))
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)`);
    console.log(name, overflow);
    assert.deepEqual(overflow, [], name+' 页面不应横向溢出');
    if(output) {
      fs.mkdirSync(output, {recursive:true});
      fs.writeFileSync(path.join(output,name+'.png'), (await win.webContents.capturePage()).toPNG({scaleFactor:1}));
    }
  };
  await win.loadFile(index);
  await js("localStorage.setItem('yudubid-modern-welcome-v2','seen'); localStorage.setItem('yudubid-ui-appearance','modern'); localStorage.setItem('yudubid-modern-theme','light')");
  for(const page of ['chat','tasks','templates','review','archive','workspace','documents','document-templates','document-review','document-archive','resources']) {
    await go(page);
    await snap(page);
  }
  for(const [name,label] of [['git','Git 仓库'],['assets','技能与 MCP'],['models','模型与开发执行器'],['records','工具调用记录']]) {
    await click(label,'.factory-resource-nav');
    await snap(name);
  }
  await go('templates');
  await wait("document.querySelectorAll('.factory-catalog-item').length>=5");
  const editor = '.factory-sop-dialog';
  const first = '.factory-catalog-item:first-child';
  await js("document.querySelector('.factory-catalog-steps').click()");
  await wait("document.querySelector('.factory-catalog-outline')");
  const steps = await js("[...document.querySelectorAll('.factory-catalog-outline strong')].map(el=>el.innerText)");
  assert.deepEqual(steps.slice(-3), ['交付复核','准备交付说明','交付汇总']);
  await snap('template-outline');
  await click('预览模板',first);
  await wait("document.querySelector('.factory-template-stage')");
  assert.deepEqual(await js("[...document.querySelectorAll('.factory-sop-stage-details li strong')].map(el=>el.innerText)"),steps);
  await js("document.querySelectorAll('.factory-sop-stage-details li button')[2].click()");
  await wait("document.querySelector('.factory-template-stage h3')?.textContent==='开发实现'");
  await click('流程图','.factory-sop-preview');
  await wait("document.querySelector('.factory-sop-readonly')");
  await click('阶段与角色','.factory-sop-preview');
  await wait("document.querySelector('.factory-template-stage h3')?.textContent==='开发实现'");
  await snap('template-stage');
  await click('关闭预览');
  await click('编辑个人副本',first);
  await wait("document.querySelector('.factory-sop-node')");
  assert.deepEqual(await js("[...document.querySelectorAll('.factory-sop-node strong')].map(el=>el.innerText)"),steps);
  await type('标准流程名称','工单处理与复核');
  await js(`document.querySelector('[aria-label="编辑节点 开发实现"]').click()`);
  await wait("document.querySelector('[aria-label=标准流程节点名称]')?.value==='开发实现'");
  const prompt = "document.querySelector('textarea[aria-label=标准流程角色指令]')";
  assert.equal(await js("getComputedStyle("+prompt+").fontSize"), '12px');
  await js("document.querySelector('.factory-sop-section summary').click()");
  await wait("!"+prompt+".closest('details').open");
  await js("document.querySelector('.factory-sop-section summary').click()");
  await wait(prompt+".closest('details').open");
  await snap('template-editor');
  for(const node of ['辅助节点','脚本节点','子流程','预览节点']) {
    await click('新增节点', editor);
    await wait("document.querySelectorAll('.factory-sop-add-options button').length===4");
    if (node==='辅助节点') await snap('template-add');
    await click('新增'+node,'.factory-sop-add-options');
    await wait("document.querySelectorAll('.factory-sop-node').length===9 && !document.querySelector('.factory-sop-add-options')");
    await click('移除'+node,editor);
    await wait("document.querySelectorAll('.factory-sop-node').length===8");
  }
  await click('自动排版',editor);
  await click('保存草稿',editor);
  await wait("document.querySelector('.factory-req-foot-note')?.textContent.includes('草稿已保存')");
  await click('关闭',editor);
  await click('我的流程','.factory-flow-catalog-tools');
  await wait("document.querySelector('.factory-catalog-version')?.innerText.includes('草稿')");
  assert.equal(await js("btn('使用此流程','.factory-catalog-item').disabled"),true);
  await click('预览模板',first);
  await click('编辑草稿','.factory-sop-preview');
  await wait("document.querySelector('input[aria-label=标准流程名称]')?.value==='工单处理与复核'");
  assert.equal(await js("document.querySelectorAll('[role=dialog]').length"),1);
  await click('发布版本',editor);
  await wait("document.querySelectorAll('.factory-sop-change').length===8");
  assert.equal(await js("document.querySelectorAll('.factory-sop-change pre').length"),0);
  await js("document.querySelector('.factory-sop-change summary').click()");
  await wait("document.querySelector('.factory-sop-change pre')?.textContent.includes('requirement.md')");
  await snap('template-publish');
  await click('确认发布 v1',editor);
  await wait("document.querySelector('.factory-req-foot-note')?.textContent.includes('已发布 1 个版本')");
  await type('标准流程用途说明','按派单、处理与验收顺序检查');
  await click('版本比较',editor);
  await wait("document.querySelector('.factory-sop-compare')?.textContent.includes('用途说明')");
  await js("document.querySelector('.factory-sop-change summary').click()");
  await wait("document.querySelector('.factory-sop-change[open]')?.textContent.includes('按派单、处理与验收顺序检查')");
  await snap('template-compare');
  await click('返回流程编辑',editor);
  await click('发布版本',editor);
  await click('确认发布 v2',editor);
  await wait("document.querySelector('.factory-req-foot-note')?.textContent.includes('已发布 2 个版本')");
  await click('关闭',editor);
  await wait("!document.querySelector('.factory-sop-dialog')");
  await click('我的流程','.factory-flow-catalog-tools');
  await wait("document.querySelector('.factory-catalog-version')?.innerText.includes('v2')");
  assert.equal(await js("document.querySelector('.factory-catalog-info h2').textContent"), '工单处理与复核');
  await type('搜索模板','不存在的模板');
  await wait("!document.querySelector('.factory-catalog-item')");
  await type('搜索模板','派单');
  await wait("document.querySelector('.factory-catalog-item')");
  await click('预览模板',first);
  await click('使用此流程','.factory-sop-preview');
  await wait("document.querySelector('select[aria-label=需求标准流程]')?.selectedOptions[0]?.textContent==='工单处理与复核'");
  assert.equal(await js("document.querySelectorAll('[role=dialog]').length"),1);
  console.log('流程模板展开、预览、编辑、四类节点、保存、两次发布、比较、筛选与带入通过');

  await go('templates');
  await wait("document.querySelector('.factory-template-delete')");
  assert.equal(await js("document.querySelectorAll('.factory-template-delete').length"), 1);
  assert(!await js("document.querySelector('.factory-catalog-item:first-child .factory-template-delete')"));
  await click('我的流程','.factory-flow-catalog-tools');
  await wait("document.querySelector('.factory-catalog-version')?.innerText.includes('v2')");
  const remove = "document.querySelector('.factory-template-delete').click()";
  await snap('personal-template');
  await js(remove);
  await wait("document.querySelector('.app-action-dialog-description')?.innerText.includes('工单处理与复核')");
  await snap('delete-template');
  await js("document.querySelector('.app-action-dialog-actions .secondary-action').click()");
  await wait("!document.querySelector('.app-action-dialog-card')");
  assert.equal(calls.get('factory:sop-delete') || 0, 0);
  await js(remove);
  await click('删除流程', '.app-action-dialog-actions');
  await wait("document.querySelector('.factory-req-empty') && !document.querySelector('.factory-template-delete')");
  assert.equal(calls.get('factory:sop-delete'), 1);
  await go('templates');
  await wait("document.querySelectorAll('.factory-catalog-item').length===5");
  assert(!await js("document.querySelector('.factory-template-delete')"));
  await js("window.yibiao.factory.sopCopy({id:'generic-backend-delivery'})");
  await go('templates');
  await wait("document.querySelector('.factory-template-delete')");
  await click('我的流程','.factory-flow-catalog-tools');
  await wait("document.querySelector('.factory-catalog-version')?.innerText.includes('草稿')");
  assert(await js("document.querySelector('.factory-catalog-item .factory-primary').disabled"));
  win.setContentSize(520,740);
  await snap('draft-template-narrow');
  await js(remove);
  await click('删除流程', '.app-action-dialog-actions');
  await wait("document.querySelector('.factory-req-empty') && !document.querySelector('.factory-template-delete')");
  assert.equal(calls.get('factory:sop-delete'), 2);
  win.setContentSize(1360,820);
  console.log('个人草稿、已发布流程的删除确认、取消、持久化和内置保护通过');

  await go('documents');
  await wait("btn('新建任务') && document.querySelector('.factory-start-option')");
  const count = calls.get('factory:list');
  await pause(2800);
  assert.equal(calls.get('factory:list'), count, '空闲文档不应持续轮询');
  await click('文档模板');
  await wait("document.querySelectorAll('.factory-template-catalog .factory-primary').length>=3");
  await js("document.querySelectorAll('.factory-template-catalog .factory-primary')[2].click()");
  await wait("document.querySelector('.factory-form input[value=test-design]:checked')");
  await snap('document-form');
  await click('用示例填入空白项');
  const title = await js("document.querySelector('input[name=title]').value");
  assert(title);
  await click('保存并返回');
  await click('继续填写');
  await wait("document.querySelector('.factory-form input[value=test-design]:checked')");
  assert.equal(await js("document.querySelector('input[name=title]').value"), title);
  await click('创建任务');
  await wait("document.querySelector('.factory-run-back button')");
  const [created] = await js("window.yibiao.factory.list()");
  assert.equal(created.title, title);
  assert.equal(created.status, 'ready');
  assert.equal((await js("window.yibiao.factory.listTaskDrafts()")).length, 0);
  await click('返回流程任务');
  await wait("btn('新建需求')");
  console.log('模板跨页带入、返回流程、空闲刷新通过');

  console.log('下面故意模拟角色库、编程模型和文档详情读取失败，验证错误恢复。');
  const offline = () => {throw Error('离线模拟读取失败');};
  stubs.set('factory:roles-list',offline);
  await go('resources');
  await wait("document.querySelector('.factory-resource-error')");
  stubs.delete('factory:roles-list');
  await click('重新加载','.factory-resource-error');
  await wait("document.querySelector('.factory-role-instructions')");
  await snap('role-detail');
  assert(await js(`(() => {
    const style = selector => getComputedStyle(document.querySelector(selector));
    const body = style('.factory-role-instructions > p');
    const file = style('.factory-role-facts code');
    return parseFloat(style('.factory-role-title h3').fontSize) === 18 &&
      parseFloat(body.fontSize) === 13 && file.color !== body.color &&
      file.color === style('.factory-role-instructions > p code').color &&
      file.color !== style('.factory-role-title h3').color &&
      style('.factory-role-context dt').color !== style('.factory-role-context dd').color &&
      new Set([...document.querySelectorAll('.factory-role-row-icon svg')].map(icon => getComputedStyle(icon).color)).size >= 3;
  })()`));
  await click('查看原文','.factory-role-prompt');
  await wait("document.querySelector('.factory-role-prompt pre')");
  await click('阅读预览','.factory-role-prompt');
  await click('模型与开发执行器','.factory-resource-nav');
  stubs.set('factory:coding-model-get', offline);
  await click('添加文本模型');
  await wait("document.querySelector('.factory-resource-error')");
  stubs.delete('factory:coding-model-get');
  await click('重新加载','.factory-resource-error');
  await type('编程模型服务地址','https://example.invalid/v1');
  await type('编程模型密钥','offline-test-only');
  let reply;
  stubs.set('factory:coding-model-list', () => new Promise(resolve=>{reply=resolve;}));
  await click('获取模型');
  await click('手动填写模型名称');
  await type('编程模型名称','manual-name');
  assert(reply);
  reply({success:true,models:['suggested-name'],message:'单一候选'});
  await wait("document.querySelector('.factory-model-options')");
  assert.equal(await js('document.querySelector("input[aria-label=编程模型名称]")?.value'),'manual-name');
  await click('保存模型配置');
  await wait("btn('测试已保存的模型') && !btn('测试已保存的模型').disabled");
  stubs.set('factory:coding-model-test', () => ({success:false,message:'模拟检测失败'}));
  await click('测试已保存的模型');
  await wait("document.querySelector('.factory-coding-model-footer [role=alert]')?.textContent.includes('模拟检测失败')");
  console.log('角色与模型加载重试、异步选型、连接失败反馈通过');

  await go('chat');
  await wait("document.querySelector('.factory-chat-page')");
  const request = {requestLabel:'更新补货计划',projectName:'库存管理',runId:'run-24',serverName:'库存服务',serverRevision:2,tool:'update_record',argumentsText:'{"name":"确认测试"}'};
  assert(reviews);
  const denied = assert.rejects(reviews.request(request), /拒绝/);
  await wait("document.querySelector('.factory-mcp-review-entry button')?.textContent.includes('待确认工具')");
  await js("document.querySelector('.factory-mcp-review-entry button').click()");
  await wait("document.querySelector('.factory-mcp-review-dialog pre')?.textContent.includes('确认测试')");
  await click('拒绝本次调用');
  await denied;
  await wait("!btn('拒绝本次调用')");
  await click('关闭','.factory-mcp-review-dialog');
  await wait("!document.querySelector('.factory-mcp-review-entry')");
  for (let i=0; i<23; i++) {
    const result = reviews.request({...request,tool:'save_'+i});
    reviews.decide({id:reviews.list(true)[0].id,decision:'approve'});
    reviews.state(await result,i===0?'failed':'completed',i===0?'写入失败':'');
  }
  await go('resources');
  await click('工具调用记录','.factory-resource-nav');
  const historyPager = '[aria-label=工具调用历史分页]';
  await wait("document.querySelector('"+historyPager+"')?.innerText.includes('1 / 3')");
  const approved = reviews.request(request);
  await wait("btn('允许本次调用')");
  await click('仅看异常');
  await snap('approvals');
  assert.equal(await js("document.querySelectorAll('.factory-mcp-review-body article').length"),2);
  await click('允许本次调用');
  const approvedId = await approved;
  reviews.state(approvedId,'completed');
  await wait("!btn('允许本次调用')");
  await click('仅看异常');
  await wait("document.querySelectorAll('.factory-mcp-review-body article').length===10");
  const tools = new Set();
  for (let page=1;page<=3;page++) {
    await wait("document.querySelector('"+historyPager+"')?.innerText.includes('"+page+" / 3')");
    for(const name of await js("[...document.querySelectorAll('.factory-mcp-review-body article')].map(e=>e.querySelector('strong').textContent)")) tools.add(name);
    if(page<3)await js("document.querySelector('"+historyPager+" [aria-label=下一页]').click()");
  }
  assert.equal(tools.size,24,'23 个保存工具和 1 个更新工具');
  assert.equal(await js("document.querySelectorAll('.factory-mcp-review-body article').length"),5);
  const reads = calls.get('factory:mcp-reviews');
  await pause(1800);
  assert.equal(calls.get('factory:mcp-reviews'),reads,'工具记录空闲不轮询');
  console.log('工具请求通知、单次授权、拒绝、异常筛选和查看历史通过');

  stubs.set('factory:list', () => [{id:'missing',title:'失效文档',updatedAt:new Date().toISOString(),status:'ready'}]);
  stubs.set('factory:get',offline);
  await go('documents');
  await click('失效文档');
  await click('返回列表');
  await wait("btn('失效文档') && !document.querySelector('.factory-error')");
  console.log('详情加载失败可返回列表');

  await js("localStorage.setItem('yudubid-modern-theme','dark')");
  await go('resources');
  await wait("document.querySelector('.factory-role-instructions')");
  await snap('role-detail-dark');
  await js("[...document.querySelectorAll('.factory-role-row')].find(b=>b.textContent.includes('开发实现')).click()");
  await wait("document.querySelector('.factory-role-title h3')?.innerText.includes('开发实现')");
  await snap('role-development-dark');
  win.setContentSize(880,740);
  for (const page of ['chat','tasks','templates','resources','documents']) {
    await go(page);
    await snap(page+'-narrow');
  }
}
run().then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
