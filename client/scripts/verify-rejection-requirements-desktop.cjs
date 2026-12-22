const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const client=path.resolve(__dirname,'..');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查桌面验证-'));
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查界面截图-'));
 const debug=net.createServer();debug.listen(0,'127.0.0.1');await once(debug,'listening');const port=debug.address().port;await new Promise(resolve=>debug.close(resolve));
 const opened=path.join(root,'opened.json'),hook=path.join(root,'hook.cjs');
 fs.writeFileSync(hook,`if(process.versions.electron&&process.type==='browser'){const Module=require('node:module'),load=Module._load;let configured=false;Module._load=function(name,...args){const value=load.call(this,name,...args);if(name==='electron'&&!configured){configured=true;const {app,shell,ipcMain}=value;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,channel==='tasks:get-active'?()=>[{type:'rejection-check-run'},{type:'rejection-items-extraction'}]:listener);app.commandLine.appendSwitch('remote-debugging-port',${JSON.stringify(String(port))});shell.openExternal=async url=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({url}),'utf8');}return value;};}`,'utf8');
 const windows=process.platform==='win32';
 const reuseDevServer=process.env.YIBIAO_REUSE_DEV_SERVER==='1';
 const child=spawn(reuseDevServer?require('electron'):(windows?(process.env.ComSpec||'cmd.exe'):'npm'),reuseDevServer?['.']:(windows?['/d','/s','/c','npm.cmd run dev']:['run','dev']),{cwd:client,env:{...process.env,...(reuseDevServer?{ELECTRON_RENDERER_URL:'http://127.0.0.1:5173'}:{}),YIBIAO_USER_DATA_DIR:root,NODE_OPTIONS:'--require '+JSON.stringify(hook.replace(/\\/g,'/'))},stdio:['ignore','pipe','pipe'],detached:!windows});
 let log='';for(const s of [child.stdout,child.stderr])s.on('data',data=>{log=(log+data).slice(-20000);});
 let socket;
 async function wait(check,label){for(let i=0;i<150;i++){if(await check())return;await delay(200);}throw Error('超时 '+label+'\n'+log);}
 try{
  let page;
  await wait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+port+'/json')).json()).find(p=>p.type==='page'&&p.url.includes('5173'));return page;}catch{return false;}},'Electron窗口');
  socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');let seq=0;
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const listener=event=>{const v=JSON.parse(event.data);if(v.id!==id)return;socket.removeEventListener('message',listener);if(v.error||v.result?.exceptionDetails)reject(Error(JSON.stringify(v)));else resolve(v.result);};socket.addEventListener('message',listener);socket.send(JSON.stringify({id,method,params}));});
  socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')console.error('Renderer异常',JSON.stringify(data.params));});await send('Runtime.enable');
  const evaluate=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  await wait(()=>evaluate('Boolean(window.yibiao?.factory&&document.querySelector("#root")?.children.length)'),'Renderer及preload');
  const source=fs.readFileSync(path.join(client,'electron/services/rejectionCheckStore.cjs'),'utf8');
  const pure=source.slice(source.indexOf('function contentFingerprint'),source.indexOf('function getTechnicalPlanDiscardedBids'));
  const {createDocumentSignature,createRejectionCheckInputSignature}=new Function(pure+';return {createDocumentSignature,createRejectionCheckInputSignature}')();
  const doc=(role,content)=>({role,content,fileName:role+'.md',source:'upload',importedAt:new Date().toISOString()});
  const tender=doc('tender','必须保留备注。需营业执照。报告每份2分最高4分。');
  const bid=doc('bid','投标方案\n营业执照正文。');
  const analysis='资格需营业执照，承诺须保留备注。';
  const state={step:'results',activeCheckResultTab:'format',tenderDocument:tender,bidDocument:bid,customCheckItems:'',checkOptions:{rejectionCheck:true,typoCheck:false,logicCheck:false},invalidBidAndRejectionItems:{status:'success',content:analysis,tenderSignature:createDocumentSignature(tender)},rejectionCheckResult:{status:'success',inputSignature:createRejectionCheckInputSignature(bid,analysis,'',tender.content),findings:[],complianceMatrix:[
   {id:'format-error',kind:'format',requirement:'保留固定承诺备注',response:'模板备注被删除',evidence:'承诺函末尾，投标第1段与附件相关章节。'.repeat(50),status:'missing',requirementSource:'模板第3条'},
   {id:'format-pass',kind:'format',requirement:'正常格式项不应出现',response:'满足',evidence:'封面',status:'met'},
   {id:'manual',kind:'format',requirement:'扫描件备注待核验',response:'正文不可读',evidence:'附件扫描页',status:'unclear'},
   {id:'mandatory',kind:'mandatory',requirement:'★ 响应服务期',response:'未承诺服务期',evidence:'商务响应表',status:'missing'},
  ],qualificationChecks:[{id:'qualified',requirement:'正常资格项不应出现',status:'met',evidence:'资格表'},{id:'missing',requirement:'缺少纳税承诺',status:'missing',evidence:'资格承诺函',risk:'未提供纳税承诺'}],scoringMatrix:[{id:'score-covered',category:'报告',scoringItem:'已响应评分项仍须展示',scoringRule:'每份2分',maxScore:4,status:'covered',estimatedScore:2,scoreBasis:'一份合格报告×2分',response:'已有1份报告',evidence:'报告附件',gap:'缺1份报告',suggestion:'补入真实有效报告'},{id:'score-unknown',category:'方案',scoringItem:'主观方案',scoringRule:'招标文件未找到相关内容，请手动查验',maxScore:10,status:'partial',response:'招标文件未找到相关内容，请手动查验',evidence:'招标文件未找到相关内容，请手动查验',gap:'招标文件未找到相关内容，请手动查验',suggestion:'请核对招标文件原件中的评分规则。'}]}};
  state.rejectionCheckResult.complianceMatrix[0].commitmentCheck={status:'mismatch',expected:['本公司承诺提供三年免费保修服务。'],actual:['本公司承诺提供二年免费保修服务。'],message:'承诺固定正文第8字不一致，存在废标风险。'};
  state.rejectionCheckResult.complianceMatrix.push({id:'critical-authorization',kind:'format',status:'missing',requirement:'法定代表人授权委托书',response:'投标全文未检索到授权委托书正文、标题或附件线索',evidence:'已检索投标全文',requirementSource:'授权材料格式'});
  state.rejectionCheckResult.factConsistencyChecks=Array.from({length:4},(_,index)=>({id:'fact-'+index,category:'项目',label:index?'履约地点 '+index:'项目编号与名称',status:'unclear',canonicalValue:'GC-HGX241233；中国民用航空中南地区空中交通管理局深圳机场三跑道扩建工程信息安全及网络工程采购项目',occurrences:[{value:'GC-HGX241233',location:'招标文件封面',sourceFile:'tender.md'}],risk:'投标文件全文未提供可核实的项目编号与项目名称文本，无法确认投标文件与招标文件一致。',suggestion:'人工核对投标文件封面、投标函等处的项目编号与项目名称是否完整一致。'}));
  const loaded=await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(state)+')');
  assert.equal(loaded.rejectionCheckResult.complianceMatrix[0].kind,'format','SQLite保存格式类别');
  assert.equal(loaded.rejectionCheckResult.scoringMatrix[0].scoreBasis,'一份合格报告×2分');
  await evaluate(`(async()=>{const dep=name=>import(performance.getEntriesByType('resource').find(entry=>new URL(entry.name).pathname.endsWith('/deps/'+name)).name);
    const {default:React}=await dep('react.js');const {default:ReactDOM}=await dep('react-dom_client.js');const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');const {default:Page}=await import('/src/features/rejection-check/pages/RejectionCheckPage.tsx');const {applyUiAppearance}=await import('/src/shared/uiAppearance.ts');const tooltipUrl=performance.getEntriesByType('resource').map(entry=>entry.name).find(name=>name.includes('/@radix-ui_react-tooltip.js?'));if(!tooltipUrl)throw Error('Tooltip模块未加载');const Tooltip=await import(tooltipUrl);localStorage.setItem('yudubid-ui-appearance','classic');document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='rejection-smoke';el.style.cssText='height:100vh;overflow:auto';document.body.append(el);window.__rejectionMount=(layout)=>{localStorage.setItem('yudubid-ui-appearance',layout);applyUiAppearance(layout);window.__rejectionRoot.render(React.createElement(Tooltip.Provider,null,React.createElement(Providers,null,React.createElement(Page,{key:layout+Date.now()}))));};window.__rejectionRoot=ReactDOM.createRoot(el);window.__rejectionMount('classic');})()`);
  try { await wait(()=>evaluate('Boolean(document.querySelector("#rejection-smoke .rejection-requirement-issues"))'),'格式结果页'); } catch (error) { console.error(await evaluate('document.body.innerText.slice(-6000)')); throw error; }
  const text=await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText');
  assert(text.includes('模板备注被删除'),'页面归一化保留格式分类');
  assert(!text.includes('正常格式项不应出现'),'隐藏正常项');
  assert(!text.includes('扫描件备注待核验'),'待核验默认收起');
  await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues > details").open=true');
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText.includes("扫描件备注待核验")'));
  async function tab(id){assert(await evaluate('Boolean(document.querySelector("#rejection-smoke #rejection-check-result-tab-'+id+'"))'),'结果标签存在');await evaluate('document.querySelector("#rejection-smoke #rejection-check-result-tab-'+id+'").click()');await delay(150);}
  const rowBefore=await evaluate('document.querySelector(".rejection-compliance-table tbody tr").getBoundingClientRect().height');
  await evaluate('document.querySelector(".rejection-resolution-open").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".rejection-resolution-dialog textarea"))'),'独立处理记录弹窗');
  assert(await evaluate('document.querySelector(".rejection-resolution-dialog textarea").getBoundingClientRect().width>400'),'备注有足够输入宽度');
  assert(await evaluate('document.querySelector(".rejection-resolution-dialog").innerText.includes("招标承诺正文")&&document.querySelector(".rejection-resolution-dialog").innerText.includes("提供二年")'),'承诺差异详情完整显示双方正文');
  assert.equal(await evaluate('document.querySelector(".rejection-compliance-table tbody tr").getBoundingClientRect().height'),rowBefore,'打开详情不撑高表格行');
  await evaluate(`(()=>{const el=document.querySelector('.rejection-resolution-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'已在第3章补充备注，待重新检查');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(()=>evaluate('(async()=>{const s=await window.yibiao.rejectionCheck.loadState();return s.rejectionCheckResult.resolutions?.["format-error"]?.note?.includes("第3章")})()'),'处理记录保存');
  await delay(250);
  const modalShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'resolution-dialog.png'),Buffer.from(modalShot.data,'base64'));
  await evaluate('[...document.querySelectorAll(".rejection-resolution-dialog button")].find(el=>el.textContent==="完成").click()');
  await wait(()=>evaluate('!document.querySelector(".rejection-resolution-dialog")'),'关闭处理弹窗');
  await tab('rejection');
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText.includes("缺少纳税承诺")'));
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText.includes("未承诺服务期")'));
  assert.equal(await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText.includes("正常资格项不应出现")'),false);
  assert(await evaluate('document.querySelector(".rejection-star-risk.is-risk").textContent.includes("废标风险")'),'星号条款异常醒目标记');
  assert(await evaluate('[...document.querySelectorAll(".rejection-compliance-table tbody tr")].every(row=>row.querySelector(".rejection-requirement-risk-status"))'),'资格及实质性响应异常状态全部标红');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".rejection-requirement-risk-status")).color'),'rgb(220, 38, 38)','异常状态实际显示为红色');
  const riskShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'rejection-risk.png'),Buffer.from(riskShot.data,'base64'));
  await tab('scoring');
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-scoring-table").innerText.includes("已响应评分项仍须展示")'));
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-scoring-table").innerText.includes("一份合格报告×2分")'));
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-scoring-table").innerText.includes("待核算 / 评审")'));
  const scoreRowHeight=await evaluate('document.querySelector(".rejection-scoring-table tbody tr").getBoundingClientRect().height');
  await evaluate('document.querySelector(".rejection-scoring-table .rejection-resolution-open").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".rejection-resolution-dialog"))'),'评分整改详情弹窗');
  assert.equal(await evaluate('document.querySelector(".rejection-scoring-table tbody tr").getBoundingClientRect().height'),scoreRowHeight,'评分详情不撑高整行');
  await evaluate('[...document.querySelectorAll(".rejection-resolution-dialog button")].find(el=>el.textContent==="完成").click()');
  await tab('format');
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  for(const theme of ['classic','aurora','dark']){
   await evaluate('document.documentElement.setAttribute("data-ui-appearance","classic");document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');
   await delay(150);const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,theme+'.png'),Buffer.from(shot.data,'base64'));
  }
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector("#modern-rejection-result-tab-format"))'),'现代界面');
  await evaluate('document.querySelector("#modern-rejection-result-tab-format").click()');await delay(200);
  assert(await evaluate('document.querySelector("#rejection-smoke .rejection-requirement-issues").innerText.includes("模板备注被删除")'));
  assert(await evaluate('(()=>{const summary=document.querySelector(".modern-rejection-result-content .rejection-finding-summary").getBoundingClientRect(),table=document.querySelector(".modern-rejection-result-content .rejection-compliance-table").getBoundingClientRect();return table.top-summary.top<120})()'),'格式说明和统计紧凑排列');
  assert(await evaluate('[...document.querySelectorAll(".rejection-compliance-table tbody tr")].some(row=>row.innerText.includes("法定代表人授权委托书")&&row.innerText.includes("废标风险")&&row.querySelector(".rejection-requirement-risk-status"))'),'格式分类内授权材料缺项同样显示风险');
  const statuses=await evaluate('[...document.querySelectorAll(".modern-rejection-result-nav .rejection-check-status")].map(el=>el.className)');
  assert(statuses.some(value=>value.includes('is-warning')),'完成但有异常使用警告态');
  assert(statuses.some(value=>value.includes('is-disabled')),'关闭的检查显示未启用');
  await evaluate('document.querySelector("#modern-rejection-result-tab-scoring").click()');await delay(200);
  assert(await evaluate('document.querySelector(".rejection-scoring-table tbody tr").getBoundingClientRect().height<140'),'评分行不会被处理控件撑高');
  await evaluate('document.querySelector(".rejection-scoring-table .rejection-resolution-open").click()');await delay(300);
  const scoreDialogHeight=await evaluate('document.querySelector(".rejection-resolution-dialog").getBoundingClientRect().height');
  assert(scoreDialogHeight<650,'现代评分弹窗按内容紧凑展示：'+scoreDialogHeight);
  await evaluate(`(()=>{const select=document.querySelector('.rejection-resolution-dialog select');select.value='processing';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait(()=>evaluate('(async()=>{const state=await window.yibiao.rejectionCheck.loadState();return state.rejectionCheckResult.resolutions?.["score-covered"]?.status==="processing"})()'),'评分处理状态保存');
  await evaluate('[...document.querySelectorAll(".rejection-resolution-dialog button")].find(el=>el.textContent==="完成").click()');
  await evaluate('document.querySelectorAll(".rejection-scoring-table .rejection-resolution-open")[1].click()');await delay(300);
  assert(await evaluate('(()=>{const title=document.querySelector(".rejection-resolution-title").getBoundingClientRect(),context=document.querySelector(".rejection-resolution-context").getBoundingClientRect(),label=document.querySelector(".rejection-resolution-context strong").getBoundingClientRect(),text=document.querySelector(".rejection-resolution-context p").getBoundingClientRect();return context.top-title.bottom>=12&&label.width>400&&text.top-label.bottom>=6})()'),'详情标题和证据留足间距，合并标签使用整行');
  let scoringShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'scoring-details.png'),Buffer.from(scoringShot.data,'base64'));
  await evaluate('[...document.querySelectorAll(".rejection-resolution-dialog button")].find(el=>el.textContent==="完成").click()');
  await send('Emulation.setDeviceMetricsOverride',{width:1512,height:882,deviceScaleFactor:1,mobile:false});
  await evaluate('document.querySelector("#modern-rejection-result-tab-facts").click()');await delay(200);
  assert(await evaluate('(()=>{const cards=[...document.querySelectorAll(".rejection-fact-item")];return cards.length===4&&cards[0].getBoundingClientRect().top===cards[1].getBoundingClientRect().top&&cards[0].getBoundingClientRect().height<290})()'),'关键事实分栏紧凑展示');
  for(const theme of ['classic','aurora','dark']){
   await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await delay(200);
   let shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'facts-'+theme+'.png'),Buffer.from(shot.data,'base64'));
   await evaluate('document.querySelector(".rejection-fact-actions .rejection-resolution-open").click()');await delay(300);
   const geometry=await evaluate('(()=>{const card=document.querySelector(".rejection-resolution-dialog"),fields=card.querySelectorAll(".rejection-resolution-field"),first=fields[0].getBoundingClientRect(),last=fields[1].getBoundingClientRect();return {height:card.getBoundingClientRect().height,gap:last.top-first.bottom,bodyScroll:card.querySelector(".rejection-resolution-body").scrollHeight>card.querySelector(".rejection-resolution-body").clientHeight}})()');
   assert(geometry.height<650,'事实弹窗不撑满屏幕 '+JSON.stringify(geometry));assert(geometry.gap<20,'状态和备注之间无大段空白');
   shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'fact-dialog-'+theme+'.png'),Buffer.from(shot.data,'base64'));
   await evaluate('[...document.querySelectorAll(".rejection-resolution-dialog button")].find(el=>el.textContent==="完成").click()');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  const runningState={...state,activeCheckResultTab:'rejection',checkOptions:{rejectionCheck:true,typoCheck:true,logicCheck:true},rejectionCheckResult:{...state.rejectionCheckResult,status:'running',progressMessage:'全文证据核验：要求 7—12/30，投标文件 2/5 段。'},typoCheckResult:{status:'error',inputSignature:createDocumentSignature(bid),findings:[],error:'模拟检查失败'},logicCheckResult:{status:'success',inputSignature:createDocumentSignature(bid),findings:[]},checkTask:{task_id:'ui-running-fixture',type:'rejection-check-run',status:'running',progress:37,logs:[],started_at:new Date().toISOString(),updated_at:new Date().toISOString()}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(runningState)+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-rejection-inline-progress"))'),'紧凑进度栏');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await evaluate('document.documentElement.dataset.reduceMotion="false"');
  assert.equal(await evaluate('Boolean(document.querySelector(".modern-rejection-blockers"))'),false,'检查中不提前展示待处理阻断区');
  assert.equal(await evaluate('document.querySelector(".modern-rejection-riskbar .is-checking").textContent'),'检查进行中');
  await evaluate("window.__rejectionMount('classic')");
  await wait(()=>evaluate('Boolean(document.querySelector(".rejection-classic-results-workspace .rejection-running-phases"))'),'守矩进度工作区');
  const classicBounds=await evaluate('(()=>{const header=document.querySelector(".rejection-check-result-title").getBoundingClientRect(),progress=document.querySelector(".rejection-task-summary").getBoundingClientRect(),viewer=document.querySelector(".rejection-check-result-content").getBoundingClientRect(),phases=document.querySelector(".rejection-running-phases").getBoundingClientRect(),tabs=[...document.querySelectorAll(".rejection-check-result-tab")].map(el=>el.getBoundingClientRect());return {progressInside:progress.top>=header.top&&progress.bottom<=header.bottom,phasesInside:phases.bottom<=viewer.bottom,tabsInside:tabs.every(rect=>rect.bottom<=viewer.bottom)}})()');
  assert(classicBounds.progressInside,'守矩进度与结果标题处于同一区域');
  assert(classicBounds.phasesInside,'守矩检查步骤无需滚动查看');
  assert(classicBounds.tabsInside,'守矩七个分类状态同时可见');
  const classicRunningShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'classic-running-layout.png'),Buffer.from(classicRunningShot.data,'base64'));
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-rejection-result-nav"))'),'恢复启象验证');
  const colors=await evaluate('Object.fromEntries(["running","success","error","idle"].map(status=>[status,getComputedStyle(document.querySelector(".modern-rejection-result-nav .rejection-check-status.is-"+status)).color]))');
  assert.equal(new Set(Object.values(colors)).size,4,'运行、完成、失败、待核验颜色不同');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".rejection-check-status.is-running .rejection-check-status-icon")).animationName'),'rejection-status-spin');
  const transform=()=>evaluate('getComputedStyle(document.querySelector(".rejection-check-status.is-running .rejection-check-status-icon")).transform');
  const first=await transform();await delay(180);assert.notEqual(await transform(),first,'运行图标实际转动');
  const phaseColors=await evaluate('[...document.querySelectorAll(".rejection-running-phases li")].map(el=>getComputedStyle(el).color)');
  assert.equal(new Set(phaseColors).size,3,'已完成、进行中、等待阶段颜色区分');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".rejection-running-phases .is-current > span"),"::after").animationName'),'rejection-status-spin');
  assert.equal(await evaluate('document.querySelector(".rejection-running-phases .is-complete > span").textContent'),'✓');
  assert.equal(await evaluate('document.querySelector(".modern-rejection-results > .rejection-task-summary")===null'),true,'顶部没有独立进度大块');
  assert(await evaluate('document.querySelector(".modern-rejection-results-head").getBoundingClientRect().height<100'),'标题区域保持紧凑');
  assert(await evaluate('document.querySelector(".modern-rejection-results-head").contains(document.querySelector(".modern-rejection-inline-progress"))'),'进度位于标题工具区');
  await evaluate('document.documentElement.dataset.reduceMotion="true"');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".rejection-check-status.is-running .rejection-check-status-icon")).animationName'),'none');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".rejection-running-phases .is-current > span"),"::after").animationName'),'none','阶段动画遵循减少动态设置');
  await evaluate('document.documentElement.dataset.reduceMotion="false"');
  for(const width of [1280,760]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(200);
    assert(await evaluate('document.querySelector(".modern-rejection-results-head").scrollWidth<=document.querySelector(".modern-rejection-results-head").clientWidth+1'),'窄窗标题不横向溢出');
    const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'running-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  const errorState={...runningState,activeCheckResultTab:'format',rejectionCheckResult:{...state.rejectionCheckResult,status:'error',findings:[],complianceMatrix:[state.rejectionCheckResult.complianceMatrix[0]],qualificationChecks:[state.rejectionCheckResult.qualificationChecks[0]],error:'投标证据引用无法在原文核实，请重新检查'},checkTask:{...runningState.checkTask,status:'error'},typoCheckResult:{status:'success',inputSignature:createDocumentSignature(bid),findings:[{id:'contrast',wrongText:'执照',correctText:'执照材料',originalExcerpt:'营业执照正文。',reason:'对比度测试'}]}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(errorState)+')');
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-rejection-result-content .rejection-action-error"))'),'格式错误提示');
  assert.equal(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes("等待检查")'),false,'失败不能显示等待检查');
  assert(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes("格式核验未完成")'));
  assert(await evaluate('document.querySelector(".rejection-requirement-issues").innerText.includes("已保存部分核验结果")'),'中断时展示已保存部分');
  assert(await evaluate('document.querySelector(".rejection-requirement-issues").innerText.includes("模板备注被删除")'),'中断后已完成异常仍可复核');
  await evaluate('document.querySelector("#modern-rejection-result-tab-typo").click()');await delay(150);
  await evaluate('document.querySelector(".typo-finding-item .rejection-finding-toggle, .rejection-finding-item .rejection-finding-toggle")?.click()');await delay(100);
  await wait(()=>evaluate('Boolean(document.querySelector(".typo-original-excerpt mark"))'),'错字高亮');
  function luminance(rgb){const values=rgb.match(/[\d.]+/g).slice(0,3).map(v=>Number(v)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return values[0]*.2126+values[1]*.7152+values[2]*.0722;}
  const markColors=await evaluate('(()=>{const style=getComputedStyle(document.querySelector(".typo-original-excerpt mark"));return [style.color,style.backgroundColor]})()');
  const lum=markColors.map(luminance);assert((Math.max(...lum)+.05)/(Math.min(...lum)+.05)>=4.5,'高亮文字对比度至少4.5:1');
  const contrastShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'typo-contrast.png'),Buffer.from(contrastShot.data,'base64'));
  const basisNotice='招标文件未找到相关内容，请手动查验';
  const missingBasisState={...state,activeCheckResultTab:'format',rejectionCheckResult:{...state.rejectionCheckResult,status:'success',findings:[],complianceMatrix:[{id:'missing-basis',kind:'format',requirement:'格式与框架要求',requirementSource:basisNotice,response:basisNotice,evidence:basisNotice,status:'unclear'}],qualificationChecks:[],scoringMatrix:[]}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(missingBasisState)+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector(".rejection-requirement-issues"))'),'无招标依据提示');
  assert(await evaluate('document.querySelector(".rejection-requirement-issues").innerText.includes('+JSON.stringify(basisNotice)+')'));
  assert.equal(await evaluate('document.querySelector(".rejection-requirement-issues").innerText.includes("暂未发现明确异常")'),false,'无招标依据不能显示无异常');
  assert(await evaluate('Boolean(document.querySelector("#modern-rejection-result-tab-format .is-review"))'));
  await evaluate('document.querySelector("#modern-rejection-result-tab-scoring").click()');await delay(150);
  assert(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes('+JSON.stringify(basisNotice)+')'));
  const groupText="# 文件：甲文件.md\n# 章节一\n这里是J事术语，随后介绍J事知识。\n# 文件：乙文件.md\n本节讨论J事训练。\nQ区，Q区。";
  const groupBid={...bid,content:groupText};
  const firstPos=groupText.indexOf('J事术语'),secondPos=groupText.indexOf('J事知识'),thirdPos=groupText.indexOf('J事训练');
  const groupedFindings=[
    {id:'g1',wrongText:'J',correctText:'军',originalExcerpt:'这里是J事术语',reason:'第一处',startOffset:firstPos},
    {id:'g2',wrongText:'J事术语',correctText:'军事术语',originalExcerpt:'这里是J事术语',reason:'同处重复报告',startOffset:firstPos},
    {id:'g3',wrongText:'J',correctText:'军',originalExcerpt:'介绍J事知识',reason:'同一行另一处',startOffset:secondPos},
    {id:'g4',wrongText:'J',correctText:'军',originalExcerpt:'讨论J事训练',reason:'另一文件',startOffset:thirdPos},
    {id:'g5',wrongText:'Q',correctText:'区',originalExcerpt:'Q区',reason:'位置待确认'},
  ];
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify({...state,checkOptions:{rejectionCheck:true,typoCheck:true,logicCheck:false},bidDocument:groupBid,activeCheckResultTab:'typo',typoCheckResult:{status:'success',inputSignature:createDocumentSignature(groupBid),findings:groupedFindings}})+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('document.querySelectorAll(".typo-finding-group").length===2'),'错别字归组');
  assert(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes("2 类疑似问题，3 处已定位，1 条待确认定位")'));
  assert.equal(await evaluate('(document.querySelector(".rejection-finding-summary").innerText.match(/2 类疑似问题/g)||[]).length'),1,'摘要统计只出现一次');
  assert.equal(await evaluate('document.querySelector(".rejection-finding-summary > .rejection-check-status").textContent.replace(/\s/g,"")'),'✓已完成');
  const persisted=await evaluate('window.yibiao.rejectionCheck.loadState()');
  assert.equal(persisted.typoCheckResult.findings[0].startOffset,firstPos,'偏移保存重读');
  assert.equal(persisted.typoCheckResult.findings[3].sourceFile,'乙文件.md','多文件来源保存重读');
  await evaluate('document.querySelector(".typo-finding-group .rejection-finding-toggle").click()');await delay(150);
  assert.equal(await evaluate('document.querySelectorAll(".typo-finding-group .typo-occurrence").length'),3,'展开后每处只出现一次');
  const groupShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'typo-groups.png'),Buffer.from(groupShot.data,'base64'));
  await evaluate('document.querySelector(".typo-occurrence .rejection-finding-delete").click()');await delay(150);
  assert(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes("2 处已定位")'));
  await wait(async()=>{const value=await evaluate('window.yibiao.rejectionCheck.loadState()');return value.typoCheckResult.findings.length===3;},'忽略单处保存');
  await evaluate('document.querySelector(".typo-finding-group .rejection-finding-delete").click()');
  await wait(()=>evaluate('Boolean(document.querySelector("[role=dialog]"))'),'忽略本组确认');
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(button=>button.textContent==="忽略本组").click()');
  await wait(()=>evaluate('document.querySelectorAll(".typo-finding-group").length===1'),'整组忽略后重算');
  assert(await evaluate('document.querySelector(".modern-rejection-result-content").innerText.includes("1 类疑似问题，0 处已定位，1 条待确认定位")'));
  const idleState={...state,checkTask:null,extractionTask:null,rejectionCheckResult:{status:'idle',findings:[]},typoCheckResult:{status:'idle',findings:[]},logicCheckResult:{status:'idle',findings:[]}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(idleState)+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('document.querySelector(".modern-rejection-riskbar")?.innerText.includes("尚未检查")'),'未开始的中性状态');
  assert.equal(await evaluate('Boolean(document.querySelector(".modern-rejection-blockers,.modern-rejection-riskbar .is-blocked"))'),false,'默认自查项不提前触发阻断警告');
  assert.equal(await evaluate('document.querySelector(".modern-rejection-riskbar").innerText.includes("15")'),false,'未开始不展示默认15项为待处理问题');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".modern-rejection-page .rejection-finding-empty")).backgroundImage'),'none','启象空态不沿用浅色渐变');
  const idleShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'not-started.png'),Buffer.from(idleShot.data,'base64'));
  const extractingState={...idleState,step:'items',invalidBidAndRejectionItems:{...state.invalidBidAndRejectionItems,status:'running',content:''},extractionTask:{task_id:'ui-extracting-fixture',type:'rejection-items-extraction',status:'running',progress:5,logs:['开始解析无效与废标项。'],started_at:new Date().toISOString(),updated_at:new Date().toISOString()}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(extractingState)+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-rejection-items .rejection-running-panel"))'),'解析等待面板');
  assert.equal(await evaluate('Boolean(document.querySelector(".rejection-check-running-track"))'),false,'去掉扫动横条');
  assert(await evaluate('document.querySelector(".rejection-running-source").innerText.includes("tender.md")'),'显示真实文件');
  assert(await evaluate('document.querySelector(".rejection-running-context").innerText.includes("开始解析无效与废标项")'),'显示真实任务进展');
  const bounds=await evaluate('(()=>{const outer=document.querySelector(".rejection-check-running").getBoundingClientRect(),inner=document.querySelector(".rejection-running-panel").getBoundingClientRect();return {above:inner.top-outer.top,below:outer.bottom-inner.bottom}})()');
  assert(bounds.above<32,'等待信息靠近内容区顶部，避免大块上留白');
  assert(await evaluate('document.querySelector(".modern-rejection-results-head").contains(document.querySelector(".modern-rejection-inline-progress"))'),'解析进度合并标题区');
  const extractShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'extracting.png'),Buffer.from(extractShot.data,'base64'));
  const compactSummaryState={...state,step:'results',activeCheckResultTab:'logic',checkTask:null,extractionTask:null,checkOptions:{rejectionCheck:true,typoCheck:true,logicCheck:true},logicCheckResult:{status:'success',inputSignature:createDocumentSignature(bid),findings:[{id:'summary-logic',title:'期限不一致',originalText:'30天和40天',locationHint:'承诺函、进度表',fallacyReason:'同一工期不同',suggestion:'核对期限'}]},typoCheckResult:{status:'success',inputSignature:createDocumentSignature(bid),findings:[]}};
  await evaluate('window.yibiao.rejectionCheck.updateState('+JSON.stringify(compactSummaryState)+')');
  await evaluate("window.__rejectionMount('modern')");
  await wait(()=>evaluate('Boolean(document.querySelector("#modern-rejection-result-tab-logic"))'),'统一结果页状态');
  for(const tabId of ['format','rejection','scoring','facts','typo','logic','submission']){
    await evaluate('document.querySelector("#modern-rejection-result-tab-'+tabId+'").click()');await delay(100);
    assert(await evaluate('Boolean(document.querySelector(".rejection-finding-summary > .rejection-check-status"))'),tabId+'使用紧凑状态');
    assert.equal(await evaluate('Boolean(document.querySelector(".modern-rejection-result-content .rejection-result-status"))'),false,tabId+'没有大状态框');
    assert.equal(await evaluate('Array.from(document.querySelector(".rejection-finding-summary > .rejection-check-status").textContent).some(char=>"0123456789".includes(char))'),false,tabId+'状态标签不重复统计');
  }
  await evaluate('document.querySelector("#modern-rejection-result-tab-logic").click()');await delay(100);
  assert.equal(await evaluate('(document.querySelector(".rejection-finding-summary").innerText.match(/1 个逻辑问题/g)||[]).length'),1);
  const summaryShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'compact-logic-summary.png'),Buffer.from(summaryShot.data,'base64'));
  console.log('标书检查界面通过：真实Electron/IPC/SQLite、格式分类持久化、正常项隐藏、待核验展开、资格与强制响应、全量评分与未知得分、三主题、状态颜色、真实旋转动画与减少动态、紧凑进度、窄窗布局。截图：'+shots);
 }finally{
  socket?.close();try{if(windows){const killer=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await once(killer,'exit');}else process.kill(-child.pid,'SIGTERM');}catch{}
  await delay(600);fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
