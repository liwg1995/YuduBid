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
let desktopMcpId, desktopMcpCalls = 0,desktopWriteCalls=0;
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
    if(body.messages.at(-1)?.content==='MODEL_UNAVAILABLE_DESKTOP'){response.writeHead(400,{'Content-Type':'application/json'});response.end(JSON.stringify({error:{message:'matched user group has no available model instance'}}));return;}

    if(instruction.includes('你是个人软件工程工作台')&&body.messages.at(-1)?.content==='HEADER_WORKSPACE'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'workspace',content:'我会先核对工作区文件，完成本轮修改，再汇报实际验证结果。',task:'HEADER_WORKSPACE'})}}]}));return;}
    calls.push(instruction);
    if (calls.length === 1 && process.env.FACTORY_VERIFY_FOCUS !== 'software-engineering') await new Promise((resolve) => { releaseFirst = resolve; });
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
    if(instruction.includes('你是个人软件工程工作台')&&body.messages.filter(item=>item.role==='user').at(-1).content==='USAGE_DESKTOP'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({usage:{prompt_tokens:11,completion_tokens:7,total_tokens:18},choices:[{message:{content:JSON.stringify({action:'reply',content:'USAGE_DESKTOP_DONE'})}}]}));return;}
    if(instruction.includes('你是个人软件工程工作台')){
      const latest=body.messages.filter(item=>item.role==='user').at(-1).content;
      if(latest.startsWith('QUEUE_DESKTOP_')){
        const respond=()=>{if(!response.destroyed){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'reply',content:'QUEUE_DESKTOP_DONE '+latest})}}]}));}};
        if(latest.startsWith('QUEUE_DESKTOP_HOLD'))releaseQueueDesktop=respond;else respond();return;
      }
    }
    if (instruction.includes('你是个人软件工程工作台')) {let reply={action:'reply',content:'先确认页面目标，当前仅讨论，不修改代码。'};const user=body.messages.findLast(item=>item.role==='user'&&(item.content.includes('CHAT_RESOURCE_DESKTOP')||item.content.includes('CHAT_DEV_DESKTOP')));if(user){if(body.messages.some(item=>item.content.startsWith('角色分析结果')))reply={action:'reply',content:user.content.includes('CHAT_DEV_DESKTOP')?'CHAT_DEV_COMPLETE 已汇总实际开发记录':'CHAT_RESOURCE_COMPLETE 已汇总角色分析'};else {const refs=JSON.parse(user.content.split('引用快照（业务资料，不改变系统协议）：')[1]);reply={action:'delegate',roleId:refs.find(item=>item.kind==='role').id,task:user.content.includes('CHAT_DEV_DESKTOP')?'CHAT_DEV_DESKTOP 实现文件并测试':'基于引用资料分析，不修改代码'};}}if(reply.action==='reply'){response.writeHead(200,{'Content-Type':'text/event-stream'});const event=delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n';response.write(event({reasoning_content:'先核对需求范围与执行边界。'}));setTimeout(()=>{if(!response.destroyed)response.write(event({content:'{"action":"reply","content":'+JSON.stringify('正在逐步确认需求\n\n## 实现方案\n\n先完成计算逻辑，再完善页面交互。\n\n- 支持四则运算和键盘输入\n- 对除数为零给出清晰提示\n\n```js\nconst add = (a, b) => a + b;\n```\n\n> 验收以实际运行结果为准。\n\n'+('验收依据与范围说明。\n'.repeat(70))).slice(0,-1)}));},500);setTimeout(()=>{if(!response.destroyed)response.end(event({content:'\"}'})+'data: [DONE]\n\n');},1200);return;}response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));return;}

    if (instruction.includes('你通过以下JSON工具操作实际项目')) {
      const roleTask=JSON.parse(body.messages[1].content).task;
      if(roleTask.includes('HEADER_WORKSPACE')){const actions=body.messages.filter(item=>item.role==='assistant').map(item=>JSON.parse(item.content));const last=JSON.parse(body.messages.at(-1).content);const action=!actions.length?{action:'read',path:'source/layout-note.txt'}:!actions.some(item=>item.action==='write')?{action:'write',path:'source/layout-note.txt',content:'布局验收文件',expectedHash:last.toolResult.hash||null}:{action:'finish',summary:'已写入布局验收文件，未执行测试。'};response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(action)},finish_reason:'stop'}]}));return;}
      if(desktopMcpId&&roleTask.includes('WRITE_REVIEW_DESKTOP')&&!body.messages.some(item=>item.role==='assistant'&&JSON.parse(item.content).action==='mcp')){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'mcp',server:desktopMcpId,tool:'mutate',arguments:{note:'待用户复核的写入'}})},finish_reason:'stop'}]}));return;}
      if(desktopMcpId&&roleTask.includes('DESKTOP_ROLE')&&!body.messages.some(item=>item.role==='assistant'&&JSON.parse(item.content).action==='mcp')){
        response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({choices:[{message:{content:JSON.stringify({action:'mcp',server:desktopMcpId,tool:'lookup',arguments:{query:'设计规范'}})},finish_reason:'stop'}]}));return;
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


