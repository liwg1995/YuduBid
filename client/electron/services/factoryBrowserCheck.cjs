// 只在本次工作区托管的预览里执行声明式页面操作。不加载客户端 preload。
const { randomUUID } = require('node:crypto');
function browserPlan(input) {
  const { route = '/', actions = '', expected } = input || {};
  if (typeof route !== 'string' || !/^\/(?!\/)[a-zA-Z0-9_./:-]{0,199}$/.test(route)) throw Error('路由须以 / 开头。');
  if (typeof expected !== 'string' || !expected.trim() || expected.length > 200) throw Error('请填写不超过 200 字的预期可见文本。');
  if (typeof actions !== 'string' || actions.length > 1500) throw Error('操作步骤过长。');
  const commands = actions.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (commands.length > 8) throw Error('单个场景最多 8 步。');
  const steps = commands.map(command => {
    const parts = /^(点击|输入|选择)\s+(\S{1,150})(?:\s+(.{1,200}))?$/.exec(command);
    if (!parts || (parts[1] === '点击') === Boolean(parts[3])) throw Error('每行填写“点击 选择器”或“输入 选择器 值”或“选择 选择器 值”。');
    return { op: parts[1], selector: parts[2], value: parts[3] };
  });
  return { route, actions: commands.join('\n'), expected: expected.trim(), steps };
}

// 在独立的 JavaScript 世界中运行。用户提供的选择器和文本仅作参数。
function interact(step) {
  if (step.expected) {
    const body = document.body;
    return body && getComputedStyle(body).display !== 'none' && body.innerText.includes(step.expected) ? 'ok' : 'wait';
  }
  const nodes = document.querySelectorAll(step.selector);
  const field = nodes[0];
  if (nodes.length > 1) return '选择器匹配多个元素，请缩小范围。';
  if (!field || !field.getClientRects().length || field.matches(':disabled') || getComputedStyle(field).visibility === 'hidden') return 'wait';
  field.scrollIntoView({block:'center'});
  if (step.op === '点击') {
    if (field.closest('a[download],input[type=file]')) return '此处不支持上传或下载。';
    field.click();
  } else {
    const isSelect = field instanceof HTMLSelectElement;
    if ((step.op === '选择') !== isSelect || !isSelect && !(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement && ['text','search','number','email','tel','url'].includes(field.type))) return '请核对输入框或下拉框类型。';
    if (isSelect && !Array.from(field.options).some(opt => opt.value === step.value)) return 'wait';
    field.value = step.value;
    field.dispatchEvent(new Event('input', { bubbles:true }));
    field.dispatchEvent(new Event('change', { bubbles:true }));
  }
  return 'ok';
}

async function runBrowserCheck(preview, plan) {
  if (preview.status !== 'ready' || !['application','static'].includes(preview.mode)) throw Error('请先在应用预览中准备本任务的托管预览。');
  const target = new URL(preview.url);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port || target.username || target.password) throw Error('只支持托管的本机预览。');
  if (preview.mode === 'application') target.pathname = plan.route;
  else if (plan.route !== '/') throw Error('静态预览只支持入口页，请将路由设为 /。');
  const { BrowserWindow, session } = require('electron');
  const isolated = session.fromPartition('factory-check-'+randomUUID(), { cache:false });
  isolated.setPermissionCheckHandler(()=>false);
  isolated.setPermissionRequestHandler((_web,_permission,callback)=>callback(false));
  isolated.on('will-download',event=>event.preventDefault());
  isolated.webRequest.onBeforeRequest((request,callback)=>{
    const url = new URL(request.url);
    callback({ cancel: url.origin !== target.origin && !(url.protocol==='ws:' && url.host===target.host) && url.protocol!=='data:' });
  });
  const win = new BrowserWindow({ show:false, width:1200, height:800, useContentSize:true,
    webPreferences:{ session:isolated, nodeIntegration:false, sandbox:true, webSecurity:true, contextIsolation:true, backgroundThrottling:false, disableDialogs:true } });
  const web = win.webContents;
  web.setWindowOpenHandler(()=>({action:'deny'}));
  web.on('will-navigate',(event,url)=>{ if(new URL(url).origin !== target.origin) event.preventDefault(); });
  let timer;
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  async function verify() {
    await win.loadURL(target.href);
    for (const [i,step] of [...plan.steps,{expected:plan.expected}].entries()) {
      const end = Date.now()+3500;
      while (true) {
        if (new URL(web.getURL()).origin !== target.origin) throw Error('页面已离开本地预览。');
        const code = '(' + interact.toString() + ')(' + JSON.stringify(step) + ')';
        const result = await web.executeJavaScriptInIsolatedWorld(1001,[{code}]);
        if (result === 'ok') break;
        if (result !== 'wait') throw Error(result);
        if (Date.now() > end) throw Error(step.expected ? '页面未显示预期文本。' : '第 '+(i+1)+' 步未找到可操作元素。');
        await wait(120);
      }
      await wait(180);
    }
  }
  try {
    let passed = true, actual = '页面已显示预期文本。';
    try {
      await Promise.race([verify(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('浏览器验证超时。')),25000);})]);
    } catch (error) {
      passed = false;
      actual = /^(页面|第 |浏览器|选择器|此处|请核对)/.test(error.message) ? error.message.slice(0,180) : '页面或操作执行失败，请检查路由、选择器和预览服务。';
    }
    const shot = await web.capturePage().catch(()=>undefined);
    return { passed, actual, image:shot && !shot.isEmpty() ? shot.resize({width:960}).toJPEG(78) : undefined };
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
    isolated.webRequest.onBeforeRequest(null);
    await isolated.clearStorageData().catch(()=>{});
  }
}
module.exports = { browserPlan, runBrowserCheck };
