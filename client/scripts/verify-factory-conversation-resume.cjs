const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createFactoryProjects}=require('../electron/services/factoryProjects.cjs');
const {createFactoryRequirements}=require('../electron/services/factoryRequirements.cjs');
const {createFactoryConversations}=require('../electron/services/factoryConversations.cjs');
const {recoverTask,documentFiles,documentRequirement,validateDocuments}=require('../electron/services/factoryConversationTask.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 assert.equal(documentRequirement('将需求、设计、测试按技能格式转换输出',[{content:'使用Python生成DOCX文档'}]),3);
 assert.equal(documentRequirement('解释技能如何使用',[{content:'生成Word文档'}]),0);
 assert.equal(documentRequirement('修改需求',[{content:'代码评审规范'}]),0);
 assert.throws(()=>validateDocuments({task:'按技能转换需求、设计、测试',request:'输出文档',requiredWordDocuments:3},'/nonexistent-factory-test'),/至少3份有效Word/);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'中断续接-')),app={getPath:()=>root};let mode='stop',workerStarted=false,workerCalls=0;
 const original='请按技能将需求、设计、测试转换为Word文档并输出。',objective='生成需求规格、软件设计、测试用例三份Word文档，执行技能脚本并核验产物。';
 const source="const fs=require('node:fs'),Zip=require("+JSON.stringify(require.resolve('adm-zip'))+");fs.mkdirSync('交付文档',{recursive:true});for(const name of ['需求规格','软件设计','测试用例']){const zip=new Zip();zip.addFile('[Content_Types].xml',Buffer.from('<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>'));zip.addFile('word/document.xml',Buffer.from('<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>'+name+'</w:t></w:r></w:p></w:body></w:document>'));zip.writeZip('交付文档/'+name+'.docx');}";
 const command=JSON.stringify(process.execPath)+' -e '+JSON.stringify(source);
 const aiService={chat:async({messages,signal})=>{
  if(messages[0].content.startsWith('你是个人软件工程工作台'))return JSON.stringify(mode==='stop'?{action:'workspace',content:'准备生成文档',task:objective}:{action:'reply',content:'已检查目录，检查结束。'});
  workerStarted=true;assert(JSON.parse(messages[1].content).task.includes(objective),'续接不得缩成检查目录');assert(JSON.parse(messages[1].content).task.includes(original),'原始用户请求独立保留');
  if(mode==='stop')return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('测试停止')),{once:true}));
  if(mode==='inspect')return JSON.stringify({action:'finish',summary:'已检查目录。'});
  if(!workerCalls++)return JSON.stringify({action:'command',command,cwd:'.'});
  const receipt=JSON.parse(messages.at(-1).content).toolResult;assert.equal(receipt.status,'passed',receipt.error||receipt.output);return JSON.stringify({action:'finish',summary:'已生成三份文档。'});
 }};
 try{
  const projects=createFactoryProjects({app,aiService}),requirements=createFactoryRequirements({app,projects});let chat=createFactoryConversations({app,projects,requirements});
  async function wait(id,predicate){for(let n=0;n<800;n++){const value=chat.get(id);if(predicate(value))return value;await delay(10);}throw Error('等待超时');}
  const id=chat.create();chat.send({id,text:original});for(let n=0;n<200&&!workerStarted;n++)await delay(10);assert(workerStarted);chat.stop({id});let value=await wait(id,v=>v.status==='stopped');assert.equal(value.executionTask.status,'pending');const taskId=value.executionTask.id;
  chat=createFactoryConversations({app,projects,requirements});mode='inspect';chat.draft({id,permissions:'read'});chat.send({id,text:'继续'});value=await wait(id,v=>v.status==='idle');assert.equal(value.executionTask.status,'pending','续接不提升当前只读权限');chat.draft({id,permissions:'workspace'});chat.send({id,text:'继续完成未完成的事宜'});value=await wait(id,v=>v.status==='failed');assert.match(value.error,/至少3份有效Word/);assert.equal(value.executionTask.id,taskId);assert.equal(value.executionTask.status,'pending');assert.equal(value.executionTask.task,objective);
  const deliveries=require('../electron/services/factoryConversationDeliveries.cjs').createFactoryConversationDeliveries({app,projects,conversations:chat});assert.equal((await deliveries.get(id)).status,'attention');const submission=await deliveries.submit({id,expectedRevision:0,note:'保留中断任务的阶段结果'});assert(submission.submissions.at(-1).incomplete,'检查子任务成功仍须标记原任务未交付');
  mode='generate';chat.send({id,text:'继续呀'});value=await wait(id,v=>v.status==='idle');assert.equal(value.executionTask.status,'completed');assert.equal(value.executionTask.id,taskId);assert.equal(Object.keys(documentFiles(value.workspace.root)).length,3);assert.equal(value.executionTask.outputs.length,3);assert(value.workspace.runs.find(run=>run.id===value.executionTask.lastRunId).executionCheckpoint.operations.some(item=>item.action==='command'&&item.success),'命令执行后持久化检查点，不仅保留模型内存');
  const old={messages:[{id:'old',role:'user',content:original,status:'failed',runId:'old-run'},{role:'user',content:'继续完成未完成的事宜',status:'completed'},{role:'assistant',content:'已检查目录'}]};assert.equal(recoverTask(old,{runs:[{id:'old-run',request:objective+'\n对话上下文：\n无关大文本'}]}).task,objective,'旧版本误判完成的记录也能找回原目标');
  const outside=path.join(root,'越界.txt'),restricted=require('../electron/services/factoryFullAccessTools.cjs').createFullAccessTools({root:value.workspace.root,signal:new AbortController().signal,sandbox:{home:path.join(root,'隔离HOME'),temporary:path.join(root,'隔离TMP')}});
  const denied=await restricted.command({command:JSON.stringify(process.execPath)+' -e '+JSON.stringify("require('node:fs').writeFileSync("+JSON.stringify(outside)+",'越界')")});assert.equal(denied.status,'failed');assert(!fs.existsSync(outside));await assert.rejects(restricted.command({command:'echo denied',cwd:root}),/工作区/);
  console.log('中断续接通过：实际停止、重建服务、原目标保留、拒绝检查冒充交付、失败后再次续接、工作区隔离命令真实生成三份DOCX、产物核验及历史兼容。');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
