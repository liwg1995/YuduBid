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
 fs.writeFileSync(hook,`if(process.versions.electron&&process.type==='browser'){const Module=require('node:module'),load=Module._load;let configured=false;Module._load=function(name,...args){const value=load.call(this,name,...args);if(name==='electron'&&!configured){configured=true;const {app,shell,ipcMain}=value;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(event,payload)=>{if(channel==='technical-plan:read-plan-expansion-preview')require('node:fs').appendFileSync(${JSON.stringify(previewReads)},JSON.stringify({sectionId:payload?.sectionId})+'\\n','utf8');return listener(event,payload);});app.commandLine.appendSwitch('remote-debugging-port',${JSON.stringify(String(port))});shell.openExternal=async url=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({url}),'utf8');}return value;};}`,'utf8');
 const sourceDocx=path.join(root,'中文原方案.docx'),exportDocx=path.join(root,'扩写结果.docx');
 const exportTarget=path.join(root,'export-target.txt');
 const releaseSave=path.join(root,'release-save');
 const releaseIllustrations=path.join(root,'release-illustrations');
 const releaseAnalysis=path.join(root,'release-analysis');
 const knowledgeIndex={folders:[{id:'reference',name:'技术资料'}],documents:[{id:'knowledge-fixture',folder_id:'reference',file_name:'实施参考知识.docx',status:'success',item_count:1}]};
 const knowledgeItems=[{id:'knowledge-item',title:'实施方法',resume:'阶段验收',content:'知识库参考：每阶段设置验收门槛。'}];
 const {Document,Packer,Paragraph,HeadingLevel,Table,TableRow,TableCell,ImageRun}=require('docx');
 fs.writeFileSync(sourceDocx,await Packer.toBuffer(new Document({sections:[{children:[new Paragraph({text:'实施方案',heading:HeadingLevel.HEADING_1}),new Paragraph('原有实施内容，保持字体和段落不变。'),new Table({rows:[new TableRow({children:[new TableCell({children:[new Paragraph('原稿表格内容')]})]})]}),new Paragraph({children:[new ImageRun({type:'png',data:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=','base64'),transformation:{width:20,height:20}})]}),new Paragraph({text:'验收方案',heading:HeadingLevel.HEADING_2}),new Paragraph('原有验收内容。')]}]})));
 fs.appendFileSync(hook,`const M=require('node:module'),previous=M._load;M._load=function(name,...args){const value=previous.call(this,name,...args);if(name==='electron'){value.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(sourceDocx)}]});value.dialog.showSaveDialog=async()=>{const fs=require('node:fs');const target=${JSON.stringify(exportTarget)};if(!fs.existsSync(target)){const ready=${JSON.stringify(releaseSave)};while(!fs.existsSync(ready))await new Promise(resolve=>setTimeout(resolve,50));}const filePath=fs.existsSync(target)?fs.readFileSync(target,'utf8'):${JSON.stringify(exportDocx)};return filePath?{canceled:false,filePath}:{canceled:true};};value.shell.showItemInFolder=filePath=>require('node:fs').writeFileSync(${JSON.stringify(opened)},JSON.stringify({filePath}),'utf8');}if(name.endsWith('/knowledgeBaseService.cjs')&&value.createKnowledgeBaseService)return {...value,createKnowledgeBaseService:options=>({...value.createKnowledgeBaseService(options),list:()=>(${JSON.stringify(knowledgeIndex)}),readItems:()=>${JSON.stringify(knowledgeItems)}})};if(name.endsWith('/htmlIllustrationService.cjs')&&value.generateHtmlIllustration)return {...value,generateHtmlIllustration:async()=>({asset_url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII='})};if(name.endsWith('/aiService.cjs')&&value.createAiService)return {...value,createAiService:options=>{const ai=value.createAiService(options);ai.chat=async request=>{if(!request.logTitle?.startsWith('招标解析-'))throw Error('禁止真实模型请求：'+request.logTitle);if(request.logTitle!=='招标解析-项目概述'){const gate=${JSON.stringify(releaseAnalysis)};for(let i=0;i<150&&!require('node:fs').existsSync(gate);i++)await new Promise(resolve=>setTimeout(resolve,100));if(!require('node:fs').existsSync(gate))throw Error('解析检查点等待超时');}return request.response_format?'{"fixture":"经核对无额外要求"}':'技术要求解析验证结果。';};ai.collectJsonResponse=async request=>{if(request.logTitle==='方案扩写-事实大纲')return request.normalizer({groups:[]});if(request.logTitle==='方案扩写')return {paragraphs:['新增技术实施步骤：按阶段安排任务，结合时间节点和验收里程碑设置前置依赖，逐项执行检查与回退。'.repeat(45)],tables:JSON.stringify(request.messages).includes('补充表格设置：none')?[]:[{headers:['步骤','检查方法'],rows:[['容器部署','核对运行状态']]}]};if(request.logTitle==='方案扩写-Mermaid图'){const gate=${JSON.stringify(releaseIllustrations)};for(let i=0;i<150&&!require('node:fs').existsSync(gate);i++)await new Promise(resolve=>setTimeout(resolve,100));if(!require('node:fs').existsSync(gate))throw Error('配图检查点等待超时');return {needed:true,code:'flowchart TD\\nA["部署"] --> B["检查"]'};}if(request.logTitle==='方案扩写-技术图谱')return {needed:true,diagram:{type:'architecture',title:'技术架构',nodes:[{id:'a',label:'容器服务'},{id:'b',label:'运行检查'}],arrows:[{from:'a',to:'b',label:'检查'}]}};if(request.logTitle==='方案扩写-AI配图')return {needed:true,title:'技术流程',prompt:'根据已知技术方法展示部署与检查'};if(request.logTitle==='方案扩写-一致性审计')return {conflicts:[]};throw Error('禁止真实模型请求：'+request.logTitle);};ai.generateImage=async()=>{const file=${JSON.stringify(path.join(root,'test-image.png'))};require('node:fs').writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII=','base64'));return {file_path:file,asset_url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3XcAAAAASUVORK5CYII='};};return ai;}};return value;};`,'utf8');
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
  await evaluate('(async()=>{const c=await window.yibiao.config.load();c.skill_settings={...c.skill_settings,skills:{...c.skill_settings?.skills,"technical-diagram":{enabled:true},"word-optimization":{enabled:true}}};c.image_model={...c.image_model,status:"available"};await window.yibiao.config.save(c);})()');
  const project=await evaluate("window.yibiao.technicalPlan.createProject({workflowKind:'existing-plan-expansion',projectName:'独立扩写设置回归'})");
  const projectId=project.project.id;
  await evaluate(`(async()=>{const p={workflowKind:'existing-plan-expansion',projectId:${JSON.stringify(projectId)}};await window.yibiao.technicalPlan.importTenderDocument(p);const loadViteModule=name=>{const resource=performance.getEntriesByType('resource').find(({name:url})=>new URL(url).pathname.endsWith('/deps/'+name));if(!resource)throw Error('未找到已加载的模块 '+name);return import(resource.name);};const {default:React}=await loadViteModule('react.js');const {default:ReactDOM}=await loadViteModule('react-dom_client.js');const {Provider:TooltipProvider}=await loadViteModule('@radix-ui_react-tooltip.js');const {default:Providers}=await import('/src/app/providers/AppProviders.tsx');const {default:Page}=await import('/src/features/technical-plan/pages/PlanExpansionPage.tsx');document.querySelector('#root').style.display='none';const el=document.createElement('div');el.id='expansion-smoke';el.className='modern-shell';el.style.cssText='height:100vh;display:block;padding:20px;box-sizing:border-box';document.body.append(el);window.__expansionRoot=ReactDOM.createRoot(el);window.__mountExpansion=()=>window.__expansionRoot.render(React.createElement(Providers,null,React.createElement(TooltipProvider,null,React.createElement(Page,{projectId:p.projectId,projectName:'独立扩写设置回归',onBack:()=>{}}))));localStorage.setItem('yudubid-ui-appearance','modern');document.documentElement.dataset.uiAppearance='modern';window.__mountExpansion();})()`);
  const clickAction = async (selector, label) => evaluate(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent.includes(${JSON.stringify(label)})).click()`,
  );
  const commandButtons = '.modern-workflow-command';
  await wait(()=>evaluate('!document.querySelector(".modern-workflow-command.is-primary")?.disabled && Boolean(document.querySelector(".plan-expansion-import-panel"))'),'已导入技术要求');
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
    const controls=await evaluate(`(() => {
      const input=document.querySelector('.expand-chapter-tools input'), button=document.querySelector('.expand-chapter-toggle');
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
    else assert(new (require('adm-zip'))(file).readAsText('word/document.xml').includes('原有验收内容'),'基础格式包含原稿正文');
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
  await evaluate('document.querySelector(".ant-tree-checkbox").click()');await delay(100);
  assert.equal(await evaluate('document.querySelectorAll(".ant-tree-checkbox-checked").length'),2,'父子章节联动选择');
  for(const appearance of ['modern','classic']) {
    await evaluate('localStorage.setItem("yudubid-ui-appearance",'+JSON.stringify(appearance)+');document.documentElement.dataset.uiAppearance='+JSON.stringify(appearance)+';document.querySelector("#expansion-smoke").className='+JSON.stringify(appearance==='modern'?'app-shell modern-shell':'app-shell')+';window.__mountExpansion()');await delay(120);
    if (appearance === 'modern') {
      assert(await evaluate('(()=>{const h=document.querySelector(".modern-workflow-heading").getBoundingClientRect(),body=document.querySelector(".modern-expand-workspace").getBoundingClientRect();return h.height<76&&body.height>innerHeight*.6&&body.bottom<=innerHeight})()'),'启象保留紧凑页头及双栏工作区');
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
    assert(await evaluate('document.querySelector(".expansion-select svg").getBoundingClientRect().width>0'),appearance+' 下拉框显示展开提示');
    await evaluate('document.querySelector(".expand-chapter-preview").click()');
    await wait(()=>evaluate('Boolean(document.querySelector(".expansion-original-modal table"))'),appearance+' 原稿表格预览');
    assert(await evaluate('Boolean(document.querySelector(".expansion-original-modal img"))'),appearance+' 原稿图片预览');
    const paper = await evaluate(`(() => {
      const page = document.querySelector('.expansion-original-modal .content-word-page');
      return { background: getComputedStyle(page).backgroundColor, heading: page.querySelector('h1').textContent,
        close: Boolean(document.querySelector('.expansion-original-modal .content-word-dialog-head button')) };
    })()`);
    assert.deepEqual(paper, { background: 'rgb(255, 255, 255)', heading: '实施方案', close: true }, appearance + ' Word 白纸版式');

    await evaluate('[...document.querySelectorAll(".expansion-original-modal button")].find(el=>el.textContent==="关闭").click()');await delay(300);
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
  await wait(()=>evaluate('Boolean(document.querySelector(".expansion-knowledge-list button"))'),'知识库弹窗加载');
  assert(await evaluate('document.activeElement.matches(".expansion-knowledge-search input")'),'打开知识库时聚焦搜索框');
  await evaluate('document.querySelector(".expansion-knowledge-list button").click()');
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
  assert(await evaluate('document.activeElement.textContent.startsWith("参考知识库")'),'弹窗关闭后焦点返回入口');
  await send('Emulation.clearDeviceMetricsOverride');
  await evaluate(`(()=>{const input=document.querySelector('input[aria-label="所选小节目标字数"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2000');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));input.blur();})()`);await delay(150);
  for(const name of ['HTML 配图','技术图谱','AI 生图'])await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify('input[aria-label="'+name+'"]')});if(!el.checked)el.click()})()`);
  await evaluate('[...document.querySelectorAll(".classic-expansion-card button")].find(el=>el.textContent==="开始扩写").click()');
  await wait(()=>evaluate(`(() => {
    const meter=document.querySelector('.expansion-progress-meter');
    const value=Number(meter?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'));
    return meter?.textContent.includes('图示补充') && value>0 && value<100;
  })()`),'正文写入后，等待配图期间进度已推进');
  assert.equal(await evaluate('document.querySelectorAll(".expand-chapter-working").length'),2,'并行处理的章节分别显示扩写中');
  assert(await evaluate('getComputedStyle(document.querySelector(".expand-chapter-working i")).animationName!=="none"'),'运行中的章节状态有动效');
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
  const saved=await evaluate('window.yibiao.technicalPlan.loadState({workflowKind:"existing-plan-expansion",projectId:'+JSON.stringify(projectId)+'})');
  assert.equal(saved.globalFacts.length,0,'无事实大纲也可完成扩写');
  assert.equal(saved.contentGenerationOptions.minimumWords,2000,'篇幅设置传入后台并保存');
  assert(saved.outlineData.outline[0].content.includes('| 步骤 |'),'补充表格实际保存');
  assert(saved.outlineData.outline[0].content.includes('```mermaid'),'Mermaid设置实际生效');
  assert(saved.outlineData.outline[0].content.includes('技术图谱'),'技术图谱设置实际生效');
  assert(!saved.contentGenerationTask.logs.join('').includes('待填写'),'不强制填事实或报告未知信息');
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
  await clickAction('.content-expand-task-actions button', '生成所选章节');
  await wait(async () => Boolean((await readChapter())?.content?.includes('新增技术实施步骤')), '新增目录生成正文');
  await wait(() => evaluate(`(async () => (await window.yibiao.technicalPlan.loadState(${JSON.stringify(expansionProject)})).contentGenerationTask?.status === 'success')()`), '新增章节任务完成');
  await clickAction('.classic-expansion-steps button', '已有章节');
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
  const supplemented = path.join(root, '新增回滚章节.docx');
  fs.writeFileSync(exportTarget, supplemented, 'utf8');
  await clickAction('.floating-toolbar button', '导出方案');
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '新增目录导出');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await finishWordExport(supplemented);
  const supplementedXml = new AdmZip(supplemented).readAsText('word/document.xml');
  assert(supplementedXml.indexOf('新增回滚章节') > supplementedXml.indexOf('验收方案'));
  assert(!supplementedXml.includes(prompt), '提示词不写入导出文档');
  assert(supplementedXml.includes('1.2 新增回滚章节'), '原格式新增章节带目录编号');

  for (const mode of ['模板管理中的模板', '优化排版', '基础格式']) {
    const file = path.join(root, `新增目录-${mode}.docx`);
    fs.writeFileSync(exportTarget, file, 'utf8');
    await clickAction('.floating-toolbar button', '导出方案');
    await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), mode);
    await clickAction('.bid-export-choice', mode);
    await clickAction('.bid-export-choice-card button', '继续导出');
    await finishWordExport(file);
    const document = new AdmZip(file).readAsText('word/document.xml');
    const heading = document.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g).find(paragraph => paragraph.includes('新增回滚章节'));
    assert.match(heading, /<w:outlineLvl w:val="1"/, `${mode}保留新增章节层级`);
    assert(!document.includes(prompt), `${mode}不导出正文生成提示词`);
    if (mode === '基础格式') assert(heading.includes('1.2 新增回滚章节'), '基础格式按完整目录补齐新增章节编号');
  }

  fs.writeFileSync(exportTarget, '', 'utf8');
  await clickAction('.floating-toolbar button', '导出方案');
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '打开导出方式后取消保存');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await wait(() => evaluate('!document.querySelector(".expansion-word-export-dialog, .bid-export-choice-card")'), '取消保存后关闭进度弹窗');

  fs.writeFileSync(exportTarget, path.join(root, '不存在的目录', '导出失败.docx'), 'utf8');
  await clickAction('.floating-toolbar button', '导出方案');
  await wait(() => evaluate('Boolean(document.querySelector(".bid-export-choice-list"))'), '打开导出方式后模拟写入失败');
  await clickAction('.bid-export-choice-card button', '继续导出');
  await wait(() => evaluate('document.querySelector(".expansion-word-export-dialog h2")?.textContent==="Word 导出失败"'), '写入失败时显示错误');
  assert(await evaluate('!document.querySelector(".expansion-word-export-path")'), '失败时不显示导出路径');
  await clickAction('.expansion-word-export-dialog .app-dialog-actions button', '关闭');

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
  await delay(600);fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
