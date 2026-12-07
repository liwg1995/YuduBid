const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
function validateDevelopment(config){
 if(!config||!['vite','next','generic'].includes(config.preset)||(typeof config.script!=='string'||!/^\w[\w:-]{0,79}$/.test(config.script))||!Number.isInteger(config.startupSeconds)||config.startupSeconds<1||config.startupSeconds>120)throw Error('请填写启动脚本、服务类型及1～120秒的就绪等待时间。');
}
function createFactoryDevelopmentPreview({app,projects,openExternal=url=>require('electron').shell.openExternal(url),maxSessionMs=30*60*1000}){
 const root=path.join(app.getPath('userData'),'workspace','factory-development-previews'),active=new Map();let closed=false;
 const file=id=>{if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))throw Error('开发预览编号无效。');return path.join(root,id+'.json');};
 function save(value){fs.mkdirSync(root,{recursive:true});fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value),'utf8');fs.renameSync(file(value.id)+'.tmp',file(value.id));}
 function status(id){if(active.has(id))return active.get(id).value;const target=file(id);if(!fs.existsSync(target))return {id,status:'idle'};const value=JSON.parse(fs.readFileSync(target,'utf8'));if(['starting','ready','stopping'].includes(value.status)){value.status='interrupted';value.error='上次开发服务已中断，请重新启动。';save(value);}return value;}
 async function port(){const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const result=server.address().port;await new Promise(resolve=>server.close(resolve));return result;}
 function start({id,projectId,config,resumeOwner,canResume=()=>false}){
  validateDevelopment(config);file(id);if(closed||active.has(id))throw Error('开发预览正在执行或服务已关闭。');
  const session={value:{id,projectId,status:'starting',createdAt:new Date().toISOString()},stopped:false};active.set(id,session);save(session.value);
  void (async()=>{try{
   session.value.port=await port();if(session.stopped||closed)return;
   if(resumeOwner)projects.sop.transferPreviewOwner({id:projectId,expected:resumeOwner,owner:id});else projects.sop.acquire(projectId,id);session.locked=true;
   session.value.runId=projects.sop.startDevelopment({id:projectId,owner:id,config,port:session.value.port});save(session.value);
   session.timer=setTimeout(()=>stop(id),maxSessionMs);session.timer.unref();
   const finished=projects.sop.waitRun(projectId,session.value.runId).then(run=>{session.exited=true;if(session.stopped&&session.value.status==='stopping'){session.value.status='stopped';save(session.value);}if(!session.stopped){session.value.status='failed';session.value.error=run.error||'开发服务已退出，退出码：'+run.exitCode;save(session.value);}finish();});
   session.finished=finished;
   const until=Date.now()+config.startupSeconds*1000;
   while(!session.stopped&&!session.exited&&Date.now()<until){
    try{const response=await fetch('http://127.0.0.1:'+session.value.port+'/',{redirect:'manual',signal:AbortSignal.timeout(700)});await response.body?.cancel();if(response.status>=200&&response.status<400){if(session.stopped||session.exited)return;session.value.status='ready';save(session.value);return;}}catch{}
    await new Promise(resolve=>setTimeout(resolve,100));
   }
   if(!session.stopped&&!session.exited){session.value.error='开发服务未在指定时间内就绪，请查看启动日志。';stop(id,true);}
  }catch(error){session.value.status='failed';session.value.error=error.message;save(session.value);if(session.value.runId){try{projects.stop({id:projectId,runId:session.value.runId});}catch{}await projects.sop.waitRun(projectId,session.value.runId);}finish();}
  finally{if(!session.value.runId)finish();}
  function finish(){if(session.finalized)return;session.finalized=true;clearTimeout(session.timer);if(session.locked){projects.sop.release(projectId,id);if(resumeOwner&&canResume())projects.sop.acquire(projectId,resumeOwner);}active.delete(id);}
  })();return session.value;
 }
 function stop(id,failed=false){const session=active.get(id);if(!session)return status(id);session.stopped=true;session.value.status=failed?'failed':session.value.runId?'stopping':'stopped';save(session.value);if(session.value.runId){try{projects.stop({id:session.value.projectId,runId:session.value.runId});}catch{}}return session.value;}
 async function open(id){const session=active.get(id);if(session?.value.status!=='ready')throw Error('开发服务尚未就绪或已停止。');await openExternal('http://127.0.0.1:'+session.value.port+'/');}
 function close(){closed=true;for(const id of active.keys())stop(id);}
 app.once?.('before-quit',close);return {hasProject:projectId=>[...active.values()].some(session=>session.value.projectId===projectId),stopProject:projectId=>{for(const [id,session]of active)if(session.value.projectId===projectId)stop(id);},start,stop,open,status,close};
}
module.exports={createFactoryDevelopmentPreview,validateDevelopment};
