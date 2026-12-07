const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createFactoryRoleAssets}=require('../electron/services/factoryRoleAssets.cjs');
const {createConversationReferences}=require('../electron/services/factoryConversationReferences.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'factory-builtin-skills-'));
try{
 const app={getPath:()=>root},make=()=>createFactoryRoleAssets({app,dialog:{}});let assets=make();const skills=assets.list().skills;assert.equal(skills.length,2);assert(skills.every(item=>item.enabled&&item.builtin));
 const defaults=assets.developmentSkills();assert.equal(defaults.length,2);assert(defaults.find(item=>item.name==='Design Taste Frontend').files.some(item=>item.path==='references/app-screens.md'));assert(defaults.find(item=>item.name==='backend-development').files.some(item=>item.path==='references/backend-api-design.md'));
 const workspace=path.join(root,'中文工作区');fs.mkdirSync(workspace);assets.materialize(workspace,defaults);for(const skill of defaults){assert(fs.existsSync(path.join(workspace,'.factory-skills',skill.id+'-v1','SKILL.md')));assets.verify({skills:[skill]});}
 assert(assets.skillFile({id:defaults[0].id,revision:1,file:'references/upstream-skill.md'}).content.includes('tasteskill'));
 const backend=skills.find(item=>item.name==='backend-development');assets.skillState({id:backend.id,expectedRevision:1,enabled:false,pinned:true});assets=make();assert.equal(assets.developmentSkills().length,1);assert.equal(assets.list().skills.find(item=>item.id===backend.id).pinned,true);assert.throws(()=>assets.capture({skillIds:[backend.id]}),/停用/);
 const references=createConversationReferences({requirements:{assets,roleLibrary:{list:()=>[]},list:()=>[],workflows:()=>[],repository:{managedConnections:()=>[]}},projects:{list:()=>[]}});assert(!references.catalog().some(item=>item.id===backend.id));
 assets.remove({kind:'skill',id:backend.id,expectedRevision:1});assets=make();assert.equal(assets.list().skills.length,1);assert.equal(assets.list().availableSkills[0].key,'backend-development');assets.verify({skills:defaults});assert.equal(assets.developmentSkills(defaults).length,1,'新任务过滤停用及卸载技能，历史快照仍有效');
 assets.skillRestore({key:'backend-development'});assert.equal(make().developmentSkills().length,2);assert.throws(()=>assets.skillSave({id:backend.id,expectedRevision:1,name:'X',description:'',content:'X'}),/内置技能/);
 const custom=Array.from({length:4},(_,n)=>assets.skillSave({name:'自定义'+n,description:'',content:'# 自定义规范'}));assert.equal(assets.developmentSkills(custom).length,4,'手动选择优先，不超过4项绑定预算');
 console.log('内置技能通过：完整来源包、默认开发绑定、中文路径落盘、停用/置顶持久化、引用过滤、卸载不自动复活、历史快照、重装及绑定预算。');
}finally{fs.rmSync(root,{recursive:true,force:true});}
