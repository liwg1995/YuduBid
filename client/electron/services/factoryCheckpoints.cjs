const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const excluded=new Set(['archive','.git','node_modules','dist','build','release','coverage','.next','.cache','.turbo','.env','.ssh','.aws','.factory-skills','.codex','.claude','.gemini','.qwen','.opencode']);
const denied=name=>excluded.has(name)||name.startsWith('.env.')||/\.(pem|key|p12|pfx)$/i.test(name);
const hash=data=>createHash('sha256').update(data).digest('hex');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function createFactoryCheckpoints({app,projects}){
 const root=path.join(app.getPath('userData'),'workspace','factory-checkpoints');
 function location(id){if(!uuid.test(id))throw Error('检查点编号无效。');return path.join(root,id);}
 async function manifest(id){if((await fs.lstat(location(id))).isSymbolicLink())throw Error('检查点目录不能是链接。');const value=JSON.parse(await fs.readFile(path.join(location(id),'manifest.json'),'utf8'));if(value.id!==id||!Array.isArray(value.files)||value.files.length>5000||JSON.stringify(value.context).length>4*1024*1024)throw Error('检查点元数据无效。');return value;}
 async function list(owner){await fs.mkdir(root,{recursive:true});const result=[];for(const name of await fs.readdir(root))if(uuid.test(name)){const item=await manifest(name);if(item.owner===owner)result.push({id:item.id,name:item.name,at:item.at,bytes:item.bytes,fileCount:item.files.length,projectId:item.project.id});}return result.sort((a,b)=>b.at.localeCompare(a.at));}
 function idle(project){if(!project.requirementPrepared)throw Error('检查点仅适用于软件工厂独立工作区。');if(project.runs.some(run=>['running','stopping'].includes(run.status)))throw Error('请先暂停任务并等待进程退出。');}
 async function capture({projectId,owner,context,name='工作区检查点'}){
  const project=projects.get(projectId);idle(project);
  if(project.sopOwner&&project.sopOwner!==owner)throw Error('工作区正在被其他任务使用。');
  if(typeof owner!=='string'||typeof name!=='string'||name.length>100||JSON.stringify(context).length>4*1024*1024)throw Error('检查点说明或上下文过大。');
  const lease=project.sopOwner||randomUUID();if(!project.sopOwner)projects.sop.acquire(projectId,lease);
  const id=randomUUID(),folder=location(id);await fs.mkdir(path.join(folder,'files'),{recursive:true});let bytes=0;const files=[];
  try{
   async function visit(relative){for(const entry of await fs.readdir(path.join(project.root,relative),{withFileTypes:true})){if(denied(entry.name))continue;if(entry.name.includes(':')||entry.name.includes('\\'))throw Error('检查点文件名不兼容：'+entry.name);const rel=[relative,entry.name].filter(Boolean).join('/'),src=path.join(project.root,rel);if(entry.isSymbolicLink()||(!entry.isDirectory()&&!entry.isFile()))throw Error('检查点不接收链接或特殊文件：'+rel);if(entry.isDirectory()){await visit(rel);continue;}const stat=await fs.lstat(src);bytes+=stat.size;if(files.length>=5000||bytes>64*1024*1024)throw Error('检查点超过5000个文件或64MB，请缩小项目范围。');const data=await fs.readFile(src);if(data.length!==stat.size)throw Error('保存时文件发生变化，请重试。');const target=path.join(folder,'files',rel);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,data,{mode:stat.mode&0o777});files.push({path:rel,hash:hash(data),size:data.length,mode:stat.mode&0o777});}}
   await visit('');
   for(const item of files)if(hash(await fs.readFile(path.join(project.root,item.path)))!==item.hash)throw Error('保存期间源码被外部修改，请重试。');
   const scanned=[];async function verifyTree(rel){for(const entry of await fs.readdir(path.join(project.root,rel),{withFileTypes:true})){if(denied(entry.name))continue;const item=[rel,entry.name].filter(Boolean).join('/');if(entry.isDirectory())await verifyTree(item);else scanned.push(item);}}await verifyTree('');if(scanned.length!==files.length||scanned.some(item=>!files.some(file=>file.path===item)))throw Error('保存期间目录发生变化，请重试。');
   const value={id,owner,name,at:new Date().toISOString(),bytes,files,project:{id:project.id,name:project.name,runs:project.runs,scriptDirectory:project.scriptDirectory},context};
   await fs.writeFile(path.join(folder,'manifest.json'),JSON.stringify(value),{encoding:'utf8',mode:0o600});return {id,name,at:value.at,bytes,fileCount:files.length,projectId};
  }catch(error){await fs.rm(folder,{recursive:true,force:true});throw error;}finally{if(!project.sopOwner)projects.sop.release(projectId,lease);}
 }
 async function restore({id,owner}){
  const value=await manifest(id);if(value.owner!==owner)throw Error('检查点不属于当前任务。');
  if((await fs.lstat(path.join(location(id),'files'))).isSymbolicLink())throw Error('检查点文件目录不能是链接。');
  const stage=path.join(root,'stage-'+randomUUID());await fs.mkdir(stage,{recursive:true});let bytes=0;const seen=new Set();
  try{for(const item of value.files){const parts=typeof item.path==='string'?item.path.split('/'):[];if(!parts.length||parts.some(part=>!part||part==='.'||part==='..'||denied(part)||part.includes('\\')||part.includes('\0')||part.includes(':'))||path.isAbsolute(item.path)||seen.has(item.path))throw Error('检查点文件路径无效。');seen.add(item.path);const source=path.join(location(id),'files',item.path);let check=path.join(location(id),'files');for(const part of parts){check=path.join(check,part);if((await fs.lstat(check)).isSymbolicLink())throw Error('检查点文件不能是链接。');}const stat=await fs.lstat(source);if(!stat.isFile()||(bytes+=stat.size)>64*1024*1024)throw Error('检查点文件大小无效。');const data=await fs.readFile(source);if(data.length!==item.size||hash(data)!==item.hash)throw Error('检查点文件校验失败，原工作区未修改。');const target=path.join(stage,item.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,data,{mode:item.mode&0o777});}
   const project=projects.sop.importSnapshot({stage,project:value.project});return {project,context:value.context};
  }finally{await fs.rm(stage,{recursive:true,force:true});}
 }
 async function inspect({id,owner}){const value=await manifest(id);if(value.owner!==owner)throw Error('检查点不属于当前任务。');return value.files.map(({path,size})=>({path,size}));}
 async function readFile({id,owner,file}){const value=await manifest(id);if(value.owner!==owner)throw Error('检查点不属于当前任务。');const parts=typeof file==='string'?file.split('/'):[];if(!parts.length||parts.some(part=>!part||part==='.'||part==='..'||denied(part)||/[\\\0:]/.test(part))||path.isAbsolute(file))throw Error('成果文件路径无效。');const entry=value.files.find(item=>item.path===file);if(!entry||entry.size>256*1024)throw Error('仅支持成果中256KB以内的文本文件。');let target=path.join(location(id),'files');if((await fs.lstat(target)).isSymbolicLink())throw Error('成果目录不能是链接。');for(const part of parts){target=path.join(target,part);if((await fs.lstat(target)).isSymbolicLink())throw Error('成果文件不能是链接。');}const stat=await fs.stat(target);if(!stat.isFile()||stat.size>256*1024)throw Error('成果文件无效。');const data=await fs.readFile(target),content=data.toString('utf8');if(hash(data)!==entry.hash)throw Error('成果文件校验失败，快照可能被修改。');if(data.includes(0)||!Buffer.from(content,'utf8').equals(data))throw Error('仅支持UTF-8文本预览。');return {file,content,hash:entry.hash};}
 async function verify({id,owner}){const value=await manifest(id);if(value.owner!==owner)throw Error('检查点不属于当前任务。');const base=path.join(location(id),'files');if((await fs.lstat(base)).isSymbolicLink())throw Error('成果目录不能是链接。');let bytes=0;const seen=new Set();for(const item of value.files){const parts=typeof item.path==='string'?item.path.split('/'):[];if(!parts.length||parts.some(part=>!part||part==='.'||part==='..'||denied(part)||/[\\\0:]/.test(part))||path.isAbsolute(item.path)||seen.has(item.path))throw Error('成果文件路径无效。');seen.add(item.path);let target=base;for(const part of parts){target=path.join(target,part);if((await fs.lstat(target)).isSymbolicLink())throw Error('成果文件不能是链接。');}const stat=await fs.stat(target);if(!stat.isFile()||stat.size!==item.size||(bytes+=stat.size)>64*1024*1024)throw Error('成果文件大小校验失败。');if(hash(await fs.readFile(target))!==item.hash)throw Error('成果文件校验失败，快照可能被修改。');}return true;}
 return {list,capture,restore,inspect,readFile,verify};
}
module.exports={createFactoryCheckpoints};
