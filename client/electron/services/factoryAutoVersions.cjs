const fs=require('node:fs'),path=require('node:path');const {execFileSync}=require('node:child_process');
const excluded=new Set(['.git','node_modules','dist','build','release','archive','coverage','.next','.cache','.turbo','.ssh','.aws']);
function allowed(name){return !excluded.has(name)&&!name.startsWith('.env')&&!/\.(pem|key|p12|pfx)$/i.test(name);}
function createFactoryAutoVersions({app}){
 const parent=path.resolve(app.getPath('userData'),'workspace','factory-code');
 function managed(project){if(!project.requirementPrepared||!fs.existsSync(project.root))return false;const canonicalParent=fs.existsSync(parent)?fs.realpathSync(parent):parent;const relative=path.relative(canonicalParent,project.root);return project.requirementPrepared&&relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&fs.realpathSync(project.root)===project.root;}
 function git(project,args,input){const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));return execFileSync('git',[...(args[0]==='check-ignore'?[]:['--literal-pathspecs']),'-c','core.fsmonitor=false','-c','core.hooksPath='+path.join(project.root,'.git','app-hooks'),'-c','commit.gpgsign=false','-c','user.name=本地工作区','-c','user.email=workspace@localhost',...args],{cwd:project.root,env,encoding:'utf8',timeout:15000,maxBuffer:2*1024*1024,windowsHide:true,input,stdio:[input===undefined?'ignore':'pipe','pipe','pipe']}).trim();}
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
 function history(project){if(!managed(project)||!fs.existsSync(path.join(project.root,'.git','app-managed-version')))return [];try{return git(project,['log','-20','--format=%H%x09%aI%x09%s']).split('\n').filter(Boolean).map(line=>{const [commit,at,...label]=line.split('\t');return {commit,at,label:label.join('\t')};});}catch{return [];}}
 function lastDiff(project){if(!history(project).length)return '';try{return git(project,['diff','--no-ext-diff','--no-textconv','HEAD~1','HEAD','--','.']);}catch{return '';}}
 return {snapshot,history,lastDiff};
}
module.exports={createFactoryAutoVersions};
