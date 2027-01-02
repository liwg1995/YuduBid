const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const client=path.resolve(__dirname,'..');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'执行恢复桌面验证-'));
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'执行恢复界面截图-'));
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
  const examples=[
   {id:'stalled',error:'本阶段的自动检查仍未通过。',recovery:{reason:'本轮未取得进展：连续32次操作未保存有效产物。',failureKind:'stalled',diagnosticCode:'FACTORY_FOCUSED_VERIFICATION'},events:[{action:'strategy-change',phase:'completed',success:false,output:'本轮未取得进展：连续32次操作未保存有效产物。'},{action:'recovery-analysis',phase:'completed',success:false,output:'执行停滞，已有文件和进度保留。'}]},
   {id:'edit',error:'文件修改未保存：service.ts',recovery:{diagnosticCode:'FACTORY_EDIT_BLOCKED',reason:'局部替换未匹配'},events:[{action:'write',path:'service.ts',phase:'completed',success:false,error:'原文片段未匹配，修改未保存。'}]},
   {id:'environment',error:'运行环境异常',events:[{action:'command',command:'npm test',phase:'completed',success:false,exitCode:127,output:'npm: command not found'}]},
   {id:'test',error:'检查未通过',events:[{action:'run',script:'test:teacher',phase:'completed',success:false,exitCode:1,output:'FAIL teacher.spec.ts\nTests: 1 failed, 7 passed'}]},
  ].map(item=>({...item,status:'failed',script:'文本模型开发任务',startedAt:new Date().toISOString(),output:''}));
  await evaluate(`(async()=>{const loadReactModule=name=>{const resource=performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name));if(!resource)throw Error('未找到已加载的模块 '+name);return import(resource.name);};const {default:React}=await loadReactModule('react.js');const {default:ReactDOM}=await loadReactModule('react-dom_client.js');
    // 复用客户端实际加载的模块地址。热更新后独立导入无版本参数的文件会产生第二个通知上下文。
    const toastPath = '/src/shared/ui/ToastProvider.tsx';
    const toast = performance.getEntriesByType('resource').findLast(entry => new URL(entry.name).pathname === toastPath);
    const { ToastProvider } = await import(toast?.name || toastPath);
    const {default:Activity}=await import('/src/features/factory/FactoryExecutionActivity.tsx');await import('/src/features/factory/factory.css');document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='stall-smoke';el.className='factory-page';el.style.cssText='max-width:1000px;margin:auto;height:100vh';document.body.append(el);ReactDOM.createRoot(el).render(React.createElement(ToastProvider,null,...${JSON.stringify(examples)}.map(run=>React.createElement(Activity,{key:run.id,run,showRaw:false}))));})()`);
  await wait(()=>evaluate('document.querySelectorAll("#stall-smoke .factory-execution-latest").length===4'),'执行结果渲染');
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#stall-smoke .factory-execution-latest")].map(el=>el.textContent)'),['执行停滞','修改未保存','运行环境异常','检查未通过']);
  await evaluate('document.querySelectorAll("#stall-smoke details").forEach(el=>{el.open=true})');
  assert.equal(await evaluate('[...document.querySelectorAll("#stall-smoke .factory-tool-invocation")].some(el=>/strategy-change|recovery-analysis/.test(el.textContent))'),false,'诊断动作使用中文展示');
  assert(await evaluate('document.querySelector("#stall-smoke").textContent.includes("test:teacher")'),'保留具体失败脚本');
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  for(const theme of ['classic','aurora','dark']){
   await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
   await delay(150);const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,theme+'.png'),Buffer.from(shot.data,'base64'));
  }
  console.log('执行状态界面通过：npm run dev与preload、旧停滞记录分类、修改未保存、环境异常、真实测试失败、中文诊断标签及三套主题。截图：'+shots);
 }finally{
  socket?.close();try{if(windows){const killer=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await once(killer,'exit');}else process.kill(-child.pid,'SIGTERM');}catch{}
  await delay(600);fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
