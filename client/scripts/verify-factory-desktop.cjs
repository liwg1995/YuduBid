const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const client = path.resolve(__dirname, '..');
const vitePort = Number(process.env.FACTORY_VERIFY_PORT || 5173);
// FACTORY_VERIFY_FOCUS=templates 单独复测个人流程的编辑、运行、操作记录与应用预览。
const templatesOnly = process.env.FACTORY_VERIFY_FOCUS === 'templates';
const engineeringOnly = templatesOnly || process.env.FACTORY_VERIFY_FOCUS === 'software-engineering';
const rendererUrl = 'http://127.0.0.1:' + vitePort;
const root = fs.mkdtempSync(path.join(os.tmpdir(), '软件工厂桌面联调-'));
let vite;
let electron;
let socket;
let send;
let evaluate;
let taskId;
let releaseFirst;
let failedBranch = false;
let holdNext = false;
let truncateNext = false;
let releaseInterrupted;
const calls = [];
let desktopMcpId, desktopMcpCalls = 0,desktopWriteCalls=0,desktopSkillLoaded=false;
let processLog = '';
let releaseQueueDesktop;

async function waitFor(check, label) {
  for (let i = 0; i < 150; i += 1) {
    if (await check()) return;
    await delay(200);
  }
  throw Error('等待超时 · ' + label);
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function child(command, args, env = {}) {
  const process = spawn(command, args, { cwd: client, env: { ...global.process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('data', (data) => { processLog = (processLog + data.toString()).slice(-12000); });
  }
  return process;
}

async function stop(process) {
  if (!process || process.exitCode !== null || process.signalCode !== null) return;
  const closed = once(process, 'exit');
  process.kill();
  await closed;
}

const model = http.createServer(async (request, response) => {
  try {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    if (request.url === '/mcp') {
      if(body.id===undefined){response.writeHead(202);response.end();return;}
      const result=body.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'desktop-tools',version:'1'}}:body.method==='tools/list'?{tools:[{name:'lookup',description:'只读工程规范',inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false},annotations:{readOnlyHint:true}},{name:'mutate',description:'不可绑定写工具',inputSchema:{type:'object'},annotations:{readOnlyHint:false}}]}:{content:[{type:'text',text:'工程规范已查询'}]};
      if(body.method==='tools/call'){desktopMcpCalls++;if(body.params.name==='mutate')desktopWriteCalls++;}
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result}));return;
    }
    const instruction = body.messages[0].content;
    calls.push(instruction);
    if (calls.length === 1 && !engineeringOnly) await new Promise((resolve) => { releaseFirst = resolve; });
    if (holdNext) {
      holdNext = false;
      await new Promise((resolve) => { releaseInterrupted = resolve; });
    }
    if (instruction.endsWith('异常核对') && !failedBranch) {
      failedBranch = true;
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: '联调模拟分支失败' } }));
      return;
    }
    if(instruction.includes('当前为独立只读分析')){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:'CHAT_ROLE_OK：依据引用资料完成分析，未修改代码。'}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')&&body.messages.filter(item=>item.role==='user').at(-1).content.split('\n')[0]==='USAGE_DESKTOP'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({usage:{prompt_tokens:11,completion_tokens:7,total_tokens:18},choices:[{message:{content:JSON.stringify({action:'reply',content:'USAGE_DESKTOP_DONE'})}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')){
      const latest=body.messages.filter(item=>item.role==='user').at(-1).content.split('\n')[0];
      if(latest.startsWith('QUEUE_DESKTOP_')){
        const respond=()=>{if(!response.destroyed){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'reply',content:'QUEUE_DESKTOP_DONE '+latest})}}]}));}};
        if(latest.startsWith('QUEUE_DESKTOP_HOLD'))releaseQueueDesktop=respond;else respond();return;
      }
    }
    if (instruction.includes('你是个人软件工程工作台')) {
      let reply = { action: 'reply', content: '先确认页面目标，当前仅讨论，不修改代码。' };
      const user = body.messages.findLast(item => item.role === 'user' && /CHAT_(RESOURCE|DEV)_DESKTOP/.test(item.content));
      if (user) {
        const development = user.content.includes('CHAT_DEV_DESKTOP');
        if (body.messages.some(item => item.content.startsWith('角色分析结果'))) {
          reply.content = development ? 'CHAT_DEV_COMPLETE 已汇总实际开发记录' : 'CHAT_RESOURCE_COMPLETE 已汇总角色分析';
        } else {
          const line = user.content.split('\n').find(text => text.startsWith('引用资料目录'));
          const role = line && JSON.parse(line.slice(line.indexOf('['))).find(item => item.kind === 'role');
          assert(role?.canDelegate, '本轮应提供允许委派的角色');
          reply = { action: 'delegate', roleId: role.id, task: development ? 'CHAT_DEV_DESKTOP 实现文件并测试' : '基于引用资料分析，不修改代码' };
        }
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
      return;
    }

    if (instruction.includes('你通过以下JSON工具操作实际项目')) {
      const roleTask=JSON.parse(body.messages[1].content).task;
      if(roleTask.includes('DESKTOP_ROLE') && body.messages.some(message=>['system','user'].includes(message.role) && message.content.includes('DESKTOP_SKILL')))desktopSkillLoaded=true;
      const tool=roleTask.includes('WRITE_REVIEW_DESKTOP')?'mutate':roleTask.includes('DESKTOP_ROLE')?'lookup':undefined;
      if(desktopMcpId && tool && instruction.includes(desktopMcpId)){
        // 只在当前角色绑定的工具上调用，先按实际模型协议加载完整参数定义。
        const history=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
        const seen=action=>history.some(item=>item.action===action&&item.server===desktopMcpId&&item.tool===tool);
        if(!seen('mcp')){
          const call={action:seen('mcp_load')?'mcp':'mcp_load',server:desktopMcpId,tool};
          if(call.action==='mcp')call.arguments=tool==='mutate'?{note:'待用户复核的写入'}:{query:'设计规范'};
          response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(call)},finish_reason:'stop'}]}));return;
        }
      }
      if(roleTask.includes('CHAT_DEV_DESKTOP')){
        const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content)),last=JSON.parse(body.messages.at(-1).content);
        const docs=[['source/package.json',JSON.stringify({scripts:{test:'node --test sum.test.cjs'}})],['source/sum.cjs','module.exports=(a,b)=>a+b;'],['source/sum.test.cjs',"require('node:test')('sum',()=>require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));"]];let action;
        for(const [file,content]of docs){if(actions.some(item=>item.action==='write'&&item.path===file))continue;action=actions.at(-1)?.action==='read'&&actions.at(-1).path===file?{action:'write',path:file,content,expectedHash:last.toolResult.hash||null}:{action:'read',path:file};break;}
        action ||= actions.some(item=>item.action==='run')?{action:'finish',summary:'CHAT_DEV_FILES 已保存加法函数并执行测试'}:{action:'run',script:'test'};
        response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;
      }
      const sop=require('./factory-sop-model-fixture.cjs').factorySopModelReply(body.messages);
      if(sop){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(sop)},finish_reason:'stop'}]}));return;}
      const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));
      const last=JSON.parse(body.messages.at(-1).content);let action;
      if(instruction.includes('当前为独立只读评审'))action=actions.length?{action:'finish',summary:'评审完成',decision:'approve',issues:[]}:{action:'read',path:'sum.cjs'};
      else if(!actions.length)action={action:'read',path:'sum.cjs'};
      else if(actions.at(-1).action==='read')action={action:'write',path:'sum.cjs',content:'module.exports=(a,b)=>a+b;',expectedHash:last.toolResult.hash};
      else action={action:'finish',summary:'已实际保存样例代码'};
      response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' });
    const finishReason = truncateNext ? 'length' : 'stop';
    truncateNext = false;
    response.end(JSON.stringify({ choices: [{ message: { content: '# 联调产物\n第 ' + calls.length + ' 次请求\n' + instruction.slice(-80) + '\n## 权限设计\nREQ-001 普通用户禁止修改库存；TC-001 验证拒绝访问。' }, finish_reason: finishReason }] }));
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});

async function connect(debugPort) {
  let page;
  await waitFor(async () => {
    try {
      page = (await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json()).find((item) => item.type === 'page' && item.url.startsWith(rendererUrl));
      return Boolean(page);
    } catch { return false; }
  }, '桌面页面');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => { socket.removeEventListener('message', listener); reject(Error('CDP 超时 · ' + method)); }, 30000);
    function listener(event) {
      const value = JSON.parse(event.data);
      if (value.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', listener);
      if (value.error || value.result?.exceptionDetails) reject(Error(JSON.stringify(value.error || value.result.exceptionDetails)));
      else resolve(value.result);
    }
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id, method, params }));
  });
  evaluate = async (expression) => { try { return (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value; } catch(error) { throw Error('联调表达式失败：' + expression.slice(0,260) + '\n' + error.message); } };
}

const uiWait = (expression) => waitFor(() => evaluate('Boolean(' + expression + ')'), expression);
const button = (label) => evaluate('Array.from(document.querySelectorAll(".factory-page button")).find(button=>button.textContent.trim()===' + JSON.stringify(label) + ').click()');
const task = () => evaluate('window.yibiao.factory.get(' + JSON.stringify(taskId) + ')');

async function openTask() {
  await uiWait('document.querySelector(".modern-welcome-start") || document.querySelector(".modern-shell")');
  await evaluate('document.querySelector(".modern-welcome-start")?.click()');
  await evaluate('document.querySelector(".modern-rail button[aria-label=工作台]")?.click()');
  await uiWait('document.querySelector(".modern-home .module-factory-tasks")');
  await evaluate('document.querySelector(".modern-home .module-factory-tasks").click()');
  await uiWait('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.trim()==="流程任务")');
  await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="流程任务").click()');
  await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="历史文档任务")');
  await button('历史文档任务');
  await uiWait('document.querySelector(".factory-page")');
  await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click()');
  if (taskId) {
    const expectedTitle = (await task()).title;
    await uiWait('Array.from(document.querySelectorAll(".factory-task-link")).some(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ')');
    await evaluate('Array.from(document.querySelectorAll(".factory-task-link")).find(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ').click()');
    await uiWait('document.querySelector(".factory-task-heading h2")?.textContent === ' + JSON.stringify(expectedTitle));
  }
}

