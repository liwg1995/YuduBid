// Copied into the private container HOME; speaks newline-delimited MCP over stdio.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const directory=process.env.FACTORY_MCP_RELAY||path.join('/home/agent','.codex','relay');
let pending=0,closing=false;
const lines=require('node:readline').createInterface({input:process.stdin});lines.on('close',()=>{closing=true;});lines.on('line',async line=>{
 let message;try{if(line.length>131072)throw Error('请求过大');message=JSON.parse(line);if(pending>=8)throw Error('工具调用繁忙');pending++;const id=randomUUID(),request=path.join(directory,id+'.req'),response=path.join(directory,id+'.res');fs.writeFileSync(request+'.tmp',JSON.stringify(message),{encoding:'utf8',flag:'wx',mode:0o600});fs.renameSync(request+'.tmp',request);
 try{const end=Date.now()+720000;while(!fs.existsSync(response)){if(closing)throw Error('工具连接已关闭');if(Date.now()>end)throw Error('工具调用超时');await new Promise(resolve=>setTimeout(resolve,25));}const result=JSON.parse(fs.readFileSync(response,'utf8'));if(message.id!==undefined)process.stdout.write(JSON.stringify(result)+'\n');}finally{fs.rmSync(request,{force:true});fs.rmSync(response,{force:true});pending--;}
 }catch(error){if(message?.id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32603,message:error.message}})+'\n');}
});
