module.exports=async({evaluate,uiWait,send,delay,assert,fs,path,shots,modelPort,root})=>{
 const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
 const text=(selector,value)=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor('+(selector.includes('textarea')?'HTMLTextAreaElement':'HTMLInputElement')+'.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));})()');
 const button=label=>evaluate('[...document.querySelectorAll(".factory-page button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click()');
 async function assertExecutionWidth(){
  const executionLayout=await evaluate(`(() => {
    const body = document.querySelector('.factory-workflow-live .factory-execution-activity .factory-execution-body');
    const list = body.querySelector('ol');
    const row = document.createElement('li');
    row.innerHTML = '<details class="factory-tool-receipt" open><summary><span class="factory-tool-label">正在运行命令</span><span class="factory-tool-target"></span></summary><div class="factory-tool-receipt-body"><pre class="factory-tool-invocation"></pre></div></details>';
    const command = 'source/' + 'a'.repeat(15000);
    for (const selector of ['.factory-tool-target', 'pre']) row.querySelector(selector).textContent = command;
    list.append(row);
    body.scrollLeft = body.scrollWidth;
    const bounds = [body,list,row,...row.querySelectorAll('details,summary,.factory-tool-target,pre')].map(el=>({tag:el.className||el.tagName,width:el.clientWidth,scroll:el.scrollWidth,left:el.scrollLeft}));
    row.remove();
    return bounds;
  })()`);
  assert(executionLayout[0].width>0&&executionLayout[0].scroll<=executionLayout[0].width+1&&executionLayout[0].left===0, '超长命令和展开的输出不会产生横向空白 '+JSON.stringify(executionLayout));
 }
 if(process.env.FACTORY_VERIFY_LIVE_DIFF_ONLY){
  await uiWait('document.querySelector(".factory-start-request textarea")');
  await text('.factory-start-request textarea','整理一个开发任务');
  await click('.factory-start-request button.factory-primary');
  await uiWait('document.querySelector(".factory-workflow-proposal")');
  await button('确认执行方案');
  await uiWait('document.querySelector("#factory-conversation-task")');
  await button('确认并启动流程');
  await uiWait('document.querySelector(".factory-workflow-live .factory-execution-activity")');
  const taskId=await evaluate('(async()=>(await window.yibiao.factory.requirementList())[0].id)()');
  await evaluate('window.yibiao.factory.requirementStop({id:'+JSON.stringify(taskId)+'})');
  await uiWait(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).status==='stopped')()`);
  await delay(1800);
  const taskFile=path.join(root,'workspace','factory-requirements',taskId+'.json');
  const task=JSON.parse(fs.readFileSync(taskFile,'utf8'));
  const implement=task.workflow.nodes.find(node=>node.id==='implement');
  const batches=require('../electron/services/factoryDevelopmentBatches.cjs');
  task.workflow.nodes=[implement];task.workflow.edges=[];task.attempts=[];task.cursor=0;
  task.developmentPlan=batches.parsePlan(JSON.stringify({modules:[{
   name:'文件差异', scope:'保存文件', acceptance:'检查代码差异',
   ...(process.env.FACTORY_VERIFY_FILE_SURFACES ? {previewRoute:'/scores'} : {}),
  }]}));
  batches.selectBatch(task.developmentPlan,{mode:'step'});
  fs.writeFileSync(taskFile,JSON.stringify(task),'utf8');
  await evaluate('window.yibiao.factory.requirementStart({id:'+JSON.stringify(taskId)+'})');
  if(process.env.FACTORY_VERIFY_BACKGROUND_NAVIGATION){
   const navigate=async label=>{
     const target=`[...document.querySelectorAll('.modern-compact-navigation button,.modern-navigation:not(.is-hidden) nav button')].find(button=>button.getClientRects().length&&button.textContent.trim().startsWith(${JSON.stringify(label)}))`;
     await uiWait(`(() => {if(${target})return true;document.querySelector('.modern-navigation-toggle[aria-expanded=false]')?.click();return false;})()`);
     await evaluate(`(${target}).click()`);
     await uiWait(`document.querySelector('.factory-page > .factory-header h1')?.textContent===${JSON.stringify(label)}`);
   };
   const status=()=>evaluate(`(async()=>(await window.yibiao.factory.requirementList()).find(task=>task.id===${JSON.stringify(taskId)}).status)()`);
   await uiWait(`(async()=>(await window.yibiao.factory.requirementList()).find(task=>task.id===${JSON.stringify(taskId)}).status==='running')()`);
   await navigate('资源与配置');
   await uiWait('document.querySelector(".factory-role-readonly h3")');
   await navigate('流程模板');
   await uiWait('document.querySelector(".factory-req-template")');
   assert.equal(await status(),'running','浏览其他功能时流程继续在后台执行');
   await navigate('开发对话');
   const conversation=`[...document.querySelectorAll('.factory-chat-sidebar button')].find(button=>button.textContent.trim().startsWith('整理一个开发任务'))`;
   await uiWait(conversation);
   await evaluate(`(${conversation}).click()`);
   await uiWait('document.querySelector(".factory-workflow-live")');
   await uiWait(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).developmentPlan.status==='review')()`);
   console.log('后台切页通过：运行中可查看角色库、流程模板并返回开发对话，原任务继续完成并进入待确认。');
   return;
  }
  await uiWait(`document.querySelectorAll('.factory-workflow-live .factory-file-change').length >= 5`);
  await assertExecutionWidth();
  const rows=await evaluate(`[...document.querySelectorAll('.factory-workflow-live .factory-file-change')].map(row=>({text:row.querySelector('summary').textContent,open:row.open,dot:!!row.querySelector('.factory-file-change-new')}))`);
  assert(rows.some(row=>row.text.includes('已新建live-diff.js+1 −0')&&row.dot&&!row.open));
  assert(rows.some(row=>row.text.includes('已编辑live-diff.js+1 −1')&&!row.dot&&!row.open));
  assert(rows.some(row=>row.text.includes('已删除live-deleted.js+0 −1')&&!row.dot&&!row.open));
  const edited=`[...document.querySelectorAll('.factory-workflow-live .factory-file-change > summary')].find(row=>row.textContent.includes('已编辑live-diff.js'))`;
  await evaluate(`(${edited}).scrollIntoView({block:'center'})`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
  await uiWait(`getComputedStyle((${edited}).querySelector('.factory-file-change-arrow')).opacity==='0'`);
  const cursor=await evaluate(`(()=>{const box=(${edited}).getBoundingClientRect();return {x:box.x+15,y:box.y+box.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...cursor});
  await uiWait(`getComputedStyle((${edited}).querySelector('.factory-file-change-arrow')).opacity==='1'`);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await evaluate(`(${edited}).click()`);
  await uiWait(`document.querySelector('.factory-file-change[open] .factory-file-change-row[data-change=added] .hljs-keyword')`);
  assert(await evaluate(`document.querySelector('.factory-file-change[open] .factory-file-change-row[data-change=removed]').textContent.includes('const value = 1;')`));
  assert(await evaluate(`(()=>{const list=document.querySelector('.factory-file-change[open]').closest('.factory-execution-body');return list.scrollWidth<=list.clientWidth+1;})()`));
  const styles=()=>evaluate(`(()=>{
    const change=(${edited}).parentElement;
    const diff=getComputedStyle(change.querySelector('.factory-file-change-diff'));
    return [diff.animationName,diff.animationDuration,getComputedStyle(change.querySelector('.factory-file-change-arrow')).transitionProperty];
  })()`);
  const theme=await evaluate('document.documentElement.getAttribute("data-ui-theme")');
  for(const appearance of ['classic','aurora','dark']){
   await evaluate(`document.documentElement.setAttribute('data-ui-theme',${JSON.stringify(appearance)})`);
   assert.deepEqual(await styles(),['factory-surface-appear','0.14s','opacity, transform']);
  }
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const [reducedAnimation,,reducedTransition]=await styles();
  assert.equal(reducedAnimation,'none');
  assert.equal(reducedTransition,'all');
  await evaluate(`(${edited}).click()`);
  await uiWait(`!(${edited}).parentElement.querySelector('.factory-file-change-diff')`);
  await send('Emulation.setEmulatedMedia',{features:[]});
  await evaluate(`(()=>{const theme=${JSON.stringify(theme)};if(theme===null)document.documentElement.removeAttribute('data-ui-theme');else document.documentElement.setAttribute('data-ui-theme',theme);(${edited}).click();})()`);
  await uiWait(`(${edited}).parentElement.querySelector('.factory-file-change-diff')`);
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'运行中文件改动.png'),Buffer.from(shot.data,'base64'));
  console.log('实时文件差异通过：增删改、按需展开、悬停箭头、语法高亮、外层宽度、三主题动效与减少动态效果。');
  await uiWait(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).developmentPlan.status==='review')()`);
  if (process.env.FACTORY_VERIFY_FILE_SURFACES) {
   await evaluate('document.querySelector(".factory-chat-view-task[aria-expanded=false]")?.click()');
   await uiWait('document.querySelector(".factory-requirement-embedded .factory-development-summary[data-development-plan=review]")');
   assert(await evaluate(`(() => {
    const panel = document.querySelector('.factory-requirement-embedded');
    const card = panel.querySelector('.factory-development-summary');
    const title = card.querySelector('.factory-development-summary-title');
    return panel.querySelector('.factory-req-timeline details').open
      && !panel.querySelector('select[aria-label="重试起点"]')
      && title.scrollWidth <= title.clientWidth + 1
      && card.querySelector('button').getBoundingClientRect().top >= title.getBoundingClientRect().bottom;
   })()`), '待确认时默认展开流程，模块名称和操作分行排列，重试收进更多操作');
   const panelShot = await send('Page.captureScreenshot', { format:'png' });
   fs.writeFileSync(path.join(shots, '任务侧栏-模块待确认.png'), Buffer.from(panelShot.data,'base64'));
   await uiWait('[...document.querySelectorAll(".factory-page button")].some(button => button.textContent.trim() === "预览并确认")');
   await click('.factory-requirement-embedded .factory-development-summary button');
   await uiWait('document.querySelector(".factory-development-review-dialog")');
   assert(await evaluate('document.querySelector(".factory-development-review-pages button[aria-label=预览文件差异]")?.textContent.includes("预览页面")'));
   assert(await evaluate('document.querySelector(".factory-development-review-feedback textarea")?.getClientRects().length > 0'));
   const reviewShot = await send('Page.captureScreenshot', { format:'png' });
   fs.writeFileSync(path.join(shots, '页面预览与界面修改意见.png'), Buffer.from(reviewShot.data,'base64'));
   await evaluate('[...document.querySelectorAll(".factory-development-review-sections summary")].find(summary => summary.textContent.startsWith("验证依据")).click()');
   await uiWait('document.querySelector(".factory-development-review-dialog .factory-evidence-tabs")');
   await button('应用预览');
   await uiWait('document.querySelector(".factory-development-review-dialog .factory-application-preview")');
   assert(await evaluate('!document.querySelector(".factory-development-review-dialog iframe") && document.querySelector(".factory-development-review-dialog .factory-application-preview").textContent.includes("连接本地应用")'));

   await button('代码改动');
   await uiWait('document.querySelector(".factory-development-review-dialog .factory-batch-changes li code")');
   for (const theme of ['classic', 'aurora', 'dark']) {
    await evaluate(`document.documentElement.dataset.uiTheme = ${JSON.stringify(theme)}`);
    assert(await evaluate(`[...document.querySelectorAll('.factory-development-review-dialog .factory-batch-changes li code')]
      .every(code => getComputedStyle(code).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        getComputedStyle(code).color === getComputedStyle(code.parentElement).color)`), '三主题批次文件路径跟随列表背景与文字颜色');
   }
   const surfaceShot = await send('Page.captureScreenshot', { format:'png' });
   fs.writeFileSync(path.join(shots, '批次文件列表-深色.png'), Buffer.from(surfaceShot.data,'base64'));
   console.log('批次文件列表桌面通过：三主题下路径无独立底色，增删状态与实际差异保留。');
   await text('textarea[aria-label=开发批次修改意见]','收紧成绩页的筛选栏');
   assert(await evaluate('[...document.querySelectorAll(".factory-development-review-dialog .app-dialog-actions button")].find(button=>button.textContent.includes("确认本批")).disabled'));
   await button('按意见开始修改');
   await uiWait(`(async () => {
    const batches = (await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).developmentPlan.batches;
    return batches.at(-1).revisionOf === batches.at(-2).id && batches.at(-1).note === '收紧成绩页的筛选栏';
   })()`);
   console.log('复核桌面通过：可见的模块预览、修改意见直接进入本批返工。');
   return;
  }
  const legacy=JSON.parse(fs.readFileSync(taskFile,'utf8'));
  legacy.status='failed';legacy.error='节点没有更新本轮产物：implementation.md';legacy.artifacts.pop();
  const legacyPlan=legacy.developmentPlan,legacyBatch=legacyPlan.batches.at(-1);
  legacyPlan.status='running';legacyBatch.status='running';legacyPlan.modules[0].status='running';
  const runId=legacyBatch.runId;delete legacyBatch.runId;delete legacyBatch.report;
  fs.writeFileSync(taskFile,JSON.stringify(legacy),'utf8');
  const projectFile=path.join(root,'workspace','factory-projects',legacy.projectId+'.json');
  const project=JSON.parse(fs.readFileSync(projectFile,'utf8'));
  delete project.runs.find(run=>run.id===runId).writtenFiles;
  fs.writeFileSync(projectFile,JSON.stringify(project),'utf8');
  await uiWait(`document.querySelector('.factory-workflow-run-receipt[data-tone=attention] summary')?.textContent.includes('阶段校验未通过')`);
  await button('核对本批产物');
  await uiWait(`document.querySelector('.factory-workflow-run-receipt[data-batch-state=review] summary')?.textContent.includes('完成待确认')`);
  assert.equal(await evaluate(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).attempts.at(-1).runId)()`),runId);
  console.log('本批校验通过：旧记录明确显示校验失败，既有代码和报告可进入人工复核。');
  const projectAfterRecovery=JSON.parse(fs.readFileSync(projectFile,'utf8'));
  projectAfterRecovery.runs.push({id:require('node:crypto').randomUUID(),parentRunId:runId,kind:'script',script:'test',status:'failed',startedAt:new Date().toISOString(),command:'jest',output:'TypeScript 解析失败',exitCode:1});
  fs.writeFileSync(projectFile,JSON.stringify(projectAfterRecovery),'utf8');
  await uiWait(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).developmentCheckFailures.includes('test'))()`);
  await button('预览并确认');
  await uiWait('document.querySelector(".factory-development-review-overview [role=alert]")?.textContent.includes("npm run test")');
  await button('退回本批待修复');
  await uiWait('document.querySelector(".factory-workflow-docked [data-development-open]")?.textContent.includes("继续修复")');
  await button('继续修复');
  await uiWait('document.querySelector(".factory-development-repair [role=status]")?.textContent.includes("npm run test")');
  assert(await evaluate('document.querySelector(".factory-development-repair strong").textContent.includes("文件差异")'));
  await text('textarea[aria-label=本批修复要求]','修复单测配置');
  const repairShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'继续修复本批.png'),Buffer.from(repairShot.data,'base64'));
  await button('开始修复本批');
  const repair=await evaluate(`(async()=>(await window.yibiao.factory.requirementGet(${JSON.stringify(taskId)})).developmentPlan.batches.at(-1))()`);
  assert.deepEqual(repair.moduleIds,legacyBatch.moduleIds);
  assert.deepEqual(repair.checksToRetry,['test']);
  assert.equal(repair.note,'修复单测配置');
  console.log('批次退回复核通过：对话明确显示本批待修复，自动沿用原有模块和未通过的检查。');
  return;
 }
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="资源与配置").click()');await uiWait('document.querySelector(".factory-resource-nav")');await evaluate('[...document.querySelectorAll(".factory-resource-nav button")].find(b=>b.textContent.includes("模型与开发执行器")).click()');await uiWait('document.querySelector(".factory-resource-surface .factory-execution-body")');await button('添加文本模型');await uiWait('document.querySelector("input[aria-label=模型配置名称]")');
 for(const [label,value]of [['模型配置名称','Responses专用站点'],['编程模型服务地址','http://127.0.0.1:'+modelPort+'/v1'],['编程模型密钥','test-only']])await text('input[aria-label='+label+']',value);
 await text('input[aria-label=编程模型密钥]','invalid-test-key');await button('获取模型');await uiWait('document.querySelector("input[aria-label=编程模型名称]")!==null');assert(await evaluate('document.querySelector(".factory-model-discovery-heading").textContent.includes("API Key 无效")'),'获取失败时明确说明原因并保留手动填写');await text('input[aria-label=编程模型密钥]','test-only');
 await button('获取模型');await uiWait('document.querySelectorAll(".factory-model-options button").length===2');
 await text('input[aria-label=搜索可用模型]','responses');assert.equal(await evaluate('document.querySelectorAll(".factory-model-options button").length'),1);
 await click('.factory-model-options button');assert(await evaluate('document.querySelector(".factory-model-options button").getAttribute("aria-pressed")==="true"'));
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-coding-model-fields");return e.scrollWidth<=e.clientWidth+1;})()'),'模型配置横向不溢出');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'模型发现-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');
 assert(await evaluate('document.querySelector("select[aria-label=编程模型接口类型]").value==="auto"'));await button('保存模型配置');await uiWait('!document.querySelector(".factory-coding-model-actions .factory-primary").disabled===false');await button('返回配置列表');await uiWait('document.querySelector(".factory-execution-list article")');await button('检测模型');await uiWait('[...document.querySelectorAll(".factory-execution-list article small")].some(e=>e.textContent.includes("检测通过"))');
 const id=await evaluate('(async()=>(await window.yibiao.factory.executionResources()).find(v=>v.kind==="model").id)()');
 const discovery=await evaluate('(async()=>{const scope='+JSON.stringify(id)+';return window.yibiao.factory.codingModelList({scope,provider:"custom",baseUrl:"http://127.0.0.1:'+modelPort+'/v1"});})()');assert.equal(discovery.models.length,2);assert(discovery.success,'获取模型复用主进程保存的密钥');
 const denied=await evaluate('(async()=>{try{await window.yibiao.factory.codingModelList({scope:'+JSON.stringify(id)+',provider:"custom",baseUrl:"http://127.0.0.1:1/v1"});return false;}catch{return true;}})()');assert(denied,'修改地址后不会向新服务发送原密钥');
