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

const {requestsLifecycle}=require('./factoryLifecycleDocuments.cjs');
const declinesLifecycle=text=>!requestsLifecycle(text)&&/(?:请勿|不启用|不使用|不用|不要|不需要|无需|别|禁止|禁用|停用|取消|移除|do not|don't)[^。；，,\n]{0,20}(?:技能|skills?\b|software-lifecycle-docs)/i.test(text);
// 兼容旧任务已保存的交付约定，新任务仅使用用户选择的技能。
function documentContract(task, request, skills=[], projectName=''){
  // 用户明确的输出格式优先于技能示例和模型重述。
  if (/(?:不要|不用|无需|不需要|不生成|不输出)[^。；，,\n]{0,10}(?:word|docx)|(?:仅|只)(?:需要|需|交付|输出|生成|用)?\s*(?:markdown|md)\b/i.test(request)) return {kinds:[],minimum:0};
  const intent=skills.find(skill=>skill.autoDocument)?.autoDocument;
  if(!intent)return require('./factoryDeliveryValidation.cjs').contract(task+'\n'+request,skills,projectName);
  // 默认技能正文可能包含 Word 生成要求。交付格式只取自用户，不取自自动匹配的规范或模型改写。
  return {...intent,projectName:projectName.trim().slice(0,100)};
}
function documentInstructions(skills) {
  const intent=skills.find(skill=>skill.autoDocument)?.autoDocument;
  if(!intent)return '';
  return intent.minimum?'\n按本轮文档范围生成原生 Word 文档，执行技能规定的生成、审计和追踪核对。'
    :'\n本轮按文档技能的内容与追踪规范编写 Markdown 原件。用户未要求 Word，不执行 Word 生成和排版脚本。';
}

function documentFiles(root){
  const documents={};let visited=0;
  function walk(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){if(++visited>10000)throw Error('交付目录文件过多，请整理输出目录后重试。');if(item.isSymbolicLink()||['archive','.git','.factory-skills','node_modules','source'].includes(item.name))continue;const name=path.join(directory,item.name);if(item.isDirectory())walk(name);else if(/\.docx$/i.test(name)&&fs.statSync(name).size<=25*1024*1024){const bytes=fs.readFileSync(name);try{const zip=new (require('adm-zip'))(bytes),body=zip.readAsText('word/document.xml');if(zip.getEntry('[Content_Types].xml')&&body?.includes('<w:document'))documents[path.relative(root,name).split(path.sep).join('/')]=createHash('sha256').update(bytes).digest('hex');}catch{/* invalid files are not deliverables */}}}}
  if(root&&fs.existsSync(root))walk(root);return documents;
}
function assessDocuments(task,root){if(!task.deliveryContract)task={...task,deliveryContract:{kinds:[],minimum:Math.max(task.requiredWordDocuments||0,documentRequirement(task.task+'\n'+task.request))}};const validation=require('./factoryDeliveryValidation.cjs'),receipt=validation.assess(task,root);const wanted=task.deliveryContract.minimum?[]:[...new Set((task.plan?.items||[]).map(item=>item.kind).filter(kind=>['requirement','design','test'].includes(kind)))];
 if(wanted.length){receipt.expected=wanted;for(const [file,full] of validation.files(root)){if(!/\.md$/i.test(file)||fs.statSync(full).size>256*1024)continue;const hash=require('./factoryArtifactIndex.cjs').hash(root,file),reused=task.baselineMarkdown?.[file]===hash;if(reused&&!task.reusableArtifacts?.some(item=>item.file===file&&item.hash===hash))continue;const text=fs.readFileSync(full,'utf8'),title=text.split('\n').slice(0,12).find(line=>line.length<120&&validation.identify(line).length===1),kinds=validation.identify(title||'');if(kinds.length!==1||!wanted.includes(kinds[0]))continue;if(task.staleArtifacts?.some(item=>item.file===file&&item.hash===hash)){receipt.issues.push(file+'：文档依据已变化，请更新并重新登记。');continue;}receipt.artifacts.push({file,hash,kind:kinds[0],reused,format:'markdown'});}for(const kind of wanted)if(!receipt.artifacts.some(item=>item.kind===kind))receipt.issues.push('缺少可核验的'+({requirement:'需求规格',design:'软件设计',test:'测试文档'})[kind]+' Markdown原件。');receipt.passed=receipt.issues.length===0;}
 return receipt;}
function validateDocuments(task,root){const receipt=assessDocuments(task,root);const plans=require('./factoryTaskPlan.cjs');task.plan=plans.reconcile(plans.refresh(task.plan,root),receipt,{finished:true,checks:task.checks||[]});const pending=plans.pending(task.plan);if(pending.length){receipt.passed=false;receipt.issues.push(...pending.map(item=>'任务未完成：'+item.title));}task.validation=receipt;if(!receipt.passed){const error=Error('原任务尚未完成：'+receipt.issues.join(' '));error.code='FACTORY_DELIVERY_INCOMPLETE';error.validation=receipt;throw error;}return receipt.artifacts.length?receipt.artifacts.map(item=>item.file):undefined;}

module.exports={continuation,recoverTask,documentRequirement,documentFiles,validateDocuments,assessDocuments,declinesLifecycle,documentContract,documentInstructions};
