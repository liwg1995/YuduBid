const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'流程兼容验证-'));app.setPath('userData',root);app.on('window-all-closed',()=>{});
const task={id:'fixture',status:'paused',cursor:0,nodes:[{id:'implement',name:'开发实现'}],attempts:[]};let reads=0,window;
ipcMain.handle('factory:requirement-get',()=>{reads++;return task;});
async function open(){window=new BrowserWindow({show:false,webPreferences:{preload:path.resolve(__dirname,'../electron/preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});await window.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<body>流程兼容测试</body>'));}
app.whenReady().then(async()=>{try{
 await open();let warnings=0;window.webContents.on('console-message',(_e,_level,message)=>{if(message.includes('[factory-progress-compatibility]'))warnings++;});
 const old=await window.webContents.executeJavaScript('window.yibiao.factory.requirementProgress("fixture")');assert.equal(old.nodes[old.cursor].name,'开发实现');assert.equal(old.progressCompatibility,true);
 await window.webContents.executeJavaScript('window.yibiao.factory.requirementProgress("fixture")');assert.equal(reads,2);assert.equal(warnings,1);window.destroy();
 ipcMain.handle('factory:requirement-progress',()=>{throw Error('任务文件读取失败，请检查本地文件。');});reads=0;await open();const error=await window.webContents.executeJavaScript('window.yibiao.factory.requirementProgress("fixture").then(()=>"unexpected",error=>error.message)');assert.match(error,/任务文件读取失败/);assert.equal(reads,0,'真实读取失败不能降级掩盖');window.destroy();
 ipcMain.removeHandler('factory:requirement-progress');ipcMain.handle('factory:requirement-progress',()=>({...task,progressSnapshot:true}));await open();const modern=await window.webContents.executeJavaScript('window.yibiao.factory.requirementProgress("fixture")');assert.equal(modern.progressSnapshot,true);assert(!modern.progressCompatibility);assert.equal(reads,0);window.destroy();
 console.log('流程兼容通过：旧后台缺少进度接口时降级读取真实开发阶段，只记录一次诊断；新后台保留轻量快照，真实读取错误不被掩盖。');fs.rmSync(root,{recursive:true,force:true});app.exit(0);
 }catch(error){console.error(error);app.exit(1);}});
