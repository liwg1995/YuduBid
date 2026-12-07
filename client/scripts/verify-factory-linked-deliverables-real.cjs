// Read real metadata into an isolated store; workspace access is document reads only.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {app}=require('electron');const [userData,id]=process.argv.slice(2);if(!userData||!/^[a-f\d-]{36}$/i.test(id||''))throw Error('需要本地应用数据目录和对话编号');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'阶段产物只读核验-'));app.setPath('userData',temporary);
app.whenReady().then(async()=>{try{
 const value=JSON.parse(fs.readFileSync(path.join(userData,'workspace/factory-conversations',id+'.json'),'utf8')),taskRoot=path.join(userData,'workspace/factory-requirements');
 const tasks=fs.readdirSync(taskRoot).filter(name=>name.endsWith('.json')).map(name=>JSON.parse(fs.readFileSync(path.join(taskRoot,name),'utf8'))).filter(task=>task.originConversation?.id===id||task.id===value.takeoverRequirementId);assert(tasks.length);
 const store=path.join(temporary,'workspace/factory-projects');fs.mkdirSync(store,{recursive:true});for(const project of new Set([value.projectId,...tasks.map(task=>task.projectId)].filter(Boolean)))fs.copyFileSync(path.join(userData,'workspace/factory-projects',project+'.json'),path.join(store,project+'.json'));
 const projects=require('../electron/services/factoryProjects.cjs').createFactoryProjects({app,aiService:{}});projects.workbench={inspect:()=>{throw Error('不能扫描源码');}};
 const service=require('../electron/services/factoryDeliverables.cjs').createFactoryDeliverables({app,projects,requirements:{deliverableSource:taskId=>tasks.find(task=>task.id===taskId)},conversations:{deliverableSource:()=>({...value,requirements:tasks.map(({id})=>({id}))})}});
 const source={kind:'conversation',id},begin=performance.now(),docs=await service.list(source),listMs=performance.now()-begin;let count=0;const readStart=performance.now();for(const task of tasks)for(const artifact of task.artifacts.filter(item=>task.reviews?.some(review=>review.decision==='approve'&&review.artifactIds?.includes(item.id)))){const doc=docs.find(item=>item.id==='requirement:'+task.id+':'+artifact.id);assert(doc?.reviewed);assert.equal((await service.read({source,documentId:doc.id,expectedHash:doc.hash})).content,artifact.content);count++;}
 assert(count>0);console.log(JSON.stringify({passed:true,reviewedDocuments:count,listMs:Math.round(listMs),readAllReviewedMs:Math.round(performance.now()-readStart),sourceFingerprintScans:0,originalMetadataUnmodified:true}));fs.rmSync(temporary,{recursive:true,force:true});app.exit(0);
 }catch(error){console.error(error);app.exit(1);}});
