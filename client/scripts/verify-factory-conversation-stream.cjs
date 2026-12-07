const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createAiService } = require('../electron/services/aiService.cjs');
const { createFactoryProjects } = require('../electron/services/factoryProjects.cjs');
const { createFactoryConversations } = require('../electron/services/factoryConversations.cjs');
const { previewReply } = require('../electron/services/factoryConversationProtocol.cjs');
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'对话流式校验-'));
 let release, requests=0, mode='recover', summaries=0, routed;
 const model=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);assert.equal(body.stream,true);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const chunk=delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\r\n\r\n';
  // Includes Chinese split across byte chunks and escaped newline/quotes in JSON.
  const first=Buffer.from(chunk({reasoning_content:'检查用户的约束。'})+chunk({content:'{"action":"reply","content":"先显示'}));
  res.write(first.subarray(0,17));res.write(first.subarray(17));
  release=()=>{res.end(chunk({content:'部分，再完成\\n第二行\\"引用\\""}'})+'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}],usage:{total_tokens:9}})+'\n\ndata: [DONE]');};
 });
 try {
  model.listen(0,'127.0.0.1');await once(model,'listening');
  const config={text_model_provider:'custom',api_key:'local-check',model_name:'check',base_url:'http://127.0.0.1:'+model.address().port+'/v1'};
  const app={getPath:()=>root};const ai=createAiService({app,configStore:{load:()=>config}});let partial;
  const pending=ai.chat({messages:[{role:'user',content:'只讨论'}],stream:true,streamCallback:event=>{partial=event;}});
  for(let i=0;i<100&&!partial;i++)await delay(10);
  assert(partial?.reasoning.includes('约束'));assert.equal(previewReply(partial.content),'先显示');
  release();const result=await pending;assert.equal(JSON.parse(result).content,'先显示部分，再完成\n第二行"引用"');
  const serviceAi={chat:async input=>{
   if(input.messages[0].content.includes('上下文整理器')){summaries++;return '目标：倒计时网页；约束：只读讨论；未执行任何代码。';}
   requests++;routed=input.messages;
   if(mode==='hold'){
    input.streamCallback({content:'{"action":"reply","content":"尚未完成',reasoning:'模型返回的可折叠内容'});
    return new Promise((resolve,reject)=>{if(input.signal.aborted)reject(Error('已停止'));else input.signal.addEventListener('abort',()=>reject(Error('已停止')),{once:true});});
   }
   if(mode==='broken'||mode==='recover'&&requests===1)return '{action:"workspace",task:"不能执行这个非法对象"}';
   input.streamCallback?.({content:'{"action":"reply","content":"流式正文"}',reasoning:'依据用户目标整理回复。'});
   return JSON.stringify({action:'reply',content:'流式正文'});
  }};
  const projects=createFactoryProjects({app,aiService:serviceAi});const conversations=createFactoryConversations({app,projects});const events=[];const unsubscribe=conversations.subscribe(event=>events.push(JSON.parse(JSON.stringify(event))));
  async function wait(id){for(let i=0;i<200;i++){const v=conversations.get(id);if(v.status!=='running')return v;await delay(10);}throw Error('超时');}
  const id=conversations.create();conversations.send({id,text:'开始开发'});let value=await wait(id);
  assert.equal(value.status,'idle',value.error);assert.equal(requests,2);assert(!value.workspace);assert.equal(value.messages.at(-1).reasoning,'依据用户目标整理回复。');
  mode='hold';conversations.send({id,text:'验证中途停止'});await delay(350);value=conversations.get(id);assert.equal(value.status,'running');assert.equal(value.live.content,'尚未完成');assert(events.some(event=>event.live?.content==='尚未完成'),'回复结束前主动推送正文');conversations.stop({id});value=await wait(id);assert.equal(value.status,'stopped');assert.equal(value.messages.filter(item=>item.role==='assistant').length,1);assert(value.live.reasoning);
  mode='broken';requests=0;conversations.send({id,text:'格式错误不可执行'});value=await wait(id);assert.equal(value.status,'failed');assert.match(value.error,/操作格式/);assert.equal(requests,3);assert(!value.workspace);
  mode='ok';const file=path.join(root,'workspace/factory-conversations',id+'.json');const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  saved.messages=Array.from({length:16},(_,i)=>({id:'message-'+i,role:i%2?'assistant':'user',content:'此前已确认的需求'+i+'。'.repeat(4900),at:new Date().toISOString()}));
  saved.status='idle';fs.writeFileSync(file,JSON.stringify(saved),'utf8');
  conversations.send({id,text:'继续，保留约束'});value=await wait(id);assert.equal(value.status,'idle',value.error);assert(summaries>0);assert(value.contextSummary.messageCount>0);assert.equal(value.messages.length,18);assert(JSON.stringify(routed).length<40000);assert(routed.some(m=>m.content.includes('较早对话摘要')));assert(routed.at(-1).content.includes('继续，保留约束'));
  const restarted=createFactoryConversations({app,projects});assert.equal(restarted.get(id).contextSummary.content,value.contextSummary.content);
  unsubscribe();const eventCount=events.length;conversations.draft({id,text:'订阅清理验证'});assert.equal(events.length,eventCount);
  console.log('通过：主动推送及取消订阅、实际HTTP分块即时正文与模型思考、UTF-8/换行/转义、格式纠正、连续异常不执行指令、摘要压缩与原文保留、摘要重启持久化。');
 }finally{model.closeAllConnections();await new Promise(resolve=>model.close(resolve));fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
