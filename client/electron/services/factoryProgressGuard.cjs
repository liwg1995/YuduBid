const {createHash}=require('node:crypto');

function isProgressArtifact(file) {
  if (typeof file !== 'string' || !file) return false;
  const parts = file.replace(/\\/g, '/').split('/');
  const name = parts.at(-1);
  return !parts.some(part => /^(?:coverage|test-results|playwright-report|\.cache)$/i.test(part))
    && !/\.(?:log|trace|tap)$/i.test(name)
    && !/^(?:debug|dbg)(?:[-_.].*)?\.(?:txt|json)$/i.test(name);
}

function failedTestSignature(text) {
  const output = text.replace(/\x1b\[[0-9;]*m/g, '');
  const failed = /^Tests:\s+([1-9]\d*) failed\b/m.exec(output);
  if (!failed) return undefined;
  const failures = [...output.matchAll(/^\s*(?:●\s+([^\r\n]+)|FAIL\s+([^\s]+))/gm)]
    .map(match => (match[1] || match[2]).trim().replace(/\s+/g, ' '));
  if (failures.length) return JSON.stringify(['failed-tests', failed[1], [...new Set(failures)].sort()]);
  return undefined;
}
function repeatedFileReads(operations) {
 const counts=new Map();
 for(const item of operations)if(item.action==='read'&&item.success&&item.path)counts.set(item.path,(counts.get(item.path)||0)+1);
 const [path,count]=[...counts].sort((first,second)=>second[1]-first[1])[0]||[];
 return count>=6&&count>=Math.ceil(operations.length/3)?{path,count}:undefined;
}
function createProgressGuard({produce=false}={}){const history=[];let idle=0,warned=false;const writes=new Map();const completedOperations=new Set();return {resetWindow(){history.length=0;idle=0;warned=false;},observe(action,result){const success=!result.error&&(!['run','command'].includes(action.action)||result.status==='passed');const text=String(result.error||'')+'\n'+String(result.output||result.content||'').slice(-2000);const dependency=/No module named ['"]?([\w.-]+)|Cannot find module ['"]([^'"\n]+)|([\w.-]+): command not found/i.exec(text);const category=dependency?'缺少依赖 '+(dependency[1]||dependency[2]||dependency[3]):undefined;const testFailure=!success&&['run','command'].includes(action.action)?failedTestSignature(String(result.output||result.error||'').slice(-12000)):undefined;const signature=category||testFailure||JSON.stringify([action.action,action.path,action.offset,action.command,action.cwd,action.script,action.id,action.revision,action.server,action.tool,['command','run','skill','mcp_load'].includes(action.action)&&success?'已成功':success?result.hash||createHash('sha256').update(JSON.stringify(result)).digest('hex'):text.slice(-500)]);const reads=action.action==='read_many'&&Array.isArray(result.items)?result.items.filter(item=>!item.error&&item.path)
  .map(item=>({action:'read',path:item.path,success:true,alreadyRead:item.alreadyRead===true})):[{action:action.action,path:action.path,success,alreadyRead:result.alreadyRead===true}];
 history.push({signature,reads});if(history.length>32)history.shift();const repeats=history.filter(item=>item.signature===signature).length;let progress=false;
 if(success&&action.action==='write'&&isProgressArtifact(action.path)){const digest=result.hash||createHash('sha256').update(String(action.content)).digest('hex');progress=writes.get(action.path)!==digest;writes.set(action.path,digest);}
 if(success&&result.status==='passed')for(const {path,hash} of result.mutations||[]){if(isProgressArtifact(path)&&writes.get(path)!==hash)progress=true;writes.set(path,hash);}
 const directoryKey=action.action==='mkdir'&&typeof result.created==='string'?'mkdir:'+result.created:undefined;
 if(success&&directoryKey&&!result.alreadyExists&&!completedOperations.has(directoryKey)){completedOperations.add(directoryKey);progress=true;}
 if(success&&['run','mcp'].includes(action.action)&&!completedOperations.has(signature)){completedOperations.add(signature);progress=true;}
 if(progress){idle=0;warned=false;}else idle++;
 const repeatedFailure=!success&&repeats>=4,repeatedLookup=['read','read_many','list','skill','mcp_load'].includes(action.action)&&repeats>=6;
 const idleHistory=idle?history.slice(-idle).flatMap(item=>item.reads):[];
 const readLoop=idle>=6?repeatedFileReads(idleHistory):undefined;
 const repeatedPages=produce&&readLoop&&idleHistory.filter(item=>item.path===readLoop.path&&item.alreadyRead).length>=6;
 const redundantReads=idleHistory.filter(item=>item.alreadyRead);
 const repeatedReadGroup=produce&&idle>=12&&redundantReads.length>=6&&new Set(redundantReads.map(item=>item.path)).size>=2;
 const blocked=repeatedFailure||repeatedLookup||repeatedPages||repeatedReadGroup||(produce&&idle>=32);
 const reason=repeatedFailure?(category||(testFailure?'同一组测试反复失败':'同一操作反复失败')):repeatedLookup||repeatedPages||repeatedReadGroup?'重复查阅同一内容，尚未推进产物':'连续'+idle+'次操作未保存有效产物';
 const detail=!success&&result.error?' 最后操作：'+(action.path?action.action+' '+action.path:action.action)+'。原因：'+String(result.error).slice(0,320):'';
 const warning=blocked?'本轮未取得进展：'+reason+'。'+detail+' 已有文件和检查点已保留。':(!success&&repeats>=2)||(['read','read_many','list','skill','mcp_load'].includes(action.action)&&repeats>=3)||produce&&idle>=12&&!warned?'请调整执行策略：'+(category?'先解决'+category+'，不要重复运行生成器。':'复用已经读取的结果，推进当前任务；确有缺失信息时使用ask提出具体问题。'):undefined;
 if(warning)warned=true;return {warning,blocked,idle,repeats,progress,failedTest:repeatedFailure?testFailure:undefined,readLoop:blocked?readLoop:undefined};}};}
module.exports={createProgressGuard,repeatedFileReads,isProgressArtifact};