await evaluate('(async()=>{const d=await window.yibiao.factory.executionDefaults();await window.yibiao.factory.executionDefaultsSave({...d,textResourceId:'+JSON.stringify(id)+',developmentResourceId:'+JSON.stringify(id)+'});})()');
 await click('[aria-label="删除配置：Responses专用站点"]');await uiWait('document.querySelector(".app-action-dialog-card")');await click('.app-action-dialog-actions .primary-action,.app-action-dialog-actions .danger-action');await uiWait('!document.querySelector(".factory-execution-list article")');assert.equal((await evaluate('window.yibiao.factory.executionDefaults()')).textResourceId,'global');assert.equal((await evaluate('window.yibiao.factory.executionDefaults()')).developmentResourceId,'');
 await button('添加开发CLI');await text('input[aria-label=开发CLI配置名称]','可删除的CLI');await button('保存开发CLI');await uiWait('document.querySelectorAll(".factory-execution-list article").length===1');await click('[aria-label="删除配置：可删除的CLI"]');await uiWait('document.querySelector(".app-action-dialog-card")');await click('.app-action-dialog-actions .danger-action');await uiWait('!document.querySelector(".factory-execution-list article")');
await evaluate('(async()=>{await window.yibiao.factory.roleSkillSave({name:"software-lifecycle-docs",description:"从本地Skill目录导入",content:"# 软件工程文档"});})()');await evaluate('[...document.querySelectorAll(".factory-resource-nav button")].find(b=>b.textContent.includes("技能与 MCP")).click()');await uiWait('document.querySelectorAll(".factory-skill-card").length===3');
 await evaluate('[...document.querySelectorAll(".app-toast-close")].forEach(b=>b.click())');await delay(200);
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-skill-library");return e.scrollWidth<=e.clientWidth+1;})()'));assert(await evaluate('(()=>{const e=[...document.querySelectorAll(".factory-skill-icon")];return Math.abs(e[0].getBoundingClientRect().left-e[2].getBoundingClientRect().left)<2;})()'),'个人技能和内置技能图标左边缘一致');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'三张技能卡片-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');await evaluate('document.querySelector(".factory-resource-nav button").click()');await evaluate('document.querySelector(".modern-breadcrumb button").click()');await uiWait('document.querySelector(".module-factory-tasks")');await click('.module-factory-tasks');await uiWait('document.querySelector(".modern-navigation:not(.is-hidden) button")');await evaluate('[...document.querySelectorAll(".modern-navigation button")].find(b=>b.textContent.includes("开发对话")).click()');await evaluate('document.querySelector(".modern-navigation-toggle[aria-expanded=true]")?.click()');await uiWait('document.querySelector(".factory-start-request textarea")');await text('.factory-start-request textarea','整理学生管理系统执行方案');await click('.factory-start-request button.factory-primary');await uiWait('document.querySelector(".factory-workflow-description")');assert(await evaluate('document.querySelectorAll(".factory-workflow-description p").length>=8'),'旧格式流程建议按四个主题分段');await evaluate('document.querySelector(".factory-workflow-proposal").scrollIntoView({block:"start"})');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'流程建议分段.png'),Buffer.from(shot.data,'base64'));
 await button('确认执行方案');await uiWait('document.querySelector("#factory-conversation-task")');await button('确认并启动流程');await uiWait('document.querySelector(".factory-workflow-live .factory-execution-activity")');await uiWait('document.querySelector(".factory-workflow-meter-button")');await click('.factory-workflow-meter-button');await uiWait('document.querySelector("[aria-label=任务步骤]")');assert(await evaluate('Number(document.querySelector(".factory-workflow-progress-ring").getAttribute("aria-valuenow"))>=0'));await uiWait('document.querySelector(".factory-sidebar-status[data-state=running]")!==null');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="收起流程")?.click()');await uiWait('document.querySelector(".factory-chat-sidebar").getBoundingClientRect().width>100');
 await assertExecutionWidth();
 if(!process.env.FACTORY_VERIFY_TASK_FOCUS){
 await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages");window.__scrollProbe=document.createElement("div");window.__scrollProbe.style.height="1600px";box.append(window.__scrollProbe);})()');await delay(150);
 assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-messages");return e.scrollHeight-e.scrollTop-e.clientHeight<3;})()'),'独立子组件追加内容后自动跟随到底部');
 await evaluate('window.__scrollProbe.style.height="2400px"');await delay(150);assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-messages");return e.scrollHeight-e.scrollTop-e.clientHeight<3;})()'),'内容延迟增高也继续跟随');
 await evaluate('(()=>{const e=document.querySelector(".factory-chat-messages");e.dispatchEvent(new WheelEvent("wheel",{deltaY:-500,bubbles:true}));e.scrollTop-=500;window.__historyTop=e.scrollTop;})()');await delay(80);await evaluate('window.__scrollProbe.style.height="2800px"');await delay(150);
 assert(await evaluate('Math.abs(document.querySelector(".factory-chat-messages").scrollTop-window.__historyTop)<3'),'主动上滚后新内容不抢回底部');await button('回到最新消息');await evaluate('window.__scrollProbe.style.height="3000px"');await delay(150);assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-messages");return e.scrollHeight-e.scrollTop-e.clientHeight<3;})()'),'回到最新后恢复自动跟随');
 await evaluate('window.__scrollProbe.remove()');await delay(100);
 }
 assert(await evaluate('(()=>{const e=document.querySelector(".factory-sidebar-status[data-state=running]");return e.getBoundingClientRect().width>100&&e.getBoundingClientRect().height<=19&&e.querySelector("span").scrollWidth<=e.querySelector("span").clientWidth;})()'),'执行中状态保持单行');
 const runningShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'侧栏单行与自动跟随.png'),Buffer.from(runningShot.data,'base64'));
 await click('.factory-workflow-live > header button');await uiWait('document.querySelector(".factory-requirement-embedded")');
