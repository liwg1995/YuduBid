const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {deleteTechnicalProject}=require('../electron/services/technicalProjectDeletion.cjs');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'项目删除隔离验证-'));
try{
 const workflowKind='existing-plan-expansion';
 const original={activeProjectIds:{[workflowKind]:'default'},projects:[{id:'default',workflowKind},{id:'keep',workflowKind},{id:'default',workflowKind:'technical-plan'}]};
 let cleared=0,closed=0,snapshotsDeleted=0;
 const store={loadTechnicalPlan:()=>({}),clearTechnicalPlan:options=>{assert.equal(options.deleting,true);cleared++;},deleteSnapshots:()=>{snapshotsDeleted++;}};
 const args={app:{getPath:()=>directory},workflowKind,projectId:'default',registry:original,store,close:()=>{closed++;}};
 for(const taskStatus of ['running','pausing','stopping']){
  for(const taskState of [{bidSectionExtractionTask:{status:taskStatus}},{contentGenerationTask:{status:taskStatus}},{bidAnalysisTasks:{one:{status:taskStatus}}},{outlineGenerationTask:{status:taskStatus}}]){
   assert.throws(()=>deleteTechnicalProject({...args,store:{...store,loadTechnicalPlan:()=>taskState}}),/任务正在运行/);
  }
 }
 assert.equal(cleared,0,'运行中不触碰项目文件');
 const next=deleteTechnicalProject(args);assert.equal(cleared,1);assert.equal(closed,0);assert.equal(next.activeProjectIds[workflowKind],'keep');assert(next.projects.some(p=>p.workflowKind==='technical-plan'&&p.id==='default'),'不影响方案生成历史项目');assert.equal(original.projects.length,3,'注册表输入不就地修改');
 const generation=deleteTechnicalProject({...args,workflowKind:'technical-plan'});
 assert.equal(cleared,2);assert.equal(snapshotsDeleted,2);assert.equal(closed,0);
 assert.deepEqual(generation.projects,original.projects.slice(0,2),'仅删除历史方案生成项目');
 assert.equal(generation.activeProjectIds[workflowKind],'default');
 const scoped=path.join(directory,'technical-plan-projects',workflowKind,'keep');fs.mkdirSync(scoped,{recursive:true});fs.writeFileSync(path.join(scoped,'draft.txt'),'扩写正文','utf8');
 deleteTechnicalProject({...args,projectId:'keep'});assert.equal(closed,1);assert(!fs.existsSync(scoped));
 console.log('通过：历史方案生成和扩写删除、活动项目切换、运行中任务保护、独立项目文件清理、方案生成数据隔离。');
}finally{fs.rmSync(directory,{recursive:true,force:true});}
