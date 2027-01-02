const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const client=path.resolve(__dirname,'..');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查桌面验证-'));
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'标书检查界面截图-'));
 const debug=net.createServer();debug.listen(0,'127.0.0.1');await once(debug,'listening');const port=debug.address().port;await new Promise(resolve=>debug.close(resolve));
 const opened=path.join(root,'opened.json'),hook=path.join(root,'hook.cjs'),previewReads=path.join(root,'preview-reads.jsonl');
 fs.writeFileSync(hook,`if(process.versions.electron&&process.type==='browser'){const Module=require('node:module'),load=Module._load;let configured=false;Module._load=function(name,...args){const value=load.call(this,name,...args);if(name==='electron'&&!configured){configured=true;const {app,shell,ipcMain}=value;app.getVersion=()=>'1.2.0+desktop-qa';const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(event,payload,...rest)=>{if(channel==='technical-plan:figure-action'&&payload.nodeId==='fixture'&&payload.action==='history')return {versions:[]};if(channel==='technical-plan:read-plan-expansion-preview')require('node:fs').appendFileSync(${JSON.stringify(previewReads)},JSON.stringify({sectionId:payload?.sectionId})+'\\n','utf8');return listener(event,payload,...rest);});app.commandLine.appendSwitch('remote-debugging-port',${JSON.stringify(String(port))});shell.openExternal=async url=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({url}),'utf8');}return value;};}`,'utf8');
 fs.appendFileSync(hook,`
 if (process.versions.electron && process.type === 'browser') {
   process.env.YIBIAO_INCLUDE_PRERELEASE_UPDATE = '0';
   const request = globalThis.fetch;
   const manifests = Object.values(require(${JSON.stringify(path.join(client,'electron/utils/updateManifest.cjs'))}).manifestUrls);
   globalThis.fetch = async (url, ...args) => {
     // 当前场景专门验证清单不可用时的限流回退，避免真实线上清单覆盖测试数据。
     if (manifests.includes(String(url))) return new Response(null, {status:404});
     if (String(url).startsWith('https://api.gitcode.com/api/v5/repos/oleime/YuduBid/releases')) {
       return new Response('', {status:429, headers:{'Retry-After':'60'}});
     }
     if (String(url).startsWith('https://api.github.com/repos/liwg1995/YuduBid/releases')) {
       return Response.json([{tag_name:'v1.2.3'},{tag_name:'v2.0.0',draft:true},{tag_name:'v3.0.0-rc.10',prerelease:false},{tag_name:'v4.0.0',prerelease:true}]);
     }
     return request(url,...args);
   };
 }
 `,'utf8');
 const sourceDocx=path.join(root,'中文原方案.docx'),exportDocx=path.join(root,'扩写结果.docx');
 const exportTarget=path.join(root,'export-target.txt');
 const releaseSave=path.join(root,'release-save');
 const releaseIllustrations=path.join(root,'release-illustrations');
 const releaseAnalysis=path.join(root,'release-analysis');
 const pendingDraw=path.join(root,'pending-draw');
 const knowledgeIndex={folders:[{id:'reference',name:'技术资料'}],documents:[{id:'knowledge-fixture',folder_id:'reference',file_name:'实施参考知识.docx',status:'success',item_count:1}]};
 knowledgeIndex.folders.push({id:'design',name:'智能演示试验环境材料'});
 knowledgeIndex.documents.push({id:'design-doc',folder_id:'design',file_name:'设计参考.docx',status:'success',item_count:2});
 const knowledgeItems=[{id:'knowledge-item',title:'实施方法',resume:'阶段验收',content:'知识库参考：每阶段设置验收门槛。'}];
 const {Document,Packer,Paragraph,HeadingLevel,Table,TableRow,TableCell,ImageRun}=require('docx');
 // 旧版只有配套的 PNG 和 SVG。Word 缩小图片后仍应找到正确图稿，并且不打开新建示例。
 const oldDir=path.join(root,'workspace','generated-images');
 fs.mkdirSync(oldDir,{recursive:true});
 const {createCanvas,loadImage}=require('@napi-rs/canvas');
 const oldTitle='技术路线图';
 const oldNodes=['数据准备','模型训练','应用集成','验收评估'];
 const oldSvg='<svg xmlns="http://www.w3.org/2000/svg" font-family="Noto Sans CJK SC,Microsoft YaHei,PingFang SC,sans-serif" width="1240" height="700"><rect width="1240" height="700" fill="white"/><path d="M58 46v45" stroke="#2454a5" stroke-width="10"/><text x="83" y="81" font-size="36" font-weight="bold" fill="#182b46">'+oldTitle+'</text>'+
   oldNodes.map((label,i)=>`<g transform="translate(${40+i*295},220)"><path fill="${['#2454a5','#18757e','#2454a5','#18757e'][i]}" d="M0 0h250l30 48-30 48H0l30-48Z"/><text x="140" y="59" font-size="30" text-anchor="middle" fill="white">${label}</text><rect x="10" y="130" width="260" height="120" rx="12" fill="#edf3fa"/><text x="140" y="205" font-size="26" fill="#18324d" text-anchor="middle">${['整理数据来源','完成模型评测','对接业务模块','检查交付成果'][i]}</text></g>`).join('')+'</svg>';
 const oldBase=path.join(oldDir,'figure-'+require('node:crypto').randomUUID());
 const canvas=createCanvas(1240,700);
 canvas.getContext('2d').drawImage(await loadImage(Buffer.from(oldSvg)),0,0);
 fs.writeFileSync(oldBase+'.svg',oldSvg,'utf8');
 fs.writeFileSync(oldBase+'.png',canvas.toBuffer('image/png'));
 const small=createCanvas(620,350);
 small.getContext('2d').drawImage(canvas,0,0,620,350);
 fs.writeFileSync(sourceDocx,await Packer.toBuffer(new Document({sections:[{children:[new Paragraph({text:'实施方案',heading:HeadingLevel.HEADING_1}),new Paragraph('原有实施内容，保持字体和段落不变。'),new Table({rows:[new TableRow({children:[new TableCell({children:[new Paragraph('原稿表格内容')]})]})]}),new Paragraph({children:[new ImageRun({type:'png',data:small.toBuffer('image/png'),transformation:{width:520,height:294},altText:{title:oldTitle,description:oldTitle,name:oldTitle}})]}),new Paragraph({text:'验收方案',heading:HeadingLevel.HEADING_2}),new Paragraph('原有验收内容。')]}]})));
 fs.appendFileSync(hook,`const M=require('node:module'),previous=M._load;M._load=function(name,...args){const value=previous.call(this,name,...args);if(name==='electron'){value.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(sourceDocx)}]});value.dialog.showSaveDialog=async()=>{const fs=require('node:fs');const target=${JSON.stringify(exportTarget)};if(!fs.existsSync(target)){const ready=${JSON.stringify(releaseSave)};while(!fs.existsSync(ready))await new Promise(resolve=>setTimeout(resolve,50));}const filePath=fs.existsSync(target)?fs.readFileSync(target,'utf8'):${JSON.stringify(exportDocx)};return filePath?{canceled:false,filePath}:{canceled:true};};value.shell.showItemInFolder=filePath=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({filePath}),'utf8');}if(name.endsWith('/knowledgeImageService.cjs')&&value.createKnowledgeImageService)return {...value,createKnowledgeImageService:options=>{
 const fs=require('node:fs'),paths=require(${JSON.stringify(path.join(client,'electron/utils/paths.cjs'))});
 const dir=paths.getKnowledgeImageLibraryDir(options.app);
 const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=';
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(require('node:path').join(dir,'demo.png'),Buffer.from(data,'base64'));
 return {...value.createKnowledgeImageService(options),listFolders:()=>[{id:'images',name:'技术图库'},{id:'empty',name:'参考图库'}],list:(id,query)=>id==='empty'||(query&&!'项目素材'.includes(query))?[]:[{id:'demo',name:'项目素材',folder_id:'images',mime_type:'image/png',size:68,description:'',tags:[],asset_url:'yibiao-asset://knowledge-images/demo.png'}],getThumbnailDataUrl:()=>'data:image/png;base64,'+data};
}};if(name.endsWith('/knowledgeBaseService.cjs')&&value.createKnowledgeBaseService)return {...value,createKnowledgeBaseService:options=>({...value.createKnowledgeBaseService(options),list:()=>(${JSON.stringify(knowledgeIndex)}),readItems:()=>${JSON.stringify(knowledgeItems)}})};if(name.endsWith('/htmlIllustrationService.cjs')&&value.generateHtmlIllustration)return {...value,generateHtmlIllustration:async()=>({asset_url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII='})};if(name.endsWith('/aiService.cjs')&&value.createAiService)return {...value,createAiService:options=>{const ai=value.createAiService(options);ai.withTextConfig=()=>({chat:ai.chat,collectJsonResponse:ai.collectJsonResponse});ai.chat=async request=>{if(!request.logTitle?.startsWith('招标解析-'))throw Error('禁止真实模型请求：'+request.logTitle);if(request.logTitle!=='招标解析-项目概述'){const gate=${JSON.stringify(releaseAnalysis)};for(let i=0;i<150&&!require('node:fs').existsSync(gate);i++)await new Promise(resolve=>setTimeout(resolve,100));if(!require('node:fs').existsSync(gate))throw Error('解析检查点等待超时');}return request.response_format?'{"fixture":"经核对无额外要求"}':'技术要求解析验证结果。';};let failedBatch=false;ai.collectJsonResponse=async request=>{
 if(request.logTitle==='配图正文复核'){
   const result={issues:[],refs:[]};
   request.validator(result);
   return result;
 }
 if(request.logTitle==='SVG 配图'){
   const gate=${JSON.stringify(pendingDraw)}, fs=require('node:fs');
   if(fs.existsSync(gate)){
     const fail=fs.readFileSync(gate,'utf8')==='fail';
     for(let i=0;i<300&&fs.existsSync(gate);i++)await new Promise(resolve=>setTimeout(resolve,50));
     if(fs.existsSync(gate))throw Error('配图检查点等待超时');
     if(fail)throw Error('模拟重绘失败');
   }
 }
 if(request.schemaName?.startsWith('BidAnalysis-')){
   await ai.chat(request);
   const task=require(${JSON.stringify(path.join(client,'electron/services/bidAnalysisTask.cjs'))}).getBidAnalysisTaskById(request.schemaName.slice('BidAnalysis-'.length));
   const result=Object.fromEntries(task.fields.map(key=>[key,'没有提及']));
   request.validator(result);
   return result;
 }
 require(${JSON.stringify(path.join(client,'electron/utils/aiRequestActivity.cjs'))}).notifyAiUsage({prompt_tokens:10,completion_tokens:7});if(request.logTitle==='SVG 配图'&&JSON.stringify(request.messages).includes('针对原图')&&!JSON.stringify(request.messages).includes('长重绘方向末尾'))throw Error('批量重绘方向被截断');if(request.logTitle==='SVG 配图'&&!failedBatch&&JSON.stringify(request.messages).includes('针对原图')){failedBatch=true;throw Error('模拟单张失败');}if(request.logTitle==='方案扩写-解析本节方向')return {direction:'按阶段说明交付范围和验收依据。'};if(request.logTitle==='方案扩写-事实大纲')return request.normalizer({groups:[]});if(request.logTitle==='方案扩写'&&JSON.stringify(request.messages).includes('等待停止测试'))return new Promise((_,reject)=>{if(!request.signal)return reject(Error('缺少取消信号'));request.signal.addEventListener('abort',()=>reject(Error('测试取消')),{once:true});});if(request.logTitle==='SVG 配图')return {title:'恢复核验流程',items:['清单确认','恢复检查','交付核验'].map(label=>({label,detail:'比对记录'}))};if(request.logTitle==='方案扩写-下级目录')return {headings:[{title:'回退准备',start:2},{title:'恢复核验',start:3}]};if(request.logTitle==='方案扩写'&&JSON.stringify(request.messages).includes('按 2 个不同主题'))return {paragraphs:['新增技术实施步骤概述。','回退前核对版本和依赖。'.repeat(110),'恢复后按清单核对服务状态。'.repeat(100)]};if(request.logTitle==='方案扩写')return {paragraphs:[(JSON.stringify(request.messages).includes('重新扩写方向：强调数据回退')?'改写后的回退流程。':'')+'新增技术实施步骤：按阶段安排任务，结合时间节点和验收里程碑设置前置依赖，逐项执行检查与回退。'.repeat(45)],tables:JSON.stringify(request.messages).includes('补充表格设置：none')?[]:[{headers:['步骤','检查方法'],rows:[['容器部署','核对运行状态']]}]};if(request.logTitle==='方案扩写-Mermaid图'){const gate=${JSON.stringify(releaseIllustrations)};for(let i=0;i<150&&!require('node:fs').existsSync(gate);i++)await new Promise(resolve=>setTimeout(resolve,100));if(!require('node:fs').existsSync(gate))throw Error('配图检查点等待超时');return {needed:true,code:'flowchart TD\\nA["部署"] --> B["检查"]'};}if(request.logTitle==='方案扩写-技术图谱')return {needed:true,diagram:{type:'architecture',title:'技术架构',nodes:[{id:'a',label:'容器服务'},{id:'b',label:'运行检查'}],arrows:[{from:'a',to:'b',label:'检查'}]}};if(request.logTitle==='方案扩写-AI配图')return {needed:true,title:'技术流程',prompt:'根据已知技术方法展示部署与检查'};if(request.logTitle==='方案扩写-一致性审计')return {conflicts:[]};throw Error('禁止真实模型请求：'+request.logTitle);};ai.getImageModelAvailability=()=>({available:true});let failFirstImage=true;ai.generateImage=async()=>{if(failFirstImage){failFirstImage=false;throw Error('模拟图片服务暂时不可用');}const file=${JSON.stringify(path.join(root,'test-image.png'))};require('node:fs').writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=','base64'));return {file_path:file,asset_url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII='};};return ai;}};return value;};`,'utf8');
 const windows=process.platform==='win32';
 const reuseDevServer=process.env.YIBIAO_REUSE_DEV_SERVER==='1';
 const rendererOrigin=new URL(reuseDevServer&&process.env.ELECTRON_RENDERER_URL||'http://127.0.0.1:5173').origin;
 const child=spawn(reuseDevServer?require('electron'):(windows?(process.env.ComSpec||'cmd.exe'):'npm'),reuseDevServer?['.']:(windows?['/d','/s','/c','npm.cmd run dev']:['run','dev']),{cwd:client,env:{...process.env,...(reuseDevServer?{ELECTRON_RENDERER_URL:rendererOrigin}:{}),YIBIAO_USER_DATA_DIR:root,NODE_OPTIONS:'--require '+JSON.stringify(hook.replace(/\\/g,'/'))},stdio:['ignore','pipe','pipe'],detached:!windows});
 let log='';for(const s of [child.stdout,child.stderr])s.on('data',data=>{log=(log+data).slice(-20000);});
 let socket;
 async function wait(check,label){for(let i=0;i<150;i++){if(await check())return;await delay(200);}throw Error('超时 '+label+'\n'+log);}
 try{
  let page;
  await wait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+port+'/json')).json()).find(p=>p.type==='page'&&p.url.startsWith(rendererOrigin+'/'));return page;}catch{return false;}},'Electron窗口');
  socket=new WebSocket(page.webSocketDebuggerUrl);await once(socket,'open');let seq=0;
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const listener=event=>{const v=JSON.parse(event.data);if(v.id!==id)return;socket.removeEventListener('message',listener);if(v.error||v.result?.exceptionDetails)reject(Error(JSON.stringify(v)));else resolve(v.result);};socket.addEventListener('message',listener);socket.send(JSON.stringify({id,method,params}));});
  socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.method==='Runtime.exceptionThrown')console.error('Renderer异常',JSON.stringify(data.params));});await send('Runtime.enable');await send('Page.bringToFront');await send('Emulation.setFocusEmulationEnabled',{enabled:true});
  const evaluate=async expression=>{try{return (await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;}catch(error){throw Error(expression.slice(0,220)+'\n'+error.message)}};
  await wait(()=>evaluate('Boolean(window.yibiao?.factory&&document.querySelector("#root")?.children.length)'),'Renderer及preload');
  const limited = await evaluate("window.yibiao.getLatestVersion('auto')");
  assert(limited.syncPending && limited.retryAt > Date.now() && !limited.download_url);
  assert.match(limited.syncMessage,/GitHub.*1[.]2[.]3.*GitCode.*429/);
  assert(!log.includes("Error occurred in handler for 'app:get-latest-version'"));
  const history = await evaluate("window.yibiao.getReleaseHistory('github')");
  assert.deepEqual(history.map(item => item.version), ['1.2.3']);
  console.log('正式版更新历史与限流回退通过', limited.syncMessage);
  await evaluate('(async()=>{const c=await window.yibiao.config.load();c.text_model_presets.entries.push({id:"fixture-model",name:"分节验收",models:[],config:{provider:"custom",base_url:"http://127.0.0.1:1/v1",model_name:"chapter-test",api_key:"fixture"}});c.skill_settings={...c.skill_settings,skills:{...c.skill_settings?.skills,"technical-diagram":{enabled:true},"word-optimization":{enabled:true}}};c.image_model={...c.image_model,status:"available"};await window.yibiao.config.save(c);})()');
  const project=await evaluate("window.yibiao.technicalPlan.createProject({workflowKind:'existing-plan-expansion',projectName:'独立扩写设置回归'})");
  const projectId=project.project.id;
  await evaluate(`(async()=>{const p={workflowKind:'existing-plan-expansion',projectId:${JSON.stringify(projectId)}};await window.yibiao.technicalPlan.importTenderDocument(p);const loadViteModule=name=>{const resource=performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name));if(!resource)throw Error('未找到已加载的模块 '+name);return import(resource.name);};const {default:React}=await loadViteModule('react.js');const {default:ReactDOM}=await loadViteModule('react-dom_client.js');const {Provider:TooltipProvider}=await loadViteModule('@radix-ui_react-tooltip.js');const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');const {default:Page}=await import('/src/features/technical-plan/pages/PlanExpansionPage.tsx');document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='expansion-smoke';el.className='modern-shell';el.style.cssText='height:100vh;display:block;padding:20px;box-sizing:border-box';document.body.append(el);window.__expansionRoot=ReactDOM.createRoot(el);window.__mountExpansion=()=>window.__expansionRoot.render(React.createElement(Providers,null,React.createElement(TooltipProvider,null,React.createElement(Page,{projectId:p.projectId,projectName:'独立扩写设置回归',onBack:()=>{}}))));localStorage.setItem('yudubid-ui-appearance','modern');document.documentElement.dataset.uiAppearance='modern';window.__mountExpansion();})()`);
  const clickAction = async (selector, label) => {
    const target = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent.includes(${JSON.stringify(label)}))`;
    await wait(()=>evaluate(`Boolean(${target})`), '等待按钮 '+label);
    await evaluate(`${target}.click()`);
  };
  const takeFigureShot = async name => {
    const shot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,name+'.png'),Buffer.from(shot.data,'base64'));
  };
  const commandButtons = '.modern-workflow-command';
  await wait(()=>evaluate('!document.querySelector(".modern-workflow-command.is-primary")?.disabled && Boolean(document.querySelector(".plan-expansion-import-panel"))'),'已导入技术要求');
  // 单节和多节共用重试弹窗。使用独立组件验证编辑、切换和确认，不发起真实请求。
  const beforeRetry = await evaluate('[document.documentElement.dataset.uiAppearance,document.documentElement.dataset.uiTheme]');
  for (const [appearance,theme,count] of [['classic','classic',1],['modern','dark',8]]) {
    await send('Emulation.setDeviceMetricsOverride',{width:1040,height:720,deviceScaleFactor:1,mobile:false});
    await evaluate(`(async()=>{
      const dep = name => import(performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name)).name);
      const {default:React}=await dep('react.js'),{default:DOM}=await dep('react-dom_client.js');
      const {default:Dialog}=await import('/src/features/technical-plan/components/ExpansionFigureRetry.tsx');
      const host=document.body.appendChild(document.createElement('div'));
      const root=DOM.createRoot(host);
      window.closeRetry=()=>{root.unmount();host.remove();};
      document.documentElement.dataset.uiAppearance=${JSON.stringify(appearance)};
      document.documentElement.dataset.uiTheme=${JSON.stringify(theme)};
      const rows=Array.from({length:${count}},(_,i)=>({id:String(i),title:'第'+(i+1)+'章 内部信息交互设计',
        content:'甲、乙、丙、丁',direction:'四大模块为甲、乙、丙、丁。模块内部包括一、二、三、四、五、六、七、八。绘制模块之间的信息交互图。',
        previous:'collaboration',svgMode:'scenarioPanorama',paired:false}));
      root.render(React.createElement(Dialog,{plan:{rows,description:'保留现有正文和图片。会调用文本模型。'},
        onCancel:window.closeRetry,onConfirm:result=>{window.retryResult=result;window.closeRetry();}}));
    })()`);
    const dialog='.figure-retry-dialog';
    await wait(()=>evaluate('!!document.querySelector(".figure-retry-dialog textarea")'),'重试允许检查原图型与本次绘图方向');
    await delay(200);
    assert(await evaluate(`(()=>{const el=document.querySelector('.figure-retry-dialog'),box=el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight+1 && el.scrollWidth<=el.clientWidth+1 && el.innerText.includes('协作图') && el.innerText.includes('综合业务场景全景图')})()`));
    await takeFigureShot('retry-'+appearance);
    await clickAction(dialog+' button','使用多模块信息交互图');
    const editRetry=direction=>evaluate(`(()=>{const t=document.querySelector('.figure-retry-dialog textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,${JSON.stringify(direction)});
      t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await editRetry('参与方为甲、乙、丙、丁、戊、己、庚。绘制交互图。');
    await wait(()=>evaluate(`document.querySelector('.figure-retry-dialog .primary-action').disabled && document.querySelector('.figure-retry-dialog [role=alert]')?.textContent.includes('7 个参与方')`),'参与方超限禁止提交');
    await editRetry('围绕甲、乙、丙、丁，绘制交互图。');
    if(count>1) await clickAction(dialog+' .expansion-plan-list button','第2章');
    await clickAction(dialog+' .primary-action','确认重试');
    await wait(()=>evaluate('!document.querySelector(".figure-retry-dialog")'),'确认后关闭重试弹窗');
    const rows=await evaluate('window.retryResult');
    assert.deepEqual(rows[0],{id:'0',direction:'围绕甲、乙、丙、丁，绘制交互图。',svgMode:'moduleExchange'});
    if(count>1) assert.equal(rows[1].svgMode,'scenarioPanorama');
  }
  await evaluate(`[document.documentElement.dataset.uiAppearance,document.documentElement.dataset.uiTheme]=${JSON.stringify(beforeRetry)}`);
  await send('Emulation.clearDeviceMetricsOverride');
  console.log('通过：单节、多节 SVG 重试图型、绘图方向与参与方检查');
  await clickAction(commandButtons, '下一步');
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-bid-analysis-heading"))'),'进入技术要求解析');
  assert(await evaluate('document.querySelector(".modern-workflow-command.is-primary").disabled'),'未开始解析时禁止进入原方案与目录');
  await clickAction('.modern-bid-analysis-heading button', '开始解析');
  await wait(()=>evaluate('document.querySelector(".modern-bid-analysis-counts b")?.textContent==="1"'),'模拟 1 / 5 解析成功');
  assert(await evaluate('document.querySelector(".modern-workflow-command.is-primary").disabled'),'仅完成一项时下一步仍禁用');
  assert(await evaluate('[...document.querySelectorAll(".modern-workflow-command")].find(el=>el.textContent.includes("导入 DOCX")).disabled'),'解析中禁止从导入原稿绕过');
  await evaluate('document.querySelector(".modern-workflow-stage-picker").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-workflow-stage-popover"))'),'打开启象流程导航');
  assert(await evaluate('[...document.querySelectorAll(".modern-workflow-stage-popover nav button")].slice(2).every(el=>el.disabled)'),'解析中启象不能跳到后续步骤');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  const setAppearance = mode => evaluate(`(() => {
    const mode=${JSON.stringify(mode)};
    localStorage.setItem('yudubid-ui-appearance',mode);
    document.documentElement.dataset.uiAppearance=mode;
    document.querySelector('#expansion-smoke').className=mode==='modern'?'app-shell modern-shell':'app-shell';
    window.__mountExpansion();
  })()`);
  await setAppearance('classic');
  await wait(()=>evaluate('Boolean(document.querySelector(".classic-expansion-steps"))'),'切换守矩验证解析门槛');
  assert(await evaluate('document.querySelector(".floating-toolbar .is-primary").disabled && [...document.querySelectorAll(".classic-expansion-steps button")].slice(2).every(el=>el.disabled)'),'守矩也禁止下一步和跳步');
  await setAppearance('modern');
  fs.writeFileSync(releaseAnalysis, '', 'utf8');
  await wait(()=>evaluate('document.querySelector(".modern-bid-analysis-counts b")?.textContent==="5" && !document.querySelector(".modern-workflow-command.is-primary").disabled'),'全部解析成功才解锁下一步');
  await clickAction(commandButtons, '下一步');
  await wait(()=>evaluate('Boolean(document.querySelector(".plan-expansion-empty"))'),'进入原方案与目录');
  await clickAction(commandButtons, '导入 DOCX');
  await wait(()=>evaluate('Boolean(document.querySelector(".ant-tree"))'),'通过页面导入原稿并显示目录树');
  for(const theme of ['classic','aurora','dark']) {
    await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(theme));
    const controls=await evaluate(`(async () => {
      const input=document.querySelector('.expand-chapter-tools input'), button=document.querySelector('.expand-chapter-toggle');
      await Promise.allSettled(button.getAnimations().filter(a=>a.transitionProperty==='background-color').map(a=>a.finished));
      const style=getComputedStyle(button), inputBox=input.getBoundingClientRect(), buttonBox=button.getBoundingClientRect();
      return { topGap:Math.abs(inputBox.top-buttonBox.top), horizontalGap:buttonBox.left-inputBox.right,
        radius:style.borderRadius, background:style.backgroundColor };
    })()`);
    assert(controls.topGap<2 && controls.horizontalGap>0 && controls.radius==='6px' &&
      controls.background==='rgba(0, 0, 0, 0)',theme+' 目录工具栏 '+JSON.stringify(controls));
    const shot=await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'outline-'+theme+'.png'),Buffer.from(shot.data,'base64'));
  }
  await evaluate('document.querySelector(".expand-chapter-toggle").click()');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-treenode[role=treeitem]").length===1'),'收起全部');
  await evaluate('document.querySelector(".expand-chapter-toggle").click()');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-treenode[role=treeitem]").length===2'),'展开全部');
  const stage=async label=>{await evaluate('document.querySelector(".modern-workflow-stage-picker").click()');await delay(80);await evaluate('[...document.querySelectorAll(".modern-workflow-stage-popover button")].find(el=>el.textContent.includes('+JSON.stringify(label)+')).click()');await delay(150);};
  await stage('技术要求解析');
  assert.equal(await evaluate('document.querySelector(".modern-bid-analysis-heading h2").textContent'),'技术要求解析');
  assert(await evaluate('document.querySelector(".modern-workflow-stage-picker").textContent.includes("2 / 6")'));
  await stage('已有章节');
  await wait(() => evaluate('Boolean(document.querySelector(".expansion-reading-workspace table"))'), '首次读取原稿章节');
  const selectOriginal = async title => {
    await evaluate(`[...document.querySelectorAll('.expansion-reading-workspace .expand-chapter-title')].find(node => node.textContent === ${JSON.stringify(title)}).click()`);
    await wait(() => evaluate(`document.querySelector('.expansion-reading-workspace .content-word-page h1')?.textContent === ${JSON.stringify(title)} && !document.querySelector('.expansion-reading-body [role=status]')`), '切换原稿章节 '+title);
  };
  await selectOriginal('验收方案');
  const readsBeforeRevisit = fs.readFileSync(previewReads, 'utf8');
  await selectOriginal('实施方案');
  await selectOriginal('验收方案');
  assert.equal(fs.readFileSync(previewReads, 'utf8'), readsBeforeRevisit, '回访缓存章节不重复请求 Main 或重新传输原稿');
  await stage('事实大纲');
  await evaluate('[...document.querySelectorAll(".modern-facts-overview button")].find(el=>el.textContent==="开始解析").click()');
  await wait(()=>evaluate('document.querySelector(".modern-facts-page")?.textContent.includes("未提取到明确事实")'),'空事实大纲正常完成，允许继续');
  assert(await evaluate('!document.querySelector(".modern-facts-notices")'),'可选事实大纲不显示必填提醒');
  await stage('选择章节扩写');
  await wait(()=>evaluate('Boolean(document.querySelector(".modern-expand-settings"))'),'共享扩写参数');
  await clickAction('.modern-workflow-command', '导出方案');
  await wait(() => evaluate(`document.querySelector('.app-action-dialog-card')?.textContent.includes('尚未扩写任何章节')`), '未扩写时先显示确认提示');
  assert(await evaluate(`!document.querySelector('.bid-export-choice-list')`), '确认前不进入格式选择');
  await clickAction('.app-action-dialog-actions button', '返回扩写');
  await wait(() => evaluate(`!document.querySelector('.app-action-dialog-card')`), '取消后返回扩写页面');
  const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');
  const exportTemplate = cloneDefaultBidExportTemplate();
  exportTemplate.auto_numbering_enabled = false;
  await evaluate(`window.yibiao.bidTemplates.create(${JSON.stringify(exportTemplate)})`);
  fs.writeFileSync(releaseSave, '', 'utf8');
  for (const mode of ['原方案格式', '模板管理中的模板', '优化排版', '基础格式']) {
    const file = path.join(root, '未扩写-'+mode+'.docx');
    fs.writeFileSync(exportTarget,file,'utf8');
    await clickAction('.modern-workflow-command','导出方案');
    await wait(() => evaluate(`document.querySelector('.app-action-dialog-card')?.textContent.includes('尚未扩写任何章节')`), '再次确认尚未扩写');
    await clickAction('.app-action-dialog-actions button','继续导出');
    await wait(() => evaluate(`Boolean(document.querySelector('.bid-export-choice-list'))`), '确认后进入格式选择');
    if(mode!=='原方案格式') await clickAction('.bid-export-choice',mode);
    await clickAction('.bid-export-choice-card button','继续导出');
    await wait(() => evaluate(`document.querySelector('.expansion-word-export-path')?.textContent === ${JSON.stringify(file)}`),'未扩写时正常导出'+mode);
    assert(fs.existsSync(file));
    if(mode==='原方案格式') assert.deepEqual(fs.readFileSync(file),fs.readFileSync(sourceDocx),'未扩写的原格式导出完整保留原稿');
    else {
      const xml = new (require('adm-zip'))(file).readAsText('word/document.xml');
      assert(xml.includes('原有验收内容'), mode+'包含原稿正文');
      assert.match(xml, /<w:tbl>.*?原稿表格内容.*?<\/w:tbl>/s, mode+'保留可编辑表格');
      assert.match(xml, /<w:drawing>.*?r:embed=/s, mode+'保留内嵌图片');
      assert(!xml.includes('[原有表格]'), mode+'不写入摘要占位符');
    }
    await clickAction('.expansion-word-export-dialog .app-dialog-actions button','关闭');
  }
  fs.unlinkSync(exportTarget);fs.unlinkSync(releaseSave);
  for(const text of ['所选小节目标字数','补充表格','Mermaid 图','HTML 配图','技术图谱','AI 生图','高级设置'])assert((await evaluate('document.querySelector(".modern-expand-settings").innerText')).includes(text),text+' 参数存在');
  assert.equal(await evaluate('document.querySelector("input[aria-label=所选小节目标字数]").value'),'0','不再显示固定600字设置');
  assert.equal(await evaluate('Boolean(document.querySelector(".plan-expansion-section-options"))'),false);
  assert.equal(await evaluate('Boolean(document.querySelector(".plan-expansion-steps"))'),false,'大块步骤导航改用同款流程选择器');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-treenode[role=treeitem]").length===2'),'原稿两级章节');
  await evaluate('document.querySelector(".ant-tree-switcher").click()');await delay(400);
  assert.equal(await evaluate('document.querySelectorAll(".ant-tree-treenode[role=treeitem]").length'),1,'折叠子章节');
  await evaluate('document.querySelector(".ant-tree-switcher").click()');await delay(400);
  const searchChapters = text => evaluate(`(() => {
    const field = document.querySelector('.expand-chapter-tools input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(text)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await searchChapters('验收方案');
  await wait(()=>evaluate('document.querySelector(".modern-expand-select-tools").innerText.includes("全选搜索结果")'),'搜索范围');
  await clickAction('.modern-expand-select-tools button','全选搜索结果');
  await wait(()=>evaluate('document.querySelector(".expansion-selection-count strong").textContent==="1"'),'仅勾选搜索匹配项');
  await clickAction('.modern-expand-select-tools button','清空选择');
  await searchChapters('');
  await wait(()=>evaluate('document.querySelector(".modern-expand-select-tools").innerText.includes("全部选择")'),'恢复全选');
  await evaluate('document.querySelector(".ant-tree-checkbox").click()');await delay(100);
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-checkbox-checked").length===2'),'勾选父节同步选中下级');
  const setParentMode = async (selector,value,count) => {
    await evaluate(`(() => { const field=document.querySelector(${JSON.stringify(selector)});
      field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await wait(()=>evaluate(`document.querySelector('.expansion-selection-count b').textContent==='处理 ${count} 节'`),'上级策略 '+value);
  };
  await setParentMode('select[aria-label=上级目录正文]','leaves',1);
  await setParentMode('.expansion-parent-mode','write',2);
  await setParentMode('.expansion-parent-mode','default',1);
  await setParentMode('select[aria-label=上级目录正文]','all',2);
  await setParentMode('.expansion-parent-mode','skip',1);
  await setParentMode('.expansion-parent-mode','default',2);
  await setParentMode('select[aria-label=上级目录正文]','auto',2);
  await evaluate('document.querySelector(".expand-chapter-toggle").click()');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-checkbox").length===1'),'折叠下级');
  await evaluate('document.querySelector(".ant-tree-checkbox").click()');
  await wait(()=>evaluate('document.querySelector(".expansion-selection-count strong").textContent==="0"'),'取消父节同步取消折叠的下级');
  await evaluate('document.querySelector(".ant-tree-checkbox").click()');
  await wait(()=>evaluate('document.querySelector(".expansion-selection-count").textContent.includes("1 个小节 · 1 个上级目录 · 处理 2 节")'),'折叠时选中整章');
  await evaluate('document.querySelector(".expand-chapter-toggle").click()');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-checkbox-checked").length===2'),'展开后保留选择');
  await evaluate('document.querySelectorAll(".ant-tree-checkbox")[1].click()');
  await wait(()=>evaluate('document.querySelector(".expansion-selection-count b").textContent==="处理 1 节"'),'下级可独立取消');
  await evaluate('document.querySelector(".expansion-descendants").click()');
  await wait(()=>evaluate('document.querySelectorAll(".ant-tree-checkbox-checked").length===2'),'显式选择全部下级');
  const editPlan = async (selector,value) => evaluate(`(() => {
    const field=document.querySelector('.expansion-task-dialog '+${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,${JSON.stringify(value)});
    field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
  })()`);
  const confirmTask = () => clickAction('.expansion-task-dialog .app-dialog-actions button','确认开始');
  async function setBatchOptions(mode,direction) {
    await evaluate(`(() => {
      const select=document.querySelector('select[aria-label=已有扩写正文]');
      select.value=${JSON.stringify(mode)};
      select.dispatchEvent(new Event('change',{bubbles:true}));
      const field=document.querySelector('textarea[aria-label=扩写方向]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(direction)});
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await delay(100);
  }
  const mainPicker='.modern-expand-settings .figure-kind-trigger[aria-label=图型]';
  const selectVisioType = async (selector, name, type) => {
    await evaluate(`document.querySelector('${selector}').click()`);
    await wait(()=>evaluate('!!document.querySelector(".visio-kind-dialog input")'),'Visio 图型库');
    await evaluate(`(()=>{const el=document.querySelector('.visio-kind-dialog input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${name}');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(()=>evaluate(`!!document.querySelector('.visio-kind-dialog button[value=${type}]')`),'Visio 搜索 '+name);
    await evaluate(`document.querySelector('.visio-kind-dialog button[value=${type}]').click()`);
    await wait(()=>evaluate('!document.querySelector(".visio-kind-dialog")'),'应用 Visio 图型');
  };
  await evaluate('document.querySelector(".modern-expand-settings .vector-modes button[value=visio]").click()');
  const visioPicker='.modern-expand-settings .vector-settings .figure-kind-trigger';
  await wait(()=>evaluate(`document.querySelector('${visioPicker}')?.innerText.includes('智能生成')`),'仅 Visio 图型入口');
  await selectVisioType(visioPicker,'架构','architecture');
  await clickAction('.modern-expand-controls button','开始扩写');
  await wait(()=>evaluate('document.querySelectorAll(".expansion-plan-list button").length===2'),'Visio 逐节确认');
  await clickAction('.expansion-plan-list button','验收方案');
  await selectVisioType('.expansion-plan-svg .figure-kind-trigger','时序','sequence');
  await wait(()=>evaluate('document.querySelector("select[aria-label=本节配图]").value==="visio"'),'仅所选章节指定 Visio');
  await clickAction('.expansion-plan-list button','实施方案');
  await clickAction('.expansion-plan-list button','验收方案');
  assert(await evaluate('document.querySelector(".expansion-plan-svg button").textContent.includes("时序")'));
  await clickAction('.expansion-task-dialog .app-dialog-actions button','返回调整');
  await wait(()=>evaluate('!document.querySelector(".expansion-task-dialog")'),'取消 Visio 确认');
  assert(await evaluate(`document.querySelector('${visioPicker}').innerText.includes('架构')`));
  await evaluate('document.querySelector(".modern-expand-settings .vector-modes button[value=svg]").click()');
  console.log('通过 仅 Visio 默认图型、逐节覆盖与取消隔离');
  await clickAction(mainPicker,'自动匹配');
  await clickAction('.figure-kind-results button[value=cycle]','闭环流程图');
  await setBatchOptions('replace','实施方案这一级概述为500字。验收方案说明交付要求。全篇请补充验收依据。');
  await clickAction('.modern-expand-controls button','开始扩写');
  await wait(()=>evaluate('document.querySelectorAll(".expansion-plan-list button").length===2'),'逐节核对扩写任务');
  assert(await evaluate('!document.querySelector(".expansion-task-dialog [aria-label=本节正文模型]")'));
  await clickAction('.expansion-plan-list button','验收方案');
  await clickAction('.expansion-plan-list button','实施方案');
  assert.equal(await evaluate('document.querySelector(".expansion-plan-options input").value'),'500');
  assert.equal(await evaluate('document.querySelector("select[aria-label=本节配图]").value'),'none');
  assert.equal(await evaluate('document.querySelector("select[aria-label=本节表格]").value'),'none');
  assert(await evaluate('document.querySelector(".expansion-plan-editor p").textContent.includes("保留 0 字")'));
  assert(await evaluate('document.querySelector(".expansion-plan-editor").textContent.includes("重写概述")'));
  const picker='.expansion-plan-svg .figure-kind-trigger';
  await clickAction(picker,'选择图型并配图');
  await wait(()=>evaluate('document.querySelector(".figure-kind-results [aria-pressed=true]")?.value==="cycle"'),'概述开启配图时沿用全局图型');
  await clickAction('.figure-kind-groups button','软件与系统');
  await clickAction('.figure-kind-results button[value=useCase]','用例图');
  await wait(()=>evaluate('document.querySelector(".expansion-plan-svg button")?.textContent==="用例图"'),'单节覆盖选择');
  assert.equal(await evaluate('document.querySelector("select[aria-label=本节配图]").value'),'svg');
  await clickAction('.expansion-plan-list button','验收方案');
  assert(await evaluate('document.querySelector(".expansion-plan-svg").textContent.includes("闭环流程图")'),'另一节保留全局图型');
  await clickAction('.expansion-plan-list button','实施方案');
  await clickAction(picker,'用例图');
  await wait(()=>evaluate('document.querySelector(".figure-kind-results [aria-pressed=true]")?.value==="useCase"'),'重新进入仍定位单节图型');
  await clickAction('.figure-kind-dialog .app-dialog-close','');
  await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog")'),'关闭选图保留确认窗');
  await editPlan('select[aria-label=本节配图]','none');
  await editPlan('textarea','按阶段写清交付范围。');
  await clickAction('.expansion-plan-ai button','AI 解析本节方向');
  await wait(()=>evaluate('Boolean(document.querySelector(".expansion-plan-suggestion"))'),'查看模型建议');
  assert.equal(await evaluate('document.querySelector(".expansion-plan-direction textarea").value'),'按阶段写清交付范围。');
  await clickAction('.expansion-plan-suggestion button','采用建议');
  await editPlan('input[type=number]','720');
  await editPlan('select[aria-label=本节配图]','none');
  await editPlan('select[aria-label=本节表格]','none');
  await editPlan('textarea','原方向拟写 800 字概述，绘制数据流图，针对每条连线用表格解释。');
  assert.equal(await evaluate('document.querySelector(".expansion-plan-options input").value'),'720');
  assert.equal(await evaluate('document.querySelector("select[aria-label=本节配图]").value'),'none');
  assert.equal(await evaluate('document.querySelector("select[aria-label=本节表格]").value'),'none');
  await editPlan('textarea','按阶段说明交付范围和验收依据。');
  await editPlan('input[type=number]','500');
  await clickAction('.expansion-plan-list button','验收方案');
  await editPlan('textarea','说明各方的数据流向，绘制数据流图，针对每条连线用表格解释。');
  const previewCount = await evaluate(`Number(document.querySelector('.expansion-plan-editor p').innerText.match(/保留 ([0-9,]+)/)[1].replaceAll(',',''))`);
  await clickAction('.expansion-plan-list button','实施方案');
  const overviewCount = await evaluate(`Number(document.querySelector('.expansion-plan-editor p').innerText.match(/保留 ([0-9,]+)/)[1].replaceAll(',',''))`);
  await clickAction('.expansion-plan-list button','验收方案');
  await editPlan('input[type=number]',String(5500-previewCount-overviewCount));
  await wait(()=>evaluate('document.querySelector(".expansion-plan-total").textContent.includes("6,000")'),'各节目标合计包含原稿');
  assert.equal(await evaluate('document.querySelector(".expansion-plan-options select").value'),'flow');
  await clickAction('.expansion-plan-list button','实施方案');
  assert.equal(await evaluate('document.querySelector(".expansion-plan-direction textarea").value'),'按阶段说明交付范围和验收依据。');
  await wait(()=>evaluate('![...document.querySelectorAll(".app-toast")].some(el=>el.getBoundingClientRect().height>0)'),'等待先前提示关闭');
  for (const [theme,width] of [['classic',1400],['aurora',1000],['dark',1512],['dark',660]]) {
    await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(theme));
    await send('Emulation.setDeviceMetricsOverride',{width,height:width===660?640:882,deviceScaleFactor:1,mobile:false});
    await delay(160);
    assert(await evaluate(`(() => {
      const dialog=document.querySelector('.expansion-task-dialog');
      const action=dialog.querySelector('.primary-action').getBoundingClientRect();
      return dialog.scrollWidth<=dialog.clientWidth && action.bottom<=innerHeight;
    })()`),'确认弹窗可操作 '+theme+width);
    const shot=await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'expansion-confirm-'+theme+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await clickAction('.expansion-task-dialog .app-dialog-actions button','返回调整');
  await wait(()=>evaluate('!document.querySelector(".expansion-task-dialog")'),'取消核对不启动');
  assert(!await evaluate('document.querySelector("[data-expansion-status]")?.textContent'));
  await clickAction(mainPicker,'闭环流程图');
  await clickAction('.figure-kind-auto','按标题与正文匹配');
  await setBatchOptions('append','');

  await wait(()=>evaluate(`(async()=> (await window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:${JSON.stringify(projectId)}})).contentGenerationRuntime?.draft?.selected.length===2)()`),'项目草稿自动落盘');
  const checkStyleFields = async name => {
    await evaluate(`(() => {
      const fold = document.querySelector('.svg-style-fold');
      fold.open = true;
      fold.scrollIntoView({block:'center'});
    })()`);
    await delay(200);
    const metrics = await evaluate(`(() => {
      const panel = document.querySelector('.svg-style-fields');
      return {width:panel.clientWidth, overflow:panel.scrollWidth-panel.clientWidth,
        looks:panel.querySelectorAll('.svg-look-options button').length,
        heights:[...panel.querySelectorAll('select')].map(el=>el.offsetHeight),
        color: panel.querySelector('input[type=color]').offsetHeight};
    })()`);
    console.log(name, 'SVG 设置尺寸', JSON.stringify(metrics));
    assert(metrics.width && metrics.overflow<=1 && metrics.heights.length===6 && metrics.looks===4 &&
      metrics.heights.every(h=>h>=30 && h<=40) && metrics.color<=40, 'SVG 版式控件高度和宽度');
    const shot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'figure-style-'+name+'.png'),Buffer.from(shot.data,'base64'));
    await evaluate('document.querySelector(".svg-style-fold").open=false');
  };
  for(const appearance of ['modern','classic']) {
    await evaluate('localStorage.setItem("yudubid-ui-appearance",'+JSON.stringify(appearance)+');document.documentElement.dataset.uiAppearance='+JSON.stringify(appearance)+';document.querySelector("#expansion-smoke").className='+JSON.stringify(appearance==='modern'?'app-shell modern-shell':'app-shell')+';window.__mountExpansion()');await delay(120);
    if (appearance === 'modern') {
      assert(await evaluate('(()=>{const h=document.querySelector(".modern-workflow-heading").getBoundingClientRect(),body=document.querySelector(".modern-expand-workspace").getBoundingClientRect();return h.height<76&&body.height>innerHeight*.6&&body.bottom<=innerHeight})()'),'启象保留紧凑页头及双栏工作区');
      assert(await evaluate(`(() => {
        const workspace = document.querySelector('.modern-expand-workspace');
        const buttons = [...workspace.querySelectorAll('.expand-panel-switch')];
        return workspace.clientWidth > 680 && buttons.length === 2 && buttons.every(button => !button.offsetWidth)
          && workspace.querySelector('.expansion-settings-head h3').offsetWidth > 0;
      })()`), '双栏布局显示参数标题，隐藏两个窄屏切换按钮');
      assert(await evaluate('!document.querySelector(".classic-expansion-workflow") && Boolean(document.querySelector(".modern-workflow-stage-picker"))'),'启象使用流程选择器');
    } else {
      assert(await evaluate('!document.querySelector(".modern-workflow-layout") && Boolean(document.querySelector(".technical-project-context"))'),'守矩使用项目卡片');
      assert.equal(await evaluate('document.querySelectorAll(".classic-expansion-steps button").length'),6,'守矩直接展示所有步骤');
      assert(await evaluate('document.querySelector(".classic-expansion-steps [aria-current=step]").textContent.includes("选择章节扩写")'),'步骤切换保留当前进度');
      assert(await evaluate(`(() => {
        const workspace=document.querySelector('.classic-expansion-workflow').getBoundingClientRect();
        const toolbar=document.querySelector('.classic-expansion-workflow .floating-toolbar');
        const bounds=toolbar.getBoundingClientRect();
        const groups=[...toolbar.querySelectorAll('.floating-toolbar-group')];
        const reset=groups[0]?.querySelector('button');
        return Math.abs(bounds.left+bounds.width/2-workspace.left-workspace.width/2)<2 &&
          reset?.textContent==='重置' && reset.classList.contains('is-danger') &&
          ![...document.querySelectorAll('.technical-project-actions button')].some(button=>button.textContent==='重置');
      })()`),'守矩工具条默认居中，重置独立分组');
      for (let index=0;index<6;index++) {
        await evaluate(`document.querySelectorAll('.classic-expansion-steps button')[${index}].click()`);
        const expected=String(index+1).padStart(2,'0');
        await wait(()=>evaluate(`document.querySelector('.classic-expansion-steps [aria-current=step] span')?.textContent===${JSON.stringify(expected)}`),'守矩当前步骤 '+expected);
        assert(await evaluate(`![...document.querySelectorAll('.plan-expansion-page .section-kicker')].some(element=>/^STEP\\s+\\d+/.test(element.textContent))`),'第 '+expected+' 步正文没有其他流程的编号');
        if (index===1) assert.equal(await evaluate('document.querySelector(".bid-analysis-command-bar strong").textContent'),'技术要求解析');
        if (index===3) assert.equal(await evaluate('document.querySelector(".global-facts-command-bar strong").textContent'),'事实大纲');
      }
      await evaluate('[...document.querySelectorAll(".floating-toolbar button")].find(el=>el.textContent==="上一步").click()');
      await wait(()=>evaluate('document.querySelector(".classic-expansion-steps [aria-current=step]").textContent.includes("已有章节")'),'守矩工具条前往上一步');
      await evaluate('[...document.querySelectorAll(".floating-toolbar button")].find(el=>el.textContent==="下一步").click()');
      await wait(()=>evaluate('Boolean(document.querySelector(".classic-expansion-card"))'),'守矩工具条返回扩写设置');
      assert(await evaluate('document.querySelectorAll(".ant-tree-checkbox-checked").length===2'),'步骤往返保留所选章节');
    }
    assert(await evaluate(`(() => {
      const controls = [...document.querySelectorAll('.expansion-select')].filter(el => el.offsetWidth);
      return controls.length > 0 && controls.every(el => {
        const box = el.querySelector('select').getBoundingClientRect();
        const arrow = el.querySelector('svg').getBoundingClientRect();
        return box.height >= 28 && box.height <= 40 && arrow.width > 0 &&
          arrow.left >= box.left && arrow.right <= box.right && Math.abs(arrow.top + arrow.height / 2 - box.top - box.height / 2) < 2;
      });
    })()`), appearance + ' 扩写下拉框高度与箭头居中');
    await evaluate('document.querySelector(".expand-chapter-preview").click()');
    await wait(()=>evaluate('Boolean(document.querySelector(".expansion-original-modal table"))'),appearance+' 原稿表格预览');
    assert(await evaluate('Boolean(document.querySelector(".expansion-original-modal img"))'),appearance+' 原稿图片预览');
    const paper = await evaluate(`(() => {
      const page = document.querySelector('.expansion-original-modal .content-word-page');
      return { background: getComputedStyle(page).backgroundColor, heading: page.querySelector('h1').textContent,
        close: Boolean(document.querySelector('.expansion-original-modal .content-word-dialog-head button')) };
    })()`);
    assert.deepEqual(paper, { background: 'rgb(255, 255, 255)', heading: '实施方案', close: true }, appearance + ' Word 白纸版式');

    assert(await evaluate('[...document.querySelectorAll(".expansion-rewrite button:enabled")].some(el => el.textContent==="扩写本节")'),'纯原稿章节可首次扩写');
    await takeFigureShot('section-first-'+appearance);
    await clickAction('.expansion-rewrite button','扩写本节');
    await wait(()=>evaluate('!!document.querySelector(".expansion-rewrite textarea")'),'指定本节扩写方向');
    const setRewriteScope = value => evaluate(`(() => {
      const select=document.querySelector('.expansion-rewrite [aria-label=重新扩写范围]');
      select.value='${value}';
      select.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await setRewriteScope('tree');
    assert(await evaluate('!document.querySelector(".expansion-rewrite [aria-label=本节正文模型]")'));
    assert(await evaluate(`(() => {
      const footer=document.querySelector('.expansion-rewrite');
      const button=footer.querySelector('button.secondary-action');
      footer.scrollTop=footer.scrollHeight;
      const rect=button.getBoundingClientRect();
      return footer.scrollWidth<=footer.clientWidth+1 && button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
    })()`),appearance+' 重写设置可滚动至取消按钮');
    await takeFigureShot('chapter-rewrite-'+appearance);
    await setRewriteScope('current');
    await clickAction('.expansion-rewrite button','取消');
    await clickAction('.expansion-rewrite button','配图管理');
    await wait(()=>evaluate('!!document.querySelector(".figure-editor .figure-edit-action") && document.querySelector(".figure-editor-preview img")?.naturalWidth>0'),'Word 原图与本地 SVG 关联');
    await delay(250);
    const originalLayout=await evaluate(`(()=>{const width=c=>document.querySelector(c).getBoundingClientRect().width;
      const media=document.querySelector('.figure-editor-media').getBoundingClientRect();
      const settings=document.querySelector('.figure-editor-settings').getBoundingClientRect();
      return {width:width('.bid-figure-dialog'),sideBySide:media.right<=settings.left};
    })()`);
    assert(originalLayout.sideBySide && originalLayout.width>900,'纯原稿章节也使用双栏宽窗');
    await takeFigureShot('chapter-original-'+appearance);
    await clickAction('.figure-editor-picker .figure-edit-action','编辑图形');
    await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0'),'打开原稿中的技术路线图');
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".svg-original-text input")].map(el=>el.value).filter((_,i)=>i%2===0)'),oldNodes);
    assert(await evaluate('document.querySelector("input[aria-label=图稿标题]").value==="技术路线图" && !document.querySelector(".svg-inspector .figure-kind-trigger")'));
    assert(await evaluate('!document.querySelector(".svg-inspector [aria-label=图题位置],.svg-inspector [aria-label=目标字号],.svg-inspector [aria-label=画布比例]")'),'原位编辑不显示无法修改的版面设置');
    await takeFigureShot('chapter-roadmap-'+appearance);
    await evaluate('document.querySelector(".svg-original-text input").select()');
    await send('Input.insertText',{text:'采集清洗'});
    await wait(()=>evaluate('!!document.querySelector(".svg-studio-foot .primary-action:enabled") && document.querySelector(".svg-original-text input").value==="采集清洗"'),'修改原图文字后继续预览');
    await clickAction('.svg-studio-foot button','应用图稿');
    await wait(()=>evaluate('document.querySelector(".figure-editor-preview img")?.src.startsWith("yibiao-asset:") && !!document.querySelector(".bid-figure-dialog .app-dialog-actions .primary-action:enabled")'),'修改图稿进入待保存状态');
    assert(await evaluate('document.querySelector("select[aria-label=选择图片]").options.length===2'),'原位修改不在节末新加一张图片');
    await clickAction('.figure-editor-files button','还原原稿图片');
    await wait(()=>evaluate('!!document.querySelector(".figure-editor-picker .figure-edit-action") && document.querySelector(".figure-editor-preview img").src.startsWith("data:")'),'还原原稿图片');
    await clickAction('.figure-editor-picker button','编辑图形');
    await wait(()=>evaluate('document.querySelector(".svg-original-text input")?.value==="数据准备"'),'恢复后重新打开原图文字');
    await clickAction('.svg-studio-foot button','取消编辑');
    await wait(()=>evaluate('!!document.querySelector(".figure-create button")'),'原图和新建入口分开');
    await clickAction('.figure-create button','新建 SVG');
    await clickAction('.figure-kind-groups button','架构与场景');
    await wait(()=>evaluate('document.querySelectorAll(".figure-kind-card > button").length===10'),'综合图清单');
    await delay(200);
    await takeFigureShot('panorama-picker-'+appearance);
    await clickAction('.figure-kind-results button[value=moduleExchange]','多模块信息交互图');
    await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0 && document.querySelector(".svg-studio-foot .primary-action:enabled")!==null'),'多模块图预览');
    await clickAction('.svg-group-switch button','模块');
    await wait(()=>evaluate('!!document.querySelector("input[aria-label=模块名称]")'),'切换模块编辑');
    await evaluate('document.querySelector("input[aria-label=模块名称]").select()');
    await send('Input.insertText',{text:'样本处理'});
    await wait(()=>evaluate('document.querySelector("input[aria-label=模块名称]")?.value==="样本处理" && !!document.querySelector(".svg-studio-foot .primary-action:enabled")'),'模块改名同步连线');
    await takeFigureShot('panorama-modules-'+appearance);
    await clickAction('.svg-group-switch button','连线');
    await wait(()=>evaluate('document.querySelector("select[aria-label=发送方]")?.value==="样本处理"'),'跨组连线使用新名称');
    await clickAction('.svg-studio-bar button','撤销');
    await wait(()=>evaluate('document.querySelector("input[aria-label=模块名称]")?.value==="训练数据管理"'),'恢复原模块与关联');
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.figure-create button','新建 SVG');
    await clickAction('.figure-kind-groups button','架构与场景');
    await clickAction('.figure-kind-results button[value=scenarioPanorama]','综合业务场景全景图');
    await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0 && !!document.querySelector(".svg-inspector .svg-bands")'),'分栏场景图');
    await clickAction('.svg-bands summary','业务场景');
    await evaluate('document.querySelector("input[aria-label=业务场景]").select()');
    await send('Input.insertText',{text:'申请办理、协同审核'});
    await wait(()=>evaluate('document.querySelector("input[aria-label=业务场景]")?.value==="申请办理、协同审核" && !!document.querySelector(".svg-studio-foot .primary-action:enabled")'),'编辑业务场景');
    await takeFigureShot('panorama-scenario-'+appearance);
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.app-action-dialog-actions button','继续编辑');
    await wait(()=>evaluate('document.querySelector("input[aria-label=业务场景]")?.value==="申请办理、协同审核" && !document.querySelector(".app-action-dialog-card")'),'继续编辑保留未应用的改动');
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.app-action-dialog-actions button','放弃修改');
    await clickAction('.figure-create button','新建 SVG');
    await clickAction('.figure-kind-groups button','软件与系统');
    await wait(()=>evaluate('document.querySelectorAll(".figure-kind-card > button").length===12'),'显示软件与系统图型');
    await delay(250);
    await takeFigureShot('software-picker-'+appearance);
    const pickerTheme=await evaluate('document.documentElement.dataset.uiTheme');
    for (const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(theme));
      await delay(60);
      assert(await evaluate('((list)=>list.scrollHeight>list.clientHeight && list.scrollWidth===list.clientWidth)(document.querySelector(".figure-kind-results"))'),theme+' 图型列表只需上下滚动');
    }
    await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(pickerTheme));
    await clickAction('.figure-kind-results button[value=useCase]','用例图');
    await wait(()=>evaluate('document.querySelector(".svg-inspector .figure-kind-trigger")?.textContent==="用例图"'),'选择末行用例图');
    await clickAction('.svg-inspector .figure-kind-trigger','用例图');
    await wait(()=>evaluate(`(()=>{const list=document.querySelector('.figure-kind-results');
      const selected=list?.querySelector('button[value=useCase][aria-pressed=true]');
      return selected && list.scrollTop>0 && selected.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
    })()`),'重新打开时已选末行图型可见');
    await clickAction('.figure-kind-dialog .app-dialog-close','');
    await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog")'),'关闭图型选择器');
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.figure-create button','新建 SVG');
    await clickAction('.figure-kind-groups button','软件与系统');
    await clickAction('.figure-kind-results button[value=collaboration]','协作图');
  await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0'),'协作图的连线和两端按行高亮');
  await delay(320);
  await takeFigureShot('collaboration-'+appearance);
  const canAdd='!document.querySelector(".svg-inspector .svg-studio-bar button").matches(":disabled")';
  for (let i=4; i<8; i++) await clickAction('.svg-inspector .svg-studio-bar button','新增');
  assert(!await evaluate(canAdd) && await evaluate('document.querySelector(".svg-limit")?.textContent.includes("删至 7")'),'第八条提示新增上限');
  await clickAction('.svg-inspector [aria-label=删除当前项]','');
  assert(await evaluate(canAdd),'删除一条后可以新增');
  await clickAction('.svg-inspector .svg-studio-bar button','新增');
  assert.equal(await evaluate('document.querySelector("[aria-label=选择编辑项]").value'),'7');
  await clickAction('.svg-studio-foot button','取消编辑');
  await clickAction('.app-action-dialog-actions button','放弃修改');
  await clickAction('.figure-create button','新建 SVG');
  await clickAction('.figure-kind-groups button','软件与系统');
  await clickAction('.figure-kind-results button[value=umlClass]','UML 类图');
    await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0 && !!document.querySelector("input[aria-label=方法]")'),'新建 UML 类图，查看属性和方法');
    await takeFigureShot('software-class-'+appearance);
    await evaluate('document.querySelector("input[aria-label=方法]").select()');
    await send('Input.insertText',{text:'+ 获取积分()'});
    await wait(()=>evaluate('document.querySelector("input[aria-label=方法]")?.value==="+ 获取积分()" && !!document.querySelector(".svg-studio-foot .primary-action:enabled")'),'新建类图修改方法');
    await clickAction('.svg-studio-foot button','应用图稿');
    await wait(()=>evaluate('!!document.querySelector(".figure-editor-picker .figure-edit-action") && document.querySelector(".figure-editor-preview img").src.startsWith("yibiao-asset:")'),'新建类图待保存');
    await clickAction('.figure-editor-picker .figure-edit-action','编辑图形');
    await wait(()=>evaluate('document.querySelector("input[aria-label=方法]")?.value==="+ 获取积分()" && document.querySelector(".svg-inspector .figure-kind-trigger")?.textContent==="UML 类图"'),'类图重开保留专有字段');
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.figure-editor-files button','删除图片');
    await wait(()=>evaluate('!!document.querySelector(".figure-create button")'),'返回新增入口');
    await clickAction('.figure-create button','新建 SVG');
    await clickAction('.figure-kind-groups button','组织与计划');
    await wait(()=>evaluate('!!document.querySelector(".figure-kind-results button[value=roadmap]")'),'选择新建图型');
    await clickAction('.figure-kind-results button[value=roadmap]','技术路线图');
    await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0 && document.querySelector(".svg-inspector .figure-kind-trigger")?.textContent==="技术路线图"'),'按指定图型新建');
    await clickAction('.svg-studio-foot button','取消编辑');
    await clickAction('.bid-figure-dialog .app-dialog-actions button','取消');
    await wait(()=>evaluate('!document.querySelector(".bid-figure-dialog")'),'返回原稿');
    await clickAction('.expansion-rewrite button','确定');
    await wait(()=>evaluate('!document.querySelector(".expansion-original-modal")'),'确定退出小节预览');
    await delay(300);
    await checkStyleFields('expansion-'+appearance);
    if (appearance === 'classic') {
      assert(await evaluate(`(() => {
        const count = document.querySelector('.classic-expansion-range .expansion-selection-count');
        return count && count.clientHeight <= Math.ceil(parseFloat(getComputedStyle(count).lineHeight)) + 1;
      })()`),'守矩宽窗的已选数量、单位和处理节数应在同一行');
    }
    for (const mode of ['visio', 'mixed', 'svg']) {
      await evaluate('document.querySelector(".bid-figure-section .vector-modes button[value='+mode+']").click()');
      await wait(()=>evaluate('!!document.querySelector(".bid-figure-section .vector-modes button[value='+mode+'][aria-pressed=true]")'),'扩写矢量模式 '+mode);
      const layout = await evaluate(`(() => {
        const group = document.querySelector('.bid-figure-section .vector-settings');
        group.querySelector('details').open = true;
        return {over:group.scrollWidth-group.clientWidth, policy:!!group.querySelector('.vector-policy'),
          nodes:!!group.querySelector('.vector-style-title')};
      })()`);
      assert.deepEqual(layout,{over:0,policy:mode==='mixed',nodes:mode!=='svg'},appearance+' 扩写矢量配图 '+mode);
      await takeFigureShot('expansion-'+appearance+'-'+mode);
      await evaluate('document.querySelector(".bid-figure-section .vector-settings details").open=false');
    }
    for(const theme of ['classic','aurora','dark']) {
      await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(theme));await delay(100);
      if (appearance === 'classic' && theme === 'dark') {
        assert(await evaluate(`(() => {
          const card=document.querySelector('.classic-expansion-card'), toolbar=document.querySelector('.floating-toolbar');
          return [card,toolbar].every(el=>Number(getComputedStyle(el).backgroundColor.match(/\\d+/)?.[0])<80);
        })()`),'守矩暗黑主题的卡片和工具条使用暗色表面');
      }
      const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'expanded-settings-'+appearance+'-'+theme+'.png'),Buffer.from(shot.data,'base64'));
    }
  }
  await send('Emulation.setDeviceMetricsOverride',{width:660,height:640,deviceScaleFactor:1,mobile:false});
  await evaluate(`(() => {
    const button=[...document.querySelectorAll('.technical-project-actions button')].find(el=>el.textContent.startsWith('参考知识库'));
    button.focus(); button.click();
  })()`);
  await wait(()=>evaluate('Boolean(document.querySelector(".expansion-knowledge-list .secondary-action"))'),'知识库弹窗加载');
  assert(await evaluate('document.activeElement.matches(".expansion-knowledge-search input")'),'打开知识库时聚焦搜索框');
  assert.equal(await evaluate('document.querySelectorAll(".expansion-reference-folder").length'),2);
  await evaluate('document.querySelector(".expansion-reference-folder header button:last-child").click()');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".expansion-reference-folder input")].map(el=>el.checked)'),[true,false]);
  await evaluate('document.querySelector(".expansion-reference-folder header button:last-child").click()');
  await evaluate('document.querySelector(".expansion-knowledge-list .secondary-action").click()');
  await wait(()=>evaluate('document.querySelector(".expansion-knowledge-preview")?.textContent.includes("每阶段设置验收门槛")'),'知识条目预览');
  assert(await evaluate(`(() => {
    const list=document.querySelector('.expansion-knowledge-list').getBoundingClientRect();
    const preview=document.querySelector('.expansion-knowledge-preview').getBoundingClientRect();
    const action=document.querySelector('.expansion-knowledge-dialog .primary-action').getBoundingClientRect();
    return preview.top>=list.bottom && action.bottom<=innerHeight;
  })()`),'窄窗口内预览纵向排列，底部操作可见');
  const knowledgeShot=await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(shots,'knowledge-narrow-dark.png'),Buffer.from(knowledgeShot.data,'base64'));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await wait(()=>evaluate('!document.querySelector(".expansion-knowledge-dialog")'),'Esc 关闭弹窗');
  await wait(()=>evaluate('document.activeElement.textContent.startsWith("参考知识库")'),'弹窗关闭后焦点返回入口');
  await send('Emulation.clearDeviceMetricsOverride');
  const targetSelector = 'input[aria-label=所选小节目标字数]';
  await evaluate(`(()=>{const field=document.querySelector('${targetSelector}');field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'400000');
    field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(()=>evaluate(`document.body.innerText.includes('还需约 39')`),'输入 40 万时实时计算差额');
  await evaluate(`document.querySelector('${targetSelector}').blur()`);
  await delay(150);
  assert.equal(await evaluate(`document.querySelector('${targetSelector}').value`),'400000','失焦后保留 40 万字');
  await evaluate(`(()=>{const input=document.querySelector('input[aria-label="所选小节目标字数"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2000');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));input.blur();})()`);await delay(150);
  await evaluate(`(()=>{const input=document.querySelector('input[aria-label="配图比例"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'100');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const offsets = await evaluate(`(() => {
    const center = el => {const rect = el.getBoundingClientRect(); return rect.top + rect.height/2;};
    return [...document.querySelectorAll('.expand-chapter-tree .ant-tree-treenode')]
      .filter(row => row.querySelector('.ant-tree-checkbox') && row.querySelector('.expand-chapter-title'))
      .map(row => center(row.querySelector('.ant-tree-checkbox')) - center(row.querySelector('.expand-chapter-title')));
  })()`);
  console.log('章节勾选框中心偏移(px)', offsets.slice(0, 8));
  assert(offsets.length && offsets.every(offset => Math.abs(offset) <= 1));
  const setFigureLimit = count => evaluate(`(() => {
    const input=document.querySelector('input[aria-label="每节配图上限"]');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(${count}));
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.blur();
  })()`);
  await setFigureLimit(7);
  await wait(()=>evaluate(`document.querySelector('.bid-figure-limit-warning')?.textContent.includes('Token') && document.querySelector('input[aria-label="每节配图上限"]').value === '7'`),'超过 4 张提示但保留输入');
  await setFigureLimit(4);
  await wait(()=>evaluate('!document.querySelector(".bid-figure-limit-warning")'),'恢复 4 张时取消提示');
  for(const name of ['Mermaid 图','HTML 配图','技术图谱','AI 生图'])await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify('[role=switch][aria-label="'+name+'"]')});if(el.getAttribute('aria-checked')!=='true')el.click()})()`);
  await evaluate('document.querySelector(".modern-expand-advanced").open=true');
  for (const [label,count] of [['扩写并发速度',10],['HTML 配图上限',55],['AI 图最大数量',80]]) {
    const selector = JSON.stringify('input[aria-label="'+label+'"]');
    await evaluate(`(() => {
      const input=document.querySelector(${selector});
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(${count}));
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.blur();
    })()`);
    await delay(100);
    assert.equal(await evaluate(`document.querySelector(${selector}).value`),String(count),label+'失焦时保留原值');
  }
  await wait(()=>evaluate(`(async()=> (await window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:${JSON.stringify(projectId)}})).contentGenerationRuntime?.draft?.settings?.contentConcurrency===10)()`),'并发设置保存到草稿');
  const editDirection = value => evaluate(`(() => {
    const field = document.querySelector('textarea[aria-label=扩写方向]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const originalDirection = await evaluate('document.querySelector("textarea[aria-label=扩写方向]").value');
  await editDirection('等待停止测试');
  await clickAction('.content-expand-task-actions button','开始扩写');
  await confirmTask();
  await wait(()=>evaluate('document.querySelectorAll(".expand-chapter-working").length===2'),'任务接收停止信号前已在请求中');
  assert(await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.content-expand-task-actions button')];
    const [logs, pause, stop] = buttons;
    return buttons.length === 3 && logs.textContent.startsWith('检查与日志') && !logs.disabled
      && pause.textContent === '暂停扩写' && stop.textContent === '停止扩写'
      && logs.getBoundingClientRect().top === pause.getBoundingClientRect().top
      && !document.querySelector('.classic-expansion-progress button');
  })()`), '检查与日志、暂停扩写、停止扩写在标题栏同行显示');
  await clickAction('.content-expand-task-actions button','停止扩写');
  await wait(()=>evaluate('document.querySelector(".classic-expansion-progress")?.textContent.includes("已停止")'),'停止后可以另开任务');
  await editDirection(originalDirection);
  await evaluate('[...document.querySelectorAll(".classic-expansion-card button")].find(el=>el.textContent==="开始扩写").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".expansion-plan-direction textarea"))'),'再次打开确认页');
  // 上级默认不生成图表。本例显式切换为普通扩写，继续验证多种配图及表格的保存。
  await clickAction('.expansion-plan-heading button','改为普通扩写');
  await editPlan('select[aria-label=本节配图]','auto');
  await editPlan('select[aria-label=本节表格]','moderate');
  await editPlan('textarea','按确认页调整过的最终方向执行');
  await confirmTask();
  await wait(()=>evaluate(`(() => {
    const meter=document.querySelector('.expansion-progress-meter');
    const value=Number(meter?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'));
    return meter?.textContent.includes('图示补充') && meter.textContent.includes('已完成 0 / 2 节 · 处理中 2 节') && value>0 && value<100;
  })()`),'正文写入后，等待配图期间进度已推进');
  assert.equal(await evaluate('document.querySelectorAll(".expand-chapter-working").length'),2,'并行处理的章节分别显示扩写中');
  assert(await evaluate('getComputedStyle(document.querySelector(".expand-chapter-working i")).animationName!=="none"'),'运行中的章节状态有动效');
  const colors = await evaluate(`(() => {
    const strip = document.querySelector('[data-expansion-status="running"]');
    return ['meter-tokens','meter-elapsed','meter-remaining','expansion-completed','expansion-active','yb-progress-status']
      .map(name=>getComputedStyle(strip.querySelector('.'+name)).color);
  })()`);
  assert.equal(new Set(colors.slice(0,5)).size,5,'扩写用量、时间和小节统计分色');
  assert.equal(colors[4],colors[5],'进行中与处理中使用相同状态色');
  assert.equal(await evaluate(`new Set([...document.querySelectorAll('.expansion-word-summary > small b')].map(el=>getComputedStyle(el).color)).size`),5,'正文合计、目标、原稿、扩写、剩余字数分色');
  const progressShot=await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(shots,'expansion-progress.png'),Buffer.from(progressShot.data,'base64'));
  assert(await evaluate('[...document.querySelectorAll(".floating-toolbar button")].find(el=>el.textContent==="重置").disabled'),'扩写中禁用重置');
  await evaluate('document.querySelector(".expand-chapter-preview").click()');
  await wait(()=>evaluate('document.querySelector(".expansion-original-modal .expansion-reading-body")?.textContent.includes("新增技术实施步骤")'),'运行中预览立即呈现已保存正文');
  assert(await evaluate(`(() => {
    const body=document.querySelector('.expansion-original-modal .expansion-reading-body');
    if (!body.closest('.content-word-page')) return false;
    const layers = [body, ...body.querySelectorAll('.expansion-original-preview')];
    return body.textContent.includes('原有实施内容') && !body.querySelector('h3')
      && layers.every(layer => getComputedStyle(layer).backgroundColor === 'rgba(0, 0, 0, 0)');

  })()`),'原稿和扩写连续展示，沿用同一正文容器');
  await delay(300);
  const readingShot=await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(shots,'expansion-continuous-preview.png'),Buffer.from(readingShot.data,'base64'));
  await evaluate('[...document.querySelectorAll(".expansion-original-modal button")].find(el=>el.textContent==="关闭").click()');
  fs.writeFileSync(releaseIllustrations, '', 'utf8');
  await wait(()=>evaluate('(async()=>{const s=await window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'});if(s.contentGenerationTask?.status==="error")throw Error(s.contentGenerationTask.error);return s.contentGenerationTask?.status==="success"})()'),'后台扩写及图表完成');
  await wait(()=>evaluate('!document.querySelector(".expand-chapter-working")'),'完成后清除章节动效');
  const readFigureState=()=>evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'})');
  const withFailure=await readFigureState();
  const [failedId]=Object.keys(withFailure.contentGenerationRuntime.review.figureFailures);
  assert.deepEqual(withFailure.contentGenerationRuntime.review.figureFailures[failedId],['image']);
  assert.equal(withFailure.contentGenerationTask.status,'success');
  assert.equal(withFailure.contentGenerationRuntime.review.records[withFailure.outlineData.outline[0].id].direction,'按确认页调整过的最终方向执行');
  await setAppearance('modern');
  await wait(()=>evaluate('document.querySelector(".expansion-settings-head .expansion-word-summary")?.textContent.includes("上次任务正文合计")'),'扩写完成后标题栏展示上次任务字数');
  for (const width of [1512, 860]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:882,deviceScaleFactor:1,mobile:false});
    await delay(150);
    assert(await evaluate(`(() => {
      const head = document.querySelector('.expansion-settings-head');
      const summary = head.querySelector('.expansion-word-summary');
      const rect = summary.getBoundingClientRect();
      const scroll = document.querySelector('.modern-expand-setting-scroll');
      scroll.scrollTop = scroll.scrollHeight;
      const visible = summary.getBoundingClientRect().top === rect.top && scroll.scrollTop > 0;
      scroll.scrollTop = 0;
      return visible && document.querySelectorAll('.expansion-word-summary').length === 1 &&
        summary.children.length === 2 && head.scrollWidth <= head.clientWidth &&
        (innerWidth < 1000 || rect.left >= head.querySelector('h3').getBoundingClientRect().right);
    })()`),'字数摘要位于扩写参数标题区，滚动参数时保持可见且不溢出');
    const shot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'expansion-summary-'+width+'.png'),Buffer.from(shot.data,'base64'));
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await setAppearance('classic');
  await wait(()=>evaluate('Boolean(document.querySelector(".classic-expansion-fields .expansion-word-summary"))'),'守矩保留参数区字数摘要');
  await clickAction('.content-expand-task-actions button','检查与日志');
  await clickAction('.expansion-review-body button','放弃重试');
  await wait(()=>evaluate('document.querySelector(".expansion-review-body")?.textContent.includes("确认放弃本节重试")'),'明确确认后才清除配图重试');
  await clickAction('.expansion-review-body button','取消');
  await clickAction('.app-dialog-actions button','关闭');
  await wait(()=>evaluate('!document.querySelector(".expansion-review-body")'),'取消放弃后可正常重试');
  await clickAction('.content-expand-task-actions button','重试失败配图');
  await wait(()=>evaluate('document.querySelector(".app-action-dialog-card")?.textContent.includes("费用")'),'重试图片前提示费用');
  await clickAction('.app-action-dialog-actions button','确认重试');
  await wait(async()=>{
    const retry=await readFigureState();
    return retry.contentGenerationTask.status==='success' && !retry.contentGenerationRuntime.review.figureFailures[failedId];
  },'独立重试失败配图');
  const saved=await evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'})');
  for (const item of withFailure.outlineData.outline) {
    const current=saved.outlineData.outline.find(row=>row.id===item.id);
    if (item.id===failedId) {
      assert(current.content.startsWith(item.content) && current.content.length>item.content.length);
      assert(!current.content.slice(item.content.length).includes('新增技术实施步骤'));
    } else assert.equal(current.content,item.content);
  }
  const expectedVersions=2+(saved.contentGenerationRuntime.review.versions[saved.outlineData.outline[0].id]?.length||0);
  assert.equal(saved.globalFacts.length,0,'无事实大纲也可完成扩写');
  assert.equal(saved.contentGenerationOptions.contentConcurrency,10);
  assert.equal(saved.contentGenerationOptions.maxHtmlImages,55);
  assert.equal(saved.contentGenerationOptions.maxAiImages,80);
  assert.equal(saved.contentGenerationOptions.minimumWords,2000,'篇幅设置传入后台并保存');
  assert(saved.outlineData.outline[0].content.includes('| 步骤 |'),'补充表格实际保存');
  assert(saved.outlineData.outline[0].content.includes('```mermaid'),'Mermaid设置实际生效');
  assert(saved.outlineData.outline[0].content.includes('技术图谱'),'技术图谱设置实际生效');
  assert(saved.contentGenerationTask.stats.meter.tokens>=17,'扩写用量持久化');
  assert(await evaluate('document.querySelector(".bid-task-meter")?.innerText.includes("Token")'));
  assert(!saved.contentGenerationTask.logs.join('').includes('待填写'),'不强制填事实或报告未知信息');
  await evaluate('document.querySelector(".expand-chapter-preview").click()');
  await wait(() => evaluate('Boolean(document.querySelector(".expansion-rewrite button"))'), '已扩写章节提供重新扩写');
  await evaluate('document.querySelector(".expansion-original-modal .content-word-preview").scrollTop=220');
  await wait(()=>evaluate('document.querySelector(".expansion-original-modal .content-word-preview").scrollTop===220'),'章节预览向下滚动');
  await delay(100);
  await clickAction('.expansion-original-modal .content-word-dialog-head button','关闭');
  await wait(()=>evaluate('!document.querySelector(".expansion-original-modal")'),'关闭并保存阅读位置');
  await evaluate('document.querySelector(".expand-chapter-preview").click()');
  await wait(()=>evaluate('document.querySelector(".expansion-original-modal .content-word-preview")?.scrollTop===220'),'重新打开同一节保持位置');
  await clickAction('.expansion-rewrite button', '重新扩写');
  await wait(() => evaluate('document.activeElement?.matches(".expansion-rewrite textarea")'), '焦点进入重新扩写方向');
  assert(await evaluate('document.querySelector(".expansion-rewrite .primary-action").disabled'), '方向必填');
  await send('Input.insertText', {text:'强调数据回退'});
  await clickAction('.expansion-rewrite button', '确认重新扩写');
  await wait(()=>evaluate('document.querySelector(".expansion-plan-options input")?.value==="500"'),'单节重写应用概述默认值');
  await clickAction('.expansion-plan-heading button','改为普通扩写');
  await editPlan('select[aria-label=本节配图]','auto');
  await editPlan('select[aria-label=本节表格]','moderate');
  await confirmTask();
  const readRewrite = () => evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'})');
  await wait(async () => {
    const plan = await readRewrite();
    return plan.contentGenerationTask?.status === 'success' && plan.outlineData.outline[0].content.startsWith('改写后的回退流程。');
  }, '单节重新扩写替换旧正文');
  assert.deepEqual((await readRewrite()).outlineData.outline.slice(1), saved.outlineData.outline.slice(1));
  await evaluate('document.querySelector(".expand-chapter-preview").click()');
  await wait(()=>evaluate('document.querySelector("select[aria-label=历史版本]")?.options.length==='+expectedVersions),'重写前版本持久化');
  assert(await evaluate(`(() => {
    const select=document.querySelector('select[aria-label=预览方式]');
    const style=getComputedStyle(select);
    return parseFloat(style.paddingRight)>=30 && style.backgroundImage!=='none' && style.appearance==='none';
  })()`),'预览方式为独立箭头保留间距');
  await evaluate(`(() => {const select=document.querySelector('select[aria-label=预览方式]');select.value='compare';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait(()=>evaluate('Boolean(document.querySelector(".expansion-highlight"))'),'扩写内容高亮');
  await clickAction('.expansion-original-modal .content-word-dialog-head button','关闭');
  await wait(()=>evaluate('!document.querySelector(".expansion-original-modal")'),'关闭对比预览');
  const finishWordExport = async (file, reveal = false) => {
    await wait(() => evaluate(`document.querySelector('.expansion-word-export-path')?.textContent === ${JSON.stringify(file)}`), '弹窗展示已导出路径');
    assert(await evaluate('document.querySelector(".expansion-word-export-dialog [role=progressbar]")?.getAttribute("aria-valuenow")==="100"'), '导出完成显示 100%');
    assert(await evaluate(`(() => { const dialog = document.querySelector('.expansion-word-export-dialog'); const caption = dialog.querySelector('.yb-task-progress-caption'); const path = dialog.querySelector('.expansion-word-export-path'); return getComputedStyle(caption).fontSize === getComputedStyle(path).fontSize && [...dialog.querySelectorAll('.ant-progress-body, .ant-progress-indicator')].every(node => getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)'); })()`), '进度与路径字号统一且进度文字没有深色背景');
    if (reveal) {
      await evaluate('document.querySelector(".expansion-word-export-path").click()');
      await wait(() => fs.existsSync(opened) && JSON.parse(fs.readFileSync(opened, 'utf8')).filePath === file, '点击路径定位导出文件');
    }
    await clickAction('.expansion-word-export-dialog .app-dialog-actions button', '关闭');
    await wait(() => evaluate('!document.querySelector(".expansion-word-export-dialog")'), '关闭导出完成弹窗');
  };
  await evaluate(`window.__exportEvents = []; window.__stopExportEvents = window.yibiao.export.onWordExportProgress(event => window.__exportEvents.push(event));`);
  await evaluate('[...document.querySelectorAll(".floating-toolbar button")].find(el=>el.textContent==="导出方案").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".bid-export-choice-list,.app-dialog-card,.app-action-dialog-card"))'),'导出方式或图片检查');
  const reviewDuplicates = async () => {
    await wait(()=>evaluate('Boolean(document.querySelector(".app-dialog-card,.app-action-dialog-card,.bid-export-choice-list"))'),'配图检查或导出');
    const check=await evaluate('document.querySelector(".app-dialog-card")?.innerText');
    if(check?.includes('导出前检查 · 配图')){
      assert(check.includes('重复') && check.includes('验收方案') && check.includes('实施方案'),'标出重复图所在两个章节');
      await clickAction('.app-dialog-card .app-dialog-actions button','继续导出');
    }
  };
  assert(await evaluate('document.querySelector(".app-dialog-card")?.innerText.includes("重复")'),'技术图谱重复提示');
  await reviewDuplicates();
  await wait(()=>evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'),'导出方式');
  await evaluate('[...document.querySelectorAll(".bid-export-choice-card button")].find(el=>el.textContent==="继续导出").click()');
  await wait(() => evaluate('document.querySelector(".expansion-word-export-dialog")?.getAttribute("aria-busy")==="true"'), '保存前显示进度弹窗');
  assert(!fs.existsSync(exportDocx), '选择保存位置前不写入文件');
  assert(await evaluate('document.querySelector(".expansion-word-export-dialog [role=progressbar]")?.getAttribute("aria-valuenow")==="0"'));
  fs.writeFileSync(releaseSave, '', 'utf8');
  await finishWordExport(exportDocx, true);
  const progressEvents = await evaluate('window.__stopExportEvents(); window.__exportEvents');
  const runningProgress = progressEvents.filter(event => event.phase === 'running').map(event => event.progress);
  assert(runningProgress.some(value => value > 5 && value < 95), '原稿格式显示转换中的实际进度');
  assert(runningProgress.every((value, index) => index === 0 || value >= runningProgress[index - 1]), '原稿格式进度单调递增');

  const AdmZip=require('adm-zip'),before=new AdmZip(sourceDocx),after=new AdmZip(exportDocx),xml=after.readAsText('word/document.xml');
  assert(xml.includes('原有实施内容')&&xml.includes('容器部署')&&xml.includes('<w:tbl'),'原文和新增表格保留');
  for(const entry of before.getEntries())if(!['word/document.xml','word/_rels/document.xml.rels','[Content_Types].xml','word/styles.xml','word/settings.xml'].includes(entry.entryName))assert.deepEqual(after.readFile(entry.entryName),entry.getData(),entry.entryName+' 原始资源不变');
  assert(after.getEntries().filter(entry=>entry.entryName.startsWith('word/media/')).length>before.getEntries().filter(entry=>entry.entryName.startsWith('word/media/')).length,'新增图示嵌入原稿包');
  for (const mode of ['模板管理中的模板', '优化排版', '基础格式']) {
    const file = path.join(root, `${mode}.docx`);
    fs.writeFileSync(exportTarget, file, 'utf8');
    await clickAction('.floating-toolbar button', '导出方案');
    await reviewDuplicates();
    await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), mode);
    await clickAction('.bid-export-choice', mode);
    await clickAction('.bid-export-choice-card button', '继续导出');
    await finishWordExport(file);
    const document = new AdmZip(file).readAsText('word/document.xml');
    const paragraphs = document.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g);
    const headings = ['实施方案', '验收方案'].map((title) =>
      paragraphs.find((paragraph) => paragraph.includes(`>${title}</w:t>`) || paragraph.includes(` ${title}</w:t>`)));
    headings.forEach((heading, index) => {
      assert.match(heading || '', new RegExp(`<w:pStyle w:val="Heading${index + 1}"`), `${mode}第 ${index + 1} 级标题`);
      assert.match(heading, new RegExp(`<w:outlineLvl w:val="${index}"`), `${mode}的大纲级别`);
      if (mode === '基础格式') assert.match(heading, /<w:color w:val="000000"/, '基础格式标题为黑色');
    });
    const parentContent = document.indexOf('原有实施内容');
    const expandedContent = document.indexOf('新增技术实施步骤');
    assert(parentContent > document.indexOf(headings[0]) && expandedContent > parentContent
      && expandedContent < document.indexOf(headings[1]), `${mode}保留父章节原文和扩写位置`);
    assert(document.includes('原有验收内容') && !document.includes('docx_'), `${mode}保留子章节正文及可读标题`);
  }
  await clickAction('.classic-expansion-steps button', '目录识别与补充');
  await wait(() => evaluate('Boolean(document.querySelector(".expansion-directory-workspace"))'), '守矩目录工作台');
  assert(await evaluate('!document.querySelector(".expand-chapter-preview")'), '第三步不读正文');
  await clickAction('.expansion-directory-workspace .expand-chapter-title', '实施方案');
  await clickAction('.expansion-directory-toolbar button', '新增子级');
  const directoryForm = '#expansion-directory-form';
  await wait(() => evaluate(`Boolean(document.querySelector("${directoryForm}"))`), '新增子级目录弹窗');
  assert(await evaluate(`document.querySelector('[form="expansion-directory-form"]').disabled`), '提示词必填');
  const fillDirectory = async (selector, value) => evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await fillDirectory(`${directoryForm} input`, '新增回滚章节');
  assert(await evaluate(`document.querySelector('[form="expansion-directory-form"]').disabled`), '仅填标题无法保存');
  const prompt = '核验步骤提示词，只生成回滚方案。';
  await fillDirectory(`${directoryForm} textarea`, prompt);
  await clickAction('.app-dialog-actions button', '保存目录');
  await wait(() => evaluate('document.querySelector(".expansion-directory-details h2")?.textContent==="1.2 新增回滚章节"'), '保存并选中新章节');
  const expansionProject = { workflowKind:'existing-plan-expansion', projectId };
  const readChapter = async () => evaluate(`(async () => {
    const state = await window.yibiao.technicalPlan.loadState(${JSON.stringify(expansionProject)});
    return state.outlineData?.outline.find(item => item.title === '新增回滚章节');
  })()`);
  const addedChapter = await readChapter();
  assert.equal(addedChapter.description, prompt);
  assert.equal(addedChapter.expansionLevel, 2);
  assert(await evaluate('document.querySelector(".expansion-directory-workspace").textContent.includes("待生成")'));
  await clickAction('.classic-expansion-steps button', '已有章节');
  await wait(() => evaluate('document.querySelector(".expansion-reading-body")?.textContent.includes("该章节待生成")'), '第五步查看待生成章节正文');
  await clickAction('.classic-expansion-steps button', '选择章节扩写');
  await wait(() => evaluate('Boolean(document.querySelector(".classic-expansion-range"))'), '第六步选择新增目录');
  const clearSelection = await evaluate('Boolean([...document.querySelectorAll(".content-expand-selection-actions button")].find(button => button.textContent === "清空" && !button.disabled))');
  if (clearSelection) await clickAction('.content-expand-selection-actions button', '清空');
  await evaluate(`[...document.querySelectorAll('.classic-expansion-range .ant-tree-treenode')].find(row =>
    row.querySelector('.expand-chapter-title')?.textContent === '1.2 新增回滚章节').querySelector('.ant-tree-checkbox').click()`);
  await evaluate('document.querySelector("[role=switch][aria-label=自动创建下级目录]").click()');
  const setCount = value => evaluate(`(() => {
    const field = document.querySelector('input[aria-label=下级目录数量]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await setCount('3');
  await setCount('');
  assert.equal(await evaluate('document.querySelector("input[aria-label=下级目录数量]").value'), '');
  await setCount('2');
  await clickAction('.content-expand-task-actions button', '生成所选章节');
  await confirmTask();
  await wait(async () => Boolean((await readChapter())?.content?.includes('新增技术实施步骤')), '新增目录生成正文');
  await wait(() => evaluate(`(async () => (await window.yibiao.technicalPlan.loadState(${JSON.stringify(expansionProject)})).contentGenerationTask?.status === 'success')()`), '新增章节任务完成');
  await clickAction('.classic-expansion-steps button', '已有章节');
  const splitPlan = await readRewrite();
  assert.equal(splitPlan.contentGenerationOptions.subchapterCount, 2);
  assert.deepEqual(splitPlan.outlineData.outline.slice(-2).map(item => [item.title, item.expansionLevel]), [['回退准备', 3], ['恢复核验', 3]]);
  assert(splitPlan.outlineData.outline.at(-1).content.includes('恢复后按清单'));
  await wait(() => evaluate('document.querySelector(".expansion-reading-body")?.textContent.includes("新增技术实施步骤")'), '第五步阅读新章正文');
  await evaluate('(() => { const button = document.querySelector(".expansion-word-preview-action"); button.focus(); button.click(); })()');
  await wait(() => evaluate('Boolean(document.querySelector(".expansion-original-modal .content-word-page"))'), '第五步打开 Word 版式弹窗');
  assert.equal(await evaluate('document.querySelector(".expansion-original-modal h1").textContent'), '1.2 新增回滚章节');
  await delay(300);
  const wordShot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, 'expansion-word-preview.png'), Buffer.from(wordShot.data, 'base64'));
  await clickAction('.expansion-original-modal .content-word-dialog-head button', '关闭');
  await wait(() => evaluate('document.activeElement?.classList.contains("expansion-word-preview-action")'), '关闭预览后焦点回到入口');

  await clickAction('.classic-expansion-steps button', '选择章节扩写');
  await wait(() => evaluate(`Boolean(document.querySelector('.expand-chapter-preview[aria-label$="恢复核验"]'))`), '自动目录在章节树中展开');
  await setBatchOptions('replace','');
  await wait(()=>evaluate('document.querySelector("[aria-label=重新生成下级目录]")?.disabled===false'),'选择含自动下级的父节');
  assert.equal(await evaluate('document.querySelector("[aria-label=重新生成下级目录]").getAttribute("aria-checked")'),'false');
  await evaluate('document.querySelector("[aria-label=重新生成下级目录]").click()');
  await clickAction('.content-expand-task-actions button', '生成所选章节');
  await wait(()=>evaluate('document.querySelector(".expansion-plan-editor")?.textContent.includes("回退准备、恢复核验")'),'确认自动目录重建范围');
  assert.equal(await evaluate('document.querySelectorAll(".expansion-plan-list button").length'),1);
  await clickAction('.expansion-task-dialog .app-dialog-actions button','返回调整');
  await wait(()=>evaluate('!document.querySelector(".expansion-task-dialog")'),'取消后保留原目录');
  await setBatchOptions('append','');
  await evaluate(`document.querySelector('.expand-chapter-preview[aria-label$="恢复核验"]').click()`);
  await wait(() => evaluate('document.querySelector(".expansion-original-modal .expansion-reading-body")?.textContent.includes("恢复后按清单")'), '独立预览自动目录正文');
  // DOM click() 可以穿透遮挡层。使用窗口坐标点击，并核对弹窗和遮罩的实际层级。
  const clickVisibleButton = async (selector, label) => {
    const point = await evaluate(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => ${JSON.stringify(label)} === undefined || (el.matches('.figure-kind-results button') ? el.querySelector('span')?.textContent : el.textContent) === ${JSON.stringify(label)});
      if (!button || button.disabled) return null;
      const rect = button.getBoundingClientRect();
      const x = rect.left + rect.width/2, y = rect.top + rect.height/2;
      return button.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
    })()`);
    assert(point, (label || selector)+' 可见且可点击');
    for (const type of ['mousePressed','mouseReleased']) {
      await send('Input.dispatchMouseEvent', {type, ...point, button:'left', clickCount:1});
    }
  };
  await delay(250);
  const previewScroll = await evaluate('document.querySelector(".expansion-original-modal .content-word-preview").scrollTop');
  await clickVisibleButton('.expansion-original-modal button','配图管理');
  await wait(()=>evaluate('!!document.querySelector(".bid-figure-tools")'),'打开独立配图管理');
  await delay(250);
  const layers = await evaluate(`(() => {
    const card = document.querySelector('.bid-figure-tools').closest('.app-dialog-card');
    const z = el => Number(getComputedStyle(el).zIndex);
    return { preview:z(document.querySelector('.expansion-original-modal')), overlay:z(card.previousElementSibling), tools:z(card) };
  })()`);
  console.log('章节预览和配图管理弹窗层级', layers);
  assert(layers.tools > layers.overlay && layers.overlay > layers.preview, '配图管理及遮罩应位于章节预览上方');
  await clickVisibleButton('.bid-figure-dialog button','插入图片素材');
  await wait(()=>evaluate('!!document.querySelector(".knowledge-image-picker-grid button")'),'读取图片素材');
  assert(await evaluate('Number(getComputedStyle(document.querySelector(".knowledge-image-picker")).zIndex)>'+layers.tools));
  for (const width of [480,1512]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});
    await delay(250);
    assert(await evaluate(`(() => {
      const card = document.querySelector('.knowledge-image-picker'), box = card.getBoundingClientRect();
      return [...card.querySelectorAll('.knowledge-image-picker-filters :is(select,input)')].every(el=>{
        const r=el.getBoundingClientRect();
        return r.left-box.left>=15 && box.right-r.right>=15 && r.height<=42;
      }) && card.scrollWidth <= card.clientWidth + 1;
    })()`),'素材搜索控件留白和窄屏宽度');
    await takeFigureShot('image-picker-'+width);
  }
  await evaluate("document.querySelector('.knowledge-image-picker-filters input').focus()");
  await send('Input.insertText', {text:'无匹配图片测试'});
  await wait(()=>evaluate('document.querySelector(".knowledge-image-picker")?.textContent.includes("没有匹配的图片")'),'搜索无匹配');
  await takeFigureShot('image-picker-empty');
  await clickVisibleButton('.knowledge-image-picker button','清除搜索');
  const chooseFolder = async id=>evaluate(`(()=>{const el=document.querySelector('.knowledge-image-picker-filters select');el.value=${JSON.stringify(id)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await chooseFolder('empty');
  await wait(()=>evaluate('document.querySelector(".knowledge-image-picker")?.textContent.includes("当前文件夹还没有图片")'),'空图库');
  await delay(180);
  await takeFigureShot('image-picker-folder');
  await chooseFolder('images');
  await send('Emulation.clearDeviceMetricsOverride');
  await wait(()=>evaluate('!!document.querySelector(".knowledge-image-picker-grid button")'),'清空搜索后恢复图片');
  await delay(200);
  await clickVisibleButton('.knowledge-image-picker-grid button','项目素材无标签');
  await wait(()=>evaluate('document.querySelector(".figure-editor-preview img")?.naturalWidth>0'),'素材预览');
  await wait(()=>evaluate(`(()=>{const el=document.querySelector('.bid-figure-dialog .app-dialog-actions button');const rect=el.getBoundingClientRect();return el.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));})()`),'选择器关闭后配图管理恢复交互');
  await clickVisibleButton('.bid-figure-dialog .app-dialog-actions button','取消');
  await wait(()=>evaluate('!document.querySelector(".bid-figure-tools") && document.activeElement?.textContent === "配图管理"'),'取消后焦点回到配图管理');
  assert.equal(await evaluate('document.querySelector(".expansion-original-modal .content-word-preview").scrollTop'), previewScroll);
  await clickVisibleButton('.expansion-original-modal button','配图管理');
  await wait(()=>evaluate('!!document.querySelector(".bid-figure-tools")'),'再次打开配图管理');
  await delay(250);
  fs.writeFileSync(pendingDraw,'draw','utf8');
  await clickVisibleButton('.bid-figure-tools button','生成配图');
  await wait(()=>evaluate(`document.querySelector('.figure-draw-progress [role=status]')?.textContent.startsWith('正在生成') && !!document.querySelector('.figure-draw-path')`),'生成中的预览提示');
  await wait(()=>evaluate(`/[1-9]/.test(document.querySelector('.figure-draw-progress [role=timer]')?.textContent)`),'绘图实际耗时');
  assert(await evaluate(`[...document.querySelectorAll('.bid-figure-tools button')].some(el=>el.textContent==='生成中…'&&el.disabled)`),'绘制中不可重复提交');
  fs.unlinkSync(pendingDraw);
  await wait(()=>evaluate('!document.querySelector(".figure-draw-progress") && document.querySelector(".bid-figure-tools img")?.naturalWidth > 0'),'本地 SVG 配图显示');
  const drawnUrl=await evaluate('document.querySelector(".bid-figure-tools img").src');
  fs.writeFileSync(pendingDraw,'fail','utf8');
  await clickVisibleButton('.bid-figure-tools button','重新绘制');
  await wait(()=>evaluate(`document.querySelector('.figure-draw-progress [role=status]')?.textContent.startsWith('正在重绘')`),'重绘中的预览提示');
  assert.equal(await evaluate('document.querySelector(".figure-draw-original")?.src'),drawnUrl,'重绘时保留原图');
  fs.unlinkSync(pendingDraw);
  await wait(()=>evaluate(`!document.querySelector('.figure-draw-progress') && [...document.querySelectorAll('.bid-figure-tools button')].some(el=>el.textContent==='重新绘制'&&!el.disabled)`),'重绘失败后可以重试');
  assert.equal(await evaluate('document.querySelector(".bid-figure-tools img")?.src'),drawnUrl,'重绘失败后恢复原图');
  const redrawError = `[...document.querySelectorAll('.app-toast.is-error')].some(el=>el.textContent.includes('模拟重绘失败'))`;
  await wait(()=>evaluate(redrawError),'重绘失败时显示具体原因');
  await clickVisibleButton('.bid-figure-dialog .app-dialog-actions button','保存修改');
  await wait(()=>evaluate('!document.querySelector(".bid-figure-tools") && !!document.querySelector(".expansion-original-modal select[aria-label=历史版本]")'),'保存图片并保留历史版本');
  assert(!await evaluate(redrawError),'不能把上一次重绘失败的提示带回正文');
  await wait(()=>evaluate('document.querySelector(".expansion-original-modal .expansion-reading-body img")?.naturalWidth > 0'),'保存后正文保留 SVG 图片');
  assert(!await evaluate('document.querySelector(".expansion-original-modal .expansion-reading-body").textContent.includes("yibiao-illustration:")'),'正文不显示内部配图标记');
  await clickVisibleButton('.expansion-original-modal button','配图管理');
  await wait(()=>evaluate('document.querySelector(".figure-editor-preview img")?.naturalWidth > 0'),'重新查看已保存图片');
  await delay(250);
  await clickVisibleButton('.figure-source-trigger');
  await wait(()=>evaluate('!!document.querySelector(".figure-source-list label")'),'单独选择绘图依据');
  await delay(240);
  await clickVisibleButton('.figure-source-list input[type=checkbox]');
  await clickVisibleButton('.figure-source-dialog .primary-action','确定选择');
  await wait(()=>evaluate('document.querySelector(".figure-source-trigger")?.textContent.includes("已选 1")'),'保留选段');
  await delay(180);
  await clickVisibleButton('.figure-source-trigger');
  await delay(240);
  await clickVisibleButton('.figure-source-bar button','清空选择');
  await evaluate('document.querySelector(".figure-source-bar input").focus()');
  await send('Input.insertText',{text:'没有匹配的段落测试'});
  await wait(()=>evaluate('!!document.querySelector(".figure-source-list p")'),'搜索无结果');
  await clickVisibleButton('.figure-source-dialog .secondary-action','取消');
  await wait(()=>evaluate('document.activeElement?.classList.contains("figure-source-trigger") && document.activeElement.textContent.includes("已选 1")'),'取消不影响已选段落，焦点回到入口');
  const figureAppearance = await evaluate('document.documentElement.dataset.uiAppearance');
  for (const [appearance,width,height] of [['modern',1512,882],['modern',660,640],['classic',1512,882],['classic',660,640]]) {
    await evaluate('document.documentElement.dataset.uiAppearance='+JSON.stringify(appearance));
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await delay(300);
    const layout = await evaluate(`(() => {
      const dialog = document.querySelector('.bid-figure-dialog');
      const body = dialog.querySelector('.bid-figure-tools');
      const box = selector => dialog.querySelector(selector).getBoundingClientRect();
      const preview = box('.figure-editor-media'), form = box('.figure-editor-settings');
      const arrows = [...body.querySelectorAll('select')].every(el => {
        const styles = getComputedStyle(el);
        return styles.backgroundImage !== 'none' && parseFloat(styles.paddingRight) >= 32;
      });
      return {arrows, sideBySide:preview.right <= form.left, stacked:preview.bottom <= form.top,
        horizontal:body.scrollWidth - body.clientWidth, vertical:body.scrollHeight - body.clientHeight,
        footer:box('.app-dialog-actions').bottom <= innerHeight && box('.app-dialog-actions').top >= body.getBoundingClientRect().bottom - 1};
    })()`);
    console.log('章节配图布局',appearance,width,layout);
    const shot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'figure-editor-'+appearance+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
    assert(layout.arrows, '配图下拉箭头可见且与文字留有间距');
    assert(layout.footer && layout.horizontal <= 1, '配图管理保存按钮可见且无横向溢出');
    assert(width > 860 ? layout.sideBySide && layout.vertical <= 1 : layout.stacked, '宽屏并排显示，窄屏上下排列');
  }
  await evaluate('document.documentElement.dataset.uiAppearance='+JSON.stringify(figureAppearance));
  await send('Emulation.clearDeviceMetricsOverride');
  await delay(200);
  await clickVisibleButton('.bid-figure-dialog button','放大查看');
  const checkLightbox = async () => {
    await wait(()=>evaluate('document.querySelector(".figure-lightbox img")?.clientWidth>0'),'灯箱加载图片');
    await delay(300);
    // CDP 鼠标事件绕过 Electron 原生窗口拖动，单独验证命中区是否已排除拖动。
    const controls = await evaluate(`[...document.querySelectorAll('.figure-lightbox header button')].map(b=>{
      const r=b.getBoundingClientRect();
      return {name:b.ariaLabel||b.textContent,top:r.top,region:getComputedStyle(b).webkitAppRegion,
        hit:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),disabled:b.disabled};
    })`);
    console.log('灯箱命中检查',JSON.stringify(controls));
    assert(controls.length===4 && controls.every(c=>c.hit && !c.disabled && c.region==='no-drag'), '四个按钮排除原生窗口拖动');
    assert(await evaluate(`(() => {
      const img = document.querySelector('.figure-lightbox img'), stage = img.parentElement;
      const rect = img.getBoundingClientRect();
      return stage.scrollHeight<=stage.clientHeight+1 && stage.scrollWidth<=stage.clientWidth+1 &&
        rect.height>0 && Math.abs(rect.width/rect.height - img.naturalWidth/img.naturalHeight)<0.01 &&
        Math.max(rect.height/stage.clientHeight, rect.width/stage.clientWidth)>0.99;
    })()`),'打开灯箱按比例显示完整图片');
  };
  await checkLightbox();
  await takeFigureShot('figure-lightbox');
  await clickVisibleButton('.figure-lightbox button[aria-label="放大"]','');
  await wait(()=>evaluate('!!document.querySelector(".figure-lightbox-stage[data-zoomed]")'),'灯箱放大');
  const panStart = await evaluate(`(() => {
    const box = document.querySelector('.figure-lightbox-stage');
    const rect = box.getBoundingClientRect();
    return { x:rect.left+rect.width/2, y:rect.top+rect.height/2, scroll:box.scrollLeft };
  })()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:panStart.x,y:panStart.y,button:'left',buttons:1,clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:panStart.x-60,y:panStart.y,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:panStart.x-60,y:panStart.y,button:'left',clickCount:1});
  await wait(()=>evaluate('document.querySelector(".figure-lightbox-stage")?.scrollLeft > '+panStart.scroll),'灯箱放大后拖动图片');
  await clickVisibleButton('.figure-lightbox button','适应窗口');
  await checkLightbox();
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await wait(()=>evaluate('!document.querySelector(".figure-lightbox") && !!document.querySelector(".bid-figure-dialog")'),'Esc 仅关闭灯箱');
  await clickVisibleButton('.bid-figure-dialog button','编辑图形');
  await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0'),'本地编辑预览');
  const svgBefore = await evaluate('document.querySelector(".svg-proof-paper img").src');
  await evaluate(`(()=>{const el=document.querySelector("select[aria-label=选择编辑项]");el.value="1";el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait(()=>evaluate('document.querySelector(".svg-highlight")?.textContent.includes("02") && document.querySelector(".svg-proof-paper img").naturalWidth>0'),'切换高亮条目');
  assert.notEqual(await evaluate('document.querySelector(".svg-proof-paper img").src'),svgBefore);
  await evaluate('document.querySelector(".svg-highlight input").click()');
  assert(!await evaluate('atob(document.querySelector(".svg-proof-paper img").src.split(",")[1]).includes("@keyframes locate")'),'关闭高亮查看原样');
  await evaluate('document.querySelector(".svg-highlight input").click()');
  assert(!await evaluate('!!document.querySelector(".svg-proof .secondary-action:enabled")'),'选择和高亮不生成撤销记录');
  await clickVisibleButton('.svg-inspector .figure-kind-trigger');
  await delay(300);
  assert(await evaluate('!document.querySelector(".figure-kind-auto") && !!document.querySelector(".figure-kind-results button[aria-pressed=true]")'),'编辑图稿定位当前图型，不显示自动匹配');
  await clickVisibleButton('.figure-kind-dialog .app-dialog-close','');
  await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog") && !!document.querySelector(".svg-studio")'),'取消选择保留编辑中的图稿');
  const studioTitle = await evaluate('document.querySelector("[aria-label=图稿标题]").value');
  await evaluate(`(()=>{const el=document.querySelector("[aria-label=图稿标题]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"新标题");el.dispatchEvent(new Event("input",{bubbles:true}))})()`);
  await clickVisibleButton('.svg-studio button','撤销');
  assert.equal(await evaluate('document.querySelector("[aria-label=图稿标题]").value'),studioTitle);
  await clickVisibleButton('.svg-studio button','重做');
  assert.equal(await evaluate('document.querySelector("[aria-label=图稿标题]").value'),'新标题');
  await clickVisibleButton('.svg-studio button','恢复原图');
  for(const [theme,width,height] of [['classic',1440,880],['dark',1512,882],['aurora',660,640]]){
    await evaluate('document.documentElement.dataset.uiTheme='+JSON.stringify(theme));
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await delay(320);
    await takeFigureShot('figure-studio-'+theme);
    const stacked=await evaluate('document.querySelector(".svg-proof").getBoundingClientRect().bottom <= document.querySelector(".svg-inspector").getBoundingClientRect().top');
    assert.equal(stacked,width<=860,'编辑器在窄屏上下排列');
    assert(await evaluate('[...document.querySelectorAll(".svg-studio,.svg-inspector,.svg-studio-foot")].every(el=>el.scrollWidth<=el.clientWidth+1)&&document.querySelector(".svg-studio-foot").getBoundingClientRect().bottom<=innerHeight'),'图稿编辑布局无横向溢出');
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await clickVisibleButton('.svg-studio button','取消编辑');
  await clickVisibleButton('.bid-figure-dialog .app-dialog-actions button','取消');
  await wait(()=>evaluate('!document.querySelector(".bid-figure-dialog")'),'关闭已保存图片弹窗');
  await clickAction('.expansion-original-modal .content-word-dialog-head button', '关闭');
  const storedOutline=(await readRewrite()).outlineData.outline;
  const targetFile=fs.readdirSync(root,{recursive:true}).find(file=>/figure-[a-f0-9-]+\.png$/.test(file)&&storedOutline.some(item=>item.content?.includes(path.basename(file))));
  assert(targetFile,'模拟项目内存在已保存的配图');
  const brokenImage=path.join(root,targetFile);
  fs.renameSync(brokenImage,brokenImage+'.bak');
  await clickAction('.floating-toolbar button','导出方案');
  await wait(()=>evaluate('document.querySelector(".app-dialog-card")?.innerText.includes("本地图片缺失")'),'导出检查定位图片缺失');
  await evaluate(`[...document.querySelectorAll('.app-dialog-card button')].find(b=>b.textContent==='检查与重绘' && b.parentElement.innerText.includes('本地图片缺失')).click()`);
  await clickAction('.bid-figure-tools button','重新绘制');
  await wait(()=>evaluate('document.querySelector(".bid-figure-tools img")?.naturalWidth > 0'),'缺失配图重绘');
  await wait(()=>evaluate(`[...document.querySelectorAll('.app-dialog-actions button')].some(el=>el.textContent==='保存修改'&&!el.disabled)`),'重绘保存可用');
  await clickAction('.app-dialog-actions button','保存修改');
  await wait(()=>evaluate('!document.querySelector(".app-dialog-card")'),'重绘后关闭检查并取消旧版导出');
  const exportChecked = async () => {
    await clickAction('.floating-toolbar button', '导出方案');
    await reviewDuplicates();
    await wait(()=>evaluate('Boolean(document.querySelector(".app-action-dialog-card, .bid-export-choice-list"))'),'导出前检查或格式选择');
    const check = await evaluate('document.querySelector(".app-action-dialog-card")?.textContent');
    if (check) {
      console.log('导出检查',check.slice(0,120));
      assert(check.includes('导出前检查'));
      await clickAction('.app-action-dialog-actions button','继续导出');
    }
  };
  const supplemented = path.join(root, '新增回滚章节.docx');
  fs.writeFileSync(exportTarget, supplemented, 'utf8');
  await exportChecked();
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '新增目录导出');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await finishWordExport(supplemented);
  const supplementedXml = new AdmZip(supplemented).readAsText('word/document.xml');
  assert(supplementedXml.indexOf('新增回滚章节') > supplementedXml.indexOf('验收方案'));
  assert(supplementedXml.includes('1.2.1 回退准备') && supplementedXml.includes('1.2.2 恢复核验'), '自动目录按层级编号');
  assert(!supplementedXml.includes(prompt), '提示词不写入导出文档');
  assert(supplementedXml.includes('1.2 新增回滚章节'), '原格式新增章节带目录编号');

  for (const mode of ['模板管理中的模板', '优化排版', '基础格式']) {
    const file = path.join(root, `新增目录-${mode}.docx`);
    fs.writeFileSync(exportTarget, file, 'utf8');
    await exportChecked();
    await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), mode);
    await clickAction('.bid-export-choice', mode);
    await clickAction('.bid-export-choice-card button', '继续导出');
    await finishWordExport(file);
    const document = new AdmZip(file).readAsText('word/document.xml');
    const heading = document.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(paragraph => paragraph.includes('新增回滚章节'));
    assert.match(heading, /<w:outlineLvl w:val="1"/, `${mode}保留新增章节层级`);
    assert(document.includes('回退准备') && document.includes('恢复核验') && document.includes('恢复后按清单'), mode + '包含自动下级目录与正文');
    assert(!document.includes(prompt), `${mode}不导出正文生成提示词`);
    if (mode === '基础格式') assert(heading.includes('1.2 新增回滚章节'), '基础格式按完整目录补齐新增章节编号');
  }

  fs.writeFileSync(exportTarget, '', 'utf8');
  await exportChecked();
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '打开导出方式后取消保存');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await wait(() => evaluate('!document.querySelector(".expansion-word-export-dialog, .bid-export-choice-card")'), '取消保存后关闭进度弹窗');

  fs.writeFileSync(exportTarget, path.join(root, '不存在的目录', '导出失败.docx'), 'utf8');
  await exportChecked();
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '打开导出方式后模拟写入失败');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await wait(() => evaluate('document.querySelector(".expansion-word-export-dialog h2")?.textContent==="Word 导出失败"'), '写入失败时显示错误');
  assert(await evaluate('!document.querySelector(".expansion-word-export-path")'), '失败时不显示导出路径');
  await clickAction('.expansion-word-export-dialog .app-dialog-actions button', '关闭');

  await clickAction('.content-expand-task-actions button', '检查与日志');
  await wait(()=>evaluate('document.querySelector(".expansion-review-body")?.textContent.includes("重复")'),'可定位重复段落');
  await clickAction('.app-dialog-actions button','关闭');
  await wait(()=>evaluate('!document.querySelector(".expansion-review-body")'),'关闭检查面板');
  await evaluate('document.querySelector(".expand-chapter-preview").click()');
  await wait(()=>evaluate('document.querySelector("select[aria-label=历史版本]")?.options.length==='+expectedVersions),'查看第一节历史版本');
  await evaluate(`(() => {const select=document.querySelector('select[aria-label=历史版本]');select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait(()=>evaluate('document.querySelector(".bid-version-diff")?.innerText.includes("改写后的回退流程")'),'历史版与当前正文并排展示');
  assert(await evaluate('document.querySelectorAll(".bid-version-row[data-changed=true]").length>0'));
  await clickAction('.expansion-rewrite button','单独预览历史版');
  await wait(()=>evaluate('!document.querySelector(".bid-version-diff")'),'历史版单独预览');
  await clickAction('.expansion-rewrite button','与当前版对比');
  await clickAction('.expansion-rewrite button','恢复正文');
  await wait(()=>evaluate('document.querySelector(".app-action-dialog-card")?.textContent.includes("恢复历史版本")'),'历史恢复二次确认');
  await clickAction('.app-action-dialog-actions button','确认恢复');
  await wait(async()=> (await readRewrite()).outlineData.outline[0].content===saved.outlineData.outline[0].content,'恢复指定历史版本的正文和配图');
  await clickAction('.expansion-original-modal .content-word-dialog-head button', '关闭');
  const beforeBatch = (await readRewrite()).outlineData.outline;
  await evaluate('document.querySelectorAll(".app-toast-close").forEach(button=>button.click())');
  await clickAction('button','批量配图');
  await wait(()=>evaluate('!!document.querySelector(".batch-figure-list .figure-edit-action")'),'批量列表有单图编辑入口');
  await delay(300);
  await clickVisibleButton('.batch-figure-modes button','本地换样式');
  await wait(()=>evaluate('!!document.querySelector(".batch-figures .svg-look-options")'),'批量样式可直接切换');
  await evaluate('document.querySelector(".batch-figure-list [data-format=Mermaid] input").click()');
  await wait(()=>evaluate('!!document.querySelector(".batch-figures img[alt=样式预览]")?.naturalWidth && !document.querySelector(".batch-figures .svg-look-options")'),'单选 Mermaid 对照，不显示 SVG 专属选项');
  await clickAction('.batch-figure-filter button','清空选择');
  await evaluate('document.querySelector(".batch-figure-list [data-format=SVG] input").click()');
  for (const look of ['flat','technical','depth','academic']) {
    await clickVisibleButton('.batch-figures .svg-look-options button[data-look='+look+']');
    await wait(()=>evaluate('document.querySelector(".batch-figures img[alt=样式预览]")?.naturalWidth>0'),'自动预览 '+look);
    await takeFigureShot('batch-style-'+look);
  }
  await evaluate('document.querySelector(".batch-figure-list .figure-edit-action").scrollIntoView({block:"center"})');
  await delay(150);
  await clickVisibleButton('.batch-figure-list .figure-edit-action','编辑图形');
  await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0'),'批量列表打开单图编辑');
  await delay(250);
  await clickVisibleButton('.svg-studio-foot button','应用图稿');
  await wait(()=>evaluate('!document.querySelector(".svg-studio") && !!document.querySelector(".batch-figures .primary-action:enabled")'),'手动编辑回到待确认预览');
  assert.deepEqual((await readRewrite()).outlineData.outline,beforeBatch,'确认前未修改正文');
  await clickVisibleButton('.batch-figures .app-dialog-actions button','关闭');
  await wait(()=>evaluate('!document.querySelector(".batch-figures")'),'放弃批量预览');
  await clickAction('button','批量配图');
  await clickAction('.batch-figures button','全选筛选结果');
  const setBatchDirection = async value => evaluate(`(() => {
    const field = document.querySelector('textarea[aria-label=批量重绘方向]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await setBatchDirection('按业务顺序从左到右排列。每个步骤标明输入、处理动作和交付结果。\n\n用不同颜色区分系统自动处理和人工核验，保持原有图题。');
  for (const [appearance,width,height] of [['modern',1512,882],['modern',660,640],['classic',1512,882]]) {
    await evaluate('document.documentElement.dataset.uiAppearance='+JSON.stringify(appearance));
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await delay(300);
    await takeFigureShot('batch-redraw-'+appearance+'-'+width);
    assert(await evaluate(`(() => {
      const field=document.querySelector('.batch-figures textarea'), body=field.closest('.bid-figure-tools');
      const filter = body.querySelector('.batch-figure-filter').getBoundingClientRect();
      const direction = field.getBoundingClientRect();
      return (filter.left >= direction.right || filter.top >= direction.bottom) &&
        field.clientHeight>=120 && body.scrollWidth<=body.clientWidth+1 &&
        document.querySelector('.batch-figures .app-dialog-actions').getBoundingClientRect().bottom<=innerHeight;
    })()`),'重绘方向多行编辑、底部可操作且无横向溢出');
  }
  await evaluate('document.documentElement.dataset.uiAppearance='+JSON.stringify(figureAppearance));
  await send('Emulation.clearDeviceMetricsOverride');
  await delay(250);
  await clickVisibleButton('.batch-figure-list button[aria-label^=查看原图]', '原图');
  await checkLightbox();
  const fitWidth = await evaluate('document.querySelector(".figure-lightbox img").clientWidth');
  for (const [action,scale] of [['缩小',0.5],['放大',1],['放大',1.5],['适应窗口',1]]) {
    await clickVisibleButton(action==='适应窗口'?'.figure-lightbox button':'.figure-lightbox button[aria-label='+action+']',
      action==='适应窗口'?action:'');
    await wait(()=>evaluate(`document.querySelector('.figure-lightbox-scale').textContent==='${scale*100}%' &&
      Math.abs(document.querySelector('.figure-lightbox img').clientWidth-${fitWidth*scale})<2`),'批量原图 '+action);
  }
  await checkLightbox();
  await clickVisibleButton('.figure-lightbox button[aria-label=关闭大图]', '');
  await wait(()=>evaluate('!document.querySelector(".figure-lightbox") && !!document.querySelector(".batch-figures")'),'返回批量配图');
  await setBatchDirection('绘图要求\n'.repeat(790)+'长重绘方向末尾');
  await clickVisibleButton('.figure-kind-trigger[aria-label=批量图型]','自动匹配');
  await delay(300);
  await clickVisibleButton('.figure-kind-groups button[aria-label=网络与部署]');
  await clickVisibleButton('.figure-kind-results button[value=mesh]','多节点网络拓扑图');
  await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog")'),'选择拓扑图后返回批量配图');
  await clickVisibleButton('.figure-kind-trigger[aria-label=批量图型]','多节点网络拓扑图');
  await delay(300);
  assert(await evaluate('document.querySelector(".figure-kind-results button[value=mesh]")?.ariaPressed==="true"'),'再次打开定位已选分类');
  await clickVisibleButton('.figure-kind-auto','按标题与正文匹配');
  await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog")'),'恢复自动匹配');
  await clickVisibleButton('.figure-kind-trigger[aria-label=批量图型]','自动匹配');
  await delay(300);
  await clickVisibleButton('.figure-kind-results button[value=flow]','业务流程图');
  await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog") && document.querySelector(".batch-figures .figure-kind-trigger")?.innerText==="业务流程图"'),'批量选择流程图');
  await clickAction('.batch-figures button','开始重绘');
  await wait(()=>evaluate('document.querySelector(".batch-figures")?.innerText.includes("重试未完成（1）") && !!document.querySelector(".batch-figures img[alt=重绘预览]")'),'仅重试失败图片');
  const retained=await evaluate('document.querySelector(".batch-figures img[alt=重绘预览]").src');
  await clickAction('.batch-figures button','重试未完成');
  await wait(()=>evaluate('document.querySelectorAll(".batch-figures img[alt=重绘预览]").length>=2 && !!document.querySelector(".batch-figures .primary-action:enabled")'),'跨章节批量重绘预览');
  assert((await evaluate('[...document.querySelectorAll(".batch-figures img[alt=重绘预览]")].map(i=>i.src)')).includes(retained));
  await clickVisibleButton('.batch-figure-list button[aria-label^=查看重绘预览]', '重绘预览');
  await checkLightbox();
  await clickVisibleButton('.figure-lightbox button[aria-label=关闭大图]', '');
  await wait(()=>evaluate('!document.querySelector(".figure-lightbox")'),'关闭重绘预览灯箱');
  assert.deepEqual((await readRewrite()).outlineData.outline,beforeBatch);
  await clickAction('.batch-figures button','确认替换');
  await wait(()=>evaluate('!document.querySelector(".batch-figures")'),'保存批量重绘');
  assert((await readRewrite()).outlineData.outline.filter((item,i)=>item.content!==beforeBatch[i].content).length>=2);
  const beforeStyle = (await readRewrite()).outlineData.outline;
  await clickAction('button','批量配图');
  await clickAction('.batch-figure-modes button','本地换样式');
  await clickAction('.batch-figures button','全选可调整配图');
  await clickAction('.batch-figures .svg-look-options button','科技立体');
  await wait(()=>evaluate('document.querySelectorAll(".batch-figures img[alt=样式预览]").length>=2 && !!document.querySelector(".batch-figures .primary-action:enabled")'),'全文 SVG 预览');
  await takeFigureShot('batch-style-multiple');
  await clickAction('.batch-figure-list .figure-edit-action','编辑图形');
  await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.naturalWidth>0'),'编辑首张样式预览');
  await evaluate(`(()=>{const field=document.querySelector('.svg-inspector input[aria-label=图稿标题]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'单图修订标题');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wait(()=>evaluate('document.querySelector(".svg-proof-paper img")?.alt==="单图修订标题" && !!document.querySelector(".svg-studio-foot .primary-action:enabled")'),'修改图题后更新预览');
  await clickAction('.svg-studio-foot button','应用图稿');
  await wait(()=>evaluate('!document.querySelector(".svg-studio") && !!document.querySelector(".batch-figures .primary-action:enabled")'),'返回批量对比');
  assert.deepEqual((await readRewrite()).outlineData.outline,beforeStyle);
  await clickAction('.batch-figures .app-dialog-actions button','确认替换');
  await wait(()=>evaluate('!document.querySelector(".batch-figures")'),'提交手动编辑和批量样式');
  const styled = (await readRewrite()).outlineData.outline;
  const {figureBlocks, figureSource, illustrationBlocks} = await import('../src/shared/utils/figureDocument.mjs');
  const {mermaidStyle} = await import('../src/shared/utils/mermaidSource.mjs');
  const targets = beforeStyle.filter(item=>illustrationBlocks(item.content).some(fig=>fig.mermaid || /\/(?:figure|html)-/.test(fig.url)));
  for (const row of styled.flatMap(item=>illustrationBlocks(item.content)).filter(block=>block.mermaid)) {
    assert(mermaidStyle(row.block),'换样式保留 Mermaid 图源');
  }
  assert(targets.length>=2);
  const changedIds=styled.filter((item,i)=>item.content!==beforeStyle[i].content).map(item=>item.id);
  assert(changedIds.length>=2 && changedIds.every(id=>targets.some(item=>item.id===id)));
  for(const item of styled.filter(row=>targets.some(t=>t.id===row.id))) {
    assert.equal(figureSource(item.content),figureSource(beforeStyle.find(t=>t.id===item.id).content));
    for (const block of figureBlocks(item.content).filter(fig=>fig.url.includes('/figure-'))) {
      const input={workflowKind:'existing-plan-expansion',projectId,nodeId:item.id,expected:item.content,url:block.url,action:'draft'};
      const savedDraft=await evaluate(`window.yibiao.technicalPlan.figureAction(${JSON.stringify(input)})`);
      assert.equal(savedDraft.draft.style.look,'depth','编辑图稿和批量预览保存的风格一致');
    }
  }
  assert.equal(styled.filter(item=>item.content?.includes('单图修订标题')).length,1);
  const otherProjectId = await evaluate(`(async () => {
    const workflowKind = 'existing-plan-expansion';
    const other = await window.yibiao.technicalPlan.createProject({workflowKind,projectName:'重置隔离对照'});
    const projectId = other.project.id;
    await window.yibiao.technicalPlan.importTenderDocument({workflowKind,projectId});
    return projectId;
  })()`);
  const reopenReset = async () => {
    await evaluate('[...document.querySelectorAll(".floating-toolbar button")].find(el=>el.textContent==="重置").click()');
    await wait(()=>evaluate('Boolean([...document.querySelectorAll("[role=dialog] h2")].find(el=>el.textContent==="重置方案扩写"))'),'重置确认弹窗');
  };
  await reopenReset();
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(el=>el.textContent==="取消").click()');
  await wait(()=>evaluate('!Array.from(document.querySelectorAll("[role=dialog] h2")).some(el=>el.textContent==="重置方案扩写")'),'取消后保留项目');
  assert(await evaluate('Boolean(document.querySelector(".classic-expansion-card"))'));
  const originalBeforeReset = fs.readFileSync(sourceDocx);
  await reopenReset();
  await evaluate('[...document.querySelectorAll("[role=dialog] button")].find(el=>el.textContent==="确认重置").click()');
  await wait(()=>evaluate('Boolean(document.querySelector(".plan-expansion-import-panel"))'),'重置后返回导入');
  const resetState = await evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'})');
  assert.equal(resetState.projectId, projectId, '保留当前项目');
  assert.equal(resetState.step, 'document-analysis');
  assert.equal(resetState.tenderFile, null);
  assert.equal(resetState.originalPlanFile, null);
  assert.equal(resetState.outlineData, null);
  assert.equal(resetState.contentGenerationRuntime, undefined);
  const otherState = await evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(otherProjectId)+'})');
  assert(otherState.tenderFile?.contentHash, '重置不清除其他扩写项目的导入资料');
  assert.deepEqual(fs.readFileSync(sourceDocx), originalBeforeReset, '保留用户原始文件');
  assert(fs.existsSync(exportDocx), '保留已导出文档');
  const snapshotScope = {workflowKind:'existing-plan-expansion',projectId};
  await evaluate(`(async()=>{
    const resolve = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
    const {default:React} = await import(resolve('react.js'));
    const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
    const {default:Dialog}=await import('/src/features/technical-plan/components/BidSnapshotDialog.tsx');
    window.__expansionRoot.render(React.createElement(Providers,null,React.createElement(Dialog,{project:{workflowKind:'existing-plan-expansion',id:${JSON.stringify(projectId)},name:'快照测试'},close:()=>window.__expansionRoot.unmount(),onRestore:()=>{}})));
  })()`);
  await wait(()=>evaluate('document.querySelector(".app-dialog-card")?.innerText.includes("重置项目前")'),'重置前自动快照');
  await clickAction('.app-dialog-card button','恢复');
  await clickAction('.app-dialog-actions button','确认恢复');
  await wait(()=>evaluate('!document.querySelector(".app-dialog-card")'),'恢复完成');
  const restored = await evaluate(`window.yibiao.technicalPlan.loadState(${JSON.stringify(snapshotScope)})`);
  assert(restored.outlineData.outline.some(item=>item.content?.includes('figure-')),'恢复章节和图片引用');
  assert(fs.existsSync(restored.originalPlanFile.sourcePath),'恢复原稿副本');
  const snapshots = await evaluate(`window.yibiao.technicalPlan.projectSnapshots(${JSON.stringify({...snapshotScope,action:'list'})})`);
  assert.equal(snapshots[0].label,'恢复前自动保存');
  assert(snapshots.length<=5);
  for (const [appearance,status,width,action] of [
    ['modern','running',1512,'暂停'],['modern','paused',660,'继续'],
    ['classic','running',1512,'暂停'],['classic','paused',1280,'继续'],
  ]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});
    await evaluate(`(async()=>{
      const resolve = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
      const {default:React} = await import(resolve('react.js'));
      const {default:Providers} = await import('/src/app/providers/AppProviders.tsx');
      const {default:Outline} = await import('/src/features/technical-plan/pages/OutlineEditPage.tsx');
      localStorage.setItem('yudubid-ui-appearance','${appearance}');
      document.documentElement.dataset.uiAppearance='${appearance}';
      document.querySelector('#expansion-smoke').className='${appearance}'==='modern'?'app-shell modern-shell':'app-shell';
      const {default:ReactDOM} = await import(resolve('react-dom_client.js'));
      window.__settingsRoot ??= ReactDOM.createRoot(document.querySelector('#expansion-smoke'));
      window.__settingsRoot.render(React.createElement(Providers,null,React.createElement('div',{className:'technical-workbench'},React.createElement(Outline,{
        workflowKind:'technical-plan',projectOverview:'',techRequirements:'',responseFileRequirements:'',
        outlineMode:'free',referenceKnowledgeDocumentIds:[],outlineData:null,task:{status:'${status}',progress:50,logs:Array.from({length:30},(_,i)=>"正在生成目录 "+i)}
      }))));
    })()`);
    if (appearance === 'classic') {
      await wait(()=>evaluate(`document.querySelector('.outline-progress-head .outline-task-controls')?.innerText.includes('${action}')`),'守矩目录任务操作');
      for (const expanded of [false,true]) {
        if (expanded) await evaluate("document.querySelector('.outline-progress-summary > button').click()");
        await wait(()=>evaluate(`document.querySelector('.outline-progress-summary > button').ariaExpanded==='${expanded}'`),'守矩进度展开状态');
        const visible=await evaluate(`(()=>{
          const panel=document.querySelector('.outline-progress-panel');
          const logs=panel.querySelector('.outline-progress-log');
          const buttons=[...panel.querySelectorAll('.outline-task-controls button')];
          return logs.scrollHeight>logs.clientHeight && [0,logs.scrollHeight].every(top=>{
            logs.scrollTop=top;
            return buttons.length===2 && buttons.every(button=>{
              const r=button.getBoundingClientRect();
              return r.bottom<=logs.getBoundingClientRect().top && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
            });
          });
        })()`);
        if (!visible) console.log(await evaluate(`['.outline-progress-panel','.outline-progress-log','.outline-task-controls button'].map(sel=>{const el=document.querySelector(sel);const r=el.getBoundingClientRect();return [sel,r.x,r.y,r.width,r.height,el.scrollHeight,document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,100)]})`));
        console.log('守矩日志滚动时按钮可点击',status,expanded,visible);
        assert(visible);
      }
      await evaluate("document.querySelector('.outline-progress-summary > button').click()");
      continue;
    }
    await wait(()=>evaluate(`document.querySelector('.modern-outline-progress .outline-task-controls')?.innerText.includes('${action}')`),'目录生成操作栏');
    const layout=await evaluate(`(()=>{
      const panel=document.querySelector('.modern-outline-progress');
      const buttons=[...panel.querySelectorAll('button')];
      const center=el=>el.getBoundingClientRect().top+el.offsetHeight/2;
      return {labels:buttons.map(el=>el.innerText),overflow:panel.scrollWidth-panel.clientWidth,
        offset:Math.max(...buttons.map(el=>Math.abs(center(el)-center(panel.querySelector('.outline-task-progress-summary')))))};
    })()`);
    console.log('目录操作布局',width,layout);
    assert.deepEqual(layout.labels,[action,'停止','查看过程']);
    assert(layout.overflow<=1 && layout.offset<=1);
    await evaluate('document.querySelector(".modern-outline-progress-actions > button").click()');
    await wait(()=>evaluate('!!document.querySelector(".modern-outline-progress-detail")'),'展开目录过程');
    const fixed=await evaluate(`(()=>{
      const panel=document.querySelector('.modern-outline-progress');
      const detail=panel.querySelector('.modern-outline-progress-detail');
      const controls=[panel.querySelector('.outline-task-progress-summary'),...panel.querySelectorAll('button')];
      const tops=controls.map(el=>el.getBoundingClientRect().top);
      return detail.clientHeight>0 && detail.scrollHeight>detail.clientHeight && [0,detail.scrollHeight].every(top=>{
        panel.scrollTop=detail.scrollTop=top;
        return panel.scrollTop===0 && (top===0 || detail.scrollTop>0) && controls.every((el,i)=>{
          const r=el.getBoundingClientRect();
          return r.top===tops[i] && r.bottom<=detail.getBoundingClientRect().top &&
            el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
      });
    })()`);
    assert(fixed,'启象滚动目录过程时进度条或操作按钮移动、被遮挡');
    await evaluate('document.querySelector(".modern-outline-progress-actions > button").click()');
    await wait(()=>evaluate('!document.querySelector(".modern-outline-progress-detail")'),'收起目录过程');
  }
  await send('Emulation.clearDeviceMetricsOverride');
  for (const appearance of ['modern', 'classic']) {
    await evaluate(`(async () => {
      const resolve = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
      const { default: React } = await import(resolve('react.js'));
      const { default: Providers } = await import('/src/app/providers/AppProviders.tsx');
      const { default: Settings } = await import('/src/features/technical-plan/pages/GenerationSettingsPage.tsx');
      localStorage.setItem('yudubid-ui-appearance', '${appearance}');
      document.documentElement.dataset.uiAppearance = '${appearance}';
      const { default: ReactDOM } = await import(resolve('react-dom_client.js'));
      window.__settingsRoot ??= ReactDOM.createRoot(document.querySelector('#expansion-smoke'));
      window.settingWrites=[];
      const referenceKnowledgeDocumentIds=[];
      function TestSettings(){
        const [options,setOptions]=React.useState(undefined);
        return React.createElement(Settings,{options,originalPlanFile:null,originalPlanMarkdown:'',referenceKnowledgeDocumentIds,
          onSave:async next=>{
            await new Promise(resolve=>setTimeout(resolve,300));
            window.settingWrites.push([next.useSvgImages,next.figureIndex,next.useVisioImages]); window.savedVisio=next.visio;
            window.savedAppearance=next.vectorAppearance; window.savedDiagramTheme=next.figureTheme;
            setOptions(next);
            return true;
          }});
      }
      window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(TestSettings)));
    })()`);
    const tab = appearance==='modern'?'#modern-generation-tab-illustration':'#generation-settings-tab-illustration';
    await wait(()=>evaluate(`!!document.querySelector('${tab}')`),'生成设置入口');
    if (appearance === 'modern') {
      for (const width of [1512, 1336]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:880,deviceScaleFactor:1,mobile:false});
        const gap = await evaluate(`(() => {
          const panel = document.querySelector('.modern-generation-content');
          const stack = panel.querySelector('.modern-generation-stack');
          return panel.clientWidth - parseFloat(getComputedStyle(panel).paddingRight) - parseFloat(getComputedStyle(panel).paddingLeft) - stack.offsetWidth;
        })()`);
        console.log('生成设置剩余宽度', width, gap);
        assert(Math.abs(gap) <= 1);
      }
      await send('Emulation.clearDeviceMetricsOverride');
    }
    const groupSelector = appearance==='modern'?'.modern-generation-folder':'.generation-settings-folder';
    await evaluate(`document.querySelector('${tab.replace('illustration','knowledge')}').click()`);
    await wait(()=>evaluate(`document.querySelectorAll('${groupSelector}').length===2`),'生成设置按文件夹归类');
    await evaluate(`document.querySelector('${tab}').click()`);
    await wait(()=>evaluate('!!document.querySelector(".vector-detail select")'),'矢量配图设置');
    const checkGlobal = async () => assert(await evaluate('!document.querySelector(".figure-kind-trigger,.visio-sample") && !document.querySelector(".vector-settings .vector-style-fold").open && !document.querySelector("[aria-label=全局设置] .vector-style-fold")'),'全局按正文选图，统一样式默认收起');
    await checkGlobal();
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".bid-figure-strategy [role=switch]")].map(el=>el.getAttribute("aria-checked"))'),['true','false','false','false','false']);
    await checkStyleFields('generation-'+appearance);
    const dimensions=await evaluate(`['启用矢量配图','文末附插图清单','每小节至少配一张图'].map(name=>{
      const toggle=document.querySelector('[role=switch][aria-label="'+name+'"]');
      const field=toggle.parentElement;
      return [toggle.offsetWidth,toggle.offsetHeight,getComputedStyle(field.querySelector('strong')).fontSize,getComputedStyle(field.querySelector('small')).fontSize];
    })`);
    const initialShot = await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'figure-default-'+appearance+'.png'),Buffer.from(initialShot.data,'base64'));
    assert.deepEqual(dimensions[0],dimensions[2]);
    assert.deepEqual(dimensions[1],dimensions[2]);
    await evaluate('document.querySelector(".bid-figure-field [role=switch]").focus();document.querySelector(".bid-figure-field [role=switch]").click()');
    await wait(()=>evaluate('!document.querySelector(".vector-settings")'),'关闭矢量配图收起策略');
    assert(await evaluate('document.querySelector(".vector-format-note")?.innerText === "支持 SVG、Visio 生图" && document.querySelector(".vector-format-note").offsetWidth > 0'),'关闭时仍展示支持的矢量格式');
    await evaluate('document.querySelector("[role=switch][aria-label=文末附插图清单]").focus();document.querySelector("[role=switch][aria-label=文末附插图清单]").click()');
    await wait(()=>evaluate('document.querySelector("[role=switch][aria-label=文末附插图清单]").getAttribute("aria-checked")==="true"'),'插图清单独立开关');
    await wait(()=>evaluate('window.settingWrites.at(-1)?.[1]===true'),'自动保存期间继续修改不会被旧回包覆盖');
    assert.deepEqual(await evaluate('window.settingWrites'),[[false,false,false],[false,true,false]]);
    await evaluate('document.querySelector("[aria-label=启用矢量配图]").click()');
    await wait(()=>evaluate('!!document.querySelector(".vector-modes button[value=svg][aria-pressed=true]")'),'恢复原矢量模式');
    await evaluate('document.querySelector(".vector-modes button[value=mixed]").click()');
    await wait(()=>evaluate('!!document.querySelector(".vector-policy select")'),'混合模式按策略选图');
    await checkGlobal();
    await evaluate(`{const el=document.querySelector('.vector-policy select');el.focus();el.value='svg';el.dispatchEvent(new Event('change',{bubbles:true}));el.blur();}`);
    await wait(()=>evaluate('window.savedVisio?.priority==="svg" && window.settingWrites.at(-1)?.[0] && window.settingWrites.at(-1)?.[2]'),'混合模式保存 SVG 优先');
    await evaluate('document.querySelector(".vector-modes button[value=visio]").focus();document.activeElement.click()');
    await evaluate('document.activeElement.blur()');
    await wait(()=>evaluate('!document.querySelector(".vector-policy") && !window.settingWrites.at(-1)?.[0] && window.settingWrites.at(-1)?.[2]'),'仅 Visio 收起混合策略');
    assert.deepEqual(await evaluate('window.settingWrites.at(-1)'),[false,true,true]);
    await checkGlobal();
    await evaluate('document.querySelector(".vector-style-fold").open=true');
    await wait(()=>evaluate('!!document.querySelector(".vector-style-fold [aria-label=编辑配色]")'),'Visio 共用配色');
    await evaluate(`{const el=document.querySelector('.vector-style-fold [aria-label=编辑配色]');el.focus();el.value='service';el.dispatchEvent(new Event('change',{bubbles:true}));el.blur()}`);
    await wait(()=>evaluate('window.savedVisio?.theme==="service" && window.savedVisio?.type==="auto"'),'统一配色保存并保留自动图型');
    await evaluate('{const el=document.querySelector(`[aria-label="Visio 节点图标"]`);el.focus();el.click()}');
    await wait(()=>evaluate('document.activeElement.getAttribute("aria-checked")==="true"'),'节点图标状态更新');
    await evaluate('document.activeElement.blur()');
    await wait(()=>evaluate('window.savedVisio?.icons && window.savedVisio.iconSet==="auto" && window.savedVisio.deviceView==="auto"'),'开启节点图标后自动选用设备素材');
    assert(await evaluate('!/设备图标库|图标设置|导入图标|设备外观/.test(document.querySelector(".vector-style-fold").textContent)'),'全局设置不展示图库选项');
    await evaluate('{const el=document.querySelector(`[aria-label="Visio 节点图标"]`);el.focus();el.click()}');
    await wait(()=>evaluate('document.activeElement.getAttribute("aria-checked")==="false"'),'节点图标状态更新');
    await evaluate('document.activeElement.blur()');
    await wait(()=>evaluate('window.savedVisio?.icons===false'),'节点图标开关可独立关闭');
    await evaluate('document.querySelector(".vector-style-fold").open=false');
    await evaluate(`document.querySelector('[aria-label="启用 HTML 生图"]').click()`);
    await wait(()=>evaluate('!!document.querySelector(".bid-figure-children input[type=number]")'),'开启 HTML 展开数量上限');
    await evaluate(`{document.querySelector('.diagram-style-fold').open=true;const el=document.querySelector('.diagram-style-fold [aria-label=编辑配色]');el.focus();el.value='official';el.dispatchEvent(new Event('change',{bubbles:true}));el.blur()}`);
    await wait(()=>evaluate('window.savedDiagramTheme==="official" && window.savedAppearance?.figureTheme==="service" && window.savedVisio?.theme==="service"'),'HTML 换色不影响矢量图');
    await evaluate(`document.querySelector('[aria-label="启用 HTML 生图"]').click()`);
    await wait(()=>evaluate('!document.querySelector(".bid-figure-children input[type=number]")'),'关闭 HTML 收起设置');
    await evaluate('document.querySelector("[aria-label=每小节至少配一张图]").click()');
    await wait(()=>evaluate('document.querySelector("[aria-label=配图比例]").disabled && document.querySelector("[aria-label=配图比例]").value==="100"'),'每节配图时暂停比例设置');
    await evaluate('document.querySelector("[aria-label=每小节至少配一张图]").click()');
    await wait(()=>evaluate('document.querySelector("[aria-label=配图比例]").value==="30"'),'恢复原比例');
    await evaluate(`(()=>{const el=document.querySelector('[aria-label=配图比例]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'0');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(()=>evaluate('document.querySelector(".bid-figure-field [role=switch]").disabled && !document.querySelector("[aria-label=文末附插图清单]").disabled'),'比例为零只禁用新增配图');
    await send('Emulation.setDeviceMetricsOverride',{width:660,height:640,deviceScaleFactor:1,mobile:false});
    assert(await evaluate('[...document.querySelectorAll(".bid-figure-field,.visio-settings,.visio-panel")].every(row=>row.scrollWidth<=row.clientWidth+1)'), '窄窗口下配图设置未溢出');
    await send('Emulation.clearDeviceMetricsOverride');
    await delay(150);
    const shot=await send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(shots,'figure-settings-'+appearance+'.png'),Buffer.from(shot.data,'base64'));
    // 在实际章节编辑器中验证两个选图入口，包含图型选择器之上的放大弹窗。
    await evaluate(`(async()=>{
      const resolve = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
      const {default:React}=await import(resolve('react.js'));
      const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
      const {default:Tools}=await import('/src/features/technical-plan/components/FigureTools.tsx');
      window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(Tools,{
        workflowKind:'technical-plan',nodeId:'fixture',content:'平台调用接口，服务返回响应。',chapterTitle:'调用时序',
        defaults:{useVisioImages:true,figureTheme:'service',visio:{type:'network'}},save:async()=>true
      })));
    })()`);
    await wait(()=>evaluate('document.querySelector("#expansion-smoke button")?.textContent==="配图与版本"'),'章节管理入口');
    await evaluate('document.querySelector("#expansion-smoke button").click()');
    await wait(()=>evaluate('document.querySelector(".figure-redraw-settings select")?.value==="visio"'),'新增默认跟随仅 Visio');
    await evaluate(`(()=>{const s=document.querySelector('.figure-redraw-settings select');s.value='svg';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(()=>evaluate('!!document.querySelector(".figure-redraw-settings .figure-kind-trigger[aria-label=绘图类型]")'),'章节 SVG 图型');
    await evaluate('document.querySelector(".figure-kind-trigger[aria-label=绘图类型]").scrollIntoView({block:"center"})');
    await delay(200);
    await clickVisibleButton('.figure-kind-trigger[aria-label=绘图类型]','自动匹配');
    await delay(300);
    await takeFigureShot('figure-picker-'+appearance);
    const groupNames=await evaluate('[...document.querySelectorAll(".figure-kind-groups button")].map(button=>button.getAttribute("aria-label"))');
    assert(groupNames.length===8 && await evaluate('document.querySelector(".figure-kind-auto").ariaPressed==="true"'));
    assert(groupNames.every(name=>name.length===5), 'SVG 图型分类名称统一为五个字');
    assert.equal(groupNames.at(-1),'架构与场景','复杂图型分类放在最后');
    const pickerBounds=()=>evaluate(`['.figure-kind-dialog','.figure-kind-search','.figure-kind-groups'].map(selector=>{
      const {top,left,height,width}=document.querySelector(selector).getBoundingClientRect();
      return {top,left,height,width};
    })`);
    const bounds=await pickerBounds();
    const checkSixCards=async columns=>{
      const grid=await evaluate(`(()=>{
        const list=document.querySelector('.figure-kind-results');
        const cards=[...list.querySelectorAll('.figure-kind-card > button')];
        const boxes=cards.map(card=>card.getBoundingClientRect());
        return {
          columns:boxes.filter(box=>box.top===boxes[0].top).length,
          equal:boxes.every(box=>Math.abs(box.height-boxes[0].height)<1),
          remaining:list.getBoundingClientRect().bottom-boxes.at(-1).bottom,
          clipped:cards.some(card=>card.scrollHeight>card.clientHeight+1 || card.scrollWidth>card.clientWidth+1),
          preview:list.querySelector('.figure-kind-sample').getBoundingClientRect().height,
        };
      })()`);
      assert.equal(grid.columns,columns,'六张图按窗口宽度排列');
      assert(grid.equal && Math.abs(grid.remaining)<=1 && !grid.clipped,'六张图等高铺满且不裁切 '+JSON.stringify(grid));
      if(columns===3) assert(grid.preview>48,'宽屏六张图放大结构预览');
    };
    const kinds = [];
    for (let i=1;i<=groupNames.length;i++) {
      await evaluate(`document.querySelector(".figure-kind-groups button:nth-child(${i})").click()`);
      await delay(40);
      assert.deepEqual(await pickerBounds(),bounds,'切换图型分类时保持弹窗、搜索和分类栏位置');
      const groupName=groupNames[i-1];
      if(groupName==='软件与系统'){
        const area=await evaluate(`(()=>{const list=document.querySelector('.figure-kind-results');
          const {x,y,width,height}=list.getBoundingClientRect();
          return {x:x+width/2,y:y+height/2,view:list.clientHeight,total:list.scrollHeight};
        })()`);
        console.log('图型选择器',appearance, {height:bounds[0].height,view:area.view,total:area.total});
        assert(area.total>area.view,'软件与系统应在右侧列表内滚动');
        await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:area.x,y:area.y,deltaX:0,deltaY:area.total});
        await wait(()=>evaluate(`(()=>{const list=document.querySelector('.figure-kind-results');
          return list.scrollTop>0 && list.lastElementChild.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
        })()`),'滚动到软件与系统最后一行');
        assert.deepEqual(await pickerBounds(),bounds,'滚动时弹窗和分类栏保持不动');
        await takeFigureShot('software-scrolled-'+appearance);
      }
      const found=await evaluate(`[...document.querySelectorAll('.figure-kind-card > button')].map(button =>
        button.querySelector('svg')?.childElementCount && button.querySelector('small')?.textContent.trim() && button.value)`);
      const expectedCount=groupName==='软件与系统'?12:groupName==='架构与场景'?10:6;
      assert(found.length===expectedCount && found.every(Boolean), groupName+'分类图型数与结构示意图');
      if(expectedCount===6) await checkSixCards(3);
      if(groupName==='流程与交互'){
        await send('Emulation.setDeviceMetricsOverride',{width:660,height:640,deviceScaleFactor:1,mobile:false});
        await checkSixCards(2);
        await takeFigureShot('figure-picker-narrow-'+appearance);
        await send('Emulation.clearDeviceMetricsOverride');
      }
      kinds.push(...found);
    }
    const {layouts}=require('../electron/services/bidFigureLayouts.cjs');
    assert.deepEqual(kinds.sort(),[...Object.keys(layouts),'info','diagram'].sort(),'分类与本地支持的图型完全一致');
    for(const [query,mode] of [['架构与场景','moduleExchange'],['模块间交互','moduleExchange'],['典型业务流转','scenarioPanorama'],['4横2纵','fourByTwo'],['系统边界图','context'],['ER 图','er'],['ER图','er'],['E-R 图','er'],['ER','er'],['状态机图','state'],['BPMN','bpmn']]){
      await evaluate('document.querySelector(".figure-kind-search input").select()');
      await send('Input.insertText',{text:query});
      await wait(()=>evaluate('document.querySelector(".figure-kind-results button")?.value==='+JSON.stringify(mode)),query+' 搜索');
    }
    await evaluate('document.querySelector(".figure-kind-search input").select()');
    await evaluate('document.querySelector(".figure-kind-search input").focus()');
    await send('Input.insertText',{text:'拓扑'});
    await wait(()=>evaluate('document.querySelectorAll(".figure-kind-card > button").length===3'),'按名称跨分类搜索');
    assert.deepEqual(await pickerBounds(),bounds,'搜索图型保持弹窗尺寸');
    await clickVisibleButton('.figure-kind-dialog .app-dialog-close','');
    await wait(()=>evaluate('!document.querySelector(".figure-kind-dialog")'),'取消选择图型');
    await evaluate('Array.from(document.querySelectorAll(".figure-editor-settings button")).find(el=>el.textContent==="新增 Visio 配图").click()');
    await wait(()=>evaluate('document.querySelector(".vs-dialog .figure-kind-trigger")?.textContent==="智能生成"'),'新图忽略已保存的全局固定图型');
    assert(await evaluate('document.querySelector(".vs-dialog [aria-label=\\\'Visio 配色\\\']").value==="service"'));
    await evaluate('document.querySelector(`.vs-dialog [aria-label="Visio 节点图标"]`).click()');
    await wait(()=>evaluate('document.querySelector(`.vs-dialog [aria-label="Visio 节点图标"]`).getAttribute("aria-checked")==="true"'),'章节图标开启');
    assert(await evaluate('!/设备图标库|图标设置|导入图标|设备外观/.test(document.querySelector(".vs-dialog").textContent)'),'章节设置不展示图库选项');
    const openVisio = async () => {
      await evaluate(`document.querySelector('[aria-label="Visio 图型"]').click()`);
      await wait(()=>evaluate('!!document.querySelector(".visio-kind-dialog")'),'打开 Visio 图型库');
      await delay(250);
    };
    await openVisio();
    assert.equal(await evaluate('document.querySelector(".visio-kind-dialog .figure-kind-auto").textContent'),'智能生成');
    assert.equal(await evaluate('document.querySelectorAll(".visio-kind-dialog .figure-kind-groups button").length'),6);
    await wait(()=>evaluate('Array.from(document.querySelectorAll(".visio-kind-sample")).filter(img=>img.naturalWidth>0).length===6'),'六张全景图预览');
    await takeFigureShot('visio-picker-'+appearance);
    await evaluate('document.querySelector(".visio-kind-dialog .figure-kind-actions button:last-child").click()');
    await wait(()=>evaluate(`(() => {
      const preview=document.querySelector('.figure-large-dialog');
      const picker=document.querySelector('.visio-kind-dialog');
      const overlay=preview?.previousElementSibling;
      return preview && picker && overlay?.matches('.app-dialog-modal') &&
        Number(getComputedStyle(overlay).zIndex)>Number(getComputedStyle(picker).zIndex) &&
        preview.contains(document.elementFromPoint(innerWidth/2, innerHeight/2));
    })()`),'放大图和遮罩均在图型选择器前方');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await wait(()=>evaluate('!document.querySelector(".figure-large-dialog") && !!document.querySelector(".visio-kind-dialog")'),'Esc 仅关闭放大图');
    await evaluate('document.querySelector(".visio-kind-dialog button[value=domainTopology]").click()');
    await wait(()=>evaluate('document.querySelector(".vs-dialog .figure-kind-trigger")?.textContent.includes("多安全域")'),'选中多安全域网络');
    await openVisio();
    await evaluate('document.querySelector(".visio-kind-dialog .figure-kind-auto").click()');
    await wait(()=>evaluate(`document.querySelector('[aria-label="Visio 图型"]').textContent==="智能生成"`),'恢复智能生成');
    await openVisio();
    await evaluate(`(()=>{const el=document.querySelector('.visio-kind-dialog input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'时序');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(()=>evaluate('document.querySelector(".visio-kind-dialog .figure-kind-results button")?.value==="sequence"'),'跨类搜索时序图');
    await evaluate('document.querySelector(".visio-kind-dialog button[value=sequence]").click()');
    await wait(()=>evaluate('!document.querySelector(".visio-kind-dialog")'),'选定图型后关闭');
    for (const [field,value] of [['配色','service'],['风格','technical'],['字号','12']]) {
      await evaluate(`{const el=document.querySelector('[aria-label="Visio ${field}"]');el.focus();el.value="${value}";el.dispatchEvent(new Event('change',{bubbles:true}))}`);
    }
    await evaluate('document.activeElement.blur()');
    await evaluate('Array.from(document.querySelectorAll(".vs-dialog .vs-actions button")).find(el=>el.textContent==="载入示例").click()');
    await wait(()=>evaluate('document.querySelector(".vs-preview img")?.naturalWidth>0 && document.querySelector(".vs-preview small").textContent.includes("时序图")'),'章节独立预览所选时序图');
    await takeFigureShot('visio-'+appearance);
    await evaluate('document.querySelector(".vs-dialog .vs-tabs button").click()');
    await openVisio();
    await evaluate('document.querySelector(".visio-kind-dialog button[value=network]").click()');
    await wait(()=>evaluate('document.querySelector(".vs-dialog .primary-action")?.disabled && document.querySelector(".vs-dialog [role=status]")?.textContent.includes("预览仍为原图")'),'更换图型后不允许误存上一张图');
    assert(await evaluate('window.savedVisio?.type==="auto"'),'章节选图不改写全局设置');
    await evaluate('document.querySelector(".vs-dialog .app-dialog-close").click()');
    await clickAction('.app-action-dialog-actions button','放弃修改');
    await wait(()=>evaluate('!document.querySelector(".vs-dialog")'),'关闭章节 Visio');
    await evaluate('document.querySelector(".bid-figure-dialog .app-dialog-close").click()');
    await wait(()=>evaluate('!document.querySelector(".bid-figure-dialog")'),'关闭章节配图');

  }

  await evaluate(`(async () => {
    const resolve = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
    const {default:React} = await import(resolve('react.js'));
    const {default:Providers} = await import('/src/app/providers/AppProviders.tsx');
    const {default:Page} = await import('/src/features/technical-plan/pages/ContentEditPage.tsx');
    localStorage.setItem('yudubid-ui-appearance','modern');
    document.documentElement.dataset.uiAppearance='modern';
    const outline=Array.from({length:209},(_,i)=>({id:String(i+1),title:'实施方案'+(i+1),content:'正文内容'.repeat(280)}));
    window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(Page,{
      outlineData:{outline},sections:{},task:{status:'running',progress:60},techRequirements:'技术要求'
    })));
  })()`);
  await wait(()=>evaluate('!!document.querySelector(".chapter-tree-label")'),'长文档章节目录');
  const rendered = await evaluate('document.querySelectorAll(".chapter-tree-label").length');
  console.log('正文目录挂载行数',rendered,'/ 209');
  assert(rendered < 100);
  await evaluate(`(()=>{
    const input=document.querySelector('.chapter-navigation-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'实施方案209');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await wait(()=>evaluate('document.querySelector(".chapter-tree-title")?.textContent==="实施方案209"'),'筛选未挂载章节');
  await evaluate('document.querySelector(".chapter-tree-label").click()');
  await wait(()=>evaluate('document.querySelector(".modern-content-editor-heading h3")?.textContent.includes("实施方案209")'),'切换至最后一节');
  await evaluate(`(async()=>{
    const resolve=name=>performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name)).name;
    const {default:React}=await import(resolve('react.js'));
    const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
    const {default:Page}=await import('/src/features/technical-plan/pages/ContentEditPage.tsx');
    const outline=[{id:'1',title:'信息交互设计',content:'上级独立概述。',children:[{id:'1.1',title:'系统概况',content:'下级独立概述。'}]}];
    window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(Page,{
      key:'overview',outlineData:{outline},sections:{},task:{status:'success',progress:100},techRequirements:'技术要求'
    })));
  })()`);
  await wait(()=>evaluate('document.querySelector(".modern-content-document")?.innerText.includes("上级独立概述")'),'展示上级独立概述');
  await clickAction('#expansion-smoke button','重新生成此小节');
  await wait(()=>evaluate('document.querySelector(".overview-fields input")?.placeholder==="500"'),'概述逐节字数设置');
  assert(await evaluate('!document.querySelector(".content-section-rewrite [aria-label=本节正文模型]")'));
  await evaluate('(()=>{const s=document.querySelector(".content-section-rewrite [aria-label=本节写法]");s.value="skip";s.dispatchEvent(new Event("change",{bubbles:true}));})()');
  await wait(()=>evaluate('!document.querySelector(".content-section-rewrite textarea,.overview-fields input") && document.querySelector(".content-section-rewrite").innerText.includes("设为空")'),'为空时不再输入字数、配图、表格或附加要求');
  assert(await evaluate('[...document.querySelectorAll(".overview-fields select")].every(el=>el.scrollWidth<=el.clientWidth+1)'));
  await clickAction('.content-section-rewrite button','取消');
  await clickAction('#expansion-smoke button','生成配置');
  await wait(()=>evaluate('!!document.querySelector(".overview-settings")'),'批量概述逐节设置');
  await evaluate('document.querySelector(".content-generation-config-card .vector-modes button[value=mixed]").click()');
  await wait(()=>evaluate('!!document.querySelector(".vector-policy select")'),'正文生成配置的混合策略');
  for (const [width,height] of [[1076,880],[660,640]]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await evaluate('document.querySelector(".content-generation-config-card .bid-figure-section").scrollIntoView({block:"start"})');
    await delay(200);
    assert(await evaluate('!document.querySelector(".content-generation-config-card .figure-kind-trigger") && [...document.querySelectorAll(".vector-settings,.vector-detail,.vector-policy")].every(el=>el.clientWidth+1>=el.scrollWidth)'),'正文配置只保留策略，窄窗口不溢出');
    await takeFigureShot('content-config-'+width);
  }
  await send('Emulation.clearDeviceMetricsOverride');
  assert(await evaluate('!document.querySelector(".chapter-model-settings,[aria-label=本节正文模型]")'));
  await evaluate('document.querySelector(".overview-settings summary").click()');
  assert.equal(await evaluate('document.querySelector("[aria-label=选择概述章节]").options.length'),2);
  await clickAction('.content-generation-config-card button','取消');
  await evaluate(`(async()=>{
    const resolve=name=>performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name)).name;
    const {default:React}=await import(resolve('react.js'));
    const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
    const {default:Tools}=await import('/src/features/technical-plan/components/FigureTools.tsx');
    window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(Tools,{
      nodeId:'fixture',content:'原正文',save:value=>{window.savedFigure=value;}
    })));
  })()`);
  await wait(()=>evaluate('[...document.querySelectorAll("#expansion-smoke button")].some(el=>el.textContent==="配图与版本")'),'方案生成配图入口');
  await clickAction('#expansion-smoke button','配图与版本');
  await wait(()=>evaluate('!!document.querySelector(".bid-figure-dialog")'),'方案生成配图管理');
  await clickAction('.bid-figure-dialog button','插入图片素材');
  await wait(()=>evaluate('!!document.querySelector(".knowledge-image-picker-grid button")'),'方案生成图片素材');
  await evaluate('document.querySelector(".knowledge-image-picker-grid button").click()');
  await wait(()=>evaluate('document.querySelector(".figure-editor-preview img")?.naturalWidth>0'),'生成预览素材');
  await clickAction('.bid-figure-dialog .app-dialog-actions button','保存修改');
  await wait(()=>evaluate('window.savedFigure?.startsWith("原正文") && window.savedFigure.includes("yibiao-asset://knowledge-images/demo.png")'),'生成保留正文写入本地图片');
  await evaluate(`(async()=>{
    const resolve=name=>performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name)).name;
    const {default:React}=await import(resolve('react.js'));
    const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');
    const {default:Page}=await import('/src/features/knowledge-base/pages/KnowledgeLibraryPage.tsx');
    window.__settingsRoot.render(React.createElement(Providers,null,React.createElement(Page)));
  })()`);
  await wait(()=>evaluate('document.querySelectorAll(".modern-knowledge-folder").length===2'),'知识库文档文件夹');
  await evaluate('document.querySelector(".modern-knowledge-folders .modern-knowledge-panel-head button").click()');
  await wait(()=>evaluate('document.activeElement.matches(".modern-knowledge-create input")'),'新建文件夹聚焦');
  await delay(350);
  assert(await evaluate('document.querySelector(".modern-knowledge-create").scrollWidth<=document.querySelector(".modern-knowledge-folders").clientWidth+1'));
  const libraryShot=await send('Page.captureScreenshot',{format:'png'});
  fs.writeFileSync(path.join(shots,'knowledge-create.png'),Buffer.from(libraryShot.data,'base64'));
  console.log('知识库分组、方案生成素材插入和新建文件夹布局通过');
  await evaluate('window.__settingsRoot.unmount()');
  await evaluate(`(async () => {
    const resolveDependency = name => performance.getEntriesByType('resource').find(({name:url}) => new URL(url).pathname.endsWith('/deps/' + name)).name;
    const { default: React } = await import(resolveDependency('react.js'));
    const { default: ReactDOM } = await import(resolveDependency('react-dom_client.js'));
    const { default: Original } = await import('/src/features/technical-plan/components/ExpansionOriginalPreview.tsx');
    const { default: ChapterTree } = await import('/src/features/technical-plan/components/ExpansionChapterTree.tsx');
    const { default: WordPreviewDialog } = await import('/src/features/technical-plan/components/WordPreviewDialog.tsx');
    const originalHost = document.body.appendChild(document.createElement('div'));
    const originalRoot = ReactDOM.createRoot(originalHost);
    const parts = [{type:'text',text:'连续',bold:true},{type:'text',text:'加粗',bold:true},{type:'text',text:'斜体',italic:true},{type:'image',src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=',alt:'插图'},{type:'text',text:'正文'}];
    originalRoot.render(React.createElement(Original,{blocks:[{type:'paragraph',parts}]}));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(originalHost.querySelectorAll('span').length!==3 || originalHost.textContent!=='连续加粗斜体正文' || originalHost.querySelectorAll('img').length!==1 || parts[0].text!=='连续') throw Error('相邻同格式片段合并不得改变格式、图片、文字或源数据');
    originalRoot.unmount();originalHost.remove();
    const host = document.createElement('div');
    host.id = 'scroll-preview-fixture';
    host.className = 'plan-expansion-page modern-expand-list';
    host.style.cssText = 'height: 440px; width: 540px; display: flex';
    document.querySelector('#expansion-smoke').style.display = 'none';
    document.body.append(host);
    const chapters = Array.from({ length: 220 }, (_, index) => ({ id: String(index + 1), title: '章节 ' + (index + 1), description: '' }));
    const sections = chapters.map((item, index) => ({ ...item, level: index % 12 === 0 ? 1 : index === 2 ? 3 : 2 }));
    function ScrollPreviewFixture() {
      const [activeId, setActiveId] = React.useState('1');
      const [open, setOpen] = React.useState(false);
      const onActive = React.useCallback(id => { setActiveId(id); setOpen(true); }, []);
      return React.createElement(React.Fragment, null,
        React.createElement(ChapterTree, { chapters, sections, activeId, selecting: true, selected: [], disabled: false, onSelect: () => {}, onActive }),
        React.createElement(WordPreviewDialog, { open, onOpenChange: setOpen, title: '章节 ' + activeId, description: '正文预览' }, '正文'));
    }
    ReactDOM.createRoot(host).render(React.createElement(ScrollPreviewFixture));
  })()`);
  const holder = '#scroll-preview-fixture .ant-tree-list-holder';
  await wait(() => evaluate(`Boolean(document.querySelector('${holder}'))`), '渲染可滚动的长目录');
  assert(await evaluate(`getComputedStyle(document.querySelector('#scroll-preview-fixture .expand-chapter-title')).whiteSpace === 'nowrap'`), '目录标题保持单行');
  await evaluate(`document.querySelector('#scroll-preview-fixture .expand-chapter-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await wait(() => evaluate(`!document.querySelector('#scroll-preview-fixture [title="章节 2"]')`), '双击一级标题收起下级');
  await evaluate(`document.querySelector('#scroll-preview-fixture .expand-chapter-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await wait(() => evaluate(`Boolean(document.querySelector('#scroll-preview-fixture [title="章节 3"]'))`), '再次双击展开全部下级');
  await evaluate(`document.querySelector('#scroll-preview-fixture .expand-chapter-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await wait(() => evaluate(`!document.querySelector('#scroll-preview-fixture [title="章节 2"]')`), '第三次双击再次收起');
  await evaluate(`document.querySelector('#scroll-preview-fixture .ant-tree-switcher').click()`);
  await wait(() => evaluate(`Boolean(document.querySelector('#scroll-preview-fixture [title="章节 2"]'))`), '重新展开一级目录');
  assert(await evaluate(`!document.querySelector('#scroll-preview-fixture [title="章节 3"]')`), '重新展开后更深层目录仍保持收起');
  await evaluate(`document.querySelector('${holder}').scrollTop = 3300`);
  await wait(() => evaluate(`[...document.querySelectorAll('#scroll-preview-fixture .expand-chapter-preview')].some(button => Number(button.getAttribute('aria-label').split(' ').at(-1)) > 80)`), '在目录下方显示预览按钮');
  const scrollTop = () => evaluate(`document.querySelector('${holder}').scrollTop`);
  const beforePreview = await scrollTop();
  for (const closeWithEscape of [false, true]) {
    await evaluate(`(() => {
      const buttons = [...document.querySelectorAll('#scroll-preview-fixture .expand-chapter-preview')];
      const button = buttons[Math.floor(buttons.length / 2)];
      button.focus({ preventScroll: true });
      button.click();
    })()`);
    await wait(() => evaluate('Boolean(document.querySelector(".content-word-dialog"))'), '打开长目录下方的章节预览');
    if (closeWithEscape) await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
    else await clickAction('.content-word-dialog-head button', '关闭');
    await wait(() => evaluate('!document.querySelector(".content-word-dialog") && document.activeElement?.classList.contains("expand-chapter-preview")'), '关闭预览后回到原按钮');
    assert.equal(await scrollTop(), beforePreview, '关弹窗后目录保持原有滚动位置');
  }
  console.log('通过：启象和守矩、三套主题、长目录预览滚动位置、实时进度和连续正文、配图、四种 Word 导出及进度与路径、项目重置与文件隔离。截图：'+shots);
 }finally{
  socket?.close();try{if(windows){const killer=spawn('taskkill',['/pid',String(child.pid),'/t','/f'],{stdio:'ignore'});await once(killer,'exit');}else process.kill(-child.pid,'SIGTERM');}catch{}
  if(child.exitCode===null && child.signalCode===null) {
    await Promise.race([once(child,'exit'),delay(5000,undefined,{ref:false})]);
  }
  await fs.promises.rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:200});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