assert(await evaluate('document.querySelectorAll("[aria-label=任务步骤] li").length>2'));await evaluate('document.querySelector(".factory-chat-heading").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))');await uiWait('!document.querySelector("[aria-label=任务步骤]")');await evaluate('document.querySelector(".factory-workflow-meter-button").dispatchEvent(new MouseEvent("mouseover",{bubbles:true}))');await uiWait('document.querySelector(".factory-workflow-meter [role=tooltip]")');await uiWait('document.querySelector(".factory-requirement-embedded .factory-req-tabs")');assert(await evaluate('document.querySelector(".factory-requirement-embedded .factory-req-tabs").textContent.startsWith("需求信息执行记录")'));assert(!await evaluate('document.querySelector(".factory-requirement-embedded .factory-flow-status")'));const liveShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话内流程进度.png'),Buffer.from(liveShot.data,'base64'));
 await button('收起流程');
 const recoveryId=await evaluate('(async()=>(await window.yibiao.factory.requirementList())[0].id)()');
 await evaluate('window.yibiao.factory.requirementStop({id:'+JSON.stringify(recoveryId)+'})');
 await uiWait('document.querySelector("[aria-label=待你处理的流程] select")');
 assert(await evaluate('document.querySelector("[aria-label=待你处理的流程]").textContent.includes("重试当前阶段")'),'中断任务在对话中提供恢复操作');
 const retrySelector='select[aria-label=对话任务重试起点]';
 const retryCurrent=()=>evaluate('[...document.querySelectorAll("[aria-label=待你处理的流程] button")].find(b=>b.textContent==="重试当前阶段").click()');
 assert.equal(await evaluate('document.querySelector("'+retrySelector+'").value'),'','默认从当前阶段继续');
 const recoveryStatus='(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(recoveryId)+')).status)()';
 assert.equal(await evaluate(recoveryStatus),'stopped','已停止的任务等待手动重试');
 await retryCurrent();
 await uiWait('["running","waiting"].includes(await '+recoveryStatus+')');
 assert(!await evaluate('document.querySelector(".app-action-dialog-card")'),'重试当前阶段直接启动，不再重复确认');

 await uiWait('[...document.querySelectorAll(".factory-workflow-docked button")].some(b=>b.textContent==="在对话中复核")');
 await uiWait('document.querySelector(".factory-workflow-run-receipt[data-tone=success]")');
 assert(await evaluate('document.querySelector(".factory-workflow-run-receipt[data-tone=success] time").textContent.includes("秒")'),'完成阶段显示实际用时');
 assert(!await evaluate('document.querySelector(".factory-workflow-run-receipt[data-tone=success] > details").open'),'完成阶段执行详情默认折叠');
 await click('.factory-workflow-run-receipt[data-tone=success] > details > summary');
 assert(await evaluate('document.querySelector(".factory-workflow-run-receipt[data-tone=success] > details").open'),'点击阶段用时可展开过程');
 await click('.factory-workflow-run-receipt[data-tone=success] > details > summary');
 assert(await evaluate(`Boolean(document.querySelector('.factory-workflow-run-receipt[data-tone=success] [aria-label="执行摘要操作"]'))`),'阶段结束后显示执行摘要的复制引用');
 assert(await evaluate(`(()=>{
   const workflow=document.querySelector('.factory-workflow-live');
   const actions=workflow?.closest('article')?.querySelector(':scope > [aria-label="消息操作"]');
   return actions&&Boolean(actions.compareDocumentPosition(workflow)&Node.DOCUMENT_POSITION_FOLLOWING);
 })()`),'消息操作紧随回复，位于流程记录前方');
 await evaluate('[...document.querySelectorAll(".factory-workflow-run-receipt[data-tone=success] .factory-message-actions button")].find(b=>b.textContent==="引用").click()');
 assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").value.includes("本节点产物已保存")'),'引用阶段实际结果');
 await text('textarea[aria-label=开发消息]','');
 assert(!await evaluate('document.querySelector(".factory-workflow-live .factory-workflow-meter")'),'步骤栏已移出滚动消息');
 assert(await evaluate('(()=>{const dock=document.querySelector(".factory-chat-task-dock").getBoundingClientRect(),composer=document.querySelector(".factory-chat-composer").getBoundingClientRect();return dock.bottom<=composer.top&&composer.top-dock.bottom<30;})()'),'任务栏位于输入框上沿');
 await button('在对话中复核');await uiWait('document.querySelector("textarea[aria-label=对话流程复核意见]")');
 assert(await evaluate('[...document.querySelectorAll(".factory-req-dialog button")].find(b=>b.textContent==="退回修改").disabled'),'退回必须填写意见');
 const taskId=await evaluate('(async()=>(await window.yibiao.factory.requirementList())[0].id)()');
 const before=await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+')).reviewId)()');
 await text('textarea[aria-label=对话流程复核意见]','请补充验收边界');await button('退回修改');
 await uiWait('!document.querySelector("textarea[aria-label=对话流程复核意见]")');
 await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');return t.status==="waiting"&&t.reviewId!=='+JSON.stringify(before)+';})()');
 await uiWait('[...document.querySelectorAll(".factory-workflow-docked button")].some(b=>b.textContent==="在对话中复核")');await button('在对话中复核');await uiWait('document.querySelector(".factory-rework-summary")');assert(await evaluate('document.querySelector(".factory-rework-summary").textContent.includes("请补充验收边界")'));
 await button('复核通过并继续');await uiWait('!document.querySelector("textarea[aria-label=对话流程复核意见]")');
 if(process.env.FACTORY_VERIFY_RECOVERY){
 await uiWait('document.querySelector("[aria-label=执行问题处理建议]")');
 if(process.env.FACTORY_VERIFY_CONNECTION){assert(await evaluate('document.querySelector(".factory-recovery-decision").textContent.includes("补充业务要求无法修复连接")'),'网络故障解释可读');assert(await evaluate('!document.querySelector(".factory-recovery-decision .factory-primary").disabled'),'无有效模型建议也能直接重试');}else assert(await evaluate('document.querySelector(".factory-recovery-decision").textContent.includes("仅修改当前阶段文档")'),'对话中展示模型方案及影响');
 const decision=await evaluate('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');return {status:t.status,run:t.workspace.runs.at(-1)};})()');assert.equal(decision.status,'paused');assert.equal(decision.run.status,'waiting');assert.equal(decision.run.question.recovery.modelGenerated,!process.env.FACTORY_VERIFY_CONNECTION);assert(await evaluate('(async()=>{try{await window.yibiao.factory.requirementStart({id:'+JSON.stringify(taskId)+'});return false;}catch{return true;}})()'),'待判定时不能绕过建议直接重试');
 await delay(1500);assert.equal((await evaluate('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+')).workspace.runs.at(-1).question.id)()')),decision.run.question.id,'等待用户时不自动重试');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await evaluate('document.querySelector(".factory-recovery-decision").scrollIntoView({block:"end"})');await delay(80);assert(await evaluate('(()=>{const e=document.querySelector(".factory-recovery-decision");return e.scrollWidth<=e.clientWidth+1;})()'));const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'执行问题待判定-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');await button('暂停，保留进度');await uiWait('(async()=>(await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+')).status==="stopped")()');
 if(process.env.FACTORY_VERIFY_CONNECTION){await button('重试连接并继续');}else{await click('.factory-recovery-delegate input'); await text('textarea[aria-label=执行问题处理补充要求]','保留现有文档，先核对接口边界');await button('按补充要求继续');}
 }else{
 await uiWait('document.querySelector("[aria-label=流程待补充信息]")');
 assert(await evaluate('document.querySelector("[aria-label=流程待补充信息]").textContent.includes("请选择后端技术栈")'),'流程问题正文在对话中展示');assert(await evaluate('document.querySelector("[aria-label=流程待补充信息]").textContent.includes("推荐理由")'),'技术选择包含推荐方案及理由');
 await text('input[aria-label="回答流程问题：请选择后端技术栈"]','node');await button('提交答复并继续');
 }
 await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');return t.status==="waiting"&&t.nodes[t.cursor].id==="design_check";})()');
 await uiWait('document.querySelector(".factory-workflow-dock-stage").textContent.includes("复核软件设计")');
 await button('在对话中复核');await uiWait('document.querySelector("textarea[aria-label=对话流程复核意见]")');
 await evaluate('[...document.querySelectorAll(".app-toast-close")].forEach(b=>b.click())');await delay(350);
 const reviewShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'对话中完成复核.png'),Buffer.from(reviewShot.data,'base64'));
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(150);assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-review-dialog"),r=e.getBoundingClientRect(),a=e.querySelector(".app-dialog-actions").getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1&&r.left>=0&&r.right<=innerWidth&&a.bottom<=innerHeight;})()'),'复核阅读器与操作区在窗口内');const layoutShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'复核双栏-'+theme+'-'+width+'.png'),Buffer.from(layoutShot.data,'base64'));}
 await button('代码改动');await uiWait('document.querySelector(".factory-evidence-empty")');assert(!await evaluate('[...document.querySelectorAll(".factory-review-evidence pre")].some(e=>e.textContent.startsWith("暂无"))'),'空状态不使用代码块');
 await button('返回对话');await delay(250);
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(100);assert(await evaluate('(()=>{const e=document.querySelector(".factory-chat-main");return e.scrollWidth<=e.clientWidth+1;})()'),'对话任务栏宽窄布局无横向溢出');await click('.factory-workflow-meter-button');await uiWait('document.querySelector("[aria-label=任务步骤]")');assert(await evaluate('(()=>{const r=document.querySelector("[aria-label=任务步骤]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})()'),'任务步骤浮层在窗口内');await click('.factory-workflow-meter-button');const dockShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'输入框上方任务栏-'+theme+'-'+width+'.png'),Buffer.from(dockShot.data,'base64'));}
 await uiWait('document.querySelector(".factory-workflow-line-stats")');assert.equal(await evaluate('Number(document.querySelector(".factory-workflow-progress-ring").getAttribute("aria-valuenow"))'),25,'完成3/12步显示25%');assert(await evaluate('document.querySelector(".factory-workflow-line-stats i").textContent!=="+0"'),'自动保存后的累计新增行仍可见');
 await click('.factory-workflow-live > header button');await uiWait('document.querySelector(".factory-embedded-controls")');await button('完整任务视图');
 await uiWait('document.querySelector(".factory-requirement-page:not(.factory-requirement-embedded) .factory-task-overview")');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(120);assert(await evaluate('(()=>{const e=document.querySelector(".factory-req-detail"),p=document.querySelector(".factory-requirement-page"),flow=e.querySelector(".factory-req-run-layout");return e.scrollWidth<=e.clientWidth+1&&flow.getBoundingClientRect().height>p.getBoundingClientRect().height*.55;})()'),'执行流程占据任务页主要空间');assert(await evaluate('!document.querySelector(".factory-task-meta").open'),'任务信息默认收起');assert(await evaluate('(()=>{const e=document.querySelector("summary[aria-label=更多任务操作]");return e.getBoundingClientRect().width>=70&&e.getBoundingClientRect().height<40;})()'),'更多操作保持单行');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'任务页执行主体-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');
 if(process.env.FACTORY_VERIFY_BATCHES){
 await evaluate('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');await window.yibiao.factory.requirementReview({id:t.id,decision:"approve",expectedReviewId:t.reviewId});})()');
 await uiWait('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');return t.status==="waiting"&&t.nodes[t.cursor].id==="development_check";})()');
 await evaluate('(async()=>{const t=await window.yibiao.factory.requirementGet('+JSON.stringify(taskId)+');await window.yibiao.factory.requirementReview({id:t.id,decision:"approve",expectedReviewId:t.reviewId});})()');
 await uiWait('document.querySelector("[data-development-plan=ready]")');
 await button('选择模块');await uiWait('document.querySelector(".factory-development-dialog")');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(120);assert(await evaluate('(()=>{const e=document.querySelector(".factory-development-dialog"),a=e.querySelector(".app-dialog-actions").getBoundingClientRect(),list=e.querySelector(".factory-development-module-list");return e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight&&a.bottom<=innerHeight&&list.clientHeight>100;})()'),'模块弹窗宽窄布局无溢出，列表滚动且操作区可见');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'模块选择弹窗-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');
 await click('.factory-development-modes label:nth-of-type(2) input');await text('input[aria-label=搜索开发模块]','前端');await uiWait('document.querySelectorAll(".factory-development-module-list li").length===1');await click('input[aria-label="选择模块：前端预览"]');assert(await evaluate('document.querySelector(".factory-development-selection-count").textContent.includes("已选 2")'),'搜索选择自动包含未完成依赖');await button('清空');await button('全选未完成');assert(await evaluate('document.querySelector(".factory-development-selection-count").textContent.includes('+JSON.stringify(process.env.FACTORY_VERIFY_PLAN_COMPACT?'已选 12':'已选 2')+')'),'全选包含搜索外未完成模块');await button('清空');await text('input[aria-label=搜索开发模块]','');await click('.factory-development-modes input');
 await button('返回对话');assert(await evaluate('!document.querySelector(".factory-development-dialog")'),'关闭详情后对话仅保留简洁摘要');assert(await evaluate('document.querySelector(".factory-development-summary").getBoundingClientRect().height<80'),'摘要不挤占输出区');
 await button('选择模块');await button('开始下一模块：后端接口');await uiWait('!document.querySelector(".factory-development-dialog")');assert(await evaluate('document.querySelector(".factory-development-summary").getBoundingClientRect().height<80'),'开发执行中保持紧凑摘要');
 await uiWait('document.querySelector(".factory-development-summary[data-development-plan=running] button")');
 await button('查看计划');
 await uiWait('document.querySelector(".factory-development-module-list [data-state=running] small")');
 const statusAnimation = state => evaluate(`getComputedStyle(document.querySelector('.factory-development-module-list [data-state=${state}] small'), '::before').animationName`);
 assert.equal(await statusAnimation('running'), 'factory-chat-pulse', '开发中状态显示脉动提示');
 assert.equal(await statusAnimation('pending'), 'none', '未开始状态保持静止');
 await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
 assert.equal(await statusAnimation('running'), 'none', '减少动态效果时显示静态圆点');
 await send('Emulation.setEmulatedMedia', { features: [] });
 await click('.factory-development-dialog .app-dialog-close');
 const moduleTotal=process.env.FACTORY_VERIFY_PLAN_COMPACT?12:2;
 await uiWait('document.querySelector("[data-development-plan=review]")');
 assert(await evaluate('document.querySelector(".factory-development-summary > small").textContent.includes("1 / '+moduleTotal+' 已完成")'),'待确认模块计入完成进度');
 const taskFile=path.join(root,'workspace','factory-requirements',taskId+'.json');
 const savedTask=JSON.parse(fs.readFileSync(taskFile,'utf8'));
 const largeReviewText=Array.from({length:600},(_,i)=>'| 用例 '+(i+1)+' | 核对输入、预期与实际结果 | 已保存 |').join('\n');
 const {createHash}=require('node:crypto');
 for(const artifact of savedTask.artifacts){
   artifact.content+='\n\n## 大文档回归样本\n\n| 用例 | 验证 | 状态 |\n| --- | --- | --- |\n'+largeReviewText;
   artifact.hash=createHash('sha256').update(artifact.content,'utf8').digest('hex');
 }
 fs.writeFileSync(taskFile,JSON.stringify(savedTask),'utf8');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="开发对话").click()');
 await uiWait('document.querySelector(".factory-chat-select")');
 await click('.factory-chat-select');
 const dock='.factory-chat-task-dock [data-development-open]';
 const reviewEntry='.factory-chat-messages [data-entry=chat][data-development-plan=review] button';
 await uiWait('document.querySelector('+JSON.stringify(reviewEntry)+')');
 await uiWait('document.querySelector('+JSON.stringify(dock)+')?.getAttribute("aria-label").includes("模块 1/'+moduleTotal+' · 1 待确认")');
 await uiWait('document.querySelector(".factory-chat-list-row[data-selected=true] .factory-sidebar-status[data-state=review]")?.textContent.includes("开发成果待确认")');
 assert(await evaluate('document.querySelector(".factory-chat-task-links").textContent.includes("完成待确认")'),'待确认的批次在关联流程栏使用复核状态');

 assert(await evaluate('document.querySelector(".factory-workflow-run-receipt[data-batch-state=review] summary").textContent.includes("后端接口 · 完成待确认")'));
 await click(dock);
 await uiWait('document.querySelector(".factory-development-module-list [data-state=review] small")?.textContent==="完成待确认"');
 assert(await evaluate('!document.querySelector(".factory-development-review")'),'输入区上方的进度只打开模块列表');
 await button('返回对话');

 await click(reviewEntry);
 await uiWait('document.querySelector(".factory-development-review-overview")');
 assert(await evaluate('!document.querySelector(".factory-development-review :is(.factory-review-document,.factory-review-evidence)")'),'打开时仅渲染本批概览');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){
   await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
   await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});
   await delay(120);
   assert(await evaluate('(()=>{const e=document.querySelector(".factory-development-review-dialog"),r=e.getBoundingClientRect(),a=e.querySelector(".app-dialog-actions").getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1&&r.left>=0&&r.right<=innerWidth&&a.bottom<=innerHeight;})()'),'复核弹窗及确认按钮在窗口内');
   const shot=await send('Page.captureScreenshot',{format:'png'});
   fs.writeFileSync(path.join(shots,'模块预览确认-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
 }
 await send('Emulation.clearDeviceMetricsOverride');
 await click('.factory-development-report > summary');
 await uiWait('document.querySelector(".factory-development-report .factory-review-document")?.textContent.trim().length > 0');
 await click('.factory-development-review-sections > details:nth-of-type(2) > summary');
 await uiWait('document.querySelector(".factory-development-review .factory-review-evidence")');
 assert(await evaluate('!document.querySelector(".factory-review-evidence :is(.factory-review-document,iframe,pre)")'),'进入验证依据只显示文档目录与返工摘要');
 const tabLatency=await evaluate(`(async()=>{
   const review=document.querySelector('.factory-review-evidence');
   const history=[...review.querySelectorAll('nav button')].find(b=>b.textContent.startsWith('复核与返工'));
   const start=performance.now();
   history.click();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   return {duration:Math.round(performance.now()-start),active:history.getAttribute('aria-pressed'),rows:review.querySelectorAll('.factory-evidence-list > details').length};
 })()`);
 assert.equal(tabLatency.active,'true','大文档下复核与返工页签及时响应');
 assert(tabLatency.rows>0,'复核记录仍可查看');
 assert(tabLatency.duration<350,'切换复核历史出现长时间阻塞 '+JSON.stringify(tabLatency));
 await button('阶段文档');
 await click('.factory-review-evidence .factory-evidence-list > details > summary');
 await uiWait('document.querySelector(".factory-review-evidence .factory-review-document")?.textContent.includes("大文档回归样本")');
 assert.equal(await evaluate('document.querySelectorAll(".factory-review-evidence .factory-evidence-list .factory-review-document").length'),1,'只渲染主动展开的单份文档');
 await click('.factory-review-evidence .factory-evidence-list > details > summary');
 await uiWait('!document.querySelector(".factory-review-evidence .factory-review-document")');
 await button('代码改动');
 await uiWait('document.querySelector(".factory-batch-changes ul")?.textContent.includes("source/sum.cjs")');
 assert(await evaluate('!document.querySelector(".factory-development-review .factory-review-evidence").textContent.includes("当前未提交改动")'),'批次改动以执行版本为准');
 assert(await evaluate('![...document.querySelectorAll(".factory-development-review .factory-review-evidence button")].some(button => button.textContent === "查看源码与改动")'),'批次预览只在弹窗内查看改动');
 await uiWait('document.querySelector(".factory-batch-changes details > summary")');
 await click('.factory-batch-changes details > summary');
 await uiWait('document.querySelector(".factory-batch-changes pre")?.textContent.includes("+module.exports=")');

 const savedProjectFile = path.join(root, 'workspace', 'factory-projects', savedTask.projectId + '.json');
 const projectText = fs.readFileSync(savedProjectFile, 'utf8');
 const oldProject = JSON.parse(projectText);
 const batchRun = oldProject.runs.find(run => run.id === savedTask.developmentPlan.batches.at(-1).runId);
 delete batchRun.versionBefore;
 delete batchRun.versionAfter;
 try {
   await button('返回对话');
   fs.writeFileSync(savedProjectFile, JSON.stringify(oldProject), 'utf8');
   await click(reviewEntry);
   await click('.factory-development-review-sections > details:nth-of-type(2) > summary');
   await uiWait('document.querySelector(".factory-development-review .factory-review-evidence")');
   await button('代码改动');
   await uiWait('document.querySelector(".factory-batch-changes")?.textContent.includes("缺少可对照的执行版本")');
   assert(await evaluate('document.querySelector(".factory-batch-changes [aria-label=本批记录到的写入文件]").textContent.includes("implementation.md")'),'旧批次缺少版本时显示真实写入记录');
   assert(await evaluate('!document.querySelector(".factory-batch-changes details")'),'缺少版本时不展示其他批次的差异');
 } finally {
   fs.writeFileSync(savedProjectFile, projectText, 'utf8');
 }
 console.log('大文档下复核历史切换到下一帧 '+tabLatency.duration+' ms，文档按展开加载。');
 await button('返回对话');
 await uiWait('!document.querySelector(".factory-development-review-dialog")');
 assert(await evaluate('document.body.style.pointerEvents!=="none"'),'关闭后页面可以立即交互');

 await click(reviewEntry);
 await button('确认本批，选择下一步');
 await uiWait('document.querySelector(".factory-workflow-run-receipt[data-batch-state=completed] summary")?.textContent.includes("完成已确认")');
 assert(await evaluate('!document.querySelector(".factory-development-review-dialog")'));
 assert(await evaluate('document.querySelector('+JSON.stringify(dock)+').getAttribute("aria-label").includes("模块 1/'+moduleTotal+' · 选择模块")'),'确认后完成数保持，待确认数清零并可继续下一批');
 assert(await evaluate('!document.querySelector('+JSON.stringify(reviewEntry)+')'),'已确认的批次移除确认入口');
 await uiWait('document.querySelector(".factory-chat-list-row[data-selected=true] .factory-sidebar-status[data-state=selection]")?.textContent==="待选择开发模块"');
 assert(await evaluate('document.querySelector(".factory-chat-task-links").textContent.includes("待选择开发模块")'),'确认后侧栏及关联流程栏显示待选模块');

 const nextEntry='.factory-chat-messages [data-entry=chat][data-development-plan=ready] button';
 await uiWait('document.querySelector('+JSON.stringify(nextEntry)+')?.textContent.trim()==="选择下一批模块"');
 const picker=()=>evaluate(`(()=>{
   const modal=document.querySelector('.factory-development-dialog');
   return {title:modal.querySelector('h2').textContent,options:[...modal.querySelectorAll('.factory-development-modes label')].map(e=>e.textContent),modules:[...modal.querySelectorAll('.factory-development-module-list li > div')].map(e=>e.textContent)};
 })()`);
 await click(nextEntry);
 await uiWait('document.querySelector(".factory-development-module-list [data-state=completed] small")?.textContent==="完成已确认"');
 const chatPicker=await picker();
 await button('返回对话');
 await click(dock);
 await uiWait('document.querySelector(".factory-development-modes")');
 assert.deepEqual(await picker(),chatPicker,'对话引导和底部操作打开相同模块选择功能');
 assert(await evaluate(`(()=>{
   const action=document.querySelector('.factory-development-dock-action');
   const meter=document.querySelector('.factory-workflow-meter-button');
   return getComputedStyle(action).backgroundColor!==getComputedStyle(meter).backgroundColor&&Boolean(action.querySelector('svg'));
 })()`),'模块操作和左侧进度使用不同样式');
 await button('返回对话');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1,mobile:false});await delay(120);const size=await evaluate('(()=>{const m=document.querySelector(".factory-chat-main"),c=document.querySelector(".factory-chat-composer");return {width:m.clientWidth,scroll:m.scrollWidth,composer:c.getBoundingClientRect().height};})()');assert(size.scroll<=size.width+1&&size.composer<(width===1280?190:230),'紧凑输入区宽窄布局无溢出 '+JSON.stringify({theme,width,...size}));if(width===1280)assert(await evaluate('document.querySelector(".factory-chat-messages").getBoundingClientRect().height>document.querySelector(".factory-chat-main").getBoundingClientRect().height*.55'),'执行记录占据主区域大部分高度');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'执行输出优先-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));}
 await send('Emulation.clearDeviceMetricsOverride');
 assert(await evaluate('(()=>{const add=document.querySelector(".factory-chat-composer-footer .factory-attachment-control"),model=document.querySelector(".factory-chat-composer-footer .factory-composer-model-control");return add&&model&&add.getBoundingClientRect().left<model.getBoundingClientRect().left;})()'),'添加文件在模型选择左侧');assert(await evaluate('[...document.querySelectorAll(".factory-chat-page>.factory-header button")].some(b=>b.textContent==="本地用量")&&[...document.querySelectorAll(".factory-chat-page>.factory-header button")].some(b=>b.textContent==="本地定时任务")'),'顶部工具直接显示');
 const inputHeight=await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height');assert(inputHeight>=56,'输入框保留适当的最低高度');await text('textarea[aria-label=开发消息]','第一行\n第二行\n第三行\n第四行\n第五行');assert(await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().height')>inputHeight,'长内容自动增高');await text('textarea[aria-label=开发消息]','');
 await click('.factory-chat-task-dock [data-development-open]');await uiWait('document.querySelector(".factory-development-dialog")');await button('返回对话');assert(await evaluate('!document.querySelector(".factory-development-dialog")'),'底部模块按钮直接打开选择弹窗，无需翻找历史');
 await evaluate('[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="交付档案").click()');
 await uiWait('document.querySelector(".factory-archive-stages")');
 assert(await evaluate('document.querySelector(".factory-archive-stages").textContent.includes("requirement.md")'),'已通过复核的阶段文档进入档案');
 assert(await evaluate('document.querySelector(".factory-archive-empty").textContent.includes("整个流程")'),'阶段成果可见时，最终交付仍由整项验收决定');
 await evaluate('[...document.querySelectorAll(".factory-archive-stages button")].find(b=>b.textContent.includes("implementation.md")).click()');
 await uiWait('document.querySelector(".factory-deliverables-reader header strong")?.textContent.includes("开发实现说明")');
 await uiWait('document.querySelector(".factory-deliverables-document")?.textContent.includes("大文档回归样本")');
 assert(await evaluate('document.querySelector(".factory-deliverable-row button[aria-current=true]")?.textContent.includes("阶段已复核")'),'已确认开发批次的档案链接打开相应复核版本');
 console.log('分批开发桌面通过：对话下一步与底部模块入口、三主题宽窄布局、阶段成果档案和已确认文档回看。');
 }
 console.log('对话任务栏验证通过：固定在输入框上沿、步骤与文件浮层、复核退回及意见保留、复核通过推进下一阶段。');
 console.log('配置与排版桌面通过：Responses专用站点自动兼容、模型及CLI删除、默认项重置、三卡片对齐、三主题宽窄布局、旧流程建议分段。');
 if(process.env.FACTORY_VERIFY_PROGRESS_SYNC==='1')await require('./factory-progress-sync-desktop.cjs')({evaluate,uiWait,assert,fs,path,root,send,shots});
};
