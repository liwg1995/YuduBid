const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=text=>createHash('sha256').update(text).digest('hex').slice(0,20);
function createProjectMemory({app}){
 const root=path.join(app.getPath('userData'),'workspace','factory-project-memory');
 function file(scope){if(!/^[a-f\d-]{36}$/i.test(scope))throw Error('项目记忆范围无效。');return path.join(root,scope+'.json');}
 function read(scope){const target=file(scope);return fs.existsSync(target)?JSON.parse(fs.readFileSync(target,'utf8')):{revision:0,facts:[],forgotten:[]};}
 function save(scope,value){fs.mkdirSync(root,{recursive:true});const target=file(scope);fs.writeFileSync(target+'.tmp',JSON.stringify(value),{encoding:'utf8',mode:0o600});fs.renameSync(target+'.tmp',target);}
 function scope(value){return value.chatProjectId||value.id;}
 function observe(value,evidence){const key=scope(value),store=read(key),before=JSON.stringify(store.facts);const put=fact=>{if(store.forgotten.includes(fact.id))return;const previous=store.facts.find(item=>item.id===fact.id);store.facts=store.facts.filter(item=>item.key!==fact.key||item.id===fact.id);if(!previous)store.facts.push({...fact,at:new Date().toISOString()});};
  for(const name of ['name','goal','stack','conventions']){const text=value.projectContext?.[name]?.trim();if(text)put({id:digest(name+text),key:'project:'+name,text:text.slice(0,2000),kind:'configured',source:'项目配置 · '+({name:'软件名称',goal:'项目目标',stack:'技术栈',conventions:'项目约定'}[name]),sourceId:value.chatProjectId||value.id});else store.facts=store.facts.filter(item=>item.key!=='project:'+name);}
  if(evidence){const prefix='document:'+value.id+':';const present=new Set(evidence.documents.map(item=>prefix+item.file));store.facts=store.facts.filter(item=>!item.key.startsWith(prefix)||present.has(item.key));for(const doc of evidence.documents)put({id:digest(value.id+doc.file+doc.hash),key:prefix+doc.file,text:doc.excerpt.slice(0,700),kind:'observed',source:doc.file,sourceId:value.id,hash:doc.hash});}
  // Only explicit remember gestures become cross-chat notes; ordinary requests stay in task history.
  for(const message of value.messages.filter(item=>item.role==='user'&&/^(?:请)?(?:记住|记一下|项目约定)[：:\s]/.test(item.content.trim())).slice(-30))put({id:digest(message.id),key:'note:'+message.id,text:message.content.slice(0,1200),kind:'user',source:'用户明确记录',sourceId:value.id,messageId:message.id});
  store.facts=store.facts.slice(-120);if(before!==JSON.stringify(store.facts)){store.revision++;save(key,store);}return recall(value,store);
 }
 function recall(value,store=read(scope(value))){const query=[...value.messages].reverse().find(item=>item.role==='user')?.content||'',words=[...new Set(query.toLowerCase().match(/[a-z0-9_-]{2,}|[\u4e00-\u9fff]{2}/g)||[])];const facts=store.facts.filter(item=>item.kind!=='observed'||item.sourceId===value.id).map(item=>({item,score:words.reduce((n,word)=>n+Number(item.text.toLowerCase().includes(word)),0)})).sort((a,b)=>(a.item.kind==='configured'?0:1)-(b.item.kind==='configured'?0:1)||b.score-a.score);let size=0;const selected=[];for(const {item,score} of facts){if(item.kind==='observed'&&!score)continue;const cost=JSON.stringify(item).length;if(size+cost>6000)continue;size+=cost;selected.push(item);if(selected.length>=10)break;}return {revision:store.revision,facts:selected,total:store.facts.length};}
 function forget(value,id){const key=scope(value),store=read(key);if(!store.facts.some(item=>item.id===id))throw Error('记忆已变化，请刷新后重试。');store.facts=store.facts.filter(item=>item.id!==id);store.forgotten=[...store.forgotten,id].slice(-300);store.revision++;save(key,store);return recall(value,store);}
 return {observe,recall,forget,selected(value,ids){const store=read(scope(value));return {revision:store.revision,total:store.facts.length,facts:store.facts.filter(item=>ids.includes(item.id)&&(item.kind!=='observed'||item.sourceId===value.id))};}};
}
module.exports={createProjectMemory};
