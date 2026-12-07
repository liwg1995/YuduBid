const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {modelConnectionIssue}=require('../electron/utils/modelConnectionError.cjs');
const {createAiService}=require('../electron/services/aiService.cjs');
const {proposeRecovery}=require('../electron/services/factoryExecutionRecovery.cjs');
(async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'模型连接恢复-'));let calls=0,behavior='disconnect';
 const server=http.createServer((req,res)=>{
  calls++;
  if(behavior==='disconnect'){req.socket.destroy();return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});res.flushHeaders();
  if(behavior==='no-first-chunk')return;
  let chunks=0;
  const timer=setInterval(()=>{
   if(chunks++<7)res.write('data: '+JSON.stringify({choices:[{delta:{content:'段'},finish_reason:null}]})+'\n\n');
   else{
    res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    clearInterval(timer);
   }
  },55);
  res.on('close',()=>clearInterval(timer));
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));try{
 const app={getPath:()=>root},config={text_model_provider:'custom',model_name:'fixture',api_key:'test-only-secret',base_url:'http://127.0.0.1:'+server.address().port+'/v1',text_model_profiles:{custom:{request_mode:'normal',api_protocol:'chat'}}};
 const service=createAiService({app,configStore:{load:()=>config}});let failure;
 try{await service.chat({messages:[{role:'user',content:'连接检测'}],timeout_ms:3000});assert.fail('连接应中断');}catch(error){failure=error;}
 assert.equal(calls,3,'沿用现有三次网络重试，不无限重试');assert(failure.connectionIssue);assert(!JSON.stringify(failure).includes(config.api_key));
 let diagnoses=0;const recovery=await proposeRecovery({aiService:{chat:async()=>{diagnoses++;throw Error('不应调用失效模型');}},request:'继续当前模块',error:failure,events:[],signal:new AbortController().signal});
 assert.equal(diagnoses,0,'网络故障不再调用同一模型生成无效建议');assert.equal(recovery.question.recovery.failureKind,'connection');assert.equal(recovery.question.recovery.modelGenerated,false);assert(recovery.question.recovery.analysis);assert(recovery.question.recovery.steps.some(item=>item.includes('无需补充')));
 behavior='no-first-chunk';
 const request={messages:[{role:'user',content:'等待服务器'}],first_response_timeout_ms:140,timeout_ms:450,max_request_attempts:1};
 await assert.rejects(()=>service.chat(request),error=>/等待模型首包超时/.test(error.message)&&error.connectionIssue?.code==='FACTORY_FIRST_RESPONSE_TIMEOUT');
 behavior='streaming';
 const started=performance.now();
 const stream=await service.chat({...request,timeout_ms:200});
 assert.equal(stream,'段'.repeat(7));
 assert(performance.now()-started>200,'持续输出可超过空闲超时时间');
 const dns=modelConnectionIssue(new TypeError('fetch failed',{cause:{code:'ENOTFOUND',message:'untrusted secret'}}));assert.equal(dns.category,'dns');assert(!JSON.stringify(dns).includes('secret'));assert.equal(modelConnectionIssue({connectionIssue:{...dns,title:'secret'}}).title,dns.title);
 assert.equal(modelConnectionIssue(new TypeError('fetch failed',{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}})).category,'timeout');assert.equal(modelConnectionIssue(Error('fetch failed')).category,'network');assert.equal(modelConnectionIssue(Error('HTTP 401')),undefined);
 const controller=new AbortController();controller.abort();await assert.rejects(()=>proposeRecovery({request:'停止',error:failure,signal:controller.signal}),error=>error===failure);
 console.log('连接恢复通过：真实HTTP连接中断、三次重试上限、保留网络诊断、离线说明不依赖模型、DNS/超时分类、密钥隐藏及取消保护。');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});}})().catch(error=>{console.error(error);process.exitCode=1;});
