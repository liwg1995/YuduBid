const fields=['id','status','modelUsage','executor','codingModel','kind','script','command','startedAt','finishedAt','exitCode','error','result','question','versionBefore','versionAfter','versionError','writtenFiles','parentRunId','scriptRuns','scriptEvidence','deliveryValidation','failureCode','recovery','loadedSkills','boundSkills','injectedSkills','skillUsage'];
function progressRun(run){
 const value=Object.fromEntries(fields.filter(key=>run[key]!==undefined).map(key=>[key,run[key]]));
 value.result=String(run.result||'').slice(0,3000);value.error=String(run.error||'').slice(0,2000);
 const running=['running','stopping'].includes(run.status);
 const last=running&&run.events?.at(-1);
 if(last?.action==='model'&&last.phase==='started')value.modelPendingSince=last.at;
 const events=running||run.eventCount===undefined?(run.events||[]).filter(item=>!['model','context-budget'].includes(item.action)):[];
 value.eventCount=running?events.length:run.eventCount??events.length;
 value.eventsTruncated=value.eventCount>60;
 value.events=running?events.slice(-60).map(item=>({...item,output:String(item.output||'').slice(-4000),content:String(item.content||'').slice(0,3000)})):[];
 value.output=running?String(run.output||'').slice(-8000):'';
 if(value.scriptEvidence)value.scriptEvidence=value.scriptEvidence.map(item=>({...item,output:String(item.output||'').slice(-4000)}));
 return value;
}
function progressSnapshot(task, workspaceProjected = false) {
 const workspace = task.workspace && !workspaceProjected ? { ...task.workspace, runs: task.workspace.runs.map(progressRun) } : task.workspace;
 return { ...task, progressSnapshot: true, workspace };
}
module.exports={progressRun,progressSnapshot};
