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
function documentRequirement(task,skills=[]){return require('./factoryDeliveryValidation.cjs').contract(task,skills).minimum;}

function documentFiles(root){
  const documents={};let visited=0;
  function walk(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){if(++visited>10000)throw Error('交付目录文件过多，请整理输出目录后重试。');if(item.isSymbolicLink()||['archive','.git','.factory-skills','node_modules','source'].includes(item.name))continue;const name=path.join(directory,item.name);if(item.isDirectory())walk(name);else if(/\.docx$/i.test(name)&&fs.statSync(name).size<=25*1024*1024){const bytes=fs.readFileSync(name);try{const zip=new (require('adm-zip'))(bytes),body=zip.readAsText('word/document.xml');if(zip.getEntry('[Content_Types].xml')&&body?.includes('<w:document'))documents[path.relative(root,name).split(path.sep).join('/')]=createHash('sha256').update(bytes).digest('hex');}catch{/* invalid files are not deliverables */}}}}
  if(root&&fs.existsSync(root))walk(root);return documents;
}
function assessDocuments(task,root){if(!task.deliveryContract)task={...task,deliveryContract:{kinds:[],minimum:Math.max(task.requiredWordDocuments||0,documentRequirement(task.task+'\n'+task.request))}};return require('./factoryDeliveryValidation.cjs').assess(task,root);}
function validateDocuments(task,root){const receipt=assessDocuments(task,root);task.validation=receipt;if(!receipt.passed){const error=Error('原任务尚未完成：'+receipt.issues.join(' '));error.code='FACTORY_DELIVERY_INCOMPLETE';error.validation=receipt;throw error;}return receipt.artifacts.length?receipt.artifacts.map(item=>item.file):undefined;}

module.exports={continuation,recoverTask,documentRequirement,documentFiles,validateDocuments,assessDocuments};
