const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const continuation=text=>/^(?:请|帮我)?(?:继续|接着|恢复|重试|重新执行)(?:进行|执行|处理|完成)?(?:上次|刚才|原来|之前|当前|这个|该|本轮)?(?:中断的?|未完成的?|剩余的?|后续的?)?(?:任务|工作|内容|事项|事宜|部分|下一步)?(?:吧|呀|啊|一下|下去)?[。！!\s]*$/.test(text.trim());
function recoverTask(value,project){
  if(value.executionTask&&value.executionTask.status!=='completed')return value.executionTask;
  const original=[...value.messages].reverse().find(message=>message.role==='user'&&!continuation(message.content));
  if(value.executionTask?.status==='completed'&&original?.id===value.executionTask.id)return value.executionTask;
  if(!original||!['failed','stopped','interrupted'].includes(original.status))return value.executionTask;
  const run=project?.runs.find(item=>item.id===original.runId);
  if(!run?.request)return value.executionTask;
  return {id:original.id,request:original.content,task:run.request.split('\n对话上下文')[0].slice(0,8000),status:'pending',baselineDocuments:{},lastRunId:run.id,error:original.error};
}
function documentRequirement(task,skills=[]){
  const skillWord=skills.some(skill=>/\bdocx\b|Word\s*文档/i.test(String(skill.content||'')))&&/生成|输出|转换|修改|排版|交付/.test(task);
  if(!/docx|word\s*文档|word格式/i.test(task)&&!skillWord)return 0;
  return [/需求|requirement|SRS/i,/设计|design|SDD/i,/测试|test/i].every(pattern=>pattern.test(task))?3:1;
}
function documentFiles(root){
  const documents={};let visited=0;
  function walk(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){if(++visited>10000)throw Error('交付目录文件过多，请整理输出目录后重试。');if(item.isSymbolicLink()||['archive','.git','.factory-skills','node_modules','source'].includes(item.name))continue;const name=path.join(directory,item.name);if(item.isDirectory())walk(name);else if(/\.docx$/i.test(name)&&fs.statSync(name).size<=25*1024*1024){const bytes=fs.readFileSync(name);try{const zip=new (require('adm-zip'))(bytes),body=zip.readAsText('word/document.xml');if(zip.getEntry('[Content_Types].xml')&&body?.includes('<w:document'))documents[path.relative(root,name)]=createHash('sha256').update(bytes).digest('hex');}catch{/* invalid files are not deliverables */}}}}
  if(root&&fs.existsSync(root))walk(root);return documents;
}
function validateDocuments(task,root){
  const expected=Math.max(task.requiredWordDocuments||0,documentRequirement(task.task+'\n'+task.request));if(!expected)return;
  const current=documentFiles(root),created=Object.keys(current).filter(file=>current[file]!==task.baselineDocuments?.[file]);
  if(created.length<expected)throw Error('原任务尚未完成：需要按技能交付至少'+expected+'份有效Word文档，目前核验到'+created.length+'份。目录检查、配置文件或文字摘要不代表文档已生成；已保存文件保留，可继续处理。');
  return created;
}
module.exports={continuation,recoverTask,documentRequirement,documentFiles,validateDocuments};
