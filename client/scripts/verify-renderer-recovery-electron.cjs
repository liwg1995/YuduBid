const {app,BrowserWindow}=require('electron');const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'界面恢复验证-'));app.setPath('userData',root);const records=[];let window,timer;
app.whenReady().then(async()=>{try{window=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});let prompts=0;
 require('../electron/utils/rendererHealth.cjs').installRendererHealth({window,logger:{info:(event,data)=>records.push({event,...data}),error:(event,data)=>records.push({event,...data})},dialog:{showMessageBox:async()=>{prompts++;return {response:0};}}});
 await window.loadURL('data:text/html;charset=utf-8,<html><body>界面恢复测试</body></html>');const old=window.webContents.getOSProcessId();
 await new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('界面恢复超时')),20000);window.webContents.once('did-finish-load',resolve);window.webContents.forcefullyCrashRenderer();});
 clearTimeout(timer);assert.equal(prompts,1);assert(records.some(item=>item.event==='renderer-process-gone'));assert(records.some(item=>item.event==='renderer-recovery-requested'));assert(!window.isDestroyed());assert(window.webContents.getOSProcessId()!==old);assert.equal(await window.webContents.executeJavaScript('document.body.textContent'),'界面恢复测试');console.log('真实Electron渲染恢复通过：强制退出渲染进程后记录原因、提示一次、只重载界面、Main存活及页面恢复。');app.exit(0);
 }catch(error){console.error(error);app.exit(1);}finally{clearTimeout(timer);fs.rmSync(root,{recursive:true,force:true});}});
