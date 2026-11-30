module.exports=async({evaluate,uiWait,send,delay,assert,fs,path,shots})=>{
 await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="稍后更新")?.click()');
 const id=await evaluate('(async()=>{const id=(await window.yibiao.factory.conversationList())[0].id;await window.yibiao.factory.conversationDraft({id,projectContext:{name:"宝宝成长记录",goal:"维护已有喂养功能",stack:"JavaScript",conventions:"沿用已有测试脚本",references:[]}});await window.yibiao.factory.conversationSend({id,text:"记住：测试结果以真实命令为准"});return id;})()');
 await uiWait('document.querySelector(".factory-conversation-runtime")');await uiWait('(async()=>!(await window.yibiao.factory.conversationGet('+JSON.stringify(id)+')).status.includes("running"))()');
 // Re-select to read the completed authoritative snapshot.
 await evaluate('document.querySelector(".factory-chat-select").click()');await uiWait('document.querySelector(".factory-conversation-runtime")?.textContent.includes("宝宝成长记录")');
 assert(!await evaluate('document.querySelector(".factory-conversation-runtime").open'),'默认折叠，不占用正文');
 await evaluate('document.querySelector(".factory-conversation-runtime").open=true');await uiWait('document.querySelector(".factory-runtime-body")?.textContent.includes("输入预算")');
 for(const theme of ['classic','aurora','dark'])for(const width of [1280,520]){
  await evaluate('document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(120);
  assert(await evaluate('[...document.querySelectorAll(".factory-conversation-runtime,.factory-runtime-body")].every(e=>e.scrollWidth<=e.clientWidth+1)'),'状态与记忆在窄窗不横向溢出');
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'运行状态-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
 }
 await send('Emulation.clearDeviceMetricsOverride');await evaluate('(()=>{const row=[...document.querySelectorAll(".factory-memory-fact")].find(e=>e.textContent.includes("测试结果以真实命令为准"));row.querySelector("button").click();})()');await uiWait('!document.querySelector(".factory-runtime-body")?.textContent.includes("记住：测试结果以真实命令为准")');
 assert(await evaluate('(async()=>!(await window.yibiao.factory.conversationGet('+JSON.stringify(id)+')).projectMemory.facts.some(item=>item.kind==="user"))()'),'遗忘通过Main持久化');
 const outside=await evaluate('document.querySelector("textarea[aria-label=开发消息]").getBoundingClientRect().toJSON()');await send('Input.dispatchMouseEvent',{type:'mousePressed',x:outside.x+12,y:outside.y+12,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:outside.x+12,y:outside.y+12,button:'left',clickCount:1});assert(!await evaluate('document.querySelector(".factory-conversation-runtime").open'),'点击外部收起状态浮层');await evaluate('document.querySelector(".factory-conversation-runtime summary").click();document.querySelector(".factory-conversation-runtime summary").focus()');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});assert(!await evaluate('document.querySelector(".factory-conversation-runtime").open'),'Escape关闭状态浮层');
 // Render the real activity component with controlled lifecycle snapshots.
 await evaluate('(async()=>{const {default:React}=await import("/node_modules/.vite/deps/react.js"),{default:{createRoot}}=await import("/node_modules/.vite/deps/react-dom_client.js"),{default:Activity}=await import("/src/features/factory/FactoryExecutionActivity.tsx"),{ToastProvider}=await import("/src/shared/ui/ToastProvider.tsx");const host=document.createElement("div");host.className="factory-page";document.body.append(host);window.activityFixture={root:createRoot(host),render(status,phase){this.root.render(React.createElement(ToastProvider,null,React.createElement(Activity,{run:{id:"animation-fixture",status,kind:"coding",output:"",events:[{turn:1,action:"read",path:"requirement.md",phase,at:new Date().toISOString()}]}})));},close(){this.root.unmount();host.remove();}};window.activityFixture.render("running","started");})()');
 await uiWait('document.querySelector(".factory-tool-receipt > summary[data-active=true]")');
 assert(await evaluate('getComputedStyle(document.querySelector(".factory-tool-receipt .factory-tool-label")).animationName==="factory-step-shimmer"'),'正在执行的真实组件启用文字流光');
 await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 assert(await evaluate('getComputedStyle(document.querySelector(".factory-tool-receipt .factory-tool-label")).animationName==="none"'),'减少动态效果时停止流光');
 await send('Emulation.setEmulatedMedia',{features:[]});
 for(const [status,phase] of [['passed','completed'],['stopped','started'],['interrupted','started']]){
  await evaluate('window.activityFixture.render('+JSON.stringify(status)+','+JSON.stringify(phase)+')');
  await uiWait('!document.querySelector(".factory-tool-receipt > summary[data-active=true]")');
  assert(await evaluate('getComputedStyle(document.querySelector(".factory-tool-receipt .factory-tool-label")).animationName==="none"'),'完成、停止和中断后无流光');
 }
 await evaluate('window.activityFixture.close();delete window.activityFixture');
 console.log('Harness桌面通过：折叠运行状态、估算与实际缓存区分、项目依据来源及遗忘、三主题宽窄窗口。');
};
