// 真实调用已配置文本模型；仅提交本脚本创建的虚构项目，配置副本结束后删除。
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
if(!process.versions.electron){
 const {spawn}=require('node:child_process');const root=fs.mkdtempSync(path.join(os.tmpdir(),'文本模型编码实测-'));
 const child=spawn(require('electron'),[__filename],{cwd:path.resolve(__dirname,'..'),env:{...process.env,FACTORY_MODEL_OUTPUT:root},stdio:'inherit'});
 child.on('error',()=>{process.exitCode=1;});child.on('exit',(code)=>{fs.rmSync(path.join(root,'user_config.json'),{force:true});let report;try{report=JSON.parse(fs.readFileSync(path.join(root,'report.json'),'utf8'));}catch{}if(code!==0||report?.status!=='passed')process.exitCode=1;});
}else{
 const {app}=require('electron');const {createConfigStore}=require('../electron/services/configStore.cjs');const {createAiService}=require('../electron/services/aiService.cjs');const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
 const root=process.env.FACTORY_MODEL_OUTPUT;app.setName(require('../package.json').name);app.setPath('userData',root);app.on('window-all-closed',()=>{});
 app.whenReady().then(async()=>{
  let service,project,timer;const report={status:'running',root};
  try{
   if(!process.env.FACTORY_MODEL_CONFIG)throw Error('需要指定既有文本模型配置文件。');
   fs.copyFileSync(process.env.FACTORY_MODEL_CONFIG,path.join(root,'user_config.json'));
   const configStore=createConfigStore(app);const config=configStore.load();report.model=config.model_name;
   const ai=createAiService({app,configStore});let calls=0;
   const aiService={chat:async(request)=>{console.log('文本模型代码工具请求',++calls,request.progressLabel);return ai.chat(request);}};
   const repo=path.join(root,'sample');fs.mkdirSync(repo);
   fs.writeFileSync(path.join(repo,'package.json'),JSON.stringify({private:true,scripts:{test:'node --test sum.test.cjs'}}),'utf8');
   fs.writeFileSync(path.join(repo,'sum.cjs'),'module.exports=(a,b)=>a-b;','utf8');
   fs.writeFileSync(path.join(repo,'sum.test.cjs'),"const assert=require('node:assert/strict');require('node:test')('sum',()=>assert.equal(require('./sum.cjs')(2,3),5));",'utf8');
   service=createFactoryProjects({app,aiService,dialog:{showOpenDialog:async()=>({filePaths:[repo]})}});project=await service.open();
   timer=setTimeout(()=>{try{service.delivery.stop({id:project.id,deliveryId:service.get(project.id).delivery.id});}catch{}},240000);
   const deliveryId=service.delivery.start({id:project.id,executor:'model',request:'修复 sum.cjs 的加法错误。只需读取 sum.cjs，将减法改为加法并实际保存。不要修改测试，不新增依赖或其他文件。外部流程会执行npm test。评审时读取sum.cjs和sum.test.cjs核对即可。',script:'test',packageHash:project.packageHash});
   while(service.get(project.id).delivery.status==='running')await new Promise(resolve=>setTimeout(resolve,300));
   const value=service.get(project.id);report.delivery=value.delivery.status;report.calls=calls;report.runs=value.runs.map(item=>({kind:item.kind,executor:item.executor,review:item.review,status:item.status,exitCode:item.exitCode}));
   if(value.delivery.status!=='waiting')throw Error('开发流程未到达人工验收，请核对隔离项目记录。');
   await service.delivery.review({id:project.id,deliveryId,decision:'approve',note:'隔离样例：实际文件保存、独立评审、真实测试及源码快照核对通过'});
   report.delivery=service.get(project.id).delivery.status;
   if(report.delivery!=='completed')throw Error('源码验收未完成');
   report.status='passed';
  }catch(error){report.status='failed';report.error='真实模型流程未完成，请查看隔离项目执行记录。';process.exitCode=1;}
  finally{clearTimeout(timer);fs.rmSync(path.join(root,'user_config.json'),{force:true});fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2),'utf8');console.log(JSON.stringify(report));app.exit(report.status==='passed'?0:1);}
 });
}
