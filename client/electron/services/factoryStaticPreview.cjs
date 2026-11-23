const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'};
const digest=data=>createHash('sha256').update(data).digest('hex');
function relative(value){return typeof value==='string'&&value.length<240&&!value.includes('\\')&&!value.split('/').some(part=>!part||part.startsWith('.')||part.toLowerCase()==='archive'||/[\x00-\x1f:?#%]/.test(part));}
function validatePreview(config){if(!config||!relative(config.directory)||!config.directory.startsWith('source/')||!relative(config.entry)||!config.entry.endsWith('.html'))throw Error('预览需指定 source/ 下的构建目录和 HTML 入口相对路径。');}
function createFactoryStaticPreview({app,openExternal=url=>require('electron').shell.openExternal(url)}){
 const root=path.join(app.getPath('userData'),'workspace','factory-static-previews'),sessions=new Map();
 async function capture(projectRoot,config){
  validatePreview(config);let source=projectRoot;
  for(const part of config.directory.split('/')){source=path.join(source,part);const stat=fs.lstatSync(source);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('预览目录不能是链接。');}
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
   const result={id,entry:config.entry,files,bytes,createdAt:new Date().toISOString()};fs.writeFileSync(path.join(temporary,'manifest.private'),JSON.stringify(result),'utf8');fs.renameSync(temporary,target);return result;
  }catch(error){fs.rmSync(temporary,{recursive:true,force:true});throw error;}
 }
 async function open(id){
  if(!/^[a-f\d-]{36}$/i.test(id))throw Error('预览编号无效。');
  if(sessions.has(id)){await openExternal(sessions.get(id).url);return;}
  const folder=path.join(root,id),record=JSON.parse(fs.readFileSync(path.join(folder,'manifest.private'),'utf8')),token=randomBytes(24).toString('hex');
  const server=http.createServer((request,response)=>{
   response.setHeader('Content-Security-Policy',"sandbox allow-scripts allow-same-origin; default-src 'self' data:; connect-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'self'");response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Cache-Control','no-store');response.setHeader('Referrer-Policy','no-referrer');
   try{if(!['GET','HEAD'].includes(request.method))throw Error();const raw=request.url.split('?')[0],prefix='/'+token+'/';if(!raw.startsWith(prefix))throw Error();let name=decodeURIComponent(raw.slice(prefix.length))||record.entry;if(!relative(name)||!Object.hasOwn(record.files,name))throw Error();let file=folder;for(const part of name.split('/')){file=path.join(file,part);if(fs.lstatSync(file).isSymbolicLink())throw Error();}const data=fs.readFileSync(file);if(digest(data)!==record.files[name])throw Error();response.setHeader('Content-Type',mime[path.extname(name).toLowerCase()]);const extension=path.extname(name).toLowerCase();const body=['.html','.css','.js','.mjs'].includes(extension)?data.toString('utf8').replace(/([\"'(])\/([^\"')\s]+)/g,(match,quote,asset)=>Object.hasOwn(record.files,asset.split(/[?#]/)[0])?quote+prefix+asset:match):data;response.end(request.method==='HEAD'?undefined:body);}catch{response.statusCode=404;response.end('预览文件不存在或已变化。');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const url='http://127.0.0.1:'+server.address().port+'/'+token+'/'+record.entry;
  const timer=setTimeout(()=>{server.close();server.closeAllConnections();sessions.delete(id);},30*60*1000);timer.unref();sessions.set(id,{url,server,timer});await openExternal(url);
 }
 function close(){for(const session of sessions.values()){clearTimeout(session.timer);session.server.close();session.server.closeAllConnections();}sessions.clear();}
 app.once?.('before-quit',close);return {capture,open,close};
}
module.exports={createFactoryStaticPreview,validatePreview};
