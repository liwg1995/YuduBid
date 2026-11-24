const fs=require('node:fs'),path=require('node:path');
const {parse,stringify}=require('smol-toml');
async function prepareFactoryDockerMcp({runtime,id,bindings,signal,environment,onCall,context}){
 const profile=await runtime.prepare({id,executor:'codex',bindings,signal,environment,onCall,context});
 const home=profile.env.HOME,config=path.join(home,'.codex','config.toml'),directory=path.join(home,'.codex','relay');
 let timer,closed=false,busy=false,count=0;const controller=new AbortController();
 const cleanup=()=>{closed=true;clearInterval(timer);controller.abort();return profile.cleanup();};
 try{
 const settings=parse(fs.readFileSync(config,'utf8')),gateway=settings.mcp_servers.factory_role.url,token=profile.env.FACTORY_ROLE_MCP_TOKEN;
 fs.mkdirSync(directory,{mode:0o700});fs.copyFileSync(path.join(__dirname,'factoryDockerMcpBridge.cjs'),path.join(home,'.codex','role-mcp.cjs'));
 settings.mcp_servers={factory_role:{command:'node',args:['/home/agent/.codex/role-mcp.cjs'],enabled_tools:settings.mcp_servers.factory_role.enabled_tools,required:true}};fs.writeFileSync(config,stringify(settings),{encoding:'utf8',mode:0o600});
 const pump=async()=>{if(busy||closed)return;busy=true;try{if(fs.lstatSync(directory).isSymbolicLink())throw Error('中转目录变化');for(const file of fs.readdirSync(directory).filter(name=>/^[a-f\d-]{36}\.req$/.test(name))){if(closed)break;const response=path.join(directory,file.replace('.req','.res'));if(fs.existsSync(response))continue;let handle,responseId=null,watch;const requestController=new AbortController();try{if(++count>256)throw Error('本轮中转请求达到上限');handle=fs.openSync(path.join(directory,file),fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));const stat=fs.fstatSync(handle);if(!stat.isFile()||stat.size>131072)throw Error('工具请求无效');const message=JSON.parse(fs.readFileSync(handle,'utf8'));responseId=message.id;watch=setInterval(()=>{if(!fs.existsSync(path.join(directory,file)))requestController.abort();},100);watch.unref();const result=await fetch(gateway,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(message),signal:AbortSignal.any([controller.signal,requestController.signal])});const text=message.id===undefined?'{}':await result.text();if(!closed){fs.writeFileSync(response+'.tmp',text,{encoding:'utf8',mode:0o600,flag:'wx'});fs.renameSync(response+'.tmp',response);}}catch{if(!closed){try{fs.writeFileSync(response,JSON.stringify({jsonrpc:'2.0',id:responseId,error:{code:-32603,message:'工具中转失败，请检查连接后重试。'}}),{encoding:'utf8',flag:'wx',mode:0o600});}catch{}}}finally{clearInterval(watch);if(handle!==undefined)fs.closeSync(handle);}}}catch{cleanup();}finally{busy=false;}};
 timer=setInterval(()=>void pump(),25);timer.unref();signal.addEventListener('abort',cleanup,{once:true});
 return {...profile,cleanup:()=>{signal.removeEventListener('abort',cleanup);return cleanup();}};
 }catch(error){cleanup();throw error;}
}
module.exports={prepareFactoryDockerMcp};
