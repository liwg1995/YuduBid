const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createAppLogger}=require('../electron/utils/appLogger.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'更新限流日志-'));
 try{
  const logger=createAppLogger({getPath:()=>root});
  // Evaluate the real handler without loading unrelated Electron IPC services.
  const source=fs.readFileSync(path.join(__dirname,'../electron/ipc/index.cjs'),'utf8');
  const handler=source.slice(source.indexOf('async function fetchLatestReleaseInfo('),source.indexOf('\nfunction registerUnavailableTechnicalPlanIpc('));
  for(const status of [429,503]){
   const original=Object.assign(new Error('更新服务暂时不可用'),{status,retryAt:12345});
   const fetchLatest=vm.runInNewContext(handler+';fetchLatestReleaseInfo',{Date,AbortController,setTimeout,clearTimeout,normalizeUpdateSource:()=> 'github',fetchSynchronizedReleases:async()=>{throw original;}});
   await assert.rejects(fetchLatest({logger}),error=>error===original);
  }
  const logs=fs.readdirSync(logger.directory,{withFileTypes:true}).filter(entry=>entry.isDirectory()).flatMap(entry=>fs.readdirSync(path.join(logger.directory,entry.name)).filter(name=>name.endsWith('.log')).map(name=>fs.readFileSync(path.join(logger.directory,entry.name,name),'utf8'))).join('\n');
  assert.match(logs,/update-check-failed/);assert.match(logs,/warning/);assert.match(logs,/429/);assert.match(logs,/503/);
  console.log('更新检查通过：真实日志接口保存429警告/503错误，原始错误与重试信息正常返回，不被日志异常覆盖。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
