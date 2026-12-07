const {createHash}=require('node:crypto');
const {isProgressArtifact}=require('./factoryProgressGuard.cjs');
// Count new evidence, not request counts, successful directory listings or repeated repairs.
function createExecutionContinuation({review=false,operations=[]}={}){
 const seen=new Set();let version=0,writes=0,checks=0,inspected=0,items=0;
 function evidence(action,result){if(result.error||result.status&&result.status!=='passed')return;
  if(action.action==='write'&&isProgressArtifact(action.path))return ['write',action.path,result.hash||createHash('sha256').update(String(action.content||'')).digest('hex')];
  if(review&&action.action==='read')return ['read',action.path,result.hash];
  if(action.action==='run')return ['check',action.script];
  if(action.action==='task_update'&&action.status==='completed')return ['item',action.id];
 }
 for(const op of operations)if(op.success){
  if(op.action==='write'&&op.hash&&isProgressArtifact(op.path))seen.add(JSON.stringify(['write',op.path,op.hash]));
  if(op.action==='run'&&op.script)seen.add(JSON.stringify(['check',op.script]));
  for(const {path,hash} of op.mutations||[])if(isProgressArtifact(path))seen.add(JSON.stringify(['write',path,hash]));
 }
 function record(value){
  const key=JSON.stringify(value);if(seen.has(key))return false;
  seen.add(key);version++;if(value[0]==='write')writes++;else if(value[0]==='check')checks++;else if(value[0]==='read')inspected++;else items++;return true;
 }
 return {observe(action,result){
  const value=evidence(action,result);
  let advanced=value?record(value):false;
  if(result.status==='passed')for(const {path,hash} of result.mutations||[])if(isProgressArtifact(path)&&record(['write',path,hash]))advanced=true;
  return advanced;
 },snapshot:()=>({version,writes,checks,inspected,items})};
}
function continuationPlan({taskPlan,progress,slice,request=''}){
 const remaining=taskPlan?.items?.filter(item=>item.status!=='completed').map(({id,title,status})=>({id,title,status}))||[];
 const currentBatch=request.match(/【本批模块】([^\n]+)/)?.[1]?.slice(0,1200);
 return {reason:'本段执行额度已用完，已有有效进展，正在从检查点续接。',steps:[remaining[0]?'先完成当前批次内的剩余事项：'+remaining[0].title:'在'+(currentBatch?'本批模块“'+currentBatch+'”':'原任务和当前批次')+'范围内，将剩余工作缩小为一个可验证的小步骤。','复用已保存文件和执行回执，不重放已完成的命令。','完成当前批次即结束并展示成果，不自行启动下一批。'],impact:'保持原任务范围、操作权限、已确认需求和验收条件。',continuation:{slice,progress,remaining,currentBatch}};
}
module.exports={createExecutionContinuation,continuationPlan};