(async () => {
  try {
    const portCheck = net.createServer();
    await new Promise((resolve, reject) => {
      portCheck.once('error', reject);
      portCheck.listen(vitePort, '127.0.0.1', resolve);
    });
    await new Promise((resolve) => portCheck.close(resolve));
    model.listen(0, '127.0.0.1');
    await once(model, 'listening');
    const debugPort = await freePort();
    vite = child(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort']);
    await waitFor(async () => {
      if (vite.exitCode !== null) throw Error('Vite 启动失败');
      try { return (await fetch(rendererUrl)).ok; } catch { return false; }
    }, '开发服务');
    const launch = () => child(require('electron'), ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--remote-debugging-port=' + debugPort, '.'], {
      ELECTRON_RENDERER_URL: rendererUrl, YIBIAO_USER_DATA_DIR: root,
    });
    electron = launch();
    await connect(debugPort);
    if (!engineeringOnly) {
    await openTask();
    await button('新建任务');
    await uiWait('document.querySelector("input[name=title]")');
    await evaluate(`(() => { const input=document.querySelector('input[name="title"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'保留我的任务名称'); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    assert.equal(await evaluate('document.querySelector("input[name=template]:checked").value'),'requirements-spec');
    await button('用示例填入空白项');
    assert.equal(await evaluate('document.querySelector("input[name=title]").value'),'保留我的任务名称');
    assert(await evaluate('document.querySelector("textarea[name=brief]").value.includes("需求规格")'));
    await button('保存并返回');
    await uiWait('document.querySelector(".factory-task-drafts")');
    socket.close(); await stop(electron); electron=launch(); await connect(debugPort); await openTask();
    await button('继续填写');
    await uiWait('document.querySelector("input[name=title]")?.value === "保留我的任务名称"');
    assert(await evaluate('document.querySelector("textarea[name=brief]").value.includes("需求规格")'));
    for (const theme of ['classic', 'aurora', 'dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",' + JSON.stringify(theme) + ')');
      for (const width of [1024,1440]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
        assert(await evaluate('(() => { const layout=document.querySelector(".factory-create-layout"); return layout.scrollWidth<=layout.clientWidth+1; })()'));
        assert(await evaluate('(() => { const element=document.querySelector(".factory-create-guide"); return getComputedStyle(element).color.length>0; })()'));
      }
    }
    await send('Emulation.clearDeviceMetricsOverride');
    await button('创建任务');
    await uiWait('document.querySelector(".factory-task-heading")');
    assert.equal(await evaluate('window.yibiao.factory.listTaskDrafts().then(items=>items.length)'),0);
    await button('返回任务列表');

    taskId = await evaluate(`(async () => {
      const config=await window.yibiao.config.load();
      const profile={api_key:'local-check',base_url:'http://127.0.0.1:${model.address().port}/v1',model_name:'desktop-check',concurrency_limit:4};
      await window.yibiao.config.save({...config,text_model_provider:'custom',...profile,text_model_profiles:{...config.text_model_profiles,custom:profile}});
      const api=window.yibiao.factory;
      const base=(await api.listTemplateVersions('software-design'))[0];
      const steps=base.stages.map(stage=>({id:stage.id,text:stage.instruction||''}));
      const template=await api.copyTemplate({sourceId:base.id,name:'桌面联调流程',stages:[
        ...steps.slice(0,4),
        {id:'optional_desktop_left',label:'接口核对',text:'接口核对'},
        {id:'optional_desktop_right',label:'异常核对',text:'异常核对',parallelWith:'optional_desktop_left'},
        ...steps.slice(4)
      ]});
      return api.create({title:'桌面联调任务',brief:'核对库存系统',templateId:template.id});
    })()`);
    const materialRef = require('node:crypto').randomUUID();
    const taskDirectory = path.join(root,'workspace','factory',taskId);
    const taskFile = path.join(taskDirectory,'task.json');
    const materialTask = JSON.parse(fs.readFileSync(taskFile,'utf-8'));
    materialTask.materials.push({ref:materialRef,name:'桌面资料核对.md',length:8});
    fs.writeFileSync(path.join(taskDirectory,materialRef+'.md'),'桌面核对正文内容','utf-8');
    fs.writeFileSync(taskFile,JSON.stringify(materialTask),'utf-8');
    // 此任务绕过列表直接经 API 创建，列表空闲时不会定时读取全部历史文档。
    await uiWait('document.querySelector("button[aria-label=刷新文档任务]:enabled")');
    await evaluate('document.querySelector("button[aria-label=刷新文档任务]").click()');
    const expectedTitle = (await task()).title;
    await uiWait('Array.from(document.querySelectorAll(".factory-task-link")).some(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ')');
    await evaluate('Array.from(document.querySelectorAll(".factory-task-link")).find(button=>button.textContent.trim()===' + JSON.stringify(expectedTitle) + ').click()');
    await uiWait('document.querySelector(".factory-task-heading h2")?.textContent === ' + JSON.stringify(expectedTitle));

    await uiWait('document.querySelector(".factory-material-row")');
    await button('预览正文');
    await uiWait('document.querySelector(".factory-material-preview pre")?.textContent === "桌面核对正文内容"');
    await button('移除');
    await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="取消").click()');
    assert.equal((await task()).materials.length,1);
    await button('移除');
    await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="移除资料").click()');
    await uiWait('!document.querySelector(".factory-material-row")');
    assert.equal((await task()).materials.length,0);
    await button('编辑要求');
    await uiWait('document.querySelector("section[aria-label=交付要求] textarea")');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).find(button=>button.textContent==="开始流程").disabled');
    await evaluate(`(() => { const field=document.querySelector('section[aria-label="交付要求"] textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'库存系统的修正验收要求'); field.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await button('保存要求');
    await uiWait('!document.querySelector("section[aria-label=交付要求] textarea")');
    assert.equal((await task()).brief,'库存系统的修正验收要求');
    await uiWait('document.querySelector(".factory-canvas-node")');
    assert.equal(await evaluate('document.querySelectorAll(".factory-canvas-node").length'),8);
    await evaluate('document.querySelectorAll(".factory-canvas-node")[5].click()');
    assert(await evaluate('document.querySelector(".factory-flow-inspector h3").textContent.includes("异常核对")'));
    await evaluate('document.querySelector("[aria-label=放大画布]").click()');
    assert(await evaluate('document.querySelector(".factory-canvas-tools").textContent.includes("110%")'));
    await evaluate('document.querySelector("[aria-label=重置缩放]").click()');
    assert(await evaluate('document.querySelector(".factory-task-next").textContent.includes("准备好资料")'));
    await uiWait('document.querySelector(".factory-preparation")');
    await evaluate('window.yibiao.config.load().then(config=>window.yibiao.config.save({...config,api_key:"",text_model_profiles:{...config.text_model_profiles,custom:{...config.text_model_profiles.custom,api_key:""}}}))');
    await button('开始流程');
    await uiWait('document.body.textContent.includes("尚未填写文本模型密钥")');
    assert.equal((await task()).status,'ready');
    assert.equal(calls.length,0);
    await evaluate('window.yibiao.config.load().then(config=>window.yibiao.config.save({...config,api_key:"local-check",text_model_profiles:{...config.text_model_profiles,custom:{...config.text_model_profiles.custom,api_key:"local-check"}}}))');
    await button('开始流程');
    await waitFor(() => Boolean(releaseFirst), '首个模型请求');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent==="暂停流程")');
    await uiWait('document.querySelector(".factory-task-next").textContent.includes("正在处理")');
    await button('暂停流程');
    await waitFor(async () => (await task()).status === 'pausing', '暂停请求');
    releaseFirst();
    await waitFor(async () => (await task()).status === 'paused', '步骤边界暂停');
    const paused = await task();
    assert.equal(paused.cursor, 1);
    assert.equal(paused.attempts[0].status, 'completed');
    socket.close();
    await stop(electron);
    electron = launch();
    await connect(debugPort);
    await openTask();
    assert.equal((await task()).status, 'paused');
    await button('继续流程');
    await uiWait('document.querySelector(".factory-status")?.textContent==="待确认"');
    await button('确认通过');
    await uiWait('document.querySelector(".factory-status")?.textContent==="运行中断"');
    const failed = await task();
    const saved = failed.current.optional_desktop_left;
    assert(saved);
    assert.equal(failed.attempts.at(-1).status, 'failed');
    await button('重试未完成分支');
    await uiWait('document.querySelector(".factory-status")?.textContent==="待确认"');
    assert.equal((await task()).current.optional_desktop_left, saved);
    const firstDraft = (await task()).current.draft;
    await evaluate(`(() => {
      const textarea=document.querySelector('.factory-form textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'补充异常边界');
      textarea.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await uiWait('document.querySelector(".factory-document-quality")');
    await button('将规范缺项填入返工意见');
    await uiWait('document.querySelector(".factory-form textarea")?.value.includes("项目文档规范") || document.querySelector(".factory-form textarea")?.value.includes("软件设计说明书规范")');
    const expectedReviewNote=await evaluate('document.querySelector(".factory-form textarea").value');
    assert(expectedReviewNote.includes('补充异常边界'));
    assert(expectedReviewNote.includes('缺少章节'));
    await button('将规范缺项填入返工意见');
    assert.equal(await evaluate('document.querySelector(".factory-form textarea").value'),expectedReviewNote);
    await button('保存复核意见');
    await waitFor(async () => (await task()).reviewDraft?.note === expectedReviewNote, '复核意见落盘');
    const savedReviewId=(await task()).reviewId;
    socket.close();
    await stop(electron);
    electron=launch();
    await connect(debugPort);
    await openTask();
    await uiWait('document.querySelector(".factory-form textarea")?.value === ' + JSON.stringify(expectedReviewNote));
    assert.equal((await task()).reviewId,savedReviewId);
    await button('退回修改');
    await waitFor(async () => { const value = await task(); return value.status === 'waiting' && value.current.draft !== firstDraft; }, '返工完成');
    await uiWait('document.querySelector(".factory-task-next").textContent.includes("轮到你验收")');
    await evaluate(`(() => { const select=document.querySelector('#factory-version'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,${JSON.stringify(firstDraft)}); select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await uiWait('document.querySelector(".factory-review-version-notice")');
    assert(await evaluate('!Array.from(document.querySelectorAll(".factory-document-quality button")).some(button=>button.textContent==="将规范缺项填入返工意见")'));
    assert(await evaluate('Array.from(document.querySelectorAll(".factory-form button")).find(button=>button.textContent==="确认通过").disabled'));
    await button('返回本轮待审产物');
    await uiWait('!document.querySelector(".factory-review-version-notice")');
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".factory-form button")).find(button=>button.textContent==="确认通过").disabled'),false);
    for (const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",' + JSON.stringify(theme) + ')');
      const style=await evaluate('(() => { const element=document.querySelector(".factory-task-next"); const style=getComputedStyle(element); return {color:style.color,background:style.backgroundColor,width:element.clientWidth,scroll:element.scrollWidth}; })()');
      assert(style.color && style.background);
      assert(style.scroll <= style.width + 1);
    }
    await button('运行记录');
    await uiWait('Array.from(document.querySelectorAll(".factory-history-actions button")).some(button=>button.textContent==="对比此次返工")');
    await button('对比此次返工');
    assert.equal(await evaluate('document.querySelectorAll(".factory-diff-controls select")[0].value'), firstDraft);
    assert(await evaluate('document.querySelector(".factory-run-detail-nav [aria-pressed=true]").textContent==="产物与复核"'));
    assert(await evaluate('document.querySelector(".factory-diff-reviews").textContent.includes("补充异常边界")'));
    await button('确认通过');
    await uiWait('document.querySelector(".factory-status")?.textContent==="已验收"');
    assert.equal((await task()).status, 'completed');
    assert(await evaluate('document.querySelector(".factory-task-next").textContent.includes("已验收，准备导出交付")'));
    await button('查看交付清单');
    assert(await evaluate('!document.querySelector(".factory-delivery-checklist").closest("[hidden]")'));
    assert(await evaluate('document.querySelector(".factory-delivery-checklist").textContent.includes("导出 Word")'));
    await button('返回任务列表');
    await uiWait('document.querySelector(".factory-run-table")');
    assert(await evaluate('document.querySelector(".factory-run-table").textContent.includes("已验收")'));
    holdNext = true;
    taskId = await evaluate(`window.yibiao.factory.create({title:'中断恢复联调',brief:'验证运行中退出',templateId:'software-design'})`);
    await evaluate('window.yibiao.factory.start(' + JSON.stringify(taskId) + ')');
    await waitFor(() => Boolean(releaseInterrupted), '运行中断前请求');
    socket.close();
    await stop(electron);
    releaseInterrupted();
    electron = launch();
    await connect(debugPort);
    await openTask();
    const recovered = await task();
    assert.equal(recovered.status, 'failed');
    assert.equal(recovered.attempts.at(-1).status, 'interrupted');
    assert.equal(recovered.attempts.at(-1).durationMs, undefined);
    await button('重试当前步骤');
    await uiWait('document.querySelector(".factory-status")?.textContent==="待确认"');
    assert.deepEqual((await task()).attempts.filter(attempt=>attempt.stage==='analysis').map(attempt=>attempt.status), ['interrupted','completed']);
    await button('复制为新任务');
    await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="创建任务副本").click()');
    await uiWait('document.querySelector(".factory-task-heading h2")?.textContent.endsWith("副本")');
    await uiWait('document.querySelector(".factory-status")?.textContent === "待运行"');
    await button('返回任务列表');
    await uiWait('document.querySelector(".factory-task-summary")');
    await evaluate('Array.from(document.querySelectorAll(".factory-task-summary button")).find(button=>button.textContent.includes("待我复核")).click()');
    await uiWait('Array.from(document.querySelectorAll(".factory-run-table tbody .factory-status")).every(item=>item.textContent==="待确认")');
    truncateNext = true;
    taskId = await evaluate(`window.yibiao.factory.create({title:'截断结果拦截验收',brief:'检查输出完整性',templateId:'software-design'})`);
    await evaluate('window.yibiao.factory.start(' + JSON.stringify(taskId) + ')');
    await waitFor(async () => (await task()).status === 'failed','截断响应拦截');
    const truncated = await task();
    assert(truncated.error.includes('截断'));
    assert.equal(Object.keys(truncated.outputs).length,0);
    assert.equal(truncated.attempts.at(-1).status,'failed');
    await openTask();
    await uiWait('document.querySelector(".factory-truncation-help")?.textContent.includes("提高输出上限")');
    taskId = await evaluate(`window.yibiao.factory.create({title:'需求规格联调',brief:'普通用户只能查询库存，沿用REQ-001编号',templateId:'requirements-spec'})`);
    await evaluate('window.yibiao.factory.start(' + JSON.stringify(taskId) + ')');
    await waitFor(async ()=>(await task()).status==='waiting','需求范围确认');
    await openTask();
    await button('确认通过');
    await waitFor(async ()=>{const value=await task();return value.status==='waiting' && value.template.stages[value.cursor].id==='final-review';},'需求规格验收');
    await uiWait('document.querySelector(".factory-detail-pane:not([hidden]) .factory-form h3")?.textContent === "验收需求规格说明"');
    await button('确认通过');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent==="基于需求规格新建设计任务")');
    await button('基于需求规格新建设计任务');
    await uiWait('document.querySelector("textarea[name=brief]")?.value.includes("沿用需求编号")');
    assert(await evaluate('document.querySelector(".factory-create-layout").textContent.includes("固定验收版本")'));
    await button('创建任务');
    await uiWait('document.querySelector(".factory-material-manager")?.textContent.includes("引用已验收需求规格")');
    assert(await evaluate('document.querySelector(".factory-task-heading h2").textContent.includes("软件设计")'));
    taskId = await evaluate('(async()=>{const items=await window.yibiao.factory.list();return items.find(item=>item.title.includes("软件设计")).id;})()');
    await evaluate('window.yibiao.factory.start(' + JSON.stringify(taskId) + ')');
    await waitFor(async ()=>(await task()).status==='waiting','设计提纲确认');
    await openTask();
    await button('确认通过');
    await waitFor(async ()=>{const value=await task();return value.status==='waiting' && value.template.stages[value.cursor].id==='final-review';},'设计来源核对');
    await button('产物与复核');
    await uiWait('document.querySelector(".factory-document-quality")?.textContent.includes("来源编号核对")');
    assert(await evaluate('document.querySelector(".factory-document-quality").textContent.includes("编号出现不代表")'));
    await uiWait('document.querySelector(".factory-reference-evidence")?.textContent.includes("REQ-001")');
    await evaluate('Array.from(document.querySelectorAll(".factory-reference-evidence summary")).find(item=>item.textContent.includes("REQ-001")).click()');
    assert(await evaluate('document.querySelector(".factory-reference-evidence").textContent.includes("来源快照依据") && document.querySelector(".factory-reference-evidence").textContent.includes("同一行用例候选：TC-001")'));

    } else {
      await openTask();
      await evaluate(`(async()=>{const config=await window.yibiao.config.load();const profile={api_key:'local-check',base_url:'http://127.0.0.1:${model.address().port}/v1',model_name:'desktop-check',concurrency_limit:4};await window.yibiao.config.save({...config,text_model_provider:'custom',...profile,text_model_profiles:{...config.text_model_profiles,custom:profile}});})()`);
    }
    await uiWait('document.querySelector(".factory-page .factory-flow-back")');
    await button('返回流程任务');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="新建需求")');
    assert(!await evaluate('Array.from(document.querySelectorAll(".modern-subnav button")).some(button=>button.textContent.trim()==="开发工作区")'));
    const requirementScreenshots=fs.mkdtempSync(path.join(os.tmpdir(),'需求主线界面检查-'));
    async function captureRequirement(name) {
      await evaluate('(()=>{Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click();for(const close of document.querySelectorAll("[aria-label=关闭提示]"))close.click();})()');
      await evaluate('(()=>{for(const animation of document.getAnimations()){if(animation.effect?.getTiming().iterations!==Infinity){try{animation.finish()}catch{}}}})()');
      const layout=await evaluate('(()=>{const node=document.querySelector(".factory-req-dialog[role=dialog]")||document.querySelector(".factory-requirement-page,.factory-document-page,.factory-chat-page,.factory-resources-page");return {overflow:node.scrollWidth>node.clientWidth+1,width:node.getBoundingClientRect().width,viewport:innerWidth};})()');
      assert(!layout.overflow&&layout.width<=layout.viewport,'需求界面不横向溢出：'+name);
      const clipping = await evaluate(`(() => {
        const issues=[];
        for(const node of document.querySelectorAll('.factory-sop-node')) {
          const box=node.getBoundingClientRect();
          for(const child of node.children) {const rect=child.getBoundingClientRect();if(rect.top<box.top+7||rect.bottom>box.bottom-7||child.scrollHeight>child.clientHeight+1)issues.push('节点文字裁切:'+node.textContent);}
        }
        const dialog=document.querySelector('.factory-req-dialog');
        if(dialog) {
          for(const label of dialog.querySelectorAll('label')) {
            const box=label.getBoundingClientRect();
            for(const control of label.querySelectorAll('input,select,textarea')) {
              const rect=control.getBoundingClientRect();
              if(rect.width===0)continue;
              if(rect.bottom>box.bottom+1||rect.top<box.top-1)issues.push('表单行裁切:'+control.getAttribute('aria-label'));
              if(!['checkbox','radio'].includes(control.type)&&control.tagName!=='TEXTAREA'&&rect.height<38)issues.push('输入框高度不足:'+control.getAttribute('aria-label'));
            }
          }
          const actions=dialog.querySelector('.app-dialog-actions');
          const buttons=actions?[...actions.querySelectorAll('button')]:[];
          if(dialog.matches('.factory-git-dialog:has(form),.factory-role-dialog')) {
            const save=actions.querySelector('button[type=submit]');
            if(!save||!save.form)issues.push('固定保存按钮未关联表单');
          }

          for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++) {
            const a=buttons[i].getBoundingClientRect(),b=buttons[j].getBoundingClientRect();
            if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)issues.push('底部按钮重叠');
          }
        }
        for(const row of document.querySelectorAll('.factory-git-managed-row,.factory-role-list button'))if(row.scrollWidth>row.clientWidth+1)issues.push('列表长文本横向溢出');
        const pane=document.querySelector('.factory-sop-properties');
        if(pane) {
          const children=[...pane.children];
          for(let i=1;i<children.length;i++)if(children[i].getBoundingClientRect().top<children[i-1].getBoundingClientRect().bottom+10)issues.push('属性行间距不足:'+i);
          for(const label of pane.querySelectorAll('label')) {
            const box=label.getBoundingClientRect();
            for(const control of label.querySelectorAll('input,select,textarea'))if(control.getBoundingClientRect().bottom>box.bottom+1)issues.push('控件超出表单行:'+control.getAttribute('aria-label'));
          }
        }
        return issues;
      })()`);
      assert.deepEqual(clipping,[], '文字和表单行不裁切、不重叠：'+name);
      const spacing = await evaluate(`(() => {
        const issues=[];
        const body=document.querySelector('.factory-coding-model-body');
        if(body) {
          const rows=[...body.children];
          for(let i=1;i<rows.length;i++)if(rows[i].getBoundingClientRect().top-rows[i-1].getBoundingClientRect().bottom<0)issues.push('编程模型区块间距:'+i);
          const footer=body.querySelector('.factory-coding-model-footer');
          if(parseFloat(getComputedStyle(footer).paddingTop)<16)issues.push('模型操作区留白不足');
          const card=body.closest('.app-dialog-card,.factory-resource-surface'), cardRect=card.getBoundingClientRect();for(const button of footer.querySelectorAll('button')){const rect=button.getBoundingClientRect();if(rect.top<cardRect.top||rect.bottom>cardRect.bottom-20||rect.left<cardRect.left||rect.right>cardRect.right)issues.push('模型操作按钮超出配置面板');}

          if(footer.querySelector('.factory-coding-model-actions').getBoundingClientRect().top-footer.querySelector('.factory-field-hint').getBoundingClientRect().bottom<12)issues.push('提示与按钮间距');
        }
        const nav=document.querySelector('.factory-document-nav');
        if(nav) {
          const header=document.querySelector('.factory-document-page .factory-header');
          if(header.getBoundingClientRect().top-nav.getBoundingClientRect().bottom<20)issues.push('文档导航与标题间距');
          const items=[...nav.children];
          for(let i=1;i<items.length;i++){const a=items[i-1].getBoundingClientRect(),b=items[i].getBoundingClientRect();if(Math.abs(a.top-b.top)<2&&b.left-a.right>16)issues.push('文档导航异常拉散');}
        }
        return issues;
      })()`);
      assert.deepEqual(spacing,[], '区块与操作间距：'+name);
      const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(requirementScreenshots,name+'.png'),Buffer.from(shot.data,'base64'));
    }
    await captureRequirement('需求列表-空状态');
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-resources'});
    await uiWait('document.querySelector(".factory-resource-nav")');
    await button('模型与开发执行器');await uiWait('document.querySelector(".factory-execution-body")');
    await button('添加文本模型');
    await uiWait('document.querySelector(".factory-model-manual-toggle")');
    await button('手动填写模型名称');await uiWait('document.querySelector("input[aria-label=编程模型名称]")');
    await evaluate('(()=>{for(const [label,value]of Object.entries('+JSON.stringify({'模型配置名称':'统一设计模型','编程模型名称':'role-desktop-model','编程模型服务地址':'http://127.0.0.1:'+model.address().port+'/v1','编程模型密钥':'local-role-model-fixture'})+')){const input=Array.from(document.querySelectorAll("input")).find(input=>input.getAttribute("aria-label")===label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));}})()');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('统一模型编辑-'+width);}
    await button('保存模型配置');await uiWait('Array.from(document.querySelectorAll(".factory-coding-model-footer button:enabled")).some(b=>b.textContent.trim()==="测试已保存的模型")');
    await button('测试已保存的模型');await uiWait('document.querySelector(".factory-coding-model-footer")?.textContent.includes("连接检测通过")');await button('返回配置列表');await uiWait('document.querySelector(".factory-execution-list")');
    const modelResourceId=await evaluate('(async()=>{const entries=await window.yibiao.factory.executionResources();return entries.find(item=>item.name==="统一设计模型").id})()');
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=默认文本模型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,'+JSON.stringify(modelResourceId)+');select.dispatchEvent(new Event("change",{bubbles:true}));})()');await button('保存默认配置');await uiWait('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="保存默认配置")?.disabled');
    await button('添加开发CLI');await uiWait('document.querySelector("input[aria-label=开发CLI配置名称]")');
    await evaluate('(()=>{const input=document.querySelector("input[aria-label=开发CLI配置名称]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"仅开发Codex");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
    for(const executor of ['gemini','qwen','opencode']){
      await evaluate('(()=>{const select=document.querySelector("select[aria-label=开发CLI程序]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,'+JSON.stringify(executor)+');select.dispatchEvent(new Event("change",{bubbles:true}));})()');
      assert(await evaluate('document.querySelector(".factory-execution-form").textContent.includes("角色MCP")'),'新CLI显示MCP使用说明');
      for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('开发CLI说明-'+executor+'-'+width);}
    }
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=开发CLI程序]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"codex");select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('开发执行器配置-'+width);}
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=开发CLI运行环境]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"docker");select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await captureRequirement('可选Docker开发执行器');
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=开发CLI运行环境]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"native");select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await button('保存开发CLI');await uiWait('document.querySelector(".factory-execution-list")');
    await button('检测CLI');await uiWait('!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="检测CLI")?.disabled');
    for(const width of [1280,1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('模型与开发执行器-'+width);}
    await button('技能与 MCP');await uiWait('document.querySelector(".factory-skill-library-tools summary[aria-label=添加技能]")');
    await evaluate('document.querySelector(".factory-skill-library-tools summary[aria-label=添加技能]").click()');
    await button('新建技能');await uiWait('document.querySelector("textarea[aria-label=Skill指令]")');
    await evaluate(`(()=>{for(const [label,value]of Object.entries({'工具资产名称':'个人设计技能','工具资产用途':'统一规范，复用于设计角色'})){const input=document.querySelector('input[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}const text=document.querySelector('textarea[aria-label="Skill指令"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(text,'# 设计规范\\nDESKTOP_SKILL：设计应覆盖异常与验证条件。');text.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('Skill目录编辑-'+width);}
    await button('保存Skill');await uiWait('document.querySelector(".factory-asset-list")?.textContent.includes("个人设计技能")');
    await evaluate('(async()=>{const data=await window.yibiao.factory.roleAssetsList();const item=data.skills.find(item=>item.name==="个人设计技能"),value=await window.yibiao.factory.roleAssetGet({kind:"skill",id:item.id});await window.yibiao.factory.roleSkillSave({...value,expectedRevision:value.revision,files:'+JSON.stringify([{path:'references/验收规范.md',content:'# 验收规范\n列出可验证的条件。',hash:require('node:crypto').createHash('sha256').update('# 验收规范\n列出可验证的条件。').digest('hex')}])+ '});})()');
    await evaluate('Array.from(document.querySelectorAll(".factory-asset-list button")).find(b=>b.textContent.includes("个人设计技能")).click()');
    await uiWait('document.querySelector(".factory-skill-package-files button:enabled span")?.textContent==="references/验收规范.md"');
    await evaluate('document.querySelector(".factory-skill-package-files button").click()');
    await uiWait('document.querySelector(".factory-skill-package-reader pre")?.textContent.includes("列出可验证的条件")');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-skill-package-reader").scrollIntoView({block:"center"})');await captureRequirement('Skill附件预览-'+width);}
    await button('预览Markdown');await captureRequirement('Skill正文预览');
    await button('返回工具目录');await uiWait('document.querySelector(".factory-skill-library-tools")');
    await button('MCP 服务');
    await uiWait('Array.from(document.querySelectorAll(".factory-assets-body button")).some(b=>b.textContent.trim()==="新建MCP服务")');
    await button('新建MCP服务');await uiWait('document.querySelector("input[aria-label=MCP服务地址]")');
    await evaluate('(()=>{for(const [label,value]of Object.entries('+JSON.stringify({'工具资产名称':'本地只读规范','工具资产用途':'检测与调用联调','MCP服务地址':'http://127.0.0.1:'+model.address().port+'/mcp'})+')){const input=document.querySelector("input[aria-label="+JSON.stringify(label)+"]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));}})()');
    await button('保存MCP');await uiWait('Array.from(document.querySelectorAll(".factory-resource-actions button:enabled")).some(b=>b.textContent.trim()==="检测工具")');await button('检测工具');await uiWait('document.querySelector(".factory-mcp-catalog")?.textContent.includes("lookup")');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-mcp-catalog").scrollIntoView({block:"center"})');await captureRequirement('MCP检测目录-'+width);}
    desktopMcpId=await evaluate('(async()=>{const data=await window.yibiao.factory.roleAssetsList();return data.mcpServers.find(item=>item.name==="本地只读规范").id})()');
    await button('返回工具目录');await uiWait('document.querySelector(".factory-skill-library-tools")');
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-tasks'});
    await uiWait('document.querySelector(".factory-page[data-view=tasks]")');
    const writeSop=await evaluate('(async()=>{const api=window.yibiao.factory;const role=await api.rolesSave({name:"外部写入复核测试",description:"",kind:"text",executor:"model",artifactPath:"requirement.md",prompt:"根据{{input}}编制{{artifact}}",mcpToolRefs:[{serverId:'+JSON.stringify(desktopMcpId)+',toolNames:["mutate"]}]});const id=await api.sopCopy({id:"generic-product-delivery"});const record=await api.sopGet(id),node=record.draft.workflow.nodes.find(node=>node.id==="clarify");record.draft.roles[record.draft.roles.findIndex(item=>item.id===node.agentId)]={...role,id:node.agentId};const saved=await api.sopSave({id,expectedRevision:record.revision,draft:record.draft});await api.sopPublish({id,expectedRevision:saved.revision});return id;})()');
    for(const decision of ['approve','deny','cancel']){
      const before=desktopWriteCalls;
      const id=await evaluate('window.yibiao.factory.requirementCreate('+JSON.stringify({title:'工具复核-'+decision,description:'WRITE_REVIEW_DESKTOP',sourceMode:'new',workflowId:writeSop})+')');await evaluate('window.yibiao.factory.requirementStart({id:'+JSON.stringify(id)+'})');
      await uiWait('document.querySelector(".factory-mcp-review-entry")?.textContent.includes("项待处理")');assert.equal(desktopWriteCalls,before,'复核前没有写入');
      await evaluate('document.querySelector(".factory-mcp-review-entry button").click()');await uiWait('document.querySelector(".factory-mcp-review-body article pre")');
      for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('可写工具复核-'+decision+'-'+width);}
      if(decision==='cancel')await evaluate('window.yibiao.factory.requirementStop({id:'+JSON.stringify(id)+'})');else await button(decision==='approve'?'允许本次调用':'拒绝本次调用');
      await uiWait('!document.querySelector(".factory-mcp-review-body")?.textContent.includes("待你复核")');
      if(decision==='approve')await waitFor(()=>desktopWriteCalls===before+1,'允许后实际外部写入');else assert.equal(desktopWriteCalls,before,'拒绝或取消未写入');
      await button('关闭');await uiWait('!document.querySelector(".factory-mcp-review-dialog")');
      await evaluate('(async()=>{const api=window.yibiao.factory;const task=await api.requirementGet('+JSON.stringify(id)+');if(["running","waiting"].includes(task.status))await api.requirementStop({id:task.id});})()');
    }

    await evaluate('window.yibiao.factory.rolesSave('+JSON.stringify({name:'PersonalArchitectureRole'+ 'LongName'.repeat(6),description:'ContinuousLongDescription'.repeat(8),prompt:'参考{{input}}与{{repository}}，写入{{artifact}}。',executor:'inherit',artifactPath:'*'})+')');
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-resources'});
    await uiWait('document.querySelector(".factory-role-library .factory-role-add:enabled")');
    await evaluate('document.querySelector(".factory-role-add").click()');
    await uiWait('document.querySelector("input[aria-label=角色名称]")');
    await evaluate('document.querySelector(".factory-role-bindings summary").click()');
    await evaluate(`(()=>{for(const [label,value]of Object.entries({'角色名称':'个人设计规范角色','角色用途':'桌面复用验证','角色适用产物':'design.md'})){const input=Array.from(document.querySelectorAll('input')).find(input=>input.getAttribute('aria-label')===label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}const prompt=document.querySelector('textarea[aria-label=角色指令]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(prompt,'阅读requirement.md，编制{{artifact}}，任务{{input}}，仓库{{repository}}。角色快照标记DESKTOP_ROLE。');prompt.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    assert(!await evaluate('document.querySelector(".factory-role-library").textContent.includes("仅开发Codex")'),'文本角色不能选择CLI');
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=角色类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"development");select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    assert(await evaluate('document.querySelector("select[aria-label=角色执行配置]").textContent.includes("仅开发Codex")'),'开发角色可见CLI配置');await captureRequirement('仅开发角色可选CLI');
    const nativeCli=await evaluate('(async()=>{const entries=await window.yibiao.factory.executionResources();return entries.find(item=>item.name==="仅开发Codex")})()');
    if(nativeCli?.tested&&nativeCli.mcp?.available){
      await evaluate('(()=>{const select=document.querySelector("select[aria-label=角色执行配置]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,'+JSON.stringify(nativeCli.id)+');select.dispatchEvent(new Event("change",{bubbles:true}));})()');
      await evaluate(`document.querySelector('.factory-role-mcp-picker').open=true;document.querySelector('input[aria-label="绑定MCP 本地只读规范 lookup"]').click()`);
      assert(await evaluate(`document.querySelector('input[aria-label="绑定MCP 本地只读规范 lookup"]').checked`),'开发CLI可绑定已检测只读MCP');
      assert.equal(await evaluate(`document.querySelector('input[aria-label="绑定MCP 本地只读规范 mutate"]').disabled`),false,'开发CLI可绑定需复核的可写工具');await evaluate(`document.querySelector('input[aria-label="绑定MCP 本地只读规范 mutate"]').click()`);assert(await evaluate(`document.querySelector('.factory-role-tools').textContent.includes('断线或停止')`));

      for(const theme of ['classic','aurora','dark'])for(const width of [1024,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-role-tools").scrollIntoView({block:"center"})');await captureRequirement('CLI角色原生MCP-'+theme+'-'+width);}
      await evaluate(`document.querySelector('input[aria-label="绑定MCP 本地只读规范 lookup"]').click();document.querySelector('input[aria-label="绑定MCP 本地只读规范 mutate"]').click()`);
    }
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=角色类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"text");select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await evaluate('(()=>{const input=document.querySelector("input[aria-label=角色适用产物]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"design.md");input.dispatchEvent(new Event("input",{bubbles:true}));})()');

    assert.equal(await evaluate('document.querySelectorAll(".factory-role-library input[type=password]").length'),0,'角色不重复填写模型密钥');
    await evaluate('(()=>{const select=document.querySelector("select[aria-label=角色执行配置]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,'+JSON.stringify(modelResourceId)+');select.dispatchEvent(new Event("change",{bubbles:true}));})()');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector("select[aria-label=角色执行配置]").scrollIntoView({block:"center"})');await captureRequirement('角色选择统一配置-'+width);}
    await evaluate(`document.querySelector('input[aria-label="绑定Skill 个人设计技能"]').click()`);
    await evaluate('document.querySelector(".factory-role-mcp-picker").open=true');
    await evaluate(`document.querySelector('input[aria-label="绑定MCP 本地只读规范 lookup"]').click()`);
    assert.equal(await evaluate('document.querySelectorAll("input[aria-label*=mutate]").length'),1,'可写工具显示个人复核说明');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-role-tools").scrollIntoView({block:"center"})');await captureRequirement('角色绑定技能工具-'+width);}
    await button('保存角色');await uiWait('Array.from(document.querySelectorAll(".factory-role-library button")).some(button=>button.textContent.trim()==="移出角色")');
    const roleId=await evaluate('(async()=>{const roles=await window.yibiao.factory.rolesList();return roles.find(role=>role.name==="个人设计规范角色").id})()');
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    for(const section of ['factory-documents','factory-document-templates','factory-document-review','factory-document-archive']) {
      await send('Page.navigate',{url:rendererUrl+'/?section='+section});await uiWait('document.querySelector(".factory-document-nav")');assert(await evaluate('document.querySelector(".modern-breadcrumb")?.textContent.includes("软件工厂") || document.querySelector("[aria-label=当前位置]")?.textContent.includes("软件工厂")'),'历史文档保持软件工厂导航归属');
      for(const width of [1280,520]) {await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('历史文档导航-'+section+'-'+width);}
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-templates'}); await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(b=>b.textContent.trim()==="编辑个人副本")'); assert.equal(await evaluate('Array.from(document.querySelectorAll("a")).filter(a=>a.href.includes("github.com/Tencent/LoopForge")).length'),0,'模板无源码仓库跳转');
    const toggleSteps = () => evaluate("document.querySelector('.factory-catalog-steps').click()");
    await toggleSteps();
    await uiWait("document.querySelector('.factory-catalog-steps[aria-expanded=true]')");
    assert(await evaluate(`(() => {
      const item=document.querySelector('.factory-catalog-item');
      const steps=item.querySelectorAll('.factory-catalog-outline li');
      const counts=['.factory-catalog-version','.factory-catalog-count','.factory-catalog-approvals'].map(selector=>getComputedStyle(item.querySelector(selector)).color);
      const center=selector=>{const rect=item.querySelector(selector).getBoundingClientRect();return rect.top+rect.height/2};
      return steps.length===Number(item.querySelector('.factory-catalog-count').textContent) &&
        item.querySelectorAll('[data-review=true]').length===Number(item.querySelector('.factory-catalog-approvals').textContent) &&
        new Set(counts).size===3 && Math.abs(center('.factory-catalog-version')-center('.factory-catalog-steps'))<2;
    })()`),'模板数字应分色，版本居中，折叠区与摘要数量一致');
    await toggleSteps();
    await uiWait("!document.querySelector('.factory-catalog-outline')");
    await button('预览模板');await uiWait('document.querySelector(".factory-template-preview-body li")');
    assert(await evaluate('document.querySelector(".factory-template-preview-body").textContent.includes("requirement.md")'),'本地模板显示阶段产物');
    await evaluate("document.querySelectorAll('.factory-sop-stage-details li button')[2].click()");
    await uiWait("document.querySelector('.factory-template-stage h3')?.textContent==='开发实现'");
    await button('流程图');
    await uiWait("document.querySelector('.factory-sop-readonly')");
    await button('阶段与角色');
    await uiWait("document.querySelector('.factory-template-stage h3')?.textContent==='开发实现'");
    await captureRequirement('本地模板预览');await button('关闭预览');
    await button('编辑个人副本');
    await uiWait('document.querySelector(".factory-sop-dialog input[aria-label=标准流程名称]")');
    await evaluate(`(()=>{const input=document.querySelector('input[aria-label="标准流程名称"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'个人辅助检查标准流程');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);

    assert.equal(await evaluate("getComputedStyle(document.querySelector('.factory-sop-properties textarea[aria-label=标准流程角色指令]')).fontSize"), '12px');
    const addSopNode = async label => {
      await button('新增节点');
      await uiWait('document.querySelector(".factory-sop-add-options button")');
      await button(label);
      await uiWait('!document.querySelector(".factory-sop-add-options")');
    };
    await addSopNode('新增预览节点');await uiWait(`document.querySelector('input[aria-label="静态预览目录"]')`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('静态预览节点配置-'+width);}
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="预览类型"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'development');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await uiWait(`document.querySelector('input[aria-label="开发预览脚本"]')`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('input[aria-label="开发预览脚本"]').scrollIntoView({block:'center'})`);await captureRequirement('开发服务节点配置-'+width);}
    await button('移除预览节点');
    await evaluate(`document.querySelector('button[aria-label="编辑节点 方案设计"]').click()`);await uiWait(`document.querySelector('select[aria-label="节点角色库"]')`);
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="节点角色库"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,${JSON.stringify(roleId)});select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await button('应用到当前节点');await uiWait('document.querySelector(".factory-sop-properties")?.textContent.includes("已引用：个人设计规范角色")');
    await evaluate(`document.querySelector('button[aria-label="编辑节点 需求定型"]').click()`);
    await addSopNode('新增辅助节点'); await uiWait(`document.querySelector('button[aria-label="编辑节点 辅助处理"]')`);
    for(const width of [1512,1024,520]) { await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false}); for(const theme of ['classic','aurora','dark']) { await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')'); await captureRequirement('个人标准流程编辑-'+width+'-'+theme); } }
    await evaluate('document.querySelector(".factory-sop-properties").scrollIntoView({block:"end"})');
    await captureRequirement('个人标准流程属性-窄窗口');
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await evaluate(`(()=>{const viewport=document.querySelector('.factory-sop-viewport');viewport.scrollLeft=240;viewport.scrollTop=0;})()`);
    const dragPoint=await evaluate(`(()=>{const b=document.querySelector('button[aria-label="编辑节点 辅助处理"]').getBoundingClientRect();return{x:b.left+70,y:b.top+30};})()`);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...dragPoint,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:dragPoint.x+28,y:dragPoint.y+16,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:dragPoint.x+28,y:dragPoint.y+16,button:'left',clickCount:1});
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="标准流程执行前置节点"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'design');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await addSopNode('新增辅助节点');await uiWait(`document.querySelector('input[aria-label="与前一个辅助节点并行"]')`);
    await evaluate(`document.querySelector('input[aria-label="与前一个辅助节点并行"]').click()`);
    await evaluate(`document.querySelector('input[aria-label="与前一个辅助节点并行"]').scrollIntoView({block:'center'})`);await captureRequirement('并行组配置');
    await addSopNode('新增脚本节点');await uiWait(`document.querySelector('textarea[aria-label="标准流程脚本内容"]')`);
    await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="标准流程脚本内容"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,"const assert=require('node:assert/strict');assert.equal(require('./sum.cjs')(2,3),5);console.log('DESKTOP_SCRIPT 实际检查通过');");input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="标准流程执行前置节点"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'implement');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    assert.equal(await evaluate(`document.querySelectorAll('.factory-sop-properties select[aria-label="节点角色库"],.factory-sop-properties textarea[aria-label="标准流程角色指令"]').length`),0,'脚本节点不重复配置角色/模型');
    for(const theme of ['classic','aurora','dark'])for(const width of [1024,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('select[aria-label="脚本运行器"]').scrollIntoView({block:'start'})`);await captureRequirement('脚本节点-'+theme+'-'+width);}
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});


    await addSopNode('新增子流程');await uiWait(`document.querySelector('select[aria-label="子流程模板"]')?.textContent.includes('通用产品方案')`);
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="子流程模板"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'generic-product-delivery');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait(`document.querySelector('select[aria-label="子流程交接产物"]')?.textContent.includes('delivery.md')`);
    assert.equal(await evaluate(`document.querySelectorAll('.factory-sop-properties select[aria-label="节点角色库"],.factory-sop-properties textarea[aria-label="标准流程角色指令"]').length`),0,'子流程节点不重复配置模型或角色');
    for(const theme of ['classic','aurora','dark'])for(const width of [1024,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('select[aria-label="子流程模板"]').scrollIntoView({block:'start'})`);await captureRequirement('子流程配置-'+theme+'-'+width);}
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await button('保存草稿'); await uiWait('Array.from(document.querySelectorAll(".factory-sop-dialog button")).find(b=>b.textContent.trim()==="保存草稿")?.disabled && !Array.from(document.querySelectorAll(".factory-sop-dialog button")).find(b=>b.textContent.trim()==="发布版本")?.disabled');
    await button('发布版本');await button('确认发布 v1'); await uiWait('document.querySelector(".factory-sop-dialog")?.textContent.includes("已发布 1 个版本")');
    await evaluate(`(()=>{const input=document.querySelector('input[aria-label="标准流程用途说明"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'第二版：增加可追溯交付说明');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await button('版本比较');await uiWait('document.querySelector(".factory-sop-compare")?.textContent.includes("用途说明")');
    await button('返回流程编辑');await button('发布版本');await button('确认发布 v2');await uiWait('document.querySelector(".factory-sop-dialog")?.textContent.includes("已发布 2 个版本")');
    await button('版本比较');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('标准流程版本比较-'+width);}
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="比较目标版本"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'1');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait('document.querySelector(".factory-sop-compare")?.textContent.includes("没有内容或布局差异")');
    await button('返回流程编辑');await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    const personalSop=await evaluate('(async()=>{const list=await window.yibiao.factory.requirementWorkflows();return list.find(item=>item.name==="个人辅助检查标准流程");})()');assert(personalSop?.published);assert.equal(personalSop.nodes.length,12);
    const storedSop=await evaluate('window.yibiao.factory.sopGet('+JSON.stringify(personalSop.id)+')');assert(storedSop.draft.workflow.nodes.find(node=>node.id.startsWith('step_')).position.x>290,'节点拖动已持久化');assert(storedSop.draft.workflow.edges.some(edge=>edge.source==='design'&&edge.target.startsWith('step_')),'辅助节点执行前置已持久化');
    await button('关闭'); await uiWait('!document.querySelector(".factory-sop-dialog")');await send('Page.navigate',{url:rendererUrl+'/?section=factory-tasks'});await uiWait('Array.from(document.querySelectorAll("button")).some(b=>b.textContent.trim()==="新建需求")');
    console.log('个人标准流程桌面通过：复制、辅助/脚本节点、真实指针拖动、草稿、发布、三种宽度三主题画布及脚本配置。');

    await button('新建需求');
    await uiWait('document.querySelector("input[aria-label=需求标题]")');
    await captureRequirement('创建需求-弹窗');
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="需求标准流程"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,${JSON.stringify(personalSop.id)});select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await evaluate(`(()=>{const title=document.querySelector('input[aria-label="需求标题"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(title,'需求驱动加法交付');title.dispatchEvent(new Event('input',{bubbles:true}));const text=document.querySelector('textarea[aria-label="需求描述"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(text,'从零创建加法模块并测试');text.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const sourceLayout=await evaluate('(()=>{const label=document.querySelector(".factory-req-source label");const radio=label.querySelector("input").getBoundingClientRect();const text=label.querySelector("span").getBoundingClientRect();return {width:radio.width,inline:radio.right<=text.left,dialog:!!document.querySelector(".factory-req-dialog[role=dialog]")};})()');
    assert(sourceLayout.width<24&&sourceLayout.inline&&sourceLayout.dialog,'代码来源选项在紧凑弹窗内同行排版');
    assert.equal(await evaluate('document.querySelectorAll("select[aria-label=需求执行方式],input[type=password]").length'),0,'新建需求不重复配置执行器或模型');
    await button('创建需求');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="启动流程")');
    await button('启动流程');await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="启动流程").click()');

    const developmentTrigger = state => `document.querySelector('.factory-development-summary[data-development-plan="${state}"] [data-development-open]:enabled')`;
    const childReview = `Array.from(document.querySelectorAll('.factory-sub-sop-runs button')).some(button=>button.textContent==='进入子流程复核')`;
    await uiWait(developmentTrigger('ready'));
    await evaluate(developmentTrigger('ready')+'.click()');
    await uiWait('document.querySelector(".factory-development-modes input")');
    await evaluate('Array.from(document.querySelectorAll(".factory-development-modes label")).find(label=>label.textContent.includes("剩余")).click()');
    await uiWait('document.querySelector(".factory-development-dialog .factory-primary:enabled")?.textContent==="开发全部剩余模块"');
    await button('开发全部剩余模块');
    await uiWait('!document.querySelector(".factory-development-dialog")');
    for(let batch=0;batch<2;batch++){
      await uiWait(developmentTrigger('review')+' || '+childReview);
      if(await evaluate(childReview))break;
      await evaluate(developmentTrigger('review')+'.click()');
      await uiWait('document.querySelector(".factory-development-review-dialog .app-dialog-actions .factory-primary:enabled")');
      await evaluate('document.querySelector(".factory-development-review-dialog .app-dialog-actions .factory-primary").click()');
      await uiWait('!document.querySelector(".factory-development-dialog")');
    }
    await uiWait(childReview);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('.factory-sub-sop-runs').scrollIntoView({block:'center'})`);await captureRequirement('父流程等待子流程-'+width);}
    await button('进入子流程复核');await uiWait(`document.querySelector('.factory-sub-sop-parent')`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('子流程运行详情-'+width);}
    await button('进行复核');await uiWait(`document.querySelector('.factory-req-review')`);await captureRequirement('子流程个人复核');await button('复核通过并继续交付');
    await uiWait(`document.querySelector('.factory-req-detail-heading')?.textContent.includes('已完成')`);await button('返回父流程');
    await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="进行复核")');
    assert(await evaluate('!!document.querySelector(".factory-req-timeline")'),'节点进度独立呈现');
    for(const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
      await captureRequirement('运行详情-'+theme);
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await captureRequirement('运行详情-紧凑窗口');
    await send('Emulation.clearDeviceMetricsOverride');
    await button('进行复核');
    await uiWait('document.querySelector(".factory-req-review")');
    await captureRequirement('个人复核-弹窗');
    await button('复核通过并继续交付');
    await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("本地交付")');
    await captureRequirement('运行详情-交付完成');
    const requirement=await evaluate('(async()=>{const list=await window.yibiao.factory.requirementList();return window.yibiao.factory.requirementGet(list.find(item=>item.title==="需求驱动加法交付").id);})()');
    assert.equal(requirement.status,'completed');
    assert.equal(requirement.repository.category,'local');
    assert(desktopMcpCalls>0,'角色实际调用MCP');
    assert(desktopSkillLoaded && requirement.workspace.runs.some(run=>run.request?.includes('DESKTOP_ROLE') && run.loadedSkills?.some(skill=>skill.name==='个人设计技能')),'模型在设计角色运行中实际读取技能正文');
    assert.equal(requirement.workflow.id,personalSop.id);
    assert(requirement.workspace.runs.some(run=>run.request?.includes('DESKTOP_ROLE')));
    assert.equal(requirement.developmentPlan.batches.length,2);
    assert.equal(requirement.artifacts.length,12,'两批开发各保留一份实现记录');
    assert.equal(requirement.children.length,1);
    assert.equal(requirement.children[0].status,'completed');
    assert(requirement.artifacts.some(item=>item.childRequirementId===requirement.children[0].id));
    assert(requirement.workspace.runs.some(run=>run.kind==='script'&&run.exitCode===0&&run.output.includes('DESKTOP_SCRIPT')));
    assert(requirement.artifacts.some(item=>item.content.includes('DESKTOP_SCRIPT')));
    assert(requirement.artifacts.some(item=>item.nodeId.startsWith('step_')));
    assert(requirement.artifacts.findIndex(item=>item.nodeId==='design')<requirement.artifacts.findIndex(item=>item.nodeId.startsWith('step_')));
    assert(requirement.artifacts.findIndex(item=>item.nodeId.startsWith('step_'))<requirement.artifacts.findIndex(item=>item.nodeId==='implement'));
    assert.equal(requirement.attempts.filter(item=>item.projectId).length,2);
    assert.equal(new Set(requirement.attempts.filter(item=>item.projectId).map(item=>item.projectId)).size,2);
    assert(requirement.workspace.runs.some(item=>item.parentRunId&&item.exitCode===0));
    await evaluate(`Array.from(document.querySelectorAll('.factory-req-tabs button')).find(button=>button.textContent.startsWith('执行记录')).click()`);
    await uiWait('document.querySelector("select[aria-label=筛选执行阶段]")');
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label=筛选执行阶段]');select.value=Array.from(select.options).find(o=>o.text==='执行脚本').value;select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait(`document.querySelector('.factory-req-runs .factory-run-row[data-kind="script"]')`);
    await evaluate(`document.querySelector('.factory-req-runs .factory-run-row[data-kind="script"]').click()`);
    await uiWait(`document.querySelector('.factory-operation-dialog')?.textContent.includes('DESKTOP_SCRIPT')`);
    assert(await evaluate(`document.querySelector('.factory-operation-dialog').textContent.includes('退出码 0')`),'脚本执行记录展示真实退出码');
    for (const width of [1024,520]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});
      await captureRequirement('脚本实际执行记录-'+width);
    }
    await evaluate("document.querySelector('.factory-operation-dialog .app-dialog-close').click()");
    await uiWait("!document.querySelector('.factory-operation-dialog')");
    console.log('脚本操作记录通过，已核对分批开发交付、角色技能、脚本真实输出和退出码，并检查 1024 与 520 像素窗口。');
    await send('Emulation.clearDeviceMetricsOverride');

    const previewTask=await evaluate(`(async()=>{const api=window.yibiao.factory;const id=await api.sopCopy({id:'generic-backend-delivery'});let record=await api.sopGet(id);const list=[];const graph=record.draft.workflow;let next=graph.nodes.find(node=>!graph.edges.some(edge=>edge.target===node.id));while(next){list.push(next);const edge=graph.edges.find(edge=>edge.source===next.id);next=graph.nodes.find(node=>node.id===edge?.target);}record.draft.workflow.nodes=list;const at=list.findIndex(node=>node.id==='review');list.splice(at,0,{id:'build_preview',name:'构建预览',type:'script',maxAttempts:1,position:{x:40,y:40},script:{mode:'inline',runner:'node',file:'',args:[],timeoutSeconds:10,code:"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','<html><head></head><body>页面验收</body></html>','utf8');require('fs').writeFileSync('dev.cjs',String.fromCharCode(99,111,110,115,111,108,101,46,108,111,103,40,39,68,69,86,95,80,82,69,86,73,69,87,95,82,69,65,68,89,39,41,59,114,101,113,117,105,114,101,40,39,104,116,116,112,39,41,46,99,114,101,97,116,101,83,101,114,118,101,114,40,40,114,101,113,44,114,101,115,41,61,62,114,101,115,46,101,110,100,40,39,68,69,86,95,80,82,69,86,73,69,87,39,41,41,46,108,105,115,116,101,110,40,78,117,109,98,101,114,40,112,114,111,99,101,115,115,46,101,110,118,46,80,79,82,84,41,44,39,49,50,55,46,48,46,48,46,49,39,41),'utf8');const p=JSON.parse(require('fs').readFileSync('package.json','utf8'));p.scripts.dev='node dev.cjs';require('fs').writeFileSync('package.json',JSON.stringify(p),'utf8')"},artifactOutputs:[{name:'构建记录',path:'preview-build.md',mediaType:'text/markdown',required:true}]},{id:'preview_page',name:'页面预览',type:'preview',maxAttempts:1,position:{x:40,y:40},preview:{directory:'source/dist',entry:'index.html',spaFallback:true},artifactOutputs:[{name:'快照记录',path:'preview-output.md',mediaType:'text/markdown',required:true}]},{id:'dev_preview',name:'开发页面',type:'preview',maxAttempts:1,position:{x:40,y:40},preview:{kind:'development',script:'dev',preset:'generic',startupSeconds:15,directory:'source/dist',entry:'index.html'},artifactOutputs:[{name:'开发服务配置',path:'dev-preview.md',mediaType:'text/markdown',required:true}]});record.draft.workflow.edges=list.slice(1).map((node,i)=>({id:'p'+i,source:list[i].id,target:node.id,when:'success'}));record=await api.sopSave({id,expectedRevision:record.revision,draft:record.draft});await api.sopPublish({id,expectedRevision:record.revision});const task=await api.requirementCreate({title:'静态预览删除验收',description:'实现加法并生成页面',workflowId:id,sourceMode:'new'});await api.requirementStart({id:task});return task;})()`);
    async function reachReview(id, label) {
      await waitFor(async () => {
        const item = await evaluate('window.yibiao.factory.requirementGet(' + JSON.stringify(id) + ')');
        if (item.status === 'failed') throw Error(item.error);
        // 只推进本次创建的测试任务，完成分批开发后再等待个人复核。
        const plan = item.developmentPlan;
        if (item.status === 'paused' && !item.pendingDecision && plan && ['ready','review'].includes(plan.status)) {
          assert(!item.developmentCheckFailures?.length, '样例的开发批次检查须通过');
          const input = {id, expectedRevision: plan.revision, action: plan.status === 'ready' ? 'start' : 'approve', mode: 'all'};
          await evaluate('window.yibiao.factory.requirementDevelopmentUpdate(' + JSON.stringify(input) + ')');
        }
        return item.status === 'waiting';
      }, label);
    }
    await reachReview(previewTask, '静态预览任务完成');

    await send('Page.navigate',{url:rendererUrl+'/?section=factory-tasks'});await uiWait(`Array.from(document.querySelectorAll('.factory-requirement-row')).some(row=>row.textContent.includes('静态预览删除验收'))`);
    await evaluate(`Array.from(document.querySelectorAll('.factory-requirement-row')).find(row=>row.textContent.includes('静态预览删除验收')).click()`);await uiWait(`document.querySelector('.factory-task-preview-trigger')`);
    await evaluate(`document.querySelector('.factory-task-preview-trigger').click()`);
    await uiWait(`document.querySelector('[aria-label="应用预览"]')`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('[aria-label="应用预览"]').scrollIntoView({block:'center'})`);await captureRequirement('预览快照管理-'+width);}
    await button('删除快照');await uiWait(`document.querySelector('.app-action-dialog-card .danger-action')?.textContent==='删除快照'`);await evaluate(`document.querySelector('.app-action-dialog-card .danger-action').click()`);await uiWait(`document.querySelector('[aria-label="应用预览"]')?.textContent.includes('已删除')`);assert(await evaluate(`Array.from(document.querySelectorAll('[aria-label="应用预览"] button')).filter(button=>['打开应用预览','删除快照'].includes(button.textContent)).every(button=>button.disabled)`),'已删除快照不能重新打开');await captureRequirement('预览快照已删除');
    await button('启动开发服务');await uiWait(`Array.from(document.querySelectorAll('[role=dialog] button')).some(button=>button.textContent==='启动服务')`);await evaluate(`Array.from(document.querySelectorAll('[role=dialog] button')).find(button=>button.textContent==='启动服务').click()`);await uiWait(`Array.from(document.querySelectorAll('.factory-development-preview button')).some(button=>button.textContent==='打开开发预览'&&!button.disabled)`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('.factory-development-preview').scrollIntoView({block:'center'})`);await captureRequirement('开发服务就绪-'+width);}
    await button('停止开发服务');await uiWait(`document.querySelector('.factory-development-preview')?.textContent.includes('已停止')`);await captureRequirement('开发服务停止');await evaluate('window.yibiao.factory.requirementStop({id:'+JSON.stringify(previewTask)+'})');

    await evaluate(`document.querySelector('.factory-task-popup .app-dialog-close').click()`);
    await uiWait(`!document.querySelector('.factory-task-popup')`);
    await send('Emulation.clearDeviceMetricsOverride');
    if (templatesOnly) {
      console.log('模板联调通过，已核对静态快照删除、开发服务启停和两种窗口宽度。截图目录',requirementScreenshots);
      return;
    }
    const deliveryRepo = path.join(root, '仓库交付源'); const deliveryRemote = path.join(root, '仓库交付远程.git'); fs.mkdirSync(deliveryRepo);
    const gitDelivery = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=' + path.join(root, 'empty-hooks'), ...args], { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
    gitDelivery(root, 'init', '--bare', deliveryRemote); gitDelivery(deliveryRepo, 'init', '--initial-branch=main'); gitDelivery(deliveryRepo, 'config', 'user.name', '桌面测试'); gitDelivery(deliveryRepo, 'config', 'user.email', 'fixture@example.invalid');
    fs.writeFileSync(path.join(deliveryRepo, 'README.md'), '保留仓库说明', 'utf8'); gitDelivery(deliveryRepo, 'add', '.'); gitDelivery(deliveryRepo, 'commit', '-m', '初始提交'); gitDelivery(deliveryRepo, 'remote', 'add', 'origin', deliveryRemote); gitDelivery(deliveryRepo, 'push', 'origin', 'main');
    const deliverySourceId = require('node:crypto').randomUUID(); fs.writeFileSync(path.join(root, 'workspace/factory-projects', deliverySourceId + '.json'), JSON.stringify({ id: deliverySourceId, name: '仓库交付源', root: fs.realpathSync(deliveryRepo), runs: [] }), 'utf8');
    await evaluate('window.yibiao.factory.gitSave('+JSON.stringify({projectId:deliverySourceId,provider:'git'})+')');
    const longConnectionId = await evaluate('(async()=>{const item=await window.yibiao.factory.gitSave('+JSON.stringify({provider:'git',remote:'https://git.example.invalid/'+'VeryLongGroup'.repeat(12)+'/repository.git'})+');return item.id;})()');
    await send('Page.navigate', {url: rendererUrl + '/?section=factory-resources'});
    await uiWait('document.querySelector(".factory-resource-nav")');
    await button('Git 仓库');
    await uiWait('document.querySelector(".factory-git-list-heading button:enabled")');
    const chooseSource = async label => {
      await button('添加仓库');
      await uiWait('document.querySelector(".factory-git-sources")');
      await evaluate(`[...document.querySelectorAll('.factory-git-sources button')].find(b=>b.querySelector('strong').innerText===${JSON.stringify(label)}).click()`);
    };
    const setGitField = (label, value) => evaluate(`(()=>{
      const control=document.querySelector('.factory-git-dialog [aria-label="${label}"]');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control),'value').set.call(control,${JSON.stringify(value)});
      control.dispatchEvent(new Event(control.tagName==='SELECT'?'change':'input',{bubbles:true}));
    })()`);
    await chooseSource('选择本地 Git 目录');
    await uiWait('document.querySelector("#factory-git-directory")');
    await send('Emulation.setDeviceMetricsOverride',{width:520,height:760,deviceScaleFactor:1,mobile:false});
    await captureRequirement('本地仓库目录选择-520');
    await evaluate('document.querySelector(".factory-git-dialog .app-dialog-close").click()');
    await uiWait('!document.querySelector(".factory-git-dialog")');
    await chooseSource('手动输入克隆地址');
    await uiWait('document.querySelector("textarea[aria-label=Git克隆地址]")');
    for (const provider of ['git','github','gitlab','gitcode','gitee','gitea']) {
      await setGitField('管理仓库平台', provider);
      for (const width of [1024,520]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});
        await captureRequirement('仓库连接表单-'+provider+'-'+width);
      }
    }
    await setGitField('管理仓库平台','git');
    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await evaluate('window.yibiao.factory.gitRemove({connectionId:'+JSON.stringify(longConnectionId)+'})');
    await setGitField('Git克隆地址','https://git.example.invalid/fixture/manager.git');
    await button('保存仓库');
    await uiWait('!document.querySelector(".factory-git-dialog") && document.querySelectorAll(".factory-git-managed-row").length===2');
    await evaluate('document.querySelectorAll(".factory-git-managed-row input").forEach(input=>input.click())');
    await button('检测连接');
    await uiWait('document.querySelectorAll(".factory-git-managed-row [role=status]").length===2');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('Git统一管理-'+width);}
    await button('取消选择');
    await evaluate('Array.from(document.querySelectorAll(".factory-git-managed-row")).find(row=>row.textContent.includes("fixture/manager")).querySelector("button").click()');
    await uiWait('document.querySelector("input[aria-label=Git克隆地址]")');
    await setGitField('仓库位置','local');
    await uiWait('document.querySelector("#factory-git-directory")');
    await setGitField('仓库位置','remote');
    await setGitField('Git克隆地址','https://git.example.invalid/fixture/manager-edited.git');
    await button('保存修改');
    await uiWait('document.querySelector(".factory-git-managed-list")?.textContent.includes("manager-edited")');
    await evaluate('Array.from(document.querySelectorAll(".factory-git-managed-row")).find(row=>row.textContent.includes("manager-edited")).querySelector("input").click()');
    await button('移出所选');
    await uiWait('Array.from(document.querySelectorAll("button")).some(item=>item.textContent.trim()==="移出列表")');
    await evaluate('Array.from(document.querySelectorAll("button")).find(item=>item.textContent.trim()==="移出列表").click()');
    await uiWait('document.querySelectorAll(".factory-git-managed-row").length===1');

    await send('Emulation.setDeviceMetricsOverride',{width:1024,height:760,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate', {url: rendererUrl + '/?section=factory-tasks'});
    await uiWait('Array.from(document.querySelectorAll(".factory-requirement-row")).some(item=>item.textContent.includes("需求驱动加法交付"))');
    await evaluate('Array.from(document.querySelectorAll(".factory-requirement-row")).find(item=>item.textContent.includes("需求驱动加法交付")).click()');
    await uiWait('document.querySelector(".factory-code-delivery > summary")');
    await evaluate('document.querySelector(".factory-code-delivery > summary").click()');
    await uiWait('document.querySelector(".factory-repository-panel")');
    await uiWait(`document.querySelector('select[aria-label="交付目标仓库"]')?.options.length>1`);
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="交付目标仓库"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,select.options[1].value);select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await button('选择目标仓库');await uiWait('document.querySelector(".factory-repository-binding")');await button('生成提交预览');
    await uiWait('document.querySelector(".factory-repository-panel")?.textContent.includes("待提交")');
    await button('查看交付预览');
    await uiWait('document.querySelector(".factory-repository-dialog")');
    await evaluate('document.querySelector(".factory-scm-settings").open=true');
    for(const provider of ['github','gitlab','gitcode','gitee','gitea','git']) {
      await evaluate(`(()=>{const s=document.querySelector('select[aria-label="仓库平台"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${JSON.stringify(provider)});s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await captureRequirement('仓库平台配置-'+provider);
    }
    await button('保存连接');await uiWait('document.querySelector(".factory-scm-settings")?.textContent.includes("已保存")');
    await uiWait(`document.querySelector('select[aria-label="已保存仓库连接"]')?.options.length>1`);
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="已保存仓库连接"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,select.options[1].value);select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await button('应用连接');await uiWait('document.querySelector(".factory-scm-settings")?.textContent.includes("已应用此仓库")');


    for (const width of [1024, 520]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
      for (const theme of ['classic', 'aurora', 'dark']) {
        await evaluate('document.documentElement.setAttribute("data-ui-theme",' + JSON.stringify(theme) + ')');
        const layout = await evaluate(`(()=>{const card=document.querySelector('.factory-repository-dialog');return {overflow:card.scrollWidth>card.clientWidth||card.querySelector('.factory-req-create-form').scrollWidth>card.querySelector('.factory-req-create-form').clientWidth,footerBottom:card.querySelector('.app-dialog-actions').getBoundingClientRect().bottom};})()`);
        assert(!layout.overflow); assert(layout.footerBottom <= 760); await captureRequirement('仓库交付预览-' + width + '-' + theme);
      }
    }
    await button('推送交付分支');
    await uiWait('document.querySelector(".factory-repository-panel")?.textContent.includes("分支已推送")');
    const repoResult = await evaluate('window.yibiao.factory.requirementGet(' + JSON.stringify(requirement.id) + ')');
    assert.equal(gitDelivery(root, 'ls-remote', deliveryRemote, 'refs/heads/' + repoResult.repositoryDelivery.branch).split(/\s/)[0], repoResult.repositoryDelivery.commit);
    assert.equal(gitDelivery(deliveryRepo, 'status', '--porcelain'), ''); await captureRequirement('仓库交付-推送记录');
    await button('刷新远程状态');await uiWait('document.querySelector(".factory-repository-remote")?.textContent.includes("远程分支存在")');
    const checked=await evaluate('window.yibiao.factory.requirementGet('+JSON.stringify(requirement.id)+')');assert.equal(checked.repositoryDelivery.remoteStatus.matchesPreview,true);
    const initialCommit=gitDelivery(deliveryRepo,'rev-parse','HEAD');gitDelivery(deliveryRemote,'update-ref','refs/heads/'+repoResult.repositoryDelivery.branch,initialCommit);
    await button('刷新远程状态');await uiWait('document.querySelector(".factory-repository-remote")?.textContent.includes("远程来源提交已变化")');
    await evaluate('Array.from(document.querySelectorAll("button")).find(item=>item.textContent.trim()==="稍后更新")?.click()');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await evaluate('document.querySelector(".factory-repository-remote").scrollIntoView({block:"center"})');const overflow=await evaluate('(()=>{const card=document.querySelector(".factory-repository-remote");return card.scrollWidth>card.clientWidth})()');assert(!overflow);await captureRequirement('远程交付状态-'+width+'-'+theme);}}
    gitDelivery(deliveryRemote,'update-ref','refs/heads/'+repoResult.repositoryDelivery.branch,repoResult.repositoryDelivery.commit);

    const multiProjectIds=[];for(let i=0;i<2;i++){const dir=path.join(root,'多目标本地-'+i);gitDelivery(root,'clone','--quiet',deliveryRepo,dir);gitDelivery(dir,'remote','remove','origin');gitDelivery(dir,'config','user.name','fixture');gitDelivery(dir,'config','user.email','fixture@example.invalid');const pid=require('node:crypto').randomUUID();multiProjectIds.push(pid);fs.writeFileSync(path.join(root,'workspace/factory-projects',pid+'.json'),JSON.stringify({id:pid,name:'多目标本地-'+i,root:fs.realpathSync(dir),runs:[]}),'utf8');await evaluate('window.yibiao.factory.gitSave('+JSON.stringify({projectId:pid,provider:'git'})+')');}
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-tasks'});await uiWait('document.querySelector(".factory-requirement-row")');await evaluate('Array.from(document.querySelectorAll(".factory-requirement-row")).find(row=>row.textContent.includes("需求驱动加法交付")).click()');await uiWait('document.querySelectorAll(".factory-multi-target-options input").length>=3');
    await evaluate('Array.from(document.querySelectorAll(".factory-multi-target-options label")).filter(row=>row.textContent.includes("多目标本地-")).forEach(row=>row.querySelector("input").click())');await button('生成多目标预览');await uiWait('document.querySelectorAll(".factory-multi-delivery .factory-repository-stat").length===2||document.querySelectorAll(".factory-multi-delivery .factory-repository-panel").length===2');
    await uiWait('Array.from(document.querySelectorAll(".factory-multi-delivery .factory-repository-panel")).every(panel=>panel.textContent.includes("待提交"))');
    for(let i=0;i<2;i++){await evaluate('document.querySelectorAll(".factory-multi-delivery .factory-repository-panel")['+i+'].querySelector(".factory-repository-actions button").click()');await uiWait('Array.from(document.querySelectorAll(".factory-repository-dialog button")).some(button=>button.textContent.includes("保存本地交付分支"))');await button('保存本地交付分支');await uiWait('!document.querySelector(".factory-repository-dialog")');await uiWait('document.querySelectorAll(".factory-multi-delivery .factory-repository-panel")['+i+']?.textContent.includes("本地分支已保存")');}
    await uiWait('Array.from(document.querySelectorAll(".factory-multi-delivery .factory-repository-panel")).every(panel=>panel.textContent.includes("本地分支已保存"))');await evaluate('Array.from(document.querySelectorAll("button")).find(item=>item.textContent.trim()==="稍后更新")?.click()');for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-multi-delivery").scrollIntoView({block:"start"})');assert(await evaluate('(()=>{const el=document.querySelector(".factory-multi-delivery");return el.scrollWidth<=el.clientWidth})()'));await captureRequirement('多目标独立交付-'+width);}
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-archive'});
    await uiWait('document.querySelector(".factory-archive-card")?.textContent.includes("远程提交变化")');
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="交付状态"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'merged');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait('document.querySelector(".factory-delivery-archive")?.textContent.includes("没有匹配的交付")');
    await evaluate(`(()=>{const select=document.querySelector('select[aria-label="交付状态"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'all');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await button('查询远程');await uiWait('document.querySelector(".factory-archive-card")?.textContent.includes("分支已推送")');
    for(const width of [1024,520]) { await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('Array.from(document.querySelectorAll("button")).find(item=>item.textContent.trim()==="稍后更新")?.click()');await uiWait('(()=>{const rect=document.querySelector(".factory-archive-card")?.getBoundingClientRect();return rect&&rect.left>=0&&rect.right<=window.innerWidth&&rect.width>200})()');const overflow=await evaluate('(()=>{const card=document.querySelector(".factory-delivery-archive");return card.scrollWidth>card.clientWidth})()');assert(!overflow);await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');assert(await evaluate('document.querySelector(".modern-main").getBoundingClientRect().top===0'),'新版窄窗口保持侧栏与内容横向布局');await captureRequirement('交付档案-'+width); }
    console.log('交付档案桌面通过：真实摘要、状态筛选、远程回查更新、宽窄窗口无横向溢出。');


    await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 760, deviceScaleFactor: 1, mobile: false });
    console.log('仓库交付桌面通过：真实IPC准备、提交预览、两种宽度三主题排版、真实本地远程推送、连接复用和远程提交变化回查。');
    console.log('需求主线界面检查通过：列表、紧凑创建弹窗、节点进度、个人复核和交付详情。截图：'+requirementScreenshots);
    const checkpointTask=await evaluate('(async()=>{const id=await window.yibiao.factory.requirementCreate({title:"检查点桌面验收",description:"实现加法并测试",workflowId:"generic-backend-delivery",sourceMode:"new"});await window.yibiao.factory.requirementStart({id});return id;})()');
    await reachReview(checkpointTask, '检查点任务等待复核');
    const taskMenu = async () => {
      const selector = 'summary[aria-label=更多任务操作]';
      await uiWait(`document.querySelector("${selector}")`);
      await evaluate(`document.querySelector("${selector}").click()`);
    };
    await send('Page.navigate', { url: rendererUrl + '/?section=factory-tasks' });
    const checkpointRow = 'Array.from(document.querySelectorAll(".factory-requirement-row")).find(item=>item.textContent.includes("检查点桌面验收"))';
    await uiWait(checkpointRow);
    await evaluate(checkpointRow + '.click()');
    await taskMenu();
    await button('暂停并保存检查点');
    await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("已暂停")');
    await taskMenu();
    await button('检查点');
    await uiWait('document.querySelector(".factory-checkpoint-list article")');
    for (const width of [1024, 520]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height:760, deviceScaleFactor:1, mobile:false });
      for (const theme of ['classic','aurora','dark']) {
        await evaluate('document.documentElement.setAttribute("data-ui-theme",' + JSON.stringify(theme) + ')');
        await captureRequirement('工作区检查点-' + theme + '-' + width);
      }
    }
    await button('恢复为副本');
    await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("检查点恢复")');
    await taskMenu();
    await button('从对话接管');
    await uiWait('document.querySelector(".factory-chat-heading")?.textContent.includes("接管")');
    await button('查看成果');
    await uiWait('document.querySelector(".factory-conversation-results")?.textContent.includes("打开对话工作区")');
    await button('打开对话工作区');
    await uiWait('document.querySelector(".factory-project-page")');
    await send('Emulation.clearDeviceMetricsOverride');
    console.log('检查点桌面通过：暂停快照、列表、恢复独立副本、从对话接管与宽窄布局。');
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-chat'});
    await uiWait('document.querySelector(".factory-chat-page")');
    await button('新建对话');
    await uiWait('document.querySelector(".factory-req-dialog")');
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="对话执行方式"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'codex');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait('Array.from(document.querySelectorAll(".factory-req-dialog button")).some(button=>button.textContent.trim()==="检测CLI与隔离环境")');
    assert(await evaluate('Array.from(document.querySelectorAll(".factory-req-dialog button")).find(button=>button.textContent.trim()==="创建对话").disabled'),'CLI检测前禁止创建');
    await button('检测CLI与隔离环境');
    await uiWait('!Array.from(document.querySelectorAll(".factory-req-dialog button")).find(button=>button.textContent.trim()==="检测CLI与隔离环境").disabled');
    assert(await evaluate('!!document.querySelector(".factory-req-dialog [role=status]").textContent.trim()'),'检测显示可操作状态');
    assert.equal(await evaluate('document.querySelector("select[aria-label=对话运行环境]").value'),'native');
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="对话运行环境"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'docker');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait('document.querySelector("input[aria-label=对话Docker镜像]")');
    await evaluate(`(()=>{const input=document.querySelector('input[aria-label="对话Docker镜像"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'local/codex-fixture:1');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await button('检测CLI与隔离环境');
    await uiWait('!Array.from(document.querySelectorAll(".factory-req-dialog button")).find(button=>button.textContent.trim()==="检测CLI与隔离环境").disabled');
    assert(await evaluate('Array.from(document.querySelectorAll(".factory-req-dialog button")).find(button=>button.textContent.trim()==="创建对话").disabled'),'未准备Docker镜像时不可运行，不能静默回退');
    for(const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
      const layout=await evaluate('(()=>{const card=document.querySelector(".factory-req-dialog");const style=getComputedStyle(card);return {overflow:card.scrollWidth>card.clientWidth,text:style.color,background:style.backgroundColor};})()');assert(!layout.overflow);assert.notEqual(layout.text,layout.background);
    }

    for (const executor of ['claude', 'gemini', 'qwen', 'opencode']) {
      await evaluate(`(()=>{const input=document.querySelector('select[aria-label="对话执行方式"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,${JSON.stringify(executor)});input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await uiWait('!document.querySelector("input[aria-label=对话Docker镜像]")');
      assert(!await evaluate('document.querySelector("select[aria-label=对话执行方式] option:checked").textContent.includes("待完成")'));
      for (const width of [1024, 520]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
        const boxes = await evaluate(`(()=>{const card=document.querySelector('.factory-chat-dialog');const footer=card.querySelector('.app-dialog-actions');const check=card.querySelector('.factory-cli-check');return {overflow:card.scrollWidth>card.clientWidth,buttonWidth:check.querySelector('button').getBoundingClientRect().width,checkWidth:check.getBoundingClientRect().width,footerBottom:footer.getBoundingClientRect().bottom,viewport:innerHeight,gap:getComputedStyle(card.querySelector('.factory-chat-setup')).gap};})()`);
        assert(!boxes.overflow); assert(boxes.buttonWidth < boxes.checkWidth - 16); assert(boxes.footerBottom <= boxes.viewport); assert.equal(boxes.gap, '20px');
        await captureRequirement('对话配置-' + executor + '-' + width);
      }
      await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 760, deviceScaleFactor: 1, mobile: false });

      assert(await evaluate('Array.from(document.querySelectorAll(".factory-req-dialog button")).find(button=>button.textContent.trim()==="创建对话").disabled'), '切换执行器必须重新检测');
    }
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="对话执行方式"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'model');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await button('创建对话');
    await uiWait('document.querySelector("textarea[aria-label=开发消息]")');
    await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'只讨论页面方案');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await button('发送');
    await uiWait('document.querySelector(".factory-chat-messages")?.textContent.includes("当前仅讨论")');
    for(const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
      const layout=await evaluate('(()=>{const page=document.querySelector(".factory-chat-page");const main=document.querySelector(".factory-chat-main");const style=getComputedStyle(main);return {overflow:page.scrollWidth>page.clientWidth,text:style.color,background:getComputedStyle(document.querySelector(".factory-chat-layout")).backgroundColor};})()');
      assert(!layout.overflow);assert.notEqual(layout.text,layout.background);
    }
    const chat=await evaluate('(async()=>{const list=await window.yibiao.factory.conversationList();return window.yibiao.factory.conversationGet(list[0].id);})()');
    assert.equal(chat.messages.length,2);assert(!chat.workspace);assert.equal(chat.runtime,'native');
    const analyst = await evaluate('window.yibiao.factory.conversationReferenceCatalog().then(refs => refs.find(item => item.roleKind === "text"))');
    assert(analyst);
    await button('协作角色 · 按需');
    await uiWait('document.querySelector(".factory-reference-list input")');
    await evaluate(`Array.from(document.querySelectorAll('.factory-reference-list > div')).find(row => row.textContent.includes(${JSON.stringify(analyst.name)})).querySelector('input').click()`);
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await captureRequirement('对话资源选择-'+width);}
    await button('完成选择');await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'CHAT_RESOURCE_DESKTOP 仅做分析');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait(`document.querySelector('.factory-chat-messages')?.textContent.includes('CHAT_RESOURCE_COMPLETE')`);
    assert(await evaluate(`document.querySelector('.factory-chat-collaboration')?.textContent.includes('CHAT_ROLE_OK')`),'角色分析实际完成且记录可查看');
    for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate(`document.querySelector('.factory-chat-collaboration').open=true;document.querySelector('.factory-chat-collaboration').scrollIntoView({block:'center'})`);await captureRequirement('对话角色协作-'+width);}
    await send('Emulation.clearDeviceMetricsOverride');
    await button('新建对话');await button('创建对话');await uiWait('document.querySelector("textarea[aria-label=开发消息]")');
    const developer=await evaluate('(async()=>{const refs=await window.yibiao.factory.conversationReferenceCatalog();return refs.find(item=>item.roleKind==="development");})()');assert(developer);
    await button('协作角色 · 按需');await uiWait('document.querySelector(".factory-reference-list input")');
    await evaluate(`(()=>{const row=Array.from(document.querySelectorAll('.factory-reference-list > div')).find(item=>item.textContent.includes(${JSON.stringify(developer.name)}));row.querySelector('input').click();})()`);await button('完成选择');await uiWait('document.querySelector("input[aria-label=允许本轮开发委派]")');
    assert.equal(await evaluate('document.querySelector("input[aria-label=允许本轮开发委派]").checked'),false);
    for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-composer");return e.scrollWidth<=e.clientWidth;})()'));await evaluate('document.querySelector(".factory-chat-composer").scrollIntoView({block:"end"})');assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-composer button.factory-primary").getBoundingClientRect();return e.bottom<=760&&e.top>=0;})()'),'发送按钮可滚动到可见区域');await captureRequirement('开发委派开关-'+theme+'-'+width);}}
    await evaluate('document.querySelector("input[aria-label=允许本轮开发委派]").click()');await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'CHAT_DEV_DESKTOP 实现加法并测试');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('document.querySelector(".factory-chat-messages")?.textContent.includes("CHAT_DEV_COMPLETE")');
    await uiWait('document.querySelector(".factory-execution-activity")?.textContent.includes("读取时文件不存在")');
    assert(await evaluate('document.querySelector(".factory-execution-latest")?.textContent.includes("本轮成功")'));
    const devChat=await evaluate('(async()=>{const list=await window.yibiao.factory.conversationList();return window.yibiao.factory.conversationGet(list[0].id);})()');assert.equal(devChat.roleCalls[0].status,'completed');assert.equal(devChat.roleCalls[0].scriptEvidence[0].exitCode,0);assert(fs.existsSync(path.join(devChat.workspace.root,'source/sum.cjs')));assert.equal(await evaluate('document.querySelector("input[aria-label=允许本轮开发委派]")?.checked'), false, '下一轮应重新授权开发委派');
    await evaluate('document.querySelector(".factory-chat-collaboration").open=true;document.querySelector(".factory-chat-collaboration details").open=true');for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-chat-collaboration").scrollIntoView({block:"start"})');await captureRequirement('开发委派执行证据-'+width);}await send('Emulation.clearDeviceMetricsOverride');
    async function sendQueueMessage(text,label='发送'){
      await uiWait('document.querySelector("textarea[aria-label=开发消息]:enabled")?.value === ""');
      await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await uiWait(`Array.from(document.querySelectorAll(".factory-chat-composer-footer button:enabled")).some(item => item.textContent.trim() === ${JSON.stringify(label)})`);
      await button(label);
    }
    await button('新建对话');await button('创建对话');await uiWait('document.querySelector("textarea[aria-label=开发消息]")');
    await sendQueueMessage('QUEUE_DESKTOP_HOLD');await uiWait('Array.from(document.querySelectorAll("button")).some(item=>item.textContent.trim()==="停止回复")');
    await sendQueueMessage('QUEUE_DESKTOP_FIRST','加入队列');await sendQueueMessage('QUEUE_DESKTOP_CANCEL','加入队列');await uiWait('document.querySelectorAll(".factory-chat-queue li").length===2');
    await evaluate('Array.from(document.querySelector(".factory-chat-queue li").querySelectorAll("button")).find(item=>item.textContent==="编辑").click()');await uiWait('document.querySelector("textarea[aria-label=排队消息正文]")');
    await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="排队消息正文"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'QUEUE_DESKTOP_EDITED');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('保存修改');await uiWait('!document.querySelector("textarea[aria-label=排队消息正文]")');
    await evaluate('Array.from(document.querySelectorAll(".factory-chat-queue li"))[1].querySelector("button:last-child").click()');await uiWait('document.querySelectorAll(".factory-chat-queue li").length===1');
    for(const theme of ['classic','aurora','dark'])for(const width of [1024,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-chat-queue").scrollIntoView({block:"center"})');assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-queue");return e.scrollWidth<=e.clientWidth;})()'),'队列无横向溢出');if(width===1024)assert(await evaluate('(()=>{const footer=document.querySelector(".factory-chat-composer-footer").getBoundingClientRect(),form=document.querySelector(".factory-chat-composer").getBoundingClientRect();return footer.bottom<=form.bottom&&footer.top>=form.top;})()'),'发送与停止操作固定可见');await captureRequirement('对话消息排队-'+theme+'-'+width);}
    await button('停止回复');await uiWait('document.querySelector(".factory-chat-queue")?.textContent.includes("已暂停自动发送")');assert(!await evaluate('document.querySelector(".factory-chat-messages")?.textContent.includes("QUEUE_DESKTOP_DONE QUEUE_DESKTOP_EDITED")'));
    await sendQueueMessage('QUEUE_DESKTOP_AFTER_HOLD','加入队列');await uiWait('document.querySelectorAll(".factory-chat-queue li").length===2');await captureRequirement('对话队列暂停-520');await button('继续发送');await uiWait('document.querySelector(".factory-chat-messages")?.textContent.includes("QUEUE_DESKTOP_DONE QUEUE_DESKTOP_AFTER_HOLD")');assert(!await evaluate('document.querySelector(".factory-chat-queue")'));
    await send('Emulation.clearDeviceMetricsOverride');await sendQueueMessage('QUEUE_DESKTOP_HOLD_TWO');await uiWait('Array.from(document.querySelectorAll("button")).some(item=>item.textContent.trim()==="停止回复")');await sendQueueMessage('QUEUE_DESKTOP_BACKGROUND','加入队列');await sendQueueMessage('QUEUE_DESKTOP_STEER','立即转向');await uiWait('document.querySelector(".factory-chat-messages")?.textContent.includes("QUEUE_DESKTOP_DONE QUEUE_DESKTOP_BACKGROUND")');
    const queueChat=await evaluate('(async()=>{const list=await window.yibiao.factory.conversationList();return window.yibiao.factory.conversationGet(list[0].id);})()');const queueUsers=queueChat.messages.filter(item=>item.role==='user');assert.deepEqual(queueUsers.map(item=>item.content),['QUEUE_DESKTOP_HOLD','QUEUE_DESKTOP_EDITED','QUEUE_DESKTOP_AFTER_HOLD','QUEUE_DESKTOP_HOLD_TWO','QUEUE_DESKTOP_STEER','QUEUE_DESKTOP_BACKGROUND']);assert.equal(queueUsers[3].status,'stopped');assert.equal(queueUsers[4].trigger,'steer');assert(!queueChat.messages.some(item=>item.content==='QUEUE_DESKTOP_CANCEL'));releaseQueueDesktop?.();
    await evaluate('document.querySelector(".factory-chat-messages").scrollTop=99999');await captureRequirement('对话执行中转向-1024');console.log('消息队列桌面通过：真实IPC排队、正文编辑、取消、停止暂停、手动继续、优先转向与原队列保留、三主题宽窄布局。');
    await button('本地定时任务');await button('新建定时任务');await uiWait('document.querySelector("input[aria-label=定时任务名称]")');await evaluate(`(()=>{for(const [selector,value]of [['input[aria-label="定时任务名称"]','个人定时桌面验收'],['textarea[aria-label="定时任务要求"]','只讨论页面方案']]){const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(input instanceof HTMLInputElement?HTMLInputElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}})()`);for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await captureRequirement('个人定时任务配置-'+theme+'-'+width);}}await button('保存定时任务');await uiWait('document.querySelector(".factory-schedule-list")?.textContent.includes("个人定时桌面验收")');await button('立即运行一次');await uiWait('document.querySelector(".factory-schedule-list")?.textContent.includes("已完成")');await evaluate('document.querySelector(".factory-schedule-list details").open=true');for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await captureRequirement('个人定时执行记录-'+theme+'-'+width);}}await button('完成');await send('Emulation.clearDeviceMetricsOverride');console.log('本地定时桌面通过：保存停用计划、立即真实执行、结果关联及宽窄配置/历史排版。');
    await sendQueueMessage('USAGE_DESKTOP');await uiWait('document.querySelector(".factory-chat-messages")?.textContent.includes("USAGE_DESKTOP_DONE")');await button('本地用量');await uiWait('document.querySelector(".factory-usage-body")?.textContent.includes("已知 Token 18")');const usageRecords=await evaluate('window.yibiao.factory.factoryUsageList()');assert(usageRecords.records.some(item=>item.tokens.total===18));assert(usageRecords.records.some(item=>item.tokens.total===null));for(const width of [1024,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false});for(const theme of ['classic','aurora','dark']){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await captureRequirement('软件工厂本地用量-'+theme+'-'+width);}}await button('完成');await send('Emulation.clearDeviceMetricsOverride');console.log('本地用量桌面通过：模型API返回真实usage、未知用量区分、结果关联与宽窄表格滚动。');
    console.log('对话工作台桌面通过：真实IPC创建与发送、普通讨论不建工作区、三主题排版。');
    const projectRoot = path.join(root, '中文开发项目'); fs.mkdirSync(projectRoot);
    fs.writeFileSync(path.join(projectRoot,'package.json'),JSON.stringify({scripts:{test:'node --test sum.test.cjs'}}),'utf8');
    fs.writeFileSync(path.join(projectRoot,'sum.cjs'),'module.exports=(a,b)=>a-b;\n','utf8');
    fs.writeFileSync(path.join(projectRoot,'sum.test.cjs'),"const assert=require('node:assert/strict');require('node:test')('sum',()=>assert.equal(require('./sum.cjs')(2,3),5));",'utf8');
    const projectId=require('node:crypto').randomUUID();
    const projectStore=path.join(root,'workspace','factory-projects'); fs.mkdirSync(projectStore,{recursive:true});
    fs.writeFileSync(path.join(projectStore,projectId+'.json'),JSON.stringify({id:projectId,name:'中文开发项目',root:fs.realpathSync(projectRoot),createdAt:new Date().toISOString(),runs:[]}),'utf8');
    await evaluate('localStorage.removeItem("factory-active-project")');
    await send('Page.navigate',{url:rendererUrl+'/?section=factory-workspace'});
    await uiWait('document.querySelector(".factory-project-welcome button")');
    await evaluate('Array.from(document.querySelectorAll(".factory-project-welcome button")).find(button=>button.textContent.includes("中文开发项目")).click()');
    await uiWait('document.querySelector(".factory-project-file-list")');
    await button('sum.cjs');
    await uiWait('document.querySelector("textarea[aria-label=代码内容]")');
    await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="代码内容"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'module.exports=(a,b)=>a+b;');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await uiWait('!Array.from(document.querySelectorAll(".factory-page button")).find(button=>button.textContent.includes("保存代码")).disabled');
    await button('保存代码 *');
    await waitFor(()=>fs.readFileSync(path.join(projectRoot,'sum.cjs'),'utf8').includes('a+b'),'实际代码保存');
    await button('构建与测试');
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="项目脚本"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'test');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await button('运行脚本');
    await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="运行脚本").click()');
    await waitFor(async()=>{const value=await evaluate('window.yibiao.factory.projectGet('+JSON.stringify(projectId)+')');return value.runs.at(-1)?.status==='passed';},'真实项目测试通过');
    await uiWait('document.querySelector(".factory-project-editor")?.textContent.includes("退出码 0")');
    await button('编码 Agent');
    assert.equal(await evaluate('document.querySelector("select[aria-label=执行方式]").value'),'model');
    assert.deepEqual(await evaluate('Array.from(document.querySelector("select[aria-label=执行方式]").options).map(item=>item.value)'),['model','codex','claude','gemini','opencode','qwen']);
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="执行方式"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'qwen');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await uiWait('document.querySelector(".factory-project-editor").textContent.includes("请先检测")');
    assert(await evaluate('document.querySelector(".factory-project-editor a").href.includes("qwen")'));
    await evaluate(`(()=>{const input=document.querySelector('select[aria-label="执行方式"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(input,'model');input.dispatchEvent(new Event('change',{bubbles:true}));})()`);

    assert(await evaluate('document.querySelector(".factory-project-editor").textContent.includes("无需安装或登录")'));
    await evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="开发任务"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'检查并修复加法实现');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate('document.querySelector(".factory-project-editor input[type=checkbox]").click()');
    await uiWait('document.querySelector("select[aria-label=验收检查脚本]")');
    await button('启动开发交付流程');
    await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="启动流程").click()');
    await waitFor(async()=>{const value=await evaluate('window.yibiao.factory.projectGet('+JSON.stringify(projectId)+')');return value.delivery?.status==='waiting';},'交付流程人工验收');
    await uiWait('document.querySelector("[aria-label=开发交付流程]")?.textContent.includes("等待你验收")');
    await button('确认验收当前源码');await uiWait('document.querySelector("[role=dialog]")');
    await evaluate('Array.from(document.querySelectorAll("[role=dialog] button")).find(button=>button.textContent.trim()==="确认验收").click()');
    await uiWait('document.querySelector("[aria-label=开发交付流程]")?.textContent.includes("已验收")');
    const screenshots=fs.mkdtempSync(path.join(os.tmpdir(),'开发工作区主题检查-'));
    for(const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
      const colors=await evaluate('(()=>{const node=document.querySelector(".factory-project-editor");const style=getComputedStyle(node);return {background:style.backgroundColor,text:style.color,overflow:document.querySelector(".factory-project-page").scrollWidth>document.querySelector(".factory-project-page").clientWidth};})()');
      assert.notEqual(colors.background,colors.text); assert.equal(colors.overflow,false);
      const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(screenshots,theme+'.png'),Buffer.from(shot.data,'base64'));
    }
    console.log('开发工作区桌面验证通过：代码实际写入、真实npm测试与退出码、已配置文本模型工具流程及源码验收、三主题排版。截图：'+screenshots);
    if(process.env.FACTORY_VERIFY_FOCUS === 'software-engineering')console.log('软件工厂专项联调通过：个人标准流程编辑与运行、真实IPC与npm测试、多平台连接配置、仓库预览与本地远程推送、对话及开发工作区。历史文档回归未重复执行。');
    else console.log('桌面联调通过：历史文档流程、需求标准流程、个人模板编辑、仓库交付、对话与开发工作区。');
  } catch (error) {
    console.error(error);
    if(send)try{const shot=await send('Page.captureScreenshot',{format:'png'});const failureShot=path.join(os.tmpdir(),'factory-desktop-failure-'+process.pid+'.png');fs.writeFileSync(failureShot,Buffer.from(shot.data,'base64'));console.error('失败截图：'+failureShot);console.error(await evaluate('document.body.innerText.slice(-5000)'));}catch{}
    console.error(processLog);
    process.exitCode = 1;
  } finally {
    releaseFirst?.();
    releaseInterrupted?.();
    socket?.close();
    await stop(electron);
    await stop(vite);
    model.closeAllConnections();
    await new Promise((resolve) => model.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})();
