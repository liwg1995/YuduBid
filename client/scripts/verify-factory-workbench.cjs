const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryWorkbench}=require('../electron/services/factoryWorkbench.cjs');
const {factorySourceFingerprint,factorySourceFingerprintSync}=require('../electron/services/factorySourceFingerprint.cjs');
(async()=>{const temp=fs.mkdtempSync(path.join(os.tmpdir(),'对话成果验证-'));const cleanup=[];try{
 const app={getPath:()=>temp,once:(_,fn)=>cleanup.push(fn)},projects=createFactoryProjects({app});const project=projects.sop.createParallelWorkspace();
 fs.mkdirSync(path.join(project.root,'source'),{recursive:true});
 fs.writeFileSync(path.join(project.root,'source/package.json'),JSON.stringify({scripts:{test:'node -e "console.log(42)"'}}),'utf8');
 fs.writeFileSync(path.join(project.root,'source/index.html'),'<html><link rel="stylesheet" href="style.css"><button onclick="this.textContent=43">42</button></html>','utf8');fs.writeFileSync(path.join(project.root,'source/style.css'),'button{color:blue}','utf8');
 fs.writeFileSync(path.join(project.root,'source/.env'),'fixture-not-readable','utf8');
 for(let i=0;i<25;i++){
  const folder=path.join(project.root,'source','目录'+i);
  fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'file.txt'),'fixture','utf8');
 }
 const opened=[];
 const staticPreviews=require('../electron/services/factoryStaticPreview.cjs').createFactoryStaticPreview({app,openExternal:async url=>opened.push(url)});
 const service=createFactoryWorkbench({app,projects,staticPreviews,openExternal:async url=>opened.push(url)}),initial=await service.inspect({id:project.id});assert(initial.files.includes('source/index.html'));assert(!initial.files.includes('source/.env'));assert(initial.previewEntries.includes('source/index.html'));
 const originalRead=fs.readFileSync;
 const projectFile=path.join(temp,'workspace','factory-projects',project.id+'.json');
 let projectReads=0;
 fs.readFileSync=function(file,...args){if(file===projectFile)projectReads++;return originalRead.call(this,file,...args);};
 try{
  const full=await service.inspect({id:project.id});
  assert.equal(projectReads,1,'浏览多个目录只读取一次工作区执行记录');
  assert(full.files.includes('source/目录24/file.txt'));
  const review=await service.inspect({id:project.id,scope:'review'});
  assert.equal(projectReads,2);
  assert.deepEqual(review.files,[],'复核不遍历工作区文件树');
  assert.deepEqual(review.previewEntries,full.previewEntries);
  projectReads=0;
  projects.getProgress(project.id);
  projects.getProgress(project.id);
  assert.equal(projectReads,1,'未变化的项目复用进度快照');
 }finally{fs.readFileSync=originalRead;}
 const npmCache = path.join(project.root, 'source', '.npm-cache');
 fs.mkdirSync(npmCache, {recursive:true});
 const cachedPackage = fs.openSync(path.join(npmCache, 'cached-package'), 'w');
 try { fs.ftruncateSync(cachedPackage, 65 * 1024 * 1024); }
 finally { fs.closeSync(cachedPackage); }
 assert.equal(initial.sourceHash,factorySourceFingerprintSync(path.join(project.root,'source')));assert.equal(initial.sourceHash,await factorySourceFingerprint(path.join(project.root,'source')));
 const runId=projects.start({id:project.id,script:'test',packageHash:initial.project.packageHash});let run;for(let i=0;i<100;i++){run=projects.get(project.id).runs.find(item=>item.id===runId);if(run.status!=='running')break;await delay(30);}assert.equal(run.status,'passed');assert.equal(projects.getProgress(project.id).runs.find(item=>item.id===runId).status,'passed','写入新执行记录后刷新缓存');assert.equal(run.exitCode,0);assert.equal(run.sourceHashBefore,run.sourceHashAfter);assert.equal(run.sourceHashAfter,(await service.inspect({id:project.id})).sourceHash);
 fs.appendFileSync(path.join(project.root,'source/index.html'),'<!-- modified -->','utf8');assert.notEqual(run.sourceHashAfter,(await service.inspect({id:project.id})).sourceHash,'源码修改后旧检查必须失效');
 const preview=await service.preview({id:project.id,entry:'source/index.html'}),response=await fetch(preview.url);assert.equal(response.status,200);assert((await response.text()).includes('<button'));assert(!response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));assert(response.headers.get('content-security-policy').includes("connect-src 'self'"));
 const css=await fetch(new URL('style.css',preview.url));assert.equal(css.status,200);assert((await css.text()).includes('color:blue'));
 const second=await service.preview({id:project.id,entry:'source/index.html'});assert.notEqual(second.url,preview.url);await assert.rejects(fetch(preview.url),'刷新预览会关闭旧的本机服务');
 assert.equal((await fetch(new URL('.env',second.url))).status,404);assert.equal((await fetch(new URL('manifest.private',second.url))).status,404);
 await assert.rejects(service.preview({id:project.id,entry:'../index.html'}));await assert.rejects(service.preview({id:project.id,entry:'source/.env'}));
 const external=await service.preview({id:project.id,entry:'source/index.html',external:true});
 assert.equal(opened.at(-1),external.url);
 assert.equal((await fetch(external.url)).status,200);
 const server=require('node:http').createServer((req,res)=>{
  if(req.url==='/admin'){res.setHeader('Content-Type','text/html');res.end('<html>管理员页</html>');}
  else {res.statusCode=404;res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const origin='http://127.0.0.1:'+server.address().port;
  assert.equal(await service.openApplication({id:project.id}),false);
  assert.throws(()=>service.saveApplication({id:project.id,address:'https://example.com'}),/本机/);
  assert.equal(service.saveApplication({id:project.id,address:origin}),origin);
  assert.equal((await service.inspect({id:project.id,scope:'review'})).applicationPreviewAddress,origin);
  assert.equal(await service.openApplication({id:project.id,route:'/admin'}),true);
  assert.equal(opened.at(-1),origin+'/admin');
  await assert.rejects(service.openApplication({id:project.id,route:'//example.com'}),/路由/);
  await assert.rejects(service.openApplication({id:project.id,route:'/missing'}),/HTTP 404/);
  service.saveApplication({id:project.id,address:''});
  assert.equal(await service.openApplication({id:project.id}),false);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 console.log('对话成果验证通过：真实文件与入口、中文目录、脚本退出码及源码绑定、修改后旧验证失效、可嵌入隔离预览、静态资源、敏感文件和路径限制。');
}finally{for(const fn of cleanup)fn();fs.rmSync(temp,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
