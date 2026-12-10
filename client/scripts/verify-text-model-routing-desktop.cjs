const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const client=path.resolve(__dirname,'..');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查桌面验证-'));
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查界面截图-'));
 const debug=net.createServer();debug.listen(0,'127.0.0.1');await once(debug,'listening');const port=debug.address().port;await new Promise(resolve=>debug.close(resolve));
 const opened=path.join(root,'opened.json'),hook=path.join(root,'hook.cjs');
 fs.writeFileSync(hook,`if(process.versions.electron&&process.type==='browser'){const Module=require('node:module'),load=Module._load;let configured=false;Module._load=function(name,...args){const value=load.call(this,name,...args);if(name==='electron'&&!configured){configured=true;const {app,shell,ipcMain}=value;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,channel==='tasks:get-active'?()=>[{type:'rejection-check-run'},{type:'rejection-items-extraction'}]:listener);app.commandLine.appendSwitch('remote-debugging-port',${JSON.stringify(String(port))});shell.openExternal=async url=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({url}),'utf8');}return value;};}`,'utf8');
 const windows=process.platform==='win32';
 const reuseDevServer=process.env.YIBIAO_REUSE_DEV_SERVER==='1';
 const child=spawn(reuseDevServer?require('electron'):(windows?(process.env.ComSpec||'cmd.exe'):'npm'),reuseDevServer?['.']:(windows?['/d','/s','/c','npm.cmd run dev']:['run','dev']),{cwd:client,env:{...process.env,...(reuseDevServer?{ELECTRON_RENDERER_URL:'http://127.0.0.1:5173'}:{}),YIBIAO_USER_DATA_DIR:root,NODE_OPTIONS:'--require '+JSON.stringify(hook.replace(/\\/g,'/'))},stdio:['ignore','pipe','pipe'],detached:!windows});
 let log='';for(const s of [child.stdout,child.stderr])s.on('data',data=>{log=(log+data).slice(-20000);});
 let socket;
 async function wait(check,label){for(let i=0;i<150;i++){if(await check())return;await delay(200);}throw Error('超时 '+label+'\n'+log);}
 try{
  let page;
  await wait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+port+'/json')).json()).find(p=>p.type==='page'&&p.url.includes('5173'));return page;}catch{return false;}},'Electron窗口');
  socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');let seq=0;
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const listener=event=>{const v=JSON.parse(event.data);if(v.id!==id)return;socket.removeEventListener('message',listener);if(v.error||v.result?.exceptionDetails)reject(Error(JSON.stringify(v)));else resolve(v.result);};socket.addEventListener('message',listener);socket.send(JSON.stringify({id,method,params}));});
  socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')console.error('Renderer异常',JSON.stringify(data.params));});await send('Runtime.enable');
  const evaluate=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  await wait(()=>evaluate('Boolean(window.yibiao?.factory&&document.querySelector("#root")?.children.length)'),'Renderer及preload');
  await evaluate(`(async()=>{const config=await window.yibiao.config.load();const profile={provider:'custom',base_url:'http://127.0.0.1:9/v1',api_key:'fixture',model_name:'测试模型',context_length_limit:32768,output_token_limit:2048};config.text_model_presets={active_id:'main',entries:['main','backup-a','backup-b',...Array.from({length:18},(_,i)=>'extra-'+i)].map(id=>({id,name:id,config:{...profile,model_name:id},models:[]}))};config.text_model_provider='custom';Object.assign(config,profile);config.text_model_profiles.custom=profile;config.text_model_routing={enabled:false,backup_ids:[]};await window.yibiao.config.save(config);localStorage.setItem('yibiao-settings-active-tab','general');localStorage.setItem('yudubid-ui-appearance','modern');document.documentElement.dataset.uiAppearance='modern';const {default:React}=await import('/node_modules/.vite/deps/react.js');const {default:ReactDOM}=await import('/node_modules/.vite/deps/react-dom_client.js');const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');const {default:Page}=await import('/src/features/settings/pages/SettingsPage.tsx');const tooltipUrl=performance.getEntriesByType('resource').map(entry=>entry.name).find(name=>name.includes('/@radix-ui_react-tooltip.js?'));const Tooltip=await import(tooltipUrl);document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='routing-smoke';el.className='modern-shell';el.style.cssText='height:100vh;display:block;padding:24px;overflow:hidden';document.body.append(el);window.__routingRoot=ReactDOM.createRoot(el);window.__routingRoot.render(React.createElement(Tooltip.Provider,null,React.createElement(Providers,null,React.createElement(Page))));})()`);
  await wait(()=>evaluate('Boolean(document.querySelector("#routing-smoke .settings-model-routing input"))'),'通用页自动切换设置');
  assert.equal(await evaluate('document.querySelector("#routing-smoke .settings-model-routing input").checked'),false);
  await evaluate('document.querySelector("#routing-smoke .settings-model-routing input").click()');
  await wait(()=>evaluate('document.querySelectorAll("#routing-smoke .settings-routing-model").length===20'),'备用模型列表');
  assert(await evaluate('(()=>{const el=document.querySelector("#routing-smoke .settings-routing-list");return el.scrollHeight>el.clientHeight&&el.clientHeight<=360})()'),'多模型列表限高滚动');
  assert(await evaluate('(()=>{const el=document.querySelector("#routing-smoke .settings-routing-list");el.scrollTop=el.scrollHeight;const moved=el.scrollTop>0;el.scrollTop=0;return moved})()'),'列表可以滚动选择');
  await evaluate('[...document.querySelectorAll("#routing-smoke .settings-routing-model input")].slice(0,2).forEach(el=>el.click())');
  await delay(150);
  await evaluate('[...document.querySelectorAll("#routing-smoke button")].find(el=>el.getAttribute("aria-label")==="上移 backup-b").click()');
  await delay(150);
  assert((await evaluate('document.querySelector("#routing-smoke .settings-routing-model").innerText')).includes('backup-b'));
  await evaluate('[...document.querySelectorAll("#routing-smoke button")].find(el=>el.textContent==="保存设置").click()');
  await wait(()=>evaluate('(async()=>{const c=await window.yibiao.config.load();return c.text_model_routing?.enabled&&c.text_model_routing.backup_ids.join(",")==="backup-b,backup-a"})()'),'保存至Main配置');
  assert.equal(await evaluate('(async()=>{const c=await window.yibiao.config.load();return c.text_model_presets.active_id})()'),'main');
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  for(const theme of ['classic','aurora','dark']){
    await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
    await delay(100);assert(await evaluate('document.querySelector("#routing-smoke .settings-routing-details").getBoundingClientRect().width>300'));const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'routing-'+theme+'.png'),Buffer.from(shot.data,'base64'));
  }
  console.log('通过：真实Electron通用设置默认关闭、勾选备用、排序、IPC保存、默认模型不变；截图：'+shots);
 }finally{
  socket?.close();try{if(windows){const killer=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await once(killer,'exit');}else process.kill(-child.pid,'SIGTERM');}catch{}
  await delay(600);fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
