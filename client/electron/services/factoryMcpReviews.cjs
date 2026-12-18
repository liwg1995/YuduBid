const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function createFactoryMcpReviews({app,timeoutMs=10*60*1000}){
 const root=path.join(app.getPath('userData'),'workspace','factory-mcp-reviews'),active=new Map();
 function file(id){if(!/^[a-f\d-]{36}$/i.test(id))throw Error('复核编号无效');return path.join(root,id+'.json');}
 function save(value){fs.mkdirSync(root,{recursive:true});fs.writeFileSync(file(value.id)+'.tmp',JSON.stringify(value),{encoding:'utf8',mode:0o600});fs.renameSync(file(value.id)+'.tmp',file(value.id));}
 if(fs.existsSync(root))for(const name of fs.readdirSync(root).filter(name=>/^[a-f\d-]{36}\.json$/i.test(name))){const value=JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));if(['pending','approved','executing'].includes(value.status)){value.status='interrupted';value.finishedAt=new Date().toISOString();save(value);}}
 function list(){if(!fs.existsSync(root))return [];return fs.readdirSync(root).filter(name=>/^[a-f\d-]{36}\.json$/i.test(name)).map(name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'))).sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||b.createdAt.localeCompare(a.createdAt)).slice(0,100);}
 function request(input,signal){if(signal?.aborted)return Promise.reject(Error('调用已停止'));const value={...input,id:randomUUID(),status:'pending',createdAt:new Date().toISOString()};save(value);return new Promise((resolve,reject)=>{const finish=(status)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);active.delete(value.id);value.status=status;value.finishedAt=new Date().toISOString();save(value);status==='approved'?resolve(value.id):reject(Error(status==='denied'?'你已拒绝此工具调用。':status==='expired'?'工具复核等待超时，未执行。':'调用已停止，未执行。'));};const abort=()=>finish('cancelled'),timer=setTimeout(()=>finish('expired'),timeoutMs);timer.unref();active.set(value.id,{finish});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});}
 function decide({id,decision}){if(!['approve','deny'].includes(decision))throw Error('复核决定无效');const item=active.get(id);if(!item)throw Error('此复核已结束或已失效，请刷新。');item.finish(decision==='approve'?'approved':'denied');}
 function state(id,status,error){const value=JSON.parse(fs.readFileSync(file(id),'utf8'));value.status=status;if(error)value.error=error;value.finishedAt=new Date().toISOString();save(value);}
 require('./factoryShutdown.cjs').onFactoryShutdown(app,()=>{for(const item of [...active.values()])item.finish('cancelled');});return {list,request,decide,state};
}
module.exports={createFactoryMcpReviews};
