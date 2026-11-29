module.exports=async({evaluate,uiWait,send,delay,assert,fs,path,shots})=>{
 await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="稍后更新")?.click()');
 const id=await evaluate('(async()=>{const id=(await window.yibiao.factory.conversationList())[0].id;await window.yibiao.factory.conversationSend({id,text:"确认本轮文档范围"});return id;})()');
 await uiWait('document.querySelector(".factory-question-card")');
 assert(await evaluate('!document.querySelector(".factory-question-card input:checked")'),'选项不得自动提交或默认选中');
 assert(!await evaluate('document.querySelector(".factory-chat-turn-status")?.textContent.includes("waiting")'),'状态使用中文');
 assert(await evaluate('document.querySelector(".factory-question-card button[type=submit]").disabled'),'未回答不得提交');
 for(const theme of ['classic','aurora','dark','modern'])for(const width of [1280,520]){
  await evaluate('document.documentElement.setAttribute("data-ui-appearance",'+JSON.stringify(theme==='modern'?'modern':'classic')+');document.documentElement.setAttribute("data-ui-theme",'+JSON.stringify(theme==='modern'?'dark':theme)+')');await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(120);await evaluate('(()=>{document.querySelectorAll(".app-toast-close").forEach(button=>button.click());Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="稍后更新")?.click();for(const animation of document.getAnimations())if(animation.effect?.getTiming().iterations!==Infinity)try{animation.finish()}catch{}})()');
  assert(await evaluate('(()=>{const card=document.querySelector(".factory-question-card"),box=document.querySelector(".factory-chat-messages"),composer=document.querySelector(".factory-chat-composer");return card.scrollWidth<=card.clientWidth+1&&box.scrollWidth<=box.clientWidth+1&&box.getBoundingClientRect().bottom<=composer.getBoundingClientRect().top+1;})()'),'问题卡片不横向溢出、不覆盖输入区');
  const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(shots,'补充问题-'+theme+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
 }
 await send('Emulation.clearDeviceMetricsOverride');
 await evaluate('document.querySelector(".factory-question-card input[type=radio]").click()');
 assert(await evaluate('!document.querySelector(".factory-question-card button[type=submit]").disabled'));
 await evaluate('document.querySelector(".factory-question-card button[type=submit]").click()');
 await uiWait('!document.querySelector(".factory-question-card")&&document.querySelector(".factory-chat-messages")?.textContent.includes("QUESTION_DONE")');
 const state=await evaluate('(async()=>await window.yibiao.factory.conversationGet('+JSON.stringify(id)+'))()');
 assert(!state.pendingQuestion);assert.equal(state.executionTask.status,'completed');assert.equal(state.executionTask.answers.length,1);
 assert(!await evaluate('document.querySelector(".factory-chat-messages")?.textContent.includes("本轮未完成")'),'等待答复不得显示执行失败');
 console.log('补充问题桌面通过：真实IPC等待/回答/续接，三主题宽窄布局，无默认选择，原任务完成且保留答复。');
};
