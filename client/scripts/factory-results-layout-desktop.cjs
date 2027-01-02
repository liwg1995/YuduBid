module.exports=async({evaluate,uiWait,send,delay,assert,fs,path,shots,workspace,preview})=>{
 fs.mkdirSync(path.join(workspace.root,'source'),{recursive:true});
 fs.writeFileSync(path.join(workspace.root,'source/index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:16px system-ui;background:#f3f6fa;color:#152e46}header{padding:24px;background:#458ccc;color:white}main{padding:24px}article{padding:24px;background:white;border-radius:12px;margin-bottom:16px}button{padding:10px}</style><header>宝宝成长记录</header><main><article><h2>每日总览</h2><p>奶量、尿布与成长记录</p><button id="add" onclick="this.textContent=\'已记录\'">添加记录</button></article><article style="height:700px">历史记录</article></main></html>','utf8');
 fs.writeFileSync(path.join(workspace.root,'requirement.md'),'# 宝宝成长记录需求规格\n\n## 喂养记录\n记录每天奶量、喂养时间与备注。\n\n'+('## 验收条件\n每天数据独立保存，可按日期查询。\n\n'.repeat(20)),'utf8');
 const {Document,Paragraph,Packer}=require('docx');
 const word=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph('宝宝成长记录软件设计说明'),new Paragraph('记录喂养数据及日期查询，保留真实项目需求。')]}]}));
 fs.mkdirSync(path.join(workspace.root,'documents'),{recursive:true});
 fs.writeFileSync(path.join(workspace.root,'documents','BABY-GROWTH-TRACKER-LONG-PROJECT-IDENTIFIER-SDD-软件设计说明.docx'),word);
 const click=label=>evaluate('[...document.querySelectorAll(".factory-conversation-results button")].find(b=>(b.getAttribute("aria-label")||b.textContent.trim())==='+JSON.stringify(label)+').click()');
 await click('刷新成果');await uiWait('document.querySelector(".factory-results-content")?.textContent.includes("requirement.md")');
 for(const theme of ['classic','aurora','dark','modern']){
  await evaluate('document.documentElement.setAttribute("data-ui-appearance",'+JSON.stringify(theme==='modern'?'modern':'classic')+');document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme==='modern'?'dark':theme)+')');
  for(const width of [1600,1280,520]){
   await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
   await click('交付物');await uiWait('document.querySelector(".factory-deliverables-reader")');await delay(220);
   assert(await evaluate('(()=>{const p=document.querySelector(".factory-conversation-results"),c=document.querySelector(".factory-results-content"),r=document.querySelector(".factory-deliverables-reader");return p.scrollWidth<=p.clientWidth+1&&c.scrollHeight<=c.clientHeight+1&&r.clientHeight>c.clientHeight*.65;})()'),'文档区不嵌套整页滚动，正文占主要高度');
   assert(await evaluate('[...document.querySelectorAll(".factory-deliverable-row > button")].every(b=>{const r=b.getBoundingClientRect();return [...b.children].every(e=>e.getBoundingClientRect().right<=r.right+1);})'),'长Word文件名及路径被限制在卡片内');
   assert(await evaluate('document.querySelector(".factory-deliverable-row strong[title*=LONG-PROJECT]")?.textContent==="软件设计说明"'),'保留完整文件名提示，目录展示中文文档名称');
   assert(await evaluate('(()=>{const list=document.querySelector(".factory-deliverables-list");return list.scrollWidth<=list.clientWidth+1;})()'),'文档目录没有横向滚动');
   if(theme==='modern'&&width===520){
    await evaluate('document.querySelector(".factory-deliverables-browse").click()');await uiWait('getComputedStyle(document.querySelector(".factory-deliverables-index")).display!=="none"');
    await evaluate('document.querySelector(".factory-deliverables-index input[type=checkbox]").click()');
    assert(await evaluate('document.querySelector(".factory-deliverables-actions").textContent.includes("已选 1 份")'),'窄栏可展开目录选择单个文档批量导出');
    await evaluate('document.querySelector(".factory-deliverables-index input[type=checkbox]").click();document.querySelector(".factory-deliverable-row > button").click()');await uiWait('document.querySelector(".factory-deliverables").dataset.browse==="false"');
   }
   const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'成果文档-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
   await click('应用预览');
   if(theme==='classic'&&width===1600) await preview.verify('已记录');
   await uiWait('document.querySelector(".factory-application-preview [data-state=ready]")');
   assert(await evaluate(`(()=>{
     const panel=document.querySelector('.factory-conversation-results');
     const preview=panel.querySelector('.factory-application-preview');
     const view=preview.querySelector('.factory-primary');
     return panel.scrollWidth<=panel.clientWidth+1 && preview.scrollWidth<=preview.clientWidth+1 &&
       view.textContent.includes('查看页面') && view.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom+1;
   })()`),'准备完成后可查看页面，按钮不被裁切');
   await delay(220);const previewShot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'成果预览-'+theme+'-'+width+'.png'),Buffer.from(previewShot.data,'base64'));
  }
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});await click('展开成果');await uiWait('document.querySelector(".factory-chat-layout[data-results-expanded=true]")');assert(await evaluate('document.querySelector(".factory-application-preview").clientWidth>1000'),'展开后应用预览获得宽屏空间');await click('恢复分栏');await click('停止预览');await uiWait('!document.querySelector(".factory-application-preview [data-state=ready],.factory-application-preview [data-state=stopping]")');await click('交付物');await uiWait('document.querySelector(".factory-deliverables")');
 await click('收起成果');await uiWait('!document.querySelector(".factory-conversation-results")');
 await evaluate('document.querySelector(".factory-chat-heading-actions .factory-conversation-more summary").click();[...document.querySelectorAll(".factory-chat-heading-actions .factory-conversation-more button")].find(b=>b.textContent.trim()==="项目配置").click()');await uiWait('document.querySelector("textarea[aria-label=项目名称]")');
 assert(!await evaluate('document.querySelector(".factory-chat-heading-actions .factory-conversation-more").open'),'进入项目配置后更多操作自动收起');
 await evaluate('[...document.querySelectorAll(".app-dialog-card button")].find(b=>b.textContent.trim()==="取消").click()');await uiWait('!document.querySelector("textarea[aria-label=项目名称]")');
 await evaluate('[...document.querySelectorAll(".factory-chat-heading-actions > button")].find(b=>b.textContent.trim()==="查看成果").click()');await uiWait('document.querySelector(".factory-conversation-results")');

 console.log('成果布局通过：四主题、三窗口宽度、正文阅读、准备及停止预览、独立页面交互、展开及恢复分栏。');
};

