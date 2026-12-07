function installRendererHealth({window,logger,dialog}){
 let prompting=false;
 const contents=window.webContents;
 contents.on('render-process-gone',async(_event,details)=>{
  logger.error('renderer-process-gone',{reason:details.reason,exitCode:details.exitCode});
  if(details.reason==='clean-exit'||window.isDestroyed()||prompting)return;
  prompting=true;
  try{const answer=await dialog.showMessageBox(window,{type:'error',title:'界面显示已中断',message:'页面渲染进程已退出，可以重新加载界面。',detail:(details.reason==='oom'?'界面内存不足。':'渲染进程异常退出。')+'后台任务和已保存内容仍由主进程保留；重新加载只恢复界面，不会重新启动任务。',buttons:['恢复界面','暂不恢复'],defaultId:0,cancelId:1});if(answer.response===0&&!window.isDestroyed()){logger.info('renderer-recovery-requested');contents.reload();}}
  catch(error){logger.error('renderer-recovery-failed',{name:error.name});}finally{prompting=false;}
 });
 contents.on('did-fail-load',(_event,code,description,_url,isMainFrame)=>{if(isMainFrame&&code!==-3)logger.error('renderer-load-failed',{code,description:String(description).slice(0,300)});});
 contents.on('dom-ready',()=>{logger.info('renderer-dom-ready');void contents.executeJavaScript('document.documentElement.dataset.uiTheme === "dark" ? "#0b1220" : "#f8fafd"').then(color=>{if(!window.isDestroyed())window.setBackgroundColor(color);}).catch(()=>{});});
 window.on('unresponsive',()=>logger.error('renderer-unresponsive'));
 window.on('responsive',()=>logger.info('renderer-responsive'));
}
module.exports={installRendererHealth};
