const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function createFactoryChatProjects({app,resources,projects}){
 const root=path.join(app.getPath('userData'),'workspace','factory-chat-projects');
 function location(id){if(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(String(id)))throw Error('项目编号无效。');return path.join(root,id+'.json');}
 function get(id){const file=location(id);if(!fs.existsSync(file))throw Error('项目分组已删除或不存在。');return JSON.parse(fs.readFileSync(file,'utf8'));}
 function list(){return fs.existsSync(root)?fs.readdirSync(root).filter(name=>/^[a-f\d-]+\.json$/i.test(name)).map(name=>get(name.slice(0,-5))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)):[];}
 function save({id,expectedRevision,context,sourceProjectId}){
  const previous=id?get(id):undefined;
  if(previous&&expectedRevision!==previous.revision)throw Error('项目配置已更新，请重新打开后保存。');
  const next={};for(const key of ['name','goal','stack','conventions']){if(typeof context?.[key]!=='string'||context[key].length>8000)throw Error('项目配置字段应为8000字以内的文本。');next[key]=context[key].trim();}
  if(!next.name||next.name.length>80)throw Error('请输入80字以内的项目名称。');
  if(!Array.isArray(context.references)||context.references.some(item=>item.kind==='role'))throw Error('项目公共资料不能包含协作角色。');
  next.references=resources.capture(context.references).map(({data,...meta})=>meta);
  const source=sourceProjectId===undefined?previous?.sourceProjectId:sourceProjectId||undefined;
  const linked=source?projects.get(source):undefined,at=new Date().toISOString();
  const value={id:id||randomUUID(),revision:(previous?.revision||0)+1,name:next.name,context:next,sourceProjectId:source,sourceName:linked?.name,sourcePath:linked?.root,createdAt:previous?.createdAt||at,updatedAt:at};
  fs.mkdirSync(root,{recursive:true});fs.writeFileSync(location(value.id)+'.tmp',JSON.stringify(value,null,2),'utf8');fs.renameSync(location(value.id)+'.tmp',location(value.id));return value;
 }
 function remove(id){get(id);fs.unlinkSync(location(id));}
 return {get,list,save,remove,exists:id=>fs.existsSync(location(id))};
}
module.exports={createFactoryChatProjects};
