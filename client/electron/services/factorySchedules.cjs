const fs=require('node:fs'),path=require('node:path');const {randomUUID}=require('node:crypto');
function scheduleStore(app){
 const root=path.join(app.getPath('userData'),'workspace','factory-schedules');
 const file=id=>{if(!/^[a-f\d-]{36}$/i.test(id))throw Error('定时任务编号无效。');return path.join(root,id+'.json');};
 const read=id=>JSON.parse(fs.readFileSync(file(id),'utf8'));
 function write(value){fs.mkdirSync(root,{recursive:true});fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value),{encoding:'utf8',mode:0o600});fs.renameSync(file(value.id)+'.tmp',file(value.id));}
 const ids=()=>fs.existsSync(root)?fs.readdirSync(root).filter(name=>/^[a-f\d-]{36}\.json$/i.test(name)).map(name=>name.slice(0,-5)):[];
 return {file,read,write,ids};
}
// A disabled schedule may still be run manually. A lookup must not refresh or start its runs.
function findSopSchedule(app,workflowId){
 const {ids,read}=scheduleStore(app);
 for(const id of ids()){
  const schedule=read(id);
  if(schedule.kind==='sop'&&schedule.workflowId===workflowId)return schedule;
 }
}
function createFactorySchedules({app,conversations,requirements,projects,clock=()=>Date.now(),startTimer=true}){
 const {file,read,write,ids}=scheduleStore(app),boot=clock();let busy=false,quitting=false;
 function next(value,after){if(value.repeat==='once')return null;if(value.repeat==='interval')return after+value.intervalMinutes*60000;const date=new Date(after),[hours,minutes]=value.time.split(':').map(Number);date.setHours(hours,minutes,0,0);if(date.getTime()<=after)date.setDate(date.getDate()+1);return date.getTime();}
 const pendingVersions=new Map();
 function append(value,run){
  value.runs.push(run);
  while(value.runs.length>50)pendingVersions.delete(value.runs.shift().id);
 }
 const pending=(run,status=run.status)=>run.kind==='sop'&&['paused','waiting'].includes(status);
 // 暂停和待复核可能持续数天。只核对任务文件版本，不重复加载项目、源码与执行记录。
 function pendingVersion(id){
  if(!/^[a-f\d-]{36}$/i.test(id)||!requirements.deliverableSource)return;
  const stat=fs.statSync(path.join(app.getPath('userData'),'workspace','factory-requirements',id+'.json'),{bigint:true,throwIfNoEntry:false});
  if(stat)return [stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/');
 }
 function target(run){
  if(run.kind!=='sop')return conversations.get(run.targetId);
  return requirements.deliverableSource?requirements.deliverableSource(run.targetId):requirements.get(run.targetId);
 }
 function refresh(value){
  let changed=false;
  for(const run of value.runs){
   if(!run.targetId||(run.status!=='running'&&!pending(run)))continue;
   try{
    const version=pending(run)?pendingVersion(run.targetId):undefined;
    if(version&&pendingVersions.get(run.id)===version)continue;
    const current=target(run);
    const status=current.status==='pausing'?'running':current.status==='idle'?'completed':current.status;
    if(status==='running'&&run.status==='running')continue;
    if(pending(run,status)){
     const nextVersion=version||pendingVersion(run.targetId);
     if(nextVersion)pendingVersions.set(run.id,nextVersion);
     if(status===run.status&&current.error===run.error&&!run.finishedAt&&!run.deadline)continue;
    }
    run.status=status;
    run.error=current.error;
    // 人工确认不计入执行时限。恢复后从当前轮重新计时，避免沿用此前已过期的截止时间。
    if(status==='running'||pending(run)){
     delete run.finishedAt;
     if(status==='running')run.deadline=clock()+value.timeoutMinutes*60000;
     else delete run.deadline;
    }else run.finishedAt=new Date(clock()).toISOString();
   }catch(error){run.status='failed';run.error=error.message;run.finishedAt=new Date(clock()).toISOString();}
   if(!pending(run))pendingVersions.delete(run.id);
   changed=true;
  }
  if(changed)write(value);
  return value;
 }
 function inFlight(value){return value.runs.some(run=>run.status==='running'||(run.status==='timedout'&&run.targetId&&['running','pausing'].includes(target(run).status)));}
 function list(){return ids().map(id=>refresh(read(id))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
 function save(input){const old=input.id?refresh(read(input.id)):undefined;if(old&&old.revision!==input.expectedRevision)throw Error('定时任务已变化，请重新加载。');if(old?.runs.some(run=>run.status==='running'))throw Error('请等待本轮执行结束再修改配置。');
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>80||typeof input.text!=='string'||!input.text.trim()||input.text.length>8000||!['conversation','sop'].includes(input.kind)||!['once','interval','daily'].includes(input.repeat))throw Error('请填写任务名称、执行内容和有效周期。');
  if(input.repeat==='interval'&&(!Number.isInteger(input.intervalMinutes)||input.intervalMinutes<5||input.intervalMinutes>10080))throw Error('间隔应为5至10080分钟。');
  if(input.repeat==='daily'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time||''))throw Error('请选择有效的每日执行时间。');
  const timeoutMinutes=Number(input.timeoutMinutes||30);if(!Number.isInteger(timeoutMinutes)||timeoutMinutes<1||timeoutMinutes>240)throw Error('单轮时限应为1至240分钟。');
  const sourceProjectId=input.sourceProjectId||undefined;if(sourceProjectId){const source=projects.get(sourceProjectId);if(source.requirementPrepared)throw Error('请选择已登记的本地原始项目，不能用运行中的任务副本作为定时来源。');}
  const workflow=input.kind==='sop'?requirements.workflows().find(item=>item.id===input.workflowId&&item.published):undefined;if(input.kind==='sop'&&!workflow)throw Error('请选择已发布标准流程。');
  if(input.kind==='sop'&&input.workflowId==='issue-fix-production'&&!sourceProjectId)throw Error('缺陷修复定时任务需要已有源码。');
  const now=clock(),value={id:old?.id||randomUUID(),revision:(old?.revision||0)+1,name:input.name.trim(),text:input.text.trim(),kind:input.kind,repeat:input.repeat,intervalMinutes:input.intervalMinutes,time:input.time,timeoutMinutes,sourceProjectId,workflowId:workflow?.id,workflowVersion:workflow?.version,enabled:Boolean(input.enabled),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,runs:old?.runs||[],updatedAt:new Date(now).toISOString()};
  value.nextAt=input.repeat==='once'?Date.parse(input.at):next(value,now);if(!Number.isFinite(value.nextAt)||value.nextAt<=now)throw Error('首次执行时间必须晚于当前时间。');write(value);return value;
 }
 function toggle({id,expectedRevision,enabled}){const value=read(id);if(value.revision!==expectedRevision)throw Error('定时任务版本已变化。');if(enabled&&(!value.nextAt||value.nextAt<=clock())){value.nextAt=next(value,clock());if(!value.nextAt)throw Error('单次任务已过期，请编辑新的执行时间。');}value.enabled=Boolean(enabled);value.revision++;write(value);return value;}
 function stopRun({id,runId}){const value=refresh(read(id)),run=[...value.runs].reverse().find(item=>(!runId||item.id===runId)&&(['running','waiting'].includes(item.status)||pending(item))&&item.targetId);if(!run)throw Error('没有可停止的执行。');if(run.kind==='sop')requirements.stop({id:run.targetId});else conversations.stop({id:run.targetId});pendingVersions.delete(run.id);run.status='stopped';run.finishedAt=new Date(clock()).toISOString();write(value);}
 async function dispatch(id,manual=false){let value=refresh(read(id));if(quitting)throw Error('客户端正在退出。');if(inFlight(value))throw Error('此定时任务已有一轮正在执行。');
  const run={id:randomUUID(),kind:value.kind,status:'running',manual,startedAt:new Date(clock()).toISOString(),deadline:clock()+value.timeoutMinutes*60000};append(value,run);write(value);
  try{if(value.timezone!==Intl.DateTimeFormat().resolvedOptions().timeZone)throw Error('系统时区已变化，请编辑并重新保存任务。');if(value.sourceProjectId){const source=projects.get(value.sourceProjectId);if(source.sopOwner||source.runs.some(item=>['running','stopping'].includes(item.status)))throw Error('来源项目正在执行，请稍后手动运行。');}
   let targetId;if(value.kind==='sop'){const workflow=requirements.workflows().find(item=>item.id===value.workflowId);if(workflow?.version!==value.workflowVersion)throw Error('标准流程版本已变化，请编辑定时任务以确认新版本。');targetId=await requirements.create({title:value.name,description:value.text,workflowId:value.workflowId,sourceMode:value.sourceProjectId?'existing':'new',sourceProjectId:value.sourceProjectId});}else targetId=conversations.create({sourceProjectId:value.sourceProjectId});
   const current=read(id),record=current.runs.find(item=>item.id===run.id);record.targetId=targetId;if(quitting){record.status='interrupted';record.error='客户端退出期间已准备任务，未自动启动。';write(current);return run.id;}write(current);
   if(value.kind==='sop')requirements.start({id:targetId});else conversations.send({id:targetId,text:value.text,requestId:run.id});return run.id;
  }catch(error){value=read(id);const record=value.runs.find(item=>item.id===run.id);record.status='failed';record.error=error.message;write(value);return run.id;}
 }
 async function tick(){if(busy||quitting)return;busy=true;try{for(const id of ids()){let value=refresh(read(id));for(const run of value.runs.filter(item=>item.status==='running'&&item.targetId&&item.deadline<=clock())){try{if(run.kind==='sop')requirements.stop({id:run.targetId});else conversations.stop({id:run.targetId});}catch{}run.status='timedout';run.error='超过本轮执行时限，已请求停止。';write(value);}
   if(!value.enabled||!value.nextAt||value.nextAt>clock())continue;const due=value.nextAt;value.nextAt=next(value,clock());if(!value.nextAt)value.enabled=false;const missed=due<=boot||clock()-due>60000;
   if(missed||inFlight(value)){append(value,{id:randomUUID(),kind:value.kind,status:'skipped',startedAt:new Date(clock()).toISOString(),error:missed?'客户端未运行或休眠，错过的任务不补跑。':'上一轮仍在运行，本次不重叠启动。'});write(value);continue;}
   write(value);await dispatch(id);
  }}finally{busy=false;}}
 for(const id of ids()){const value=read(id);let changed=false;for(const run of value.runs)if(run.status==='running'){run.status='interrupted';run.error='上次定时执行中断，未自动重放，请查看原任务。';changed=true;}if(changed)write(value);}
 const timer=startTimer?setInterval(()=>void tick().catch(error=>console.error('[factory-schedule]',error.message)),15000):undefined;timer?.unref();if(startTimer)void tick().catch(error=>console.error('[factory-schedule]',error.message));
 require('./factoryShutdown.cjs').onFactoryShutdown(app,()=>{quitting=true;clearInterval(timer);});
 return {list,save,toggle,runNow:({id})=>dispatch(id,true),stopRun,remove({id,expectedRevision}){const value=refresh(read(id));if(value.revision!==expectedRevision||value.runs.some(run=>run.status==='running'))throw Error('配置已变化或任务仍在执行。');fs.unlinkSync(file(id));for(const run of value.runs)pendingVersions.delete(run.id);},tick};
}
module.exports={createFactorySchedules,findSopSchedule};
