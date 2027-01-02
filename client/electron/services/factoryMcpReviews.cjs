const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function createFactoryMcpReviews({app,timeoutMs=10*60*1000}){
 const root=path.join(app.getPath('userData'),'workspace','factory-mcp-reviews'),active=new Map();
 function file(id){if(!/^[a-f\d-]{36}$/i.test(id))throw Error('复核编号无效');return path.join(root,id+'.json');}
 const recent = new Map();
 const listeners = new Set();
 let scheduled;
 function publish() {
   if (scheduled || !listeners.size) return;
   scheduled = setImmediate(() => {
     scheduled = undefined;
     for (const notify of listeners) notify();
   });
 }
 function remember(value) {
   recent.set(value.id, { ...value });
   if (recent.size > 120 + active.size) {
     const keep = new Set(list().map(item => item.id));
     for (const id of recent.keys()) if (!keep.has(id)) recent.delete(id);
   }
 }
 function save(value) {
   fs.mkdirSync(root, { recursive: true });
   const dest = file(value.id);
   fs.writeFileSync(dest + '.tmp', JSON.stringify(value), { encoding: 'utf8', mode: 0o600 });
   fs.renameSync(dest + '.tmp', dest);
   remember(value);
   publish();
 }
 function readRecord(name) {
   try {
     const value = JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
     if (value?.id + '.json' !== name || typeof value.status !== 'string' || typeof value.createdAt !== 'string') throw Error('记录格式无效');
     return value;
   } catch (error) {
     console.warn('[factory] 无法读取工具复核记录', name, error.code || '记录格式无效');
   }
 }
 const recordName = /^[a-f\d-]{36}\.json$/i;
 if (fs.existsSync(root)) for (const name of fs.readdirSync(root).filter(name => recordName.test(name))) {
   const value = readRecord(name);
   if (!value) continue;
   if (['pending','approved','executing'].includes(value.status)) {
     value.status = 'interrupted';
     value.finishedAt = new Date().toISOString();
     save(value);
   } else remember(value);
 }
 function list(pendingOnly = false) {
   const ordered = [...recent.values()].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
   const pending = ordered.filter(value => value.status === 'pending');
   return pendingOnly ? pending : pending.concat(ordered.filter(value => value.status !== 'pending').slice(0,100));
 }
 function subscribe(listener) {
   listeners.add(listener);
   return () => listeners.delete(listener);
 }
 function request(input,signal){if(signal?.aborted)return Promise.reject(Error('调用已停止'));const value={...input,id:randomUUID(),status:'pending',createdAt:new Date().toISOString()};save(value);return new Promise((resolve,reject)=>{const finish=(status)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);active.delete(value.id);value.status=status;value.finishedAt=new Date().toISOString();save(value);status==='approved'?resolve(value.id):reject(Error(status==='denied'?'你已拒绝此工具调用。':status==='expired'?'工具复核等待超时，未执行。':'调用已停止，未执行。'));};const abort=()=>finish('cancelled'),timer=setTimeout(()=>finish('expired'),timeoutMs);timer.unref();active.set(value.id,{finish});signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});}
 function decide({id,decision}){if(!['approve','deny'].includes(decision))throw Error('复核决定无效');const item=active.get(id);if(!item)throw Error('此复核已结束或已失效，请刷新。');item.finish(decision==='approve'?'approved':'denied');}
 function state(id,status,error){const value=JSON.parse(fs.readFileSync(file(id),'utf8'));value.status=status;if(error)value.error=error;value.finishedAt=new Date().toISOString();save(value);}
 require('./factoryShutdown.cjs').onFactoryShutdown(app,()=>{for(const item of [...active.values()])item.finish('cancelled');});return {list,request,decide,state,subscribe};
}
module.exports={createFactoryMcpReviews};
