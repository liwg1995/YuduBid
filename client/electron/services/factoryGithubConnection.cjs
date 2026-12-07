const {execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util');
const {randomUUID}=require('node:crypto');
function createFactoryGithubConnection({command='gh',execute=promisify(execFile),spawnImpl=spawn}={}){
 let flow;
 async function gh(args){try{return (await execute(command,args,{encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1'}})).stdout.trim();}catch(error){if(error.code==='ENOENT')throw Error('未检测到 GitHub CLI，请安装 gh 后使用浏览器授权，或改用访问令牌连接。');throw Error('GitHub 连接未通过，请检查登录状态、网络及仓库权限。');}}
 async function status(){try{const value=JSON.parse(await gh(['api','--hostname','github.com','user']));return {connected:true,login:value.login};}catch(error){return {connected:false,message:error.message};}}
 function begin(){
  if(flow?.status==='pending')return snapshot();
  const current={id:randomUUID(),status:'pending',userCode:undefined,expiresAt:Date.now()+900000};flow=current;
  const child=spawnImpl(command,['auth','login','--hostname','github.com','--git-protocol','https','--web'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,GH_PROMPT_DISABLED:'1'}});
  current.child=child;let output='';
  const collect=chunk=>{output=(output+chunk.toString('utf8')).slice(-8000);const match=output.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/);if(match&&flow===current)current.userCode=match[0];};
  child.stdout.on('data',collect);child.stderr.on('data',collect);
  const finish=(status,message)=>{if(flow!==current||current.status!=='pending')return;clearTimeout(current.timer);current.status=status;current.message=message;delete current.child;};
  child.on('error',()=>finish('failed','无法启动 GitHub CLI，请安装 gh 或使用访问令牌连接。'));
  child.on('close',code=>finish(code===0?'connected':'failed',code===0?'GitHub 授权已完成。':'授权未完成，可重试或改用访问令牌。'));
  current.timer=setTimeout(()=>{finish('expired','授权已过期，请重新连接。');child.kill();},900000);current.timer.unref?.();
  return snapshot();
 }
 function snapshot(){return flow?{id:flow.id,status:flow.status,userCode:flow.userCode,verificationUrl:'https://github.com/login/device',expiresAt:flow.expiresAt,message:flow.message}:{status:'idle'};}
 function cancel({id}){if(flow?.id!==id)throw Error('授权会话已变化。');clearTimeout(flow.timer);flow.child?.kill();flow.status='cancelled';delete flow.child;return snapshot();}
 async function repositories({page=1}={}){if(!Number.isInteger(page)||page<1||page>100)throw Error('仓库页码无效。');const data=JSON.parse(await gh(['api','--hostname','github.com','/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator,organization_member&page='+page]));if(!Array.isArray(data))throw Error('仓库列表格式无效。');return {repositories:data.filter(item=>typeof item.full_name==='string'&&/^[\w.-]+\/[\w.-]+$/.test(item.full_name)).map(item=>({name:item.full_name,private:Boolean(item.private),url:'https://github.com/'+item.full_name+'.git'})),hasMore:data.length===50};}
 async function token(){const value=await gh(['auth','token','--hostname','github.com']);if(!value||/[\r\n\0]/.test(value))throw Error('GitHub 授权无效，请重新连接。');return value;}
 return {status,begin,snapshot,cancel,repositories,token};
}
module.exports={createFactoryGithubConnection};
