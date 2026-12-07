// Run with the repository's Electron binary, not ELECTRON_RUN_AS_NODE.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createFactoryStaticPreview}=require('../electron/services/factoryStaticPreview.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'SPA真实浏览器-'));app.setPath('userData',path.join(root,'userdata'));
let service,win;
const wait=async(fn,label)=>{for(let n=0;n<150;n++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,30));}throw Error('等待超时：'+label);};
app.whenReady().then(async()=>{try{
 const source=path.join(root,'项目/source/dist');fs.mkdirSync(path.join(source,'assets'),{recursive:true});
 fs.writeFileSync(path.join(source,'index.html'),'<html><head><title>SPA浏览器验收</title><link rel="stylesheet" href="assets/style.css"></head><body><h1>本机预览</h1><div id="route"></div><a id="link" href="/reports/detail?q=中文">报表</a><script type="module" src="assets/app.js"></script></body></html>','utf8');
 fs.writeFileSync(path.join(source,'assets/app.js'),`import {label} from '/assets/module.js';
 function render(){document.querySelector('#route').textContent=label+location.pathname+location.search+location.hash;}
 window.addEventListener('popstate',render);window.addEventListener('hashchange',render);window.go=p=>{history.pushState({},'',p);render();};window.replace=p=>{history.replaceState({},'',p);render();};render();fetch('/data.json').then(r=>r.json()).then(d=>document.body.dataset.data=d.value);`,'utf8');
 fs.writeFileSync(path.join(source,'assets/sw.js'),"self.addEventListener('fetch',()=>{});",'utf8');
 fs.writeFileSync(path.join(source,'assets/module.js'),"export const label='当前路径：';",'utf8');fs.writeFileSync(path.join(source,'assets/style.css'),'#route{color:rgb(1, 2, 3)}','utf8');fs.writeFileSync(path.join(source,'data.json'),'{"value":"静态数据"}','utf8');
 let url;service=createFactoryStaticPreview({app,openExternal:async value=>{url=value;}});const snapshot=await service.capture(path.join(root,'项目'),{directory:'source/dist',entry:'index.html',spaFallback:true});
 win=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,partition:'spa-verification-'+Date.now()}});
 await service.open(snapshot.id);await win.loadURL(url);const evaluate=code=>win.webContents.executeJavaScript(code);
 await wait(()=>evaluate("document.body.dataset.data==='静态数据'"),'ES模块与JSON资源');assert.equal(await evaluate('location.pathname'),'/');assert.equal(await evaluate("getComputedStyle(document.querySelector('#route')).color"),'rgb(1, 2, 3)');assert.equal(await evaluate("typeof window.yibiao+'|'+typeof require"),'undefined|undefined');assert.equal(await evaluate("document.cookie.includes('factory_preview_')"),false);assert.equal(await evaluate("navigator.serviceWorker.register('/assets/sw.js').then(()=>false,()=>true)"),true);
 await evaluate("window.go('/users/42?tab=设计#detail')");assert.match(await evaluate("document.querySelector('#route').textContent"),/users\/42/);win.webContents.reload();await wait(()=>evaluate("document.body.dataset.data==='静态数据'"),'深层刷新及相对资源');assert.equal(await evaluate('decodeURI(location.pathname+location.search+location.hash)'),'/users/42?tab=设计#detail');
 await evaluate("window.replace('/users/43?mode=edit')");await evaluate("window.go('/second')");await evaluate('history.back()');await wait(()=>evaluate("location.pathname==='/users/43'"),'返回');await evaluate('history.forward()');await wait(()=>evaluate("location.pathname==='/second'"),'前进');
 await evaluate("document.querySelector('#link').click()");await wait(()=>evaluate("location.pathname==='/reports/detail'&&document.body.dataset.data==='静态数据'"),'原生链接跳转');
 assert.equal(await evaluate("fetch('/missing.js').then(r=>r.status)"),404);assert.equal(await evaluate("fetch('/api/missing',{headers:{accept:'application/json'}}).then(r=>r.status)"),404);assert.equal((await fetch(new URL(url).origin+'/reports/detail',{headers:{accept:'text/html'}})).status,404);
 await evaluate("location.hash='#/hash-route'");assert.match(await evaluate("document.querySelector('#route').textContent"),/hash-route/);
 const second=await service.capture(path.join(root,'项目'),{directory:'source/dist',entry:'index.html',spaFallback:true});const firstURL=url;await service.open(second.id);const secondURL=url;assert.notEqual(new URL(firstURL).port,new URL(secondURL).port);await win.loadURL(secondURL);await wait(()=>evaluate("document.body.dataset.data==='静态数据'"),'第二会话');await win.loadURL(new URL(firstURL).origin+'/users/42');await wait(()=>evaluate("document.body.dataset.data==='静态数据'"),'恢复第一会话');service.remove(second.id);assert.equal((await fetch(new URL(firstURL).origin+'/',{headers:{accept:'text/html'}})).status,404);await assert.rejects(fetch(secondURL));
 const screenshot=path.join(root,'SPA浏览器验收.png');fs.writeFileSync(screenshot,(await win.webContents.capturePage()).toPNG());console.log('SPA Chromium通过：模块/CSS/JSON、根路径、History跳转、深层刷新、查询/hash、replace/前进/后退、原生链接、资源404、鉴权、HttpOnly及无桌面IPC。截图：'+screenshot);
 }catch(error){console.error(error);process.exitCode=1;}finally{win?.destroy();service?.close();app.exit(process.exitCode||0);}});