// Production opens previews in the system browser. In a disposable test profile
// route the same local URL to an isolated browser with no renderer preload.
module.exports.previewFixture = function({root, fs, path, assert, evaluate, uiWait, waitFor}) {
 const hook=path.join(root,'preview-browser.cjs'), resultFile=path.join(root,'interaction.json');
 fs.writeFileSync(hook,`
 if (process.versions.electron && process.type === 'browser') {
   const Module=require('node:module'), load=Module._load;
   Module._load=function(name,...args) {
     const value=load.call(this,name,...args);
     if (name!=='electron') return value;
     Module._load=load;
     value.shell.openExternal=async url=>{
       if (new URL(url).hostname!=='127.0.0.1') return;
       const view=new value.BrowserWindow({
         show:false,
         webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,partition:'isolated-preview'}
       });
       try {
         await view.loadURL(url);
         const interaction=await view.webContents.executeJavaScript(
           '(()=>{const button=document.querySelector("button");button.click();return {text:button.textContent,bridge:typeof window.yibiao};})()'
         );
         require('node:fs').writeFileSync(${JSON.stringify(resultFile)},JSON.stringify(interaction),'utf8');
       } finally { view.destroy(); }
     };
     return value;
   };
 }
 `,'utf8');
 return {
   env:{NODE_OPTIONS:'--require '+JSON.stringify(hook.replace(/\\/g,'/'))},
   async verify(expected) {
     await uiWait('document.querySelector(".factory-application-preview .factory-primary:not(:disabled)")');
     await evaluate('document.querySelector(".factory-application-preview .factory-primary").click()');
     await uiWait('document.querySelector(".factory-application-preview [data-state=ready] .factory-primary:not(:disabled)")');
     await evaluate('document.querySelector(".factory-application-preview .factory-primary").click()');
     await waitFor(()=>fs.existsSync(resultFile),'独立浏览器预览');
     const interaction=JSON.parse(fs.readFileSync(resultFile,'utf8'));
     assert.equal(interaction.text,expected,'实际预览页面可交互');
     assert.equal(interaction.bridge,'undefined','预览不暴露主应用 IPC');
   },
 };
};
