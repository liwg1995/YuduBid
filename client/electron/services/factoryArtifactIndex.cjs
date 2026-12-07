const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const excluded=new Set(['archive','.git','.factory-skills','node_modules','dist','build','release']);
const generated=/^(?:quality-report|generation-status|traceability)\.json$/i;
function safe(root,relative){
 if(typeof relative!=='string'||!relative||relative.length>500||relative.includes('\\')||relative.includes('\0')||path.posix.isAbsolute(relative)||/^[a-z]:/i.test(relative)||relative.split('/').some(part=>!part||part==='.'||part==='..'||part.startsWith('.')||excluded.has(part)))throw Error('仅能引用工作区内的普通相对路径。');
 let target=root;for(const part of relative.split('/')){target=path.join(target,part);if(fs.existsSync(target)&&fs.lstatSync(target).isSymbolicLink())throw Error('文档依据不能通过符号链接访问。');}return target;
}
function hash(root,file){const full=safe(root,file),stat=fs.statSync(full);if(!stat.isFile()||stat.size>25*1024*1024)throw Error('依据文件无效或超过25MB。');return digest(fs.readFileSync(full));}
function inventory(root){const found={};let visited=0,bytes=0;function walk(folder){for(const entry of fs.readdirSync(folder,{withFileTypes:true})){if(++visited>4000)throw Error('输入文件过多，请为文档指定更小的依赖范围。');if(entry.isSymbolicLink()||excluded.has(entry.name)||entry.name.startsWith('.'))continue;const full=path.join(folder,entry.name);if(entry.isDirectory())walk(full);else if(/\.(?:md|json|[cm]?[jt]sx?|css|html|py|ya?ml|toml|sql|xml|txt|csv|docx|pdf|xlsx|png|jpe?g|svg)$/i.test(entry.name)&&!generated.test(entry.name)){const stat=fs.statSync(full);bytes+=stat.size;if(stat.size>25*1024*1024||bytes>64*1024*1024)throw Error('输入内容超过依赖检查预算，请指定具体依据文件。');found[path.relative(root,full).split(path.sep).join('/')]=digest(fs.readFileSync(full));}}}walk(root);return Object.fromEntries(Object.entries(found).sort(([a],[b])=>a.localeCompare(b)));}
function createFactoryArtifactIndex({app,projectId,root}){
 const directory=path.join(app.getPath('userData'),'workspace','factory-artifact-index');if(!/^[a-f\d-]{36}$/i.test(projectId))throw Error('工作区编号无效。');const file=path.join(directory,projectId+'.json');
 const read=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{revision:0,items:[]};
 function save(value){fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value),'utf8');fs.renameSync(file+'.tmp',file);}
 function register({file:relative,dependencies,contextKey='',skillKey='',runId}){
  if(!/\.(?:md|docx)$/i.test(relative||''))throw Error('当前仅追踪Markdown和Word文档。');const current=read(),previous=current.items.find(item=>item.file===relative);
  if(dependencies===undefined)dependencies=previous?.dependencies?.map(item=>item.file)||['**'];
  if(!Array.isArray(dependencies)||!dependencies.length||dependencies.length>40||new Set(dependencies).size!==dependencies.length)throw Error('每份文档需1至40项不同依据。');
  const inputs=dependencies.map(dependency=>dependency==='**'?{file:'**',inventory:inventory(root)}:{file:dependency,hash:hash(root,dependency)});
  const reaches=(candidate,seen=new Set())=>{if(candidate===relative)return true;if(seen.has(candidate))return false;seen.add(candidate);return (current.items.find(item=>item.file===candidate)?.dependencies||[]).some(item=>item.file!=='**'&&reaches(item.file,seen));};
  if(dependencies.some(dependency=>dependency!=='**'&&reaches(dependency)))throw Error('文档依赖不能形成循环。');
  const record={file:relative,hash:hash(root,relative),dependencies:inputs,contextKey,skillKey,runId,at:new Date().toISOString()};current.items=current.items.filter(item=>item.file!==relative);current.items.push(record);if(current.items.length>200)throw Error('此工作区已追踪200份文档，请整理文档范围。');current.revision++;save(current);return record;
 }
 function list({contextKey,skillKey}={}){const current=read();let snapshot;const memo=new Map();
  function inspect(record,visiting=new Set()){
   if(memo.has(record.file))return memo.get(record.file);let status='current',changed=[];
   try{if(visiting.has(record.file))throw Error('依赖循环');visiting.add(record.file);if(hash(root,record.file)!==record.hash)changed.push('文档本身已修改');if(contextKey!==undefined&&contextKey!==record.contextKey)changed.push('项目配置');if(skillKey!==undefined&&skillKey!==record.skillKey)changed.push('所选技能版本');
    for(const dependency of record.dependencies){if(dependency.file==='**'){snapshot ||= inventory(root);const keys=new Set([...Object.keys(snapshot),...Object.keys(dependency.inventory)]);for(const key of keys)if(snapshot[key]!==dependency.inventory[key])changed.push(key);}else{try{if(hash(root,dependency.file)!==dependency.hash)changed.push(dependency.file);const upstream=current.items.find(item=>item.file===dependency.file);if(upstream&&inspect(upstream,new Set(visiting)).status!=='current')changed.push(dependency.file+'（上游待更新）');}catch{changed.push(dependency.file+'（不存在或不可读）');}}}
   }catch(error){status='unknown';changed.push(error.message);}
   if(status==='current'&&changed.length)status='stale';const result={...record,status,changed:[...new Set(changed)].slice(0,12)};memo.set(record.file,result);return result;
  }return {revision:current.revision,items:current.items.map(item=>inspect(item))};
 }
 return {register,list};
}
const contextKey=context=>digest(JSON.stringify([...['name','goal','stack','conventions'].map(key=>context?.[key]||''),(context?.references||[]).map(({kind,id,revision})=>({kind,id,revision}))]));
const skillKey=skills=>digest(JSON.stringify((skills||[]).map(item=>[item.id,item.revision]).sort()));
module.exports={createFactoryArtifactIndex,contextKey,skillKey,inventory,hash,safe};
