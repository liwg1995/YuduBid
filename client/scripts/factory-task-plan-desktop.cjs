module.exports=async({evaluate,uiWait,send,delay,assert,fs,path,shots})=>{
 const id=await evaluate('(async()=>{const id=(await window.yibiao.factory.conversationList())[0].id;await window.yibiao.factory.conversationSend({id,text:"更新设计文档并保留变更记录"});return id;})()');
 await uiWait('document.querySelector(".factory-question-card")&&document.querySelector(".factory-task-plan")');
 const state=await evaluate('window.yibiao.factory.conversationGet('+JSON.stringify(id)+')');
 fs.writeFileSync(path.join(state.workspace.root,'requirement.md'),'# 需求规格\n同时记录奶量和喂养时间。','utf8');
 await evaluate('document.querySelector(".factory-chat-select").click()');
 await uiWait('document.querySelector(".factory-task-plan")?.textContent.includes("需要更新")');
 await evaluate('document.querySelector(".factory-task-plan summary").click()');
 assert(await evaluate('document.querySelector(".factory-artifact-impact").textContent.includes("requirement.md")'),'展示实际变化依据');
 await evaluate('[...document.querySelectorAll(".factory-task-plan button")].find(button=>button.textContent==="编辑清单").click()');
 await evaluate('[...document.querySelectorAll(".factory-task-plan button")].find(button=>button.textContent==="添加事项").click()');
 await evaluate('(()=>{const input=document.querySelector("input[aria-label=任务事项2]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"补充变更记录");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await evaluate('[...document.querySelectorAll(".factory-task-plan button")].find(button=>button.textContent==="保存清单").click()');
 await uiWait('!document.querySelector(".factory-task-plan form")&&document.querySelector(".factory-task-plan").textContent.includes("补充变更记录")');
 for(const theme of ['classic','aurora','dark','modern'])for(const width of [1280,520]){
  await evaluate('document.documentElement.setAttribute("data-ui-appearance",'+JSON.stringify(theme==='modern'?'modern':'classic')+');document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme==='modern'?'dark':theme)+')');
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await delay(100);
  await evaluate('(()=>{document.querySelectorAll(".app-toast-close").forEach(button=>button.click());document.querySelector(".startup-update-notice .is-later")?.click();for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');
  await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages"),card=document.querySelector(".factory-task-plan");box.scrollTop+=card.getBoundingClientRect().top-box.getBoundingClientRect().top;box.dispatchEvent(new Event("scroll"));})()');
  assert(await evaluate('(()=>{const box=document.querySelector(".factory-chat-messages"),card=document.querySelector(".factory-task-plan"),composer=document.querySelector(".factory-chat-composer");return card.scrollWidth<=card.clientWidth+1&&box.scrollWidth<=box.clientWidth+1&&box.getBoundingClientRect().bottom<=composer.getBoundingClientRect().top+1;})()'),'清单和文档依据在宽窄窗口不溢出、不覆盖输入区');
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'任务清单-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
 }
 await send('Emulation.clearDeviceMetricsOverride');await evaluate('document.querySelector(".factory-question-card input[type=radio]").click();document.querySelector(".factory-question-card button[type=submit]").click()');
 await uiWait('!document.querySelector(".factory-question-card")&&document.querySelector(".factory-chat-messages")?.textContent.includes("TASK_PLAN_DONE")');
 const completed=await evaluate('window.yibiao.factory.conversationGet('+JSON.stringify(id)+')');assert(completed.executionTask.plan.items.every(item=>item.status==='completed'));assert.equal(completed.executionTask.artifactImpact.find(item=>item.file==='design.md').status,'current');assert(completed.executionTask.plan.items.find(item=>item.kind==='custom').evidence[0].hash);
 console.log('任务清单桌面通过：实际IPC编辑保存、依赖变更提示、三主题及新版界面宽窄布局、问答后续接完成、自定义事项文件依据。');
};
