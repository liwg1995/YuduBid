// 使用当前配置的真实模型；配置仅在内存解密，不写入测试目录，不修改用户配置。
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
 const {spawn}=require('node:child_process');const root=fs.mkdtempSync(path.join(os.tmpdir(),'软件工程整体验收-'));
 const child=spawn(require('electron'),[__filename],{cwd:path.resolve(__dirname,'..'),env:{...process.env,FACTORY_REAL_SOP_ROOT:root},stdio:'inherit'});
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>child.kill(signal));
 child.once('error',()=>{console.error('真实验收进程启动失败。');process.exitCode=1;});
 child.once('exit',code=>{let report;try{report=JSON.parse(fs.readFileSync(path.join(root,'验收结果.json'),'utf8'));}catch{}process.exitCode=code===0&&report?.status==='pipeline-passed-content-review-required'?0:1;});
}else{
 const {app,safeStorage}=require('electron');const source=process.env.FACTORY_REAL_USER_DATA||path.join(app.getPath('appData'),require('../package.json').name);
 const argument=name=>process.argv.find(value=>value.startsWith(name+'='))?.slice(name.length+1);
 const root=process.env.FACTORY_REAL_SOP_ROOT||argument('--factory-output');
 let temporaryKey;const keyReady=process.argv.includes('--factory-ephemeral-key')?new Promise(resolve=>process.once('message',message=>{temporaryKey=message?.apiKey;resolve();})):Promise.resolve();app.setName(require('../package.json').name);app.setPath('userData',root);app.on('window-all-closed',()=>{});
 app.whenReady().then(async()=>{await keyReady;const report={status:'running',outputDirectory:root,startedAt:new Date().toISOString(),calls:0,stages:[]};let runtime,id,timer,config;
 try{
  const pointer=path.join(source,'workspace/factory-coding-model/selection.json');const selection=fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,'utf8')):{mode:'global'};
  const configPath=selection.mode==='custom'?path.join(source,'workspace/factory-coding-model',selection.profileId,'user_config.json'):path.join(source,'user_config.json');
  config=JSON.parse(fs.readFileSync(configPath,'utf8'));
  function decode(value){let depth=0;while(typeof value==='string'&&value.startsWith('safeStorage:v1:')){if(depth++>=4)throw Error('配置中的凭据加密层数异常');value=safeStorage.decryptString(Buffer.from(value.slice(15),'base64'));}report.maxCredentialEncryptionLayers=Math.max(report.maxCredentialEncryptionLayers||0,depth);if(value&&typeof value==='object')for(const key of Object.keys(value))value[key]=decode(value[key]);return value;}
  decode(config);if(process.env.FACTORY_REAL_PROVIDER||argument('--factory-provider')){const provider=process.env.FACTORY_REAL_PROVIDER||argument('--factory-provider');const profile=config.text_model_profiles?.[provider];if(!profile?.model_name||!profile.base_url)throw Error('所选已保存模型配置不完整。');config={...config,text_model_provider:provider,base_url:profile.base_url,model_name:profile.model_name,api_key:profile.api_key};report.temporaryProvider=provider;}if(temporaryKey){config.api_key=temporaryKey;config.text_model_profiles[config.text_model_provider].api_key=temporaryKey;temporaryKey=undefined;report.keySource='temporary-ipc';}delete config.secrets_encrypted;config.developer_mode=false;
  report.model=config.model_name;report.configurationSource=selection.mode;
  const ai=require('../electron/services/aiService.cjs').createAiService({app,configStore:{load:()=>config,save:patch=>{Object.assign(config,patch);return {success:true};}}});
  const aiService={chat:async request=>{report.calls++;console.log('模型请求',report.calls,request.progressLabel||'节点工具执行');return ai.chat(request);},withTextConfig:settings=>ai.withTextConfig(settings)};
  const projects=require('../electron/services/factoryProjects.cjs').createFactoryProjects({app,aiService});runtime=require('../electron/services/factoryRequirements.cjs').createFactoryRequirements({app,projects});
  id=runtime.create({title:'真实模型整体验收：加法工具',description:'仅开发后端最小CommonJS加法工具，单一模块同时交付实现、用例与运行入口。源码仅放在source/。sum.cjs导出(a,b)=>a+b；package.json设置test为node --test sum.test.cjs；sum.test.cjs验证正数、负数和小数。无需UI、不加依赖、不访问网络、不使用外部服务。需求和设计应简明清楚，写明验收标准、模块接口、测试方案。独立评审必须实际读取实现和测试，测试阶段必须真实运行npm test。请逐节点按角色要求保存对应Markdown产物，每份文档用简洁中文，无需扩展功能。',workflowId:'generic-backend-delivery',sourceMode:'new',executor:'model'});
  report.requirementId=id;timer=setTimeout(()=>{report.timedOut=true;try{runtime.stop({id});}catch{}},30*60*1000);runtime.start({id});let last;
  while(true){const task=runtime.get(id);const stage=task.nodes[task.cursor]?.name||task.status;if(stage!==last){console.log('当前阶段',stage,task.status);report.stages.push(stage);last=stage;}
   const plan=task.developmentPlan;
   if(task.status==='paused'&&plan&&!task.pendingDecision&&['ready','review'].includes(plan.status)){
    // 只推进本脚本创建的隔离加法样例。用户项目必须走原有人工复核。
    if(plan.status==='review'&&task.developmentCheckFailures?.length)throw Error('开发批次检查失败，不能确认交付。');
    await runtime.developmentUpdate({id,expectedRevision:plan.revision,action:plan.status==='ready'?'start':'approve',mode:'all'});
   }else if(task.status==='waiting'){
    const runs=task.workspace.runs;
    const current=node=>task.artifacts.findLast(item=>item.nodeId===node&&!task.invalidatedArtifactIds?.includes(item.id));
    const testReport=current('test');
    const test=runs.find(run=>testReport?.checkRunIds?.includes(run.id)&&run.script==='test'&&run.status==='passed'&&run.exitCode===0);
    if(!test||!testReport.sourceHash||testReport.sourceHash!==current('review')?.sourceHash)throw Error('没有与评审版本一致的真实测试通过记录。');
    report.test={script:test.script,exitCode:test.exitCode,runId:test.id,sourceHash:testReport.sourceHash};
    report.skills=runs.filter(run=>run.loadedSkills?.length).map(run=>({
     node:task.attempts.find(item=>item.runId===run.id)?.nodeId,loaded:run.loadedSkills,usage:run.skillUsage||[],
    }));
    const project=projects.get(task.projectId);const {execFileSync}=require('node:child_process');execFileSync(process.execPath,['-e',"const a=require('./sum.cjs');const s=require('node:assert/strict');s.equal(a(2,3),5);s.equal(a(-2,-3),-5);s.equal(a(0.5,1.5),2);"],{cwd:path.join(project.root,'source'),env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'pipe',timeout:15000});
    report.independentAssertions=3;
    await runtime.review({id,expectedReviewId:task.reviewId,decision:'approve',note:'自动化隔离样例验收：实际测试退出码及独立加法断言通过；仍需用户查看最终产物。'});
   }else if(task.status!=='running'){if(task.status!=='completed')throw Error(task.error||'流程未完成：'+task.status);report.status='pipeline-passed-content-review-required';report.workspace=task.workspace.root;report.artifacts=task.artifacts.map(item=>({path:item.path,nodeId:item.nodeId}));report.runs=task.workspace.runs.map(run=>({status:run.status,kind:run.kind,exitCode:run.exitCode,review:run.review}));break;}
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
 }catch(error){report.status='failed';let message=error.message||String(error);if(config?.api_key)message=message.split(config.api_key).join('[凭据已隐藏]');report.error=message;}
 finally{clearTimeout(timer);report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(root,'验收结果.json'),JSON.stringify(report,null,2),'utf8');console.log(JSON.stringify(report,null,2));app.exit(report.status==='pipeline-passed-content-review-required'?0:1);}
 });
}
