const fs=require('node:fs'),path=require('node:path');const {execFile,execFileSync}=require('node:child_process');
const execute=require('node:util').promisify(execFile);
const excluded=new Set(['.git','node_modules','.npm-cache','dist','build','release','archive','coverage','.next','.cache','.turbo','.ssh','.aws']);
function allowed(name){return !excluded.has(name)&&!name.startsWith('.env')&&!/\.(pem|key|p12|pfx)$/i.test(name);}
function createFactoryAutoVersions({app}){
 const parent=path.resolve(app.getPath('userData'),'workspace','factory-code');
 function managed(project){if(!project.requirementPrepared||!fs.existsSync(project.root))return false;const canonicalParent=fs.existsSync(parent)?fs.realpathSync(parent):parent;const relative=path.relative(canonicalParent,project.root);return project.requirementPrepared&&relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&fs.realpathSync(project.root)===project.root;}
 function gitArguments(project,args){
  return [...(args[0]==='check-ignore'?[]:['--literal-pathspecs']),'-c','core.fsmonitor=false','-c','core.hooksPath='+path.join(project.root,'.git','app-hooks'),'-c','commit.gpgsign=false','-c','user.name=本地工作区','-c','user.email=workspace@localhost',...args];
 }
 function gitOptions(project){
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  return {cwd:project.root,env,encoding:'utf8',timeout:15000,maxBuffer:2*1024*1024,windowsHide:true};
 }
 function git(project,args,input){
  return execFileSync('git',gitArguments(project,args),{...gitOptions(project),input,stdio:[input===undefined?'ignore':'pipe','pipe','pipe']}).trim();
 }
 async function readGit(project,args){
  const {stdout}=await execute('git',gitArguments(project,args),gitOptions(project));
  return stdout;
 }
 function snapshot(project,label){
  if(!managed(project))return undefined;
  try{
   const metadata=path.join(project.root,'.git'),marker=path.join(metadata,'app-managed-version');
   if(fs.existsSync(metadata)&&!fs.existsSync(marker))return {enabled:false,error:'当前仓库由外部管理，保留原有提交方式。'};
   if(!fs.existsSync(metadata)){git(project,['init']);fs.mkdirSync(path.join(metadata,'app-hooks'),{recursive:true});fs.writeFileSync(marker,'1','utf8');}
   const files=[];let bytes=0;function walk(dir,relative=''){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(!allowed(entry.name)||entry.isSymbolicLink())continue;const next=path.join(dir,entry.name),name=relative+entry.name;if(entry.isDirectory())walk(next,name+'/');else if(entry.isFile()){const size=fs.statSync(next).size;if(size>1024*1024)continue;bytes+=size;if(files.length>=10000||bytes>50*1024*1024)throw Error('工作区文件超过自动版本容量，请缩小范围。');files.push(name);}}}walk(project.root);
   let ignoredFiles='';if(files.length)try{ignoredFiles=git(project,['check-ignore','-z','--stdin'],files.join('\0')+'\0');}catch(error){if(error.status!==1)throw error;ignoredFiles=String(error.stdout||'');}const skipped=new Set(ignoredFiles.split('\0'));const staged=files.filter(file=>!skipped.has(file));const tracked=git(project,['ls-files','-z']).split('\0').filter(Boolean).filter(file=>file.split('/').every(allowed)&&!fs.existsSync(path.join(project.root,file)));for(let i=0;i<tracked.length;i+=100)git(project,['add','-u','--',...tracked.slice(i,i+100)]);for(let i=0;i<staged.length;i+=100)git(project,['add','--',...staged.slice(i,i+100)]);
   const pending=git(project,['diff','--cached','--name-only','-z']).split('\0').filter(Boolean);if(pending.some(file=>!file.split('/').every(allowed)||(fs.existsSync(path.join(project.root,file))&&fs.lstatSync(path.join(project.root,file)).isSymbolicLink())))throw Error('暂存区存在自动版本排除的文件。');
   const changed=pending.length;let hasHead=true;try{git(project,['rev-parse','HEAD']);}catch{hasHead=false;}
   if(changed||!hasHead)git(project,['commit','--allow-empty','-m',label]);
   return {enabled:true,commit:git(project,['rev-parse','HEAD']),savedAt:new Date().toISOString()};
  }catch(error){console.warn('[factory-auto-version]',JSON.stringify({projectId:project.id,code:error.code||error.status}));return {enabled:false,error:error.code==='ENOENT'?'未找到 Git，自动版本暂不可用。':'自动版本保存失败，文件仍保留，请检查 Git 和目录权限。'};}
 }
 function snapshotAsync(project,label){
  if(!managed(project))return Promise.resolve(undefined);
  const {Worker}=require('node:worker_threads');
  return new Promise(resolve=>{
   const fail=()=>resolve({enabled:false,error:'自动版本保存失败，已保留工作区文件。'});
   let worker;
   try{worker=new Worker(path.join(__dirname,'factoryAutoVersionWorker.cjs'),{workerData:{userData:app.getPath('userData'),project:{id:project.id,root:project.root,requirementPrepared:project.requirementPrepared},label}});}
   catch(error){console.warn('[factory-auto-version-worker]',error.message);fail();return;}
   worker.once('message',resolve);
   worker.once('error',error=>{console.warn('[factory-auto-version-worker]',error.message);fail();});
   worker.once('exit',fail);
  });
 }
 async function history(project){
  if(!managed(project)||!fs.existsSync(path.join(project.root,'.git','app-managed-version')))return [];
  try{return (await readGit(project,['log','-20','--format=%H%x09%aI%x09%s'])).trim().split('\n').filter(Boolean).map(line=>{const [commit,at,...label]=line.split('\t');return {commit,at,label:label.join('\t')};});}catch{return [];}
 }
 async function lastDiff(project,entries){
  if(!(entries||await history(project)).length)return '';
  try{return (await readGit(project,['diff','--no-ext-diff','--no-textconv','HEAD~1','HEAD','--','.'])).trim();}catch{return '';}
 }
 function owned(project){try{const metadata=path.join(project.root,'.git'),marker=path.join(metadata,'app-managed-version');return managed(project)&&fs.lstatSync(metadata).isDirectory()&&!fs.lstatSync(metadata).isSymbolicLink()&&fs.lstatSync(marker).isFile()&&!fs.lstatSync(marker).isSymbolicLink();}catch{return false;}}
 function safePath(file){return typeof file==='string'&&file.length>0&&!file.includes('\\')&&!file.includes('\0')&&!path.posix.isAbsolute(file)&&!file.includes(':')&&file.split('/').every(part=>part&&part!=='.'&&part!=='..'&&allowed(part));}
 function versions(project,run){if(!owned(project)||!/^([a-f\d]{40}|[a-f\d]{64})$/i.test(run.versionBefore||'')||!/^([a-f\d]{40}|[a-f\d]{64})$/i.test(run.versionAfter||''))throw Error(run.versionError||'此轮没有保存执行前后版本绑定，无法还原历史文件。');}
 async function turn(project,run,{includeDiff=true}={}){
  try{
   versions(project,run);
   const entries=(await readGit(project,['diff','--no-renames','--name-status','-z',run.versionBefore,run.versionAfter,'--','.'])).split('\0').filter(Boolean);
   const files=[];
   for(let i=0;i<entries.length;i+=2){
    const [kind,file]=[entries[i],entries[i+1]];
    if(safePath(file))files.push({path:file,kind:kind==='A'?'added':kind==='D'?'deleted':'modified'});
   }
   const selected=files.slice(0,200);
   let diff='',diffError;
   try{if(includeDiff&&selected.length)diff=await readGit(project,['diff','--no-ext-diff','--no-textconv','--no-renames',run.versionBefore,run.versionAfter,'--',...selected.map(item=>item.path)]);}
   catch{diffError='差异较大或暂不可读，可从文件列表逐个核对。';}
   return {runId:run.id,available:true,before:run.versionBefore,after:run.versionAfter,files:selected,diff,diffError,truncated:files.length>200||Boolean(diffError)};
  }catch(error){return {runId:run.id,available:false,reason:['running','stopping'].includes(run.status)?'此轮仍在执行，结束后才会保存完整版本差异。':error.message,files:[],diff:''};}
 }
 async function readTurnFile(project,run,file,side='after'){
  versions(project,run);
  if(!safePath(file)||!['before','after'].includes(side))throw Error('历史文件路径或版本无效。');
  const changed=(await readGit(project,['diff','--no-renames','--name-only','-z',run.versionBefore,run.versionAfter,'--','.'])).split('\0');
  if(!changed.includes(file))throw Error('请选择此轮版本差异中的文件。');
  const commit=side==='before'?run.versionBefore:run.versionAfter;
  const entry=await readGit(project,['ls-tree','-z',commit,'--',file]);
  if(!/^(100644|100755) blob [a-f\d]+\t/.test(entry))throw Error('此版本没有可读取的普通文件。');
  const object=commit+':'+file,size=Number(await readGit(project,['cat-file','-s',object]));
  if(!Number.isInteger(size)||size>256*1024)throw Error('历史文件超过256KB，暂不支持文本预览。');
  const content=await readGit(project,['cat-file','blob',object]);
  if(content.includes('\0'))throw Error('此历史文件为二进制，暂不支持文本预览。');
  return {file,content,hash:require('node:crypto').createHash('sha256').update(content).digest('hex'),commit,side,runId:run.id};
 }
 return {snapshot,snapshotAsync,history,lastDiff,turn,readTurnFile};
}
module.exports={createFactoryAutoVersions};
