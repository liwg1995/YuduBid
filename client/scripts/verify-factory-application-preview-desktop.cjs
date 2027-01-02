const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const client=path.resolve(__dirname,'..');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'应用预览桌面验证-'));
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'应用预览界面截图-'));
 const app={getPath:()=>root};
 const projects=require(path.join(client,'electron/services/factoryProjects.cjs')).createFactoryProjects({app});
 const project=projects.sop.createParallelWorkspace();
 const entry='source/frontend/dist/index.html';
 fs.mkdirSync(path.dirname(path.join(project.root,entry)),{recursive:true});
 fs.writeFileSync(path.join(project.root,entry),'<html><h1>预览恢复验证页面</h1></html>','utf8');
 const server=net.createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
 const offlineOrigin='http://127.0.0.1:'+server.address().port;
 await new Promise(resolve=>server.close(resolve));
 const debug=net.createServer();debug.listen(0,'127.0.0.1');await once(debug,'listening');const port=debug.address().port;await new Promise(resolve=>debug.close(resolve));
 const opened=path.join(root,'opened.json'),hook=path.join(root,'hook.cjs');
 fs.writeFileSync(hook,`if(process.versions.electron&&process.type==='browser'){const Module=require('node:module'),load=Module._load;let configured=false;Module._load=function(name,...args){const value=load.call(this,name,...args);if(name==='electron'&&!configured){configured=true;const {app,shell}=value;app.commandLine.appendSwitch('remote-debugging-port',${JSON.stringify(String(port))});shell.openExternal=async url=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({url}),'utf8');}return value;};}`,'utf8');
 const windows=process.platform==='win32';
 const reuseDevServer=process.env.YIBIAO_REUSE_DEV_SERVER==='1';
 const rendererOrigin=new URL(reuseDevServer&&process.env.ELECTRON_RENDERER_URL||'http://127.0.0.1:5173').origin;
 const child=spawn(reuseDevServer?require('electron'):(windows?(process.env.ComSpec||'cmd.exe'):'npm'),reuseDevServer?['.']:(windows?['/d','/s','/c','npm.cmd run dev']:['run','dev']),{cwd:client,env:{...process.env,...(reuseDevServer?{ELECTRON_RENDERER_URL:rendererOrigin}:{}),YIBIAO_USER_DATA_DIR:root,NODE_OPTIONS:'--require '+JSON.stringify(hook.replace(/\\/g,'/'))},stdio:['ignore','pipe','pipe'],detached:!windows});
 let log='';for(const s of [child.stdout,child.stderr])s.on('data',data=>{log=(log+data).slice(-20000);});
 let socket;
 async function wait(check,label){for(let i=0;i<150;i++){if(await check())return;await delay(200);}throw Error('超时 '+label+'\n'+log);}
 try{
  let page;
  await wait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+port+'/json')).json()).find(p=>p.type==='page'&&p.url.startsWith(rendererOrigin+'/'));return page;}catch{return false;}},'Electron窗口');
  socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');let seq=0;
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const listener=event=>{const v=JSON.parse(event.data);if(v.id!==id)return;socket.removeEventListener('message',listener);if(v.error||v.result?.exceptionDetails)reject(Error(JSON.stringify(v)));else resolve(v.result);};socket.addEventListener('message',listener);socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  await wait(()=>evaluate('Boolean(window.yibiao?.factory&&document.querySelector("#root")?.children.length)'),'Renderer及preload');
  await evaluate(`window.yibiao.factory.projectApplicationPreviewSave({id:${JSON.stringify(project.id)},address:${JSON.stringify(offlineOrigin)}})`);
  await evaluate(`(async()=>{const loadReactModule=name=>{const resource=performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name));if(!resource)throw Error('未找到已加载的模块 '+name);return import(resource.name);};const {default:React}=await loadReactModule('react.js');const {default:ReactDOM}=await loadReactModule('react-dom_client.js');const {createRoot}=ReactDOM;
    // 复用客户端实际加载的模块地址。热更新后独立导入无版本参数的文件会产生第二个通知上下文。
    const toastPath = '/src/shared/ui/ToastProvider.tsx';
    const toast = performance.getEntriesByType('resource').findLast(entry => new URL(entry.name).pathname === toastPath);
    const { ToastProvider } = await import(toast?.name || toastPath);
    const {default:Preview}=await import('/src/features/factory/FactoryApplicationPreview.tsx');const {default:ModulePreview}=await import('/src/features/factory/FactoryModulePreviewButton.tsx');await import('/src/features/factory/factory.css');document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='preview-smoke';el.className='factory-page';el.style.cssText='max-width:760px;margin:auto;height:100vh';document.body.append(el);const root=createRoot(el);window.__renderPreview=()=>root.render(React.createElement(ToastProvider,null,React.createElement(Preview,{projectId:${JSON.stringify(project.id)},entries:[${JSON.stringify(entry)}],applicationAddress:${JSON.stringify(offlineOrigin)}}),React.createElement(ModulePreview,{projectId:${JSON.stringify(project.id)},module:{id:'scores',name:'年级主任端页面',previewRoute:'/scores',status:'review'}})));window.__renderPreview();})()`);
  await wait(()=>evaluate('document.querySelector("#preview-smoke .factory-primary")&&!document.querySelector("#preview-smoke .factory-primary").disabled'),'准备按钮可用');
  assert.equal(await evaluate('document.querySelector("#preview-smoke .factory-primary").textContent.trim()'),'准备预览');
  assert.equal(await evaluate('[...document.querySelectorAll("#preview-smoke details")].find(el=>el.querySelector("summary").textContent==="高级设置").open'),false);
  await evaluate('document.querySelector("#preview-smoke .factory-primary").click()');
  await wait(()=>evaluate('Boolean(document.querySelector("#preview-smoke [data-state=ready]"))'),'后台准备完成');
  assert(await evaluate('document.querySelector("#preview-smoke").textContent.includes("仅查看样式")'));
  await evaluate('window.__renderPreview()');
  await wait(()=>evaluate('Boolean(document.querySelector("#preview-smoke [data-state=ready]"))'),'恢复就绪状态');
  await evaluate('document.querySelector("#preview-smoke .factory-module-preview-link").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".factory-module-preview-dialog [data-state=ready]"))'),'模块复用预览会话');
  await evaluate('document.querySelector(".factory-module-preview-dialog .factory-primary").click()');
  await wait(()=>Promise.resolve(fs.existsSync(opened)),'浏览器打开');
  const url=JSON.parse(fs.readFileSync(opened,'utf8')).url;
  const welcome=await fetch(url,{redirect:'manual'});assert.equal(welcome.status,303);assert.equal(welcome.headers.get('location'),'/scores');
  const cookie=welcome.headers.get('set-cookie').split(';')[0];
  assert.match(await(await fetch(new URL('/scores',url),{headers:{cookie,accept:'text/html'}})).text(),/预览恢复验证页面/);
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  for(const theme of ['classic','aurora','dark']){
   await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
   await delay(200);
   assert(await evaluate('(()=>{const el=document.querySelector(".factory-module-preview-dialog");const r=el.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight+1;})()'),'预览卡片位于视口内');
   const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,theme+'.png'),Buffer.from(shot.data,'base64'));
  }
  await evaluate('[...document.querySelectorAll(".factory-module-preview-dialog button")].find(el=>el.textContent.trim()==="停止预览").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".factory-module-preview-dialog [data-state=stopped]"))'),'模块内停止预览');
  assert.equal(await evaluate('window.yibiao.factory.projectGet('+JSON.stringify(project.id)+').then(p=>Boolean(p.sopOwner))'),false);
  console.log('Electron桌面验证通过：npm run dev、真实IPC与后台准备、就绪按钮、模块路由、会话复用、停止释放工作区、三套主题。截图：'+shots);
 }finally{
  socket?.close();try{if(windows){const killer=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await once(killer,'exit');}else process.kill(-child.pid,'SIGTERM');}catch{}
  await delay(600);fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