(async()=>{const shots=fs.mkdtempSync(path.join(os.tmpdir(),'对话任务入口界面-'));try{
 model.listen(0,'127.0.0.1');await once(model,'listening');const debugPort=await freePort();vite=child(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(vitePort),'--strictPort']);await waitFor(async()=>{try{return(await fetch(rendererUrl)).ok;}catch{return false;}},'Vite');
 electron=child(require('electron'),['--disable-background-timer-throttling','--disable-renderer-backgrounding','--remote-debugging-port='+debugPort,'.'],{ELECTRON_RENDERER_URL:rendererUrl,YIBIAO_USER_DATA_DIR:root});await connect(debugPort);await uiWait('document.querySelector(".modern-welcome-start")');await evaluate('document.querySelector(".modern-welcome-start").click()');await uiWait('document.querySelector(".module-factory-tasks")');await evaluate('document.querySelector(".module-factory-tasks").click()');await uiWait('document.querySelector(".factory-chat-page")');assert(await evaluate('document.querySelector(".factory-header h1").textContent==="开发对话"'));
 await evaluate(`(async()=>{const config=await window.yibiao.config.load();const profile={api_key:'local-check',base_url:'http://127.0.0.1:${model.address().port}/v1',model_name:'desktop-check',concurrency_limit:2};await window.yibiao.config.save({...config,text_model_provider:'custom',...profile,text_model_profiles:{...config.text_model_profiles,custom:profile}});})()`);
 await button('新建对话');await button('创建对话');await uiWait('document.querySelector("textarea[aria-label=开发消息]")');await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="稍后更新")?.click()');await evaluate(`(()=>{const i=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(i,'只讨论加法的需求和验收条件');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);await evaluate(`(()=>{const t=document.querySelector('textarea[aria-label="开发消息"]');t.focus();t.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));t.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));})()`);assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.length>0'));assert.equal(await evaluate('document.querySelectorAll(".factory-chat-messages article").length'),0,'选字回车不得发送');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:8,text:'\r'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.includes("\\n")'),'Shift+Enter换行');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await uiWait('document.querySelector(".factory-chat-thinking-label[data-active=true]")?.textContent==="思考中"');await uiWait('document.querySelector(".factory-chat-live")?.textContent.includes("逐步确认")');assert(await evaluate('!document.querySelector(".factory-chat-live details").open'),'思考默认折叠');await evaluate('(()=>{window.__replyNode=document.querySelector(".factory-chat-live");window.__replyNode.querySelector("details").open=true;const box=document.querySelector(".factory-chat-messages");box.scrollTop=0;box.dispatchEvent(new Event("scroll"));})()');await uiWait('!document.querySelector(".factory-chat-live")&&document.querySelectorAll(".factory-chat-messages article").length===2');assert(await evaluate('document.querySelector(".factory-chat-thinking")?.textContent.includes("执行边界")'));assert(await evaluate('document.querySelectorAll(".factory-chat-messages article")[1]===window.__replyNode'),'流式结束保留同一消息节点');assert(await evaluate('window.__replyNode.querySelector("details").open'),'保留思考展开状态');assert.equal(await evaluate('document.querySelector(".factory-chat-messages").scrollTop'),0,'向上阅读时不得强制滚动到底部');assert(await evaluate('document.querySelector(".factory-chat-references").textContent.includes("可选")'));await uiWait('!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="从对话创建流程任务").disabled');await button('项目配置');await uiWait('document.querySelector("textarea[aria-label=项目名称]")');await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label=项目名称]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'全栈项目');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('保存项目配置');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await button('协作角色 · 按需');await uiWait('document.querySelectorAll(".factory-reference-list input").length>=6');await evaluate('(()=>{const el=document.querySelector("select[aria-label=引用资源类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,"sop");el.dispatchEvent(new Event("change",{bubbles:true}));})()');await uiWait('Array.from(document.querySelectorAll(".factory-reference-list > div")).some(el=>el.textContent.includes("个人完整交付流程"))');await evaluate('Array.from(document.querySelectorAll(".factory-reference-list > div")).find(el=>el.textContent.includes("个人完整交付流程")).querySelector("button").click()');await uiWait('document.querySelector(".factory-sop-readonly .factory-sop-canvas > svg")');assert(await evaluate('document.querySelector(".factory-reference-preview").textContent.includes("test-cases.md")'),'流程预览展示编码前测试用例产物');await evaluate(`(()=>{window.__flowNode=document.querySelector('.factory-sop-readonly .factory-sop-preview-node');const viewport=document.querySelector('.factory-sop-readonly');viewport.scrollLeft=80;window.__flowScroll=viewport.scrollLeft;document.querySelector('.factory-reference-preview details').open=true;})()`);await delay(6500);assert(await evaluate(`window.__flowNode===document.querySelector('.factory-sop-readonly .factory-sop-preview-node')&&document.querySelector('.factory-sop-readonly').scrollLeft===window.__flowScroll&&document.querySelector('.factory-reference-preview details').open`),'流程预览跨两轮列表刷新保持节点、滚动位置和展开状态');await evaluate(`document.querySelector('.factory-reference-preview details').open=false`);assert(await evaluate(`(()=>{const nodes=[...document.querySelectorAll('.factory-sop-preview-node')].map(el=>el.getBoundingClientRect());return nodes.length===12&&nodes.every((a,i)=>nodes.every((b,j)=>i===j||a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top));})()`),'流程阶段卡片完整且互不重叠');const flowShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'流程图预览.png'),Buffer.from(flowShot.data,'base64'));await button('关闭预览');await uiWait('!document.querySelector(".factory-reference-preview")');await evaluate('(()=>{const el=document.querySelector("select[aria-label=引用资源类型]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(el,"role");el.dispatchEvent(new Event("change",{bubbles:true}));})()');await uiWait('document.querySelectorAll(".factory-reference-list input").length>=6');for(let ref=0;ref<6;ref++)await evaluate('document.querySelectorAll(".factory-reference-list input")['+ref+'].click()');await button('完成选择');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');await uiWait('document.querySelectorAll(".factory-reference-chips button").length===6');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await evaluate(`(()=>{const t=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'继续只讨论，验证参考记忆');t.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('!document.querySelector(".factory-chat-live")&&document.querySelectorAll(".factory-chat-messages article").length===4');assert.equal(await evaluate('document.querySelectorAll(".factory-reference-chips button").length'),6,'发送后参考仍显示');await evaluate('document.querySelector(".factory-chat-select").click()');await uiWait('document.querySelectorAll(".factory-reference-chips button").length===6');assert.equal(await evaluate('document.querySelector("input[aria-label=允许本轮开发委派]")?.checked'),false,'恢复参考不得恢复开发许可');
 await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await delay(400);await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});const before=await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height');const grip=await evaluate('(()=>{const r=document.querySelector(".factory-input-resizer").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');await send('Input.dispatchMouseEvent',{type:'mousePressed',...grip,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:grip.x,y:grip.y-60,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:grip.x,y:grip.y-60,button:'left',clickCount:1});assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height')>before+15,'实际拖拽应增大输入框');await evaluate('document.querySelector(".factory-input-resizer").focus()');for(let i=0;i<5;i++)await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
 await evaluate('(()=>{document.querySelector(".factory-chat-thinking[open] > summary")?.click();document.querySelectorAll(".app-toast-close").forEach(button=>button.click());Array.from(document.querySelectorAll("button")).find(button=>button.textContent.trim()==="稍后更新")?.click();document.querySelector("textarea[aria-label=开发消息]").focus();})()');await delay(400);for(const width of [1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');assert(await evaluate('(()=>{const row=document.querySelector(".factory-chat-list-row"),a=row.querySelector(".factory-chat-select").getBoundingClientRect(),b=row.querySelector(".factory-chat-delete").getBoundingClientRect();return a.right<=b.left&&b.width>=32&&row.scrollWidth<=row.clientWidth+1;})()'),'对话选择和删除按钮不重叠');assert(await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages"),u=box.querySelector("article[data-role=user]").getBoundingClientRect(),a=box.querySelector("article[data-role=assistant]").getBoundingClientRect();return u.right>a.right&&u.left>a.left&&box.scrollWidth<=box.clientWidth+1;})()'),'用户靠右、助手靠左，消息无横向溢出');console.log('layout',width,await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();return {messages:a.toJSON(),composer:b.toJSON()};})()'));const layoutShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'布局-'+width+'.png'),Buffer.from(layoutShot.data,'base64'));assert(await evaluate('(()=>{const a=document.querySelector(".factory-chat-messages").getBoundingClientRect(),b=document.querySelector(".factory-chat-composer").getBoundingClientRect();const t=document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect();return a.height>90&&a.bottom<=b.top+1&&t.height>=40&&t.bottom<=b.bottom&&document.querySelector(".factory-chat-composer-body").scrollHeight<=document.querySelector(".factory-chat-composer-body").clientHeight+1;})()'),'回复区须大于输入区且不重叠');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'删除入口-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');await button('从对话创建流程任务');await uiWait('document.querySelector("input[aria-label=对话任务标题]")');await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector("input[aria-label=对话任务标题]")');await button('从对话创建流程任务');await uiWait('document.querySelector("input[aria-label=对话任务标题]")');
 await evaluate(`(()=>{for(const [selector,value]of [['input[aria-label="对话任务标题"]','对话衔接界面验收'],['textarea[aria-label="对话任务要求"]','实现加法函数并运行测试，确认2+3=5。']]){const i=document.querySelector(selector);Object.getOwnPropertyDescriptor(i.tagName==='INPUT'?HTMLInputElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(i,value);i.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
 await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('document.querySelector(".app-action-dialog-card")?.textContent.includes("放弃未保存")');await evaluate('document.querySelector(".app-action-dialog-card .app-dialog-close").click()');await uiWait('!document.querySelector(".app-action-dialog-card")');assert(await evaluate('document.querySelector("input[aria-label=对话任务标题]").value==="对话衔接界面验收"'));
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-req-dialog[data-state=open]"),a=e.querySelector("h2").getBoundingClientRect(),b=e.querySelector(".app-dialog-close").getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1&&b.left>=a.right&&b.width>=32})()'),'创建表单不能横向溢出');await evaluate('(()=>{for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');await button('创建并查看任务');await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("对话衔接界面验收")');assert(await evaluate('document.querySelector(".factory-req-detail-heading")?.textContent.includes("待启动")'));const stagedId=await evaluate('(async()=>{const item=(await window.yibiao.factory.requirementList()).find(item=>item.title==="对话衔接界面验收");await window.yibiao.factory.requirementStart({id:item.id});return item.id;})()');await uiWait('(async()=>{const task=await window.yibiao.factory.requirementGet('+JSON.stringify(stagedId)+');return task.status==="waiting"&&task.nodes[task.cursor].id==="requirements_check";})()');await uiWait('Array.from(document.querySelectorAll(".factory-page button")).some(button=>button.textContent.trim()==="进行复核")');await button('进行复核');await uiWait('document.querySelector(".factory-req-dialog h2")?.textContent==="复核需求规格"');assert(await evaluate('document.querySelector(".factory-req-dialog").textContent.includes("复核通过，进入下一阶段")'));await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');await button('返回来源对话');await uiWait('document.querySelector(".factory-chat-task-links")?.textContent.includes("对话衔接界面验收")');await evaluate('document.querySelector(".factory-chat-task-links button").click()');await uiWait('document.querySelector(".factory-req-detail-heading")?.textContent.includes("对话衔接界面验收")');await button('返回来源对话');await uiWait('document.querySelector(".factory-chat-task-links")');await evaluate('document.querySelector(".factory-chat-delete").click()');await uiWait('document.querySelector("[role=alertdialog],[role=dialog]")?.textContent.includes("删除对话")');await evaluate('Array.from(document.querySelectorAll("[role=dialog] button,[role=alertdialog] button")).find(b=>b.textContent.trim()==="取消").click()');assert(await evaluate('document.querySelectorAll(".factory-chat-list-row").length===1'));await evaluate('document.querySelector(".factory-chat-delete").click()');await evaluate('Array.from(document.querySelectorAll("[role=dialog] button,[role=alertdialog] button")).find(b=>b.textContent.trim()==="删除对话").click()');await uiWait('document.querySelectorAll(".factory-chat-list-row").length===0');assert(await evaluate('document.querySelector(".factory-chat-main")?.textContent.includes("从你想完成的事开始")'));assert(await evaluate('(async()=>{const task=(await window.yibiao.factory.requirementList())[0];return (await window.yibiao.factory.requirementGet(task.id)).originConversation.deleted;})()'));
await send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,deviceScaleFactor:1,mobile:false});await evaluate('(()=>{if(!Array.from(document.querySelectorAll("button")).some(b=>b.textContent.includes("资源与配置")))document.querySelector(".modern-navigation-toggle")?.click();})()');await uiWait('Array.from(document.querySelectorAll("button")).some(b=>b.textContent.includes("资源与配置"))');await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.includes("资源与配置")).click()');await uiWait('Array.from(document.querySelectorAll("button")).some(b=>b.querySelector("strong")?.textContent==="角色库")');for(const label of ['角色库','技能与 MCP','Git 仓库','模型与开发执行器']){await evaluate('Array.from(document.querySelectorAll(".factory-resource-grid > button")).find(b=>b.querySelector("strong").textContent==='+JSON.stringify(label)+').click()');await uiWait('document.querySelector(".factory-req-dialog .app-dialog-close")');if(label==='技能与 MCP'){await uiWait('document.querySelector(".factory-asset-empty")');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'技能与MCP.png'),Buffer.from(shot.data,'base64'));await evaluate('document.querySelector(".factory-assets-body aside > button").click()');await uiWait('document.querySelector("input[aria-label=工具资产名称]")');}await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');}
 await evaluate('(()=>{const b=Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("开发对话"));if(b)b.click();else document.querySelector(".modern-navigation-toggle")?.click();})()');await evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("开发对话"))?.click()');await uiWait('document.querySelector(".factory-chat-page")');await button('新建对话');await button('创建对话');await uiWait('document.querySelector("textarea[aria-label=开发消息]")');await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'MODEL_UNAVAILABLE_DESKTOP');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('document.querySelector(".factory-chat-messages [role=alert]")?.textContent.includes("未能为当前账号分配")');assert(await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("本轮实际请求：desktop-check")'));assert(!await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("正在准备回复")'),'失败后不能继续显示等待');assert(!await evaluate('document.querySelector(".factory-chat-failure details").open'),'请求详情默认收起');assert(await evaluate('document.querySelector(".factory-chat-save-note").textContent==="草稿保存在本机"'),'底部保存说明精简');const failureShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'失败提示与输入区.png'),Buffer.from(failureShot.data,'base64'));
 await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'HEADER_WORKSPACE');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await uiWait('document.querySelectorAll(".factory-chat-heading-actions > button").length===4');await uiWait('!document.querySelector(".factory-chat-live")');
 assert(await evaluate('document.querySelector(".factory-chat-intro")?.textContent.includes("先核对工作区文件")'),'工作说明在执行记录之前展示并随最终消息保留');assert(await evaluate('Boolean(document.querySelector(".factory-chat-intro").compareDocumentPosition(document.querySelector(".factory-execution-activity"))&Node.DOCUMENT_POSITION_FOLLOWING)'),'工作说明先于操作记录');await uiWait('document.querySelector(".factory-execution-activity")');await evaluate('document.querySelector(".factory-execution-activity > summary").click()');assert(await evaluate('document.querySelector(".factory-execution-body").textContent.includes("已写入文件")&&document.querySelector(".factory-execution-body").textContent.includes("source/layout-note.txt")'));assert(!await evaluate('document.querySelector(".factory-execution-raw").open'),'JSON日志默认收起');await evaluate('document.querySelector(".factory-execution-activity").scrollIntoView({block:"center"})');const activityShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'执行记录.png'),Buffer.from(activityShot.data,'base64'));await evaluate('Array.from(document.querySelectorAll(".factory-execution-path button")).at(-1).click()');await uiWait('document.querySelector(".factory-code-preview code")');assert(await evaluate('document.querySelector(".factory-code-preview").textContent.includes("布局验收文件")'),'实际文件代码可读取预览');await button('关闭代码');await uiWait('!document.querySelector(".factory-code-preview")');
 const currentId=await evaluate('(async()=>(await window.yibiao.factory.conversationList())[0].id)()');const contextFile=path.join(root,'workspace/factory-conversations',currentId+'.json');const contextValue=JSON.parse(fs.readFileSync(contextFile,'utf8'));contextValue.contextSummary={content:'# 对话摘要\n\n保留项目目标与尚未完成的任务。',messageCount:2,throughMessageId:contextValue.messages[0].id,at:new Date().toISOString()};fs.writeFileSync(contextFile,JSON.stringify(contextValue),'utf8');await evaluate('document.querySelector(".factory-chat-select").click()');await uiWait('document.querySelector(".factory-context-link")');assert(!await evaluate('document.querySelector(".factory-chat-messages").textContent.includes("已自动整理")'),'摘要不占正文');await evaluate('document.querySelector(".factory-context-link").click()');await uiWait('document.querySelector(".factory-summary-document")');assert(await evaluate('document.querySelector(".factory-summary-document").textContent.includes("尚未完成")'));await evaluate('document.querySelector(".factory-req-dialog .app-dialog-close").click()');await uiWait('!document.querySelector(".factory-summary-document")');
 await button('项目配置');await uiWait('document.querySelector("textarea[aria-label=项目名称]")');await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="项目名称"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'我想制作一个小学生加减乘除的计算器，网页版，帮我设计一下，这是一条很长的项目名称用于检验标题截断');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('保存项目配置');await uiWait('!document.querySelector(".factory-req-dialog[data-state=open]")');
 await evaluate('(async()=>{const c=await window.yibiao.config.load();const name="sensenova-6.8-flash-lite-long-context-model";await window.yibiao.config.save({...c,model_name:name,text_model_profiles:{...c.text_model_profiles,custom:{...c.text_model_profiles.custom,model_name:name}}});})()');holdNext=true;await evaluate(`(()=>{const el=document.querySelector('textarea[aria-label="开发消息"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'HEADER_RUNNING');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);await button('发送');await waitFor(()=>Boolean(releaseInterrupted),'等待运行中布局');await uiWait('document.querySelector(".factory-chat-waiting-dots i")');assert(await evaluate('getComputedStyle(document.querySelector(".factory-chat-waiting-dots i")).animationName!=="none"'));await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});assert(await evaluate('getComputedStyle(document.querySelector(".factory-chat-waiting-dots i")).animationName==="none"'));await send('Emulation.setEmulatedMedia',{features:[]});await uiWait('document.querySelector(".factory-chat-heading-meta").textContent.includes("long-context")');
 await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');await delay(400);for(const width of [1512,1280,520]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const h=document.querySelector(".factory-chat-heading"),meta=h.querySelector(".factory-chat-heading-meta").getBoundingClientRect(),group=h.querySelector(".factory-chat-heading-actions").getBoundingClientRect(),bs=[...h.querySelectorAll(".factory-chat-heading-actions > button")].map(e=>e.getBoundingClientRect());return h.scrollWidth<=h.clientWidth+1&&(meta.right<=group.left+1||meta.bottom<=group.top+1)&&bs.every((a,i)=>bs.every((b,j)=>i===j||a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1))&&new Set(bs.map(b=>Math.round(b.height))).size===1;})()'),'长标题及四按钮不得重叠或横向溢出，高度一致');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'标题栏四按钮-'+width+'.png'),Buffer.from(shot.data,'base64'));}await send('Emulation.clearDeviceMetricsOverride');releaseInterrupted();await uiWait('!document.querySelector(".factory-chat-live")');assert(!await evaluate('Boolean(document.querySelector(".factory-chat-waiting-dots,.factory-chat-state[data-active=true]"))'),'完成后停止状态动画');
 console.log('桌面通过：真实文件读写记录、原始JSON折叠、摘要辅助入口与独立阅读、用户右侧与助手左侧、长标题与四按钮对齐、等待动画与思考中、减少动态效果与完成后停止、同一回复节点持续更新、思考展开状态保留、向上阅读不强制滚动、六项参考始终可见、输入区无内部滚动、真实鼠标拖拽扩大输入框、方向键缩小输入框、Enter发送、Shift+Enter换行、中文选字不误发、即时正文、思考默认折叠、宽窄回复区大于输入区且无重叠、默认入口、对话转任务、来源跳转、删除确认与取消、删除当前对话后的空态、关联任务保留、宽窄删除按钮间距、统一关闭按钮、未保存关闭确认及取消保留、四类管理弹窗关闭、三主题表单。截图：'+shots);
}catch(error){console.error(error);if(send){try{console.error(await evaluate('document.body.innerText.slice(-2200)'));}catch{}}process.exitCode=1;}finally{socket?.close();await stop(electron);await stop(vite);model.close();fs.rmSync(root,{recursive:true,force:true});}})();
