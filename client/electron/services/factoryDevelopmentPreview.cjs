const fs=require('node:fs'),path=require('node:path');
const {availablePort,portConflict,bindingToken}=require('./factoryPreviewRuntime.cjs');
function validateDevelopment(config){
 if(!config||!['vite','next','generic'].includes(config.preset)||(typeof config.script!=='string'||!/^\w[\w:-]{0,79}$/.test(config.script))||!Number.isInteger(config.startupSeconds)||config.startupSeconds<1||config.startupSeconds>120)throw Error('请填写启动脚本、服务类型及1～120秒的就绪等待时间。');
}
function createFactoryDevelopmentPreview({app,projects,openExternal=url=>require('electron').shell.openExternal(url),maxSessionMs=30*60*1000,allocatePort=availablePort}){
 const root=path.join(app.getPath('userData'),'workspace','factory-development-previews'),active=new Map();let closed=false;
 const file=id=>{if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))throw Error('开发预览编号无效。');return path.join(root,id+'.json');};
 function save(value){fs.mkdirSync(root,{recursive:true});fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value),'utf8');fs.renameSync(file(value.id)+'.tmp',file(value.id));}
 function status(id){if(active.has(id))return active.get(id).value;const target=file(id);if(!fs.existsSync(target))return {id,status:'idle'};const value=JSON.parse(fs.readFileSync(target,'utf8'));if(['starting','ready','stopping'].includes(value.status)){value.status='interrupted';value.error='上次开发服务已中断，请重新启动。';save(value);}return value;}
 function start({id,projectId,config,resumeOwner,canResume=()=>false}){
  validateDevelopment(config);file(id);if(closed||active.has(id))throw Error('开发预览正在执行或服务已关闭。');
  const session={value:{id,projectId,status:'starting',createdAt:new Date().toISOString()},stopped:false};active.set(id,session);save(session.value);
  void (async()=>{try{
   if(resumeOwner)projects.sop.transferPreviewOwner({id:projectId,expected:resumeOwner,owner:id});else projects.sop.acquire(projectId,id);session.locked=true;
   session.timer=setTimeout(()=>stop(id),maxSessionMs);session.timer.unref();
   for(let attempt=0;attempt<3;attempt++){
    session.value.port=await allocatePort();if(session.stopped||closed)break;
    const token=bindingToken();let output='',exited=false;
    session.value.runId=projects.sop.startDevelopment({id:projectId,owner:id,config,port:session.value.port,token,onOutput:chunk=>{output=(output+chunk).slice(-24000);}});save(session.value);
    const finished=projects.sop.waitRun(projectId,session.value.runId).then(run=>{exited=true;return run;});
    const until=Date.now()+config.startupSeconds*1000;
    while(!session.stopped&&!exited&&Date.now()<until){
     if(portConflict(output))break;
     if(output.includes('FACTORY_PREVIEW_BOUND:'+token+':'+session.value.port))try{const response=await fetch('http://127.0.0.1:'+session.value.port+'/',{redirect:'manual',signal:AbortSignal.timeout(700)});await response.body?.cancel();if(response.status>=200&&response.status<400&&!session.stopped&&!exited&&!portConflict(output)){
      session.value.status='ready';save(session.value);
      const run=await finished;
      if(!session.stopped){session.value.status='failed';session.value.error=run.error||'开发服务已退出，退出码：'+run.exitCode;}
      else if(session.value.status==='stopping')session.value.status='stopped';
      save(session.value);return;
     }}catch{}
     await new Promise(resolve=>setTimeout(resolve,100));
    }
    try{projects.stop({id:projectId,runId:session.value.runId});}catch{}
    const run=await finished;
    if(session.stopped){if(session.value.status==='stopping')session.value.status='stopped';save(session.value);break;}
    if(portConflict(output+(run.output||''))&&attempt<2){console.info('[factory-development-preview-port-retry]',{projectId,attempt:attempt+1});continue;}
    throw Error(exited?'开发服务已退出，退出码：'+run.exitCode:'开发服务未在指定时间内就绪，请查看启动日志及PORT配置。');
   }
  }catch(error){session.value.status='failed';session.value.error=error.message;save(session.value);if(session.value.runId){try{projects.stop({id:projectId,runId:session.value.runId});}catch{}await projects.sop.waitRun(projectId,session.value.runId);}}
  finally{finish();}
  function finish(){if(session.finalized)return;session.finalized=true;clearTimeout(session.timer);if(session.locked){projects.sop.release(projectId,id);if(resumeOwner&&canResume())projects.sop.acquire(projectId,resumeOwner);}active.delete(id);}
  })();return session.value;
 }
 function stop(id,failed=false){const session=active.get(id);if(!session)return status(id);session.stopped=true;session.value.status=failed?'failed':session.value.runId?'stopping':'stopped';save(session.value);if(session.value.runId){try{projects.stop({id:session.value.projectId,runId:session.value.runId});}catch{}}return session.value;}
 async function open(id){const session=active.get(id);if(session?.value.status!=='ready')throw Error('开发服务尚未就绪或已停止。');await openExternal('http://127.0.0.1:'+session.value.port+'/');}
 function close(){closed=true;for(const id of active.keys())stop(id);}
 require('./factoryShutdown.cjs').onFactoryShutdown(app,close);return {hasProject:projectId=>[...active.values()].some(session=>session.value.projectId===projectId),stopProject:projectId=>{for(const [id,session]of active)if(session.value.projectId===projectId)stop(id);},start,stop,open,status,close};
}
module.exports={createFactoryDevelopmentPreview,validateDevelopment};
