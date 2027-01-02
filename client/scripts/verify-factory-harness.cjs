const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {estimate,budget}=require('../electron/services/factoryContextBudget.cjs');
const {normalized,createFactoryUsage}=require('../electron/services/factoryUsage.cjs');
const {conversationContext}=require('../electron/services/factoryConversationContext.cjs');
const {createProjectMemory}=require('../electron/services/factoryProjectMemory.cjs');
const {createToolResults}=require('../electron/services/factoryToolResults.cjs');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'Harness 中文-')),app={getPath:()=>root};let stdio;try{
 assert.equal(normalized({prompt_tokens:100,completion_tokens:8,prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:20}).cached,80);assert.equal(normalized({input_tokens:10,output_tokens:2,input_tokens_details:{cached_tokens:0}}).cached,0);assert.equal(normalized({input_tokens:10,output_tokens:2}).cached,null);assert.equal(normalized({input_tokens:10,cache_read_input_tokens:80,cache_creation_input_tokens:5,output_tokens:2}).input,95);assert(budget({contextTokens:8000}).inputTokens<8000);assert(estimate([{content:'汉字'.repeat(100)}])>estimate([{content:'ab'.repeat(100)}]));
 const calibrated=createFactoryUsage({app}).wrap({contextLimits:()=>({contextTokens:16000,modelKey:'calibration-fixture'}),chat:async request=>{request.responseMetaCallback({usage:{prompt_tokens:1000,completion_tokens:1}});return 'ok';}});await calibrated.chat({messages:[{role:'user',content:'x'.repeat(1000)}]});assert(calibrated.contextLimits().inputRatio>1,'真实usage校准下一次请求估算，不改变实际用量记录');
 const ref={kind:'skill',id:randomUUID(),name:'规范',revision:1,description:'生成文档',data:{content:'FULL_BODY_SENTINEL'}};const first={role:'user',content:'按技能生成',references:[ref],runtimeContext:'{"permission":"workspace"}'},prefix=conversationContext([first]);assert.deepEqual(conversationContext([first,{role:'assistant',content:'完成'},{role:'user',content:'继续'}]).slice(0,1),prefix,'旧消息不随本轮标记变化');assert(!JSON.stringify(prefix).includes('FULL_BODY_SENTINEL'));assert(first.references[0].data.content.includes('FULL_BODY_SENTINEL'));
 const memory=createProjectMemory({app}),scope=randomUUID(),id=randomUUID(),value={id,chatProjectId:scope,projectContext:{name:'成长记录',stack:'JavaScript'},messages:[{id:randomUUID(),role:'user',content:'记住：每次修改都使用已有测试脚本'}]};memory.observe(value,{documents:[{file:'design.md',hash:'one',excerpt:'旧设计'}]});const other={id:randomUUID(),chatProjectId:scope,projectContext:value.projectContext,messages:[{role:'user',content:'实现界面'}]};const recalled=memory.observe(other);assert(recalled.facts.some(item=>item.kind==='user'));assert(!recalled.facts.some(item=>item.kind==='observed'),'不同对话不借用源码观察');const isolated={...other,chatProjectId:randomUUID()};assert.equal(memory.recall(isolated).facts.length,0);const note=recalled.facts.find(item=>item.kind==='user');memory.forget(other,note.id);memory.observe(value);assert(!memory.recall(other).facts.some(item=>item.id===note.id),'遗忘后原消息扫描不复活');value.projectContext.name='成长记录新版';memory.observe(value,{documents:[{file:'design.md',hash:'two',excerpt:'新设计'}]});const persisted=createProjectMemory({app}).recall({...value,messages:[{role:'user',content:'设计'}]});assert(!persisted.facts.some(item=>item.text==='旧设计'));assert(persisted.facts.some(item=>item.text==='成长记录新版'));
 const requests=[],model={chat:async request=>{requests.push(structuredClone(request.messages));return JSON.stringify({action:'reply',content:'已记录本轮请求。'});}},projects=require('../electron/services/factoryProjects.cjs').createFactoryProjects({app,aiService:model}),chat=require('../electron/services/factoryConversations.cjs').createFactoryConversations({app,projects}),chatId=chat.create();
 async function waitIdle(){for(let n=0;n<300;n++){const state=chat.get(chatId);if(state.status!=='running'){assert.equal(state.status,'idle',state.error);return;}await new Promise(r=>setTimeout(r,10));}throw Error('等待对话完成超时');}
 chat.send({id:chatId,text:'记住：保持源码测试与文档一致'});await waitIdle();chat.draft({id:chatId,projectContext:{name:'成长记录',goal:'维护记录',stack:'JS',conventions:'运行已有测试',references:[]}});chat.send({id:chatId,text:'继续讨论后续需求'});await waitIdle();assert.equal(requests[0][0].content,requests[1][0].content,'项目状态变化不改写系统前缀');assert.deepEqual(requests[0][1],requests[1][1],'真实两轮API输入保留相同历史前缀');
 const resultStore=createToolResults({app,runId:randomUUID()}),large={content:'真实长结果'.repeat(10000)},stored=resultStore.save(large);assert(resultStore.read({resultId:stored.resultId,offset:100,limit:500}).content===JSON.stringify(large).slice(100,600));assert.throws(()=>resultStore.read({resultId:'../escape'}));const otherStore=createToolResults({app,runId:randomUUID()});assert.throws(()=>otherStore.read({resultId:stored.resultId}),'结果不跨运行读取');
 let call=0,loads=0,mcpCalls=0;const skillId=randomUUID(),steps=[],checkpoints=[];
 await runFactoryModelCoding({request:'保持原任务并实际使用技能和工具',skillCatalog:[{id:skillId,revision:1,name:'规范',description:'测试'}],mcpCatalog:[{serverId:'s',tools:[{name:'lookup',inputSchema:{type:'object',properties:{q:{type:'string'}},required:['q']},readOnly:true}]}],signal:new AbortController().signal,onStep:s=>steps.push(s),onCheckpoint:c=>checkpoints.push(c),aiService:{chat:async({messages})=>{
  assert.equal(JSON.parse(messages[1].content).task,'保持原任务并实际使用技能和工具');assert(!messages[0].content.includes('FULL_BODY_SENTINEL'));assert(!messages[0].content.includes('inputSchema'));
  const actions=[{action:'skill',id:skillId,revision:1},{action:'skill',id:skillId,revision:1},{action:'mcp_load',server:'s',tool:'lookup'},{action:'mcp',server:'s',tool:'lookup',arguments:{q:'成长记录'}},{action:'result',resultId:stored.resultId,offset:0,limit:6000},{action:'finish',summary:'完成'}];
  if(call===2)assert.equal(JSON.parse(messages.at(-1).content).toolResult.alreadyLoaded,true);
  return JSON.stringify(actions[call++]);}},tools:{skill:()=>{loads++;return {content:'FULL_BODY_SENTINEL'};},mcp:()=>{mcpCalls++;return large;},storeResult:resultStore.save,readResult:resultStore.read}});
 assert.equal(loads,1);assert.equal(mcpCalls,1);assert(steps.some(item=>item.action==='mcp_load'));assert(checkpoints.at(-1).operations.some(item=>item.action==='mcp'&&item.resultId));
 const frontendSkill={id:randomUUID(),revision:1,name:'Design Taste Frontend',defaultRole:'design-taste-frontend',preload:true,requiresApplication:true};
 const frontendSteps=[];
 const frontendActions=[
  {action:'skill',id:frontendSkill.id,revision:1,purpose:'计划检查表单'},
  {action:'write',path:'source/frontend/Form.vue',content:'首页'},
  {action:'write',path:'source/frontend/Failed.vue',content:'失败',skillUsage:[{id:frontendSkill.id,purpose:'失败的尝试'}]},
  {action:'finish',summary:'不带技能应用不能完成'},
  {action:'write',path:'source/frontend/Feedback.vue',content:'反馈',skillUsage:[{id:frontendSkill.id,purpose:'调整错误反馈的层级'}]},
  {action:'finish',summary:'完成'}
 ];
 await runFactoryModelCoding({request:'实现表单界面',skillCatalog:[frontendSkill],signal:new AbortController().signal,
  onStep:step=>frontendSteps.push(step),aiService:{chat:async()=>JSON.stringify(frontendActions.shift())},
  tools:{skill:()=>({content:'前端规范'}),write:({path})=>path.endsWith('Failed.vue')?{error:'写入失败'}:{file:path,hash:path}}});
 assert(frontendSteps.some(step=>step.action==='delivery-check'&&!step.success));
 assert.deepEqual(frontendSteps.filter(step=>step.action==='skill-usage').map(step=>step.content),['调整错误反馈的层级']);
 assert.deepEqual(frontendSteps.filter(step=>step.action==='skill'&&step.phase==='completed').map(step=>step.skillLoadMode),['preload','reuse']);
 assert.equal(steps.find(step=>step.action==='skill'&&step.phase==='completed').skillLoadMode,'tool');
 assert.deepEqual(frontendSteps.find(step=>step.action==='skill-usage').skillEvidence,{action:'write',turn:5,target:'source/frontend/Feedback.vue'});
 const evidenceSteps=[],pathOfSpec='.factory-skills/'+frontendSkill.id+'-v1/references/upstream-skill.md';
 const skillUsage=[{id:frontendSkill.id,purpose:'核对 design.md 中的交互反馈'}];
 const attempts=[
  {action:'mkdir',path:'source',skillUsage},
  {action:'read',path:pathOfSpec,skillUsage},
  {action:'read_many',files:[{path:'empty.md'},{path:'missing.md'}],skillUsage},
  {action:'run',script:'test',skillUsage},
  {action:'read',path:'design.md'},
  {action:'finish',summary:'只在结束时报告用途',skillUsage},
 ];
 let retried=false;
 await runFactoryModelCoding({request:'开发设计',artifactPath:'design.md',skillCatalog:[frontendSkill],allowScripts:true,signal:new AbortController().signal,
  onStep:step=>evidenceSteps.push(step),aiService:{chat:async({messages})=>{
    assert(messages[0].content.includes('"action":"read","path":"design.md","refresh":true,"skillUsage":[{"id":"'+frontendSkill.id+'"'));
    if(attempts.length)return JSON.stringify(attempts.shift());
    if(!retried){
      retried=true;
      const feedback=messages.at(-1).content;
      assert.match(feedback,/不能放在 finish/);
      const retry=JSON.parse(feedback.match(/格式示例：(\{.*\})。将 purpose/)[1]);
      assert.equal(retry.path,'design.md');
      assert.equal(retry.skillUsage[0].id,frontendSkill.id);
      return JSON.stringify({...retry,skillUsage});
    }
    assert.equal(JSON.parse(messages.at(-1).content).toolResult.content,'设计内容');
    return JSON.stringify({action:'finish',summary:'已核验'});
  }},tools:{
   skill:()=>({content:'技能指令'}),mkdir:()=>({created:true}),run:()=>({status:'passed',exitCode:0,reused:true}),
   read:file=>{if(file==='missing.md')throw Error('不存在');return {content:file==='empty.md'?'':'设计内容',hash:'current'};},
  }});
 assert.equal(retried,true);
 assert.deepEqual(evidenceSteps.filter(step=>step.action==='skill-usage').map(step=>step.skillEvidence),[{action:'read',turn:7,target:'design.md'}]);
 const fixture=path.join(root,'mcp-fixture.cjs');fs.writeFileSync(fixture,`const rl=require('node:readline').createInterface({input:process.stdin});let lists=0;rl.on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;let result;if(m.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:true}}};else if(m.method==='tools/list')result={tools:[{name:'lookup',description:'catalog-'+(++lists),inputSchema:{type:'object'},annotations:{readOnlyHint:true}}]};else {process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/tools/list_changed'})+'\\n');result={content:[{type:'text',text:'changed'}]};}process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`,'utf8');
 stdio=require('../electron/services/factoryMcpClient.cjs').createFactoryMcpClient({transport:'stdio',command:process.execPath,args:[fixture]},{timeoutMs:2000});const catalog=await stdio.listTools();assert.equal((await stdio.listTools())[0].description,catalog[0].description,'支持变更通知的连接复用完整目录');await stdio.callTool('change',{});assert.notEqual((await stdio.listTools())[0].description,catalog[0].description,'服务变更通知使缓存失效');const refreshed=(await stdio.listTools({fresh:true}))[0].description;assert.notEqual(refreshed,'catalog-2','写入前强制核对最新定义');stdio.close();
 let turns=0,overflow=false;const original='继续原始目标，不重复执行命令';await runFactoryModelCoding({request:original,checkpoint:{operations:[{action:'command',command:'already-executed',success:true}]},signal:new AbortController().signal,onStep:s=>{if(s.action==='context-overflow-retry')overflow=true;},aiService:{chat:async({messages})=>{assert.equal(JSON.parse(messages[1].content).task,original);if(turns++<3)return JSON.stringify({action:'read',path:'file'+turns});if(turns===4)throw Error('maximum context length exceeded');return JSON.stringify({action:'finish',summary:'续接完成'});}},tools:{read:()=>({content:'原文',hash:'stable'})}});assert(overflow,'提供方确认超限后进行有限压缩重试');
 const quotaId=randomUUID(),quotaStore=createToolResults({app,runId:quotaId}),quotaRoot=path.join(root,'workspace/factory-tool-results',quotaId);fs.mkdirSync(quotaRoot,{recursive:true});const sparse=path.join(quotaRoot,randomUUID()+'.json');fs.writeFileSync(sparse,'','utf8');fs.truncateSync(sparse,64*1024*1024);assert(quotaStore.save({content:'extra'}).resultUnavailable,'长结果存储有运行级预算，超额不重放写入');
 console.log('Harness通过：DeepSeek/Responses/Anthropic缓存字段、估算预算、历史前缀稳定、项目记忆隔离/更新/遗忘/重启、技能正文单次加载、MCP按需Schema、完整工具结果分页与运行隔离、执行检查点及超限恢复。');
 }finally{stdio?.close();fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
