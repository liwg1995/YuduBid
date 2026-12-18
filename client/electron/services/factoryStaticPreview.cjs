const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'};
const digest=data=>createHash('sha256').update(data).digest('hex');
function relative(value){return typeof value==='string'&&value.length<240&&!value.includes('\\')&&!value.split('/').some(part=>!part||part.startsWith('.')||part.toLowerCase()==='archive'||/[\x00-\x1f:?#%]/.test(part));}
function validatePreview(config){if(config?.kind==='development'){require('./factoryDevelopmentPreview.cjs').validateDevelopment(config);return;}if(config?.kind!==undefined&&config.kind!=='static')throw Error('预览类型无效。');if(config?.spaFallback!==undefined&&typeof config.spaFallback!=='boolean')throw Error('SPA入口回退配置无效。');if(!config||!relative(config.directory)||!config.directory.startsWith('source/')||!relative(config.entry)||!config.entry.endsWith('.html'))throw Error('预览需指定 source/ 下的构建目录和 HTML 入口相对路径。');}
const buildEntries = [
  'source/frontend/dist/index.html', 'source/frontend/build/index.html',
  'source/dist/index.html', 'source/build/index.html',
];
async function findStaticPreviewEntries(root, candidates) {
  const available = await Promise.all(candidates.map(async entry => {
    if (!relative(entry) || !entry.endsWith('.html')) return false;
    try {
      let target = root;
      let stat;
      for (const part of entry.split('/')) {
        target = path.join(target, part);
        stat = await fs.promises.lstat(target);
        if (stat.isSymbolicLink()) return false;
      }
      return stat.isFile() && !/<script[^>]+src=["'][^"']*\.(?:tsx?|jsx|vue)(?:[?"'])/i.test(await fs.promises.readFile(target, 'utf8'));
    } catch { return false; }
  }));
  return candidates.filter((_, index) => available[index]);
}
function createFactoryStaticPreview({app,openExternal=url=>require('electron').shell.openExternal(url),now=Date.now,retentionMs=30*24*60*60*1000}){
 let closed=false;
 const root=path.join(app.getPath('userData'),'workspace','factory-static-previews'),sessions=new Map(),opening=new Map();
 const valid=id=>/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id);
 function endSession(id){const session=sessions.get(id);if(session){clearTimeout(session.timer);session.server.close();session.server.closeAllConnections();sessions.delete(id);}}
 function state(record){try{const status=JSON.parse(fs.readFileSync(path.join(root,'removed',record.id+'.json'),'utf8')).status;if(['deleted','expired'].includes(status))return status;}catch{}if(now()-Date.parse(record.createdAt)>=retentionMs)return 'expired';return fs.existsSync(path.join(root,record.id,'manifest.private'))?'ready':'deleted';}
 function remove(id,status='deleted'){if(!valid(id))throw Error('预览编号无效。');endSession(id);fs.rmSync(path.join(root,id),{recursive:true,force:true});const directory=path.join(root,'removed');fs.mkdirSync(directory,{recursive:true});const file=path.join(directory,id+'.json');if(!fs.existsSync(file))fs.writeFileSync(file,JSON.stringify({id,status,at:new Date(now()).toISOString()}),{encoding:'utf8',flag:'wx'});}
 function cleanup(){if(!fs.existsSync(root))return;for(const entry of fs.readdirSync(root,{withFileTypes:true})){if(!entry.isDirectory()||!valid(entry.name))continue;try{const record=JSON.parse(fs.readFileSync(path.join(root,entry.name,'manifest.private'),'utf8'));if(record.id===entry.name&&now()-Date.parse(record.createdAt)>=retentionMs)remove(entry.name,'expired');}catch{/* 不读取或清理无法识别的目录。 */}}}
 cleanup();const gc=setInterval(cleanup,60*1000);gc.unref();
 async function capture(projectRoot,config,workspace=false){
  cleanup();if(workspace){if(!config||(config.directory!=='.'&&!relative(config.directory))||!relative(config.entry)||!config.entry.endsWith('.html'))throw Error('预览入口无效。');}else validatePreview(config);let source=projectRoot;
  for(const part of (config.directory==='.'?[]:config.directory.split('/'))){source=path.join(source,part);const stat=fs.lstatSync(source);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('预览目录不能是链接。');}
  const id=randomUUID(),temporary=path.join(root,id+'.tmp'),target=path.join(root,id),files={};let bytes=0;
  fs.mkdirSync(temporary,{recursive:true});
  try{
   async function copy(dir,rel=''){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
     const name=rel?rel+'/'+entry.name:entry.name;if(!relative(name)||entry.name==='node_modules')continue;
     const file=path.join(dir,entry.name),stat=fs.lstatSync(file);if(stat.isSymbolicLink()||(stat.isFile()&&stat.nlink>1)||(!stat.isDirectory()&&!stat.isFile()))throw Error('预览不支持链接或特殊文件。');
     if(stat.isDirectory()){await copy(file,name);continue;}if(!mime[path.extname(name).toLowerCase()])continue;
     if(Object.keys(files).length>=1000||bytes+stat.size>32*1024*1024)throw Error('静态预览超过1000文件或32MB。');
     const data=fs.readFileSync(file);bytes+=data.length;if(bytes>32*1024*1024)throw Error('预览产物超过32MB。');files[name]=digest(data);fs.mkdirSync(path.dirname(path.join(temporary,name)),{recursive:true});fs.writeFileSync(path.join(temporary,name),data);
    }
   }
   await copy(source);if(!files[config.entry])throw Error('构建目录缺少声明的 HTML 入口，请先构建。');
   const initialRoute=config.spaFallback&&relative(config.initialRoute)?config.initialRoute:undefined;
   const result={id,entry:config.entry,initialRoute,files,bytes,spaFallback:Boolean(config.spaFallback),createdAt:new Date(now()).toISOString()};fs.writeFileSync(path.join(temporary,'manifest.private'),JSON.stringify(result),'utf8');fs.renameSync(temporary,target);return result;
  }catch(error){fs.rmSync(temporary,{recursive:true,force:true});throw error;}
 }
 async function launch(id,embedded=false){
  if(closed)throw Error('预览服务已关闭。');
  if(!valid(id))throw Error('预览编号无效。');
  cleanup();
  if(sessions.has(id)){const url=sessions.get(id).url;if(!embedded)await openExternal(url);return url;}
  const folder=path.join(root,id);if(!fs.existsSync(path.join(folder,'manifest.private')))throw Error('预览已删除或过期，请重新运行预览节点。');const record=JSON.parse(fs.readFileSync(path.join(folder,'manifest.private'),'utf8')),token=randomBytes(24).toString('hex');
  const server=http.createServer((request,response)=>{
   response.setHeader('Content-Security-Policy',"sandbox allow-scripts allow-same-origin; default-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; "+(embedded?"":"frame-ancestors 'none'; ")+"form-action 'none'; base-uri 'self'");response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Cache-Control','no-store');response.setHeader('Referrer-Policy','no-referrer');
   try{if(!['GET','HEAD'].includes(request.method))throw Error();const raw=request.url.split('?')[0],prefix='/'+token+'/',cookieName='factory_preview_'+token.slice(0,16);let requested;
    if(record.spaFallback){
     if(raw.startsWith(prefix)){const route=decodeURIComponent(raw.slice(prefix.length)).replace(/\/$/,'');if(route&&!relative(route))throw Error();response.setHeader('Set-Cookie',cookieName+'='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800');response.statusCode=303;response.setHeader('Location',(route===record.entry||!route?'/':'/'+route)+(request.url.includes('?')?'?'+request.url.split('?').slice(1).join('?'):''));response.end();return;}
     const cookies=String(request.headers.cookie||'').split(';').map(item=>item.trim());if(!cookies.includes(cookieName+'='+token))throw Error();requested=raw.slice(1);
    }else{if(!raw.startsWith(prefix))throw Error();requested=raw.slice(prefix.length);}
    let name=decodeURIComponent(requested).replace(/\/$/,'')||record.entry;if(!relative(name))throw Error();if(!Object.hasOwn(record.files,name)){if(record.spaFallback&&!path.extname(name)&&request.headers.accept?.includes('text/html'))name=record.entry;else throw Error();}let file=folder;for(const part of name.split('/')){file=path.join(file,part);if(fs.lstatSync(file).isSymbolicLink())throw Error();}const data=fs.readFileSync(file);if(digest(data)!==record.files[name])throw Error();response.setHeader('Content-Type',mime[path.extname(name).toLowerCase()]);const extension=path.extname(name).toLowerCase();let body=!record.spaFallback&&['.html','.css','.js','.mjs'].includes(extension)?data.toString('utf8').replace(/([\"'(])\/([^\"')\s]+)/g,(match,quote,asset)=>Object.hasOwn(record.files,asset.split(/[?#]/)[0])?quote+prefix+asset:match):data;if(record.spaFallback&&extension==='.html'&&!/<base\b/i.test(String(body))){const html=String(body);body=/<head\b/i.test(html)?html.replace(/<head([^>]*)>/i,'<head$1><base href="/">'):'<head><base href="/"></head>'+html;}response.end(request.method==='HEAD'?undefined:body);}catch{response.statusCode=404;response.end('预览文件不存在或已变化。');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  if(closed||!fs.existsSync(path.join(folder,'manifest.private'))){server.close();throw Error('预览已删除。');}
  const url='http://127.0.0.1:'+server.address().port+'/'+token+'/'+(record.initialRoute||record.entry);
  const timer=setTimeout(()=>{server.close();server.closeAllConnections();sessions.delete(id);},30*60*1000);timer.unref();sessions.set(id,{url,server,timer});if(!embedded)await openExternal(url);return url;
 }
 async function open(id){if(opening.has(id))return opening.get(id);const pending=launch(id);opening.set(id,pending);try{return await pending;}finally{opening.delete(id);}}
 function close(){closed=true;clearInterval(gc);for(const session of sessions.values()){clearTimeout(session.timer);session.server.close();session.server.closeAllConnections();}sessions.clear();}
 require('./factoryShutdown.cjs').onFactoryShutdown(app,close);return {capture,open,url:id=>launch(id,true),close,remove,state,cleanup};
}
module.exports={createFactoryStaticPreview,validatePreview,findStaticPreviewEntries,buildEntries};
