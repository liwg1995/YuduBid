const {estimate,budget}=require('./factoryContextBudget.cjs');
function compact(messages,limits,force=false){const measure=()=>Math.ceil(estimate(messages)*Math.max(.5,Math.min(3,Number(limits?.inputRatio)||1))),bounds=budget(limits),before=measure();if(!force&&before<=bounds.pressureTokens)return {changed:false,before,after:before};const operations=[];let removed=0;
 while(messages.length>6&&(force?removed===0||measure()>bounds.targetTokens:measure()>bounds.targetTokens)){
  try{const action=JSON.parse(messages[2].content),result=JSON.parse(messages[3].content).toolResult;if(action.action==='checkpoint')operations.push(...(result.operations||[]));else operations.push({action:action.action,path:action.path,offset:action.offset,script:action.script,command:action.command?.slice(0,400),skillId:action.id,server:action.server,tool:action.tool,success:result?.status?result.status==='passed':!result?.error,hash:result?.hash,resultId:result?.resultId,error:String(result?.error||'').slice(0,240)});}catch{}
  messages.splice(2,2);removed+=2;
 }
 if(!removed)return {changed:false,before,after:before};
 const memory=operations.slice(-40);while(JSON.stringify(memory).length>7000)memory.shift();
 messages.splice(2,0,{role:'assistant',content:JSON.stringify({action:'checkpoint'})},{role:'user',content:JSON.stringify({toolResult:{operations:memory,instruction:'这些是实际操作回执，不代表原任务完成。长正文已归档，按需重新读取文件或resultId；技能正文和MCP定义如已被压缩，可重新加载。原始目标仍在首条任务中。'}})});
 return {changed:true,before,after:measure(),operations:memory};
}
module.exports={compact};
