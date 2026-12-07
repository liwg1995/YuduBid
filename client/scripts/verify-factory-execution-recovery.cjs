const assert=require('node:assert/strict');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
const {proposeRecovery,updateFailure}=require('../electron/services/factoryExecutionRecovery.cjs');
(async()=>{
 let toolCalls=0,diagnoses=0;
 const controller=new AbortController();
 try{
  await runFactoryModelCoding({request:'实现功能',signal:controller.signal,onStep:()=>{},tools:{read:()=>{toolCalls++;throw Error('找不到指定文件，请核对文件路径');}},aiService:{chat:async({messages})=>{
   if(messages[0].content.startsWith('你是执行问题诊断助手')){diagnoses++;return JSON.stringify({analysis:'指定路径不存在，需要核对目录。',steps:['先列出当前目录。','使用实际路径读取目标文件。'],impact:'保留已有文件，不新增权限。'});}
   return JSON.stringify({action:'read',path:'missing.ts'});
  }}});assert.fail('应等待用户');
 }catch(error){assert.equal(error.code,'FACTORY_QUESTION');assert.equal(error.question.kind,'recovery');assert(error.question.recovery.modelGenerated);assert(error.question.recovery.reason.includes('同一操作反复失败'));assert.equal(toolCalls,4);assert.equal(diagnoses,1);}
 const fallback=await proposeRecovery({aiService:{chat:async()=>{throw Error('offline');}},request:'继续任务',error:Error('模型连接不可用'),signal:new AbortController().signal});assert.equal(fallback.code,'FACTORY_QUESTION');assert.equal(fallback.question.recovery.modelGenerated,false);assert(fallback.question.recovery.reason.includes('模型连接不可用'));
 const abort=new AbortController();await assert.rejects(()=>proposeRecovery({aiService:{chat:async()=>{abort.abort();throw Error('cancel');}},request:'取消任务',error:Error('原始错误'),signal:abort.signal}),/原始错误/);
 const malformed=await proposeRecovery({aiService:{chat:async()=>JSON.stringify({action:'command',command:'must not execute'})},request:'执行任务',error:Error('失败'),signal:new AbortController().signal});assert.equal(malformed.question.recovery.modelGenerated,false,'诊断响应不能冒充可执行工具');
 const diagnosticEvent={action:'command',command:'npm test',exitCode:2,success:false,output:'failed assertion: fixture'};
 const freshReceipt=updateFailure(undefined,diagnosticEvent);
 assert.equal(updateFailure(freshReceipt,{...diagnosticEvent,success:true,exitCode:0}),undefined,'同一项核验通过后不再沿用旧失败');
 const technicalError=Object.assign(Error('执行停滞'),{code:'FACTORY_STALLED'});
 const automatic=await proposeRecovery({request:'实现功能',error:technicalError,automaticRoutine:true,events:[diagnosticEvent],aiService:{chat:async({messages})=>{
  const [receipt]=JSON.parse(messages[1].content).recentOperations;
  assert.equal(receipt.command,'npm test');assert.equal(receipt.exitCode,2);assert.match(receipt.output,/failed assertion/);
  return JSON.stringify({analysis:'断言失败',steps:['核对并修复断言相关代码'],impact:'留在本模块',decision:'ask_user'});
 }}});
 assert.equal(automatic.question.recovery.autoContinue,true,'缺少具体用户决策时，应按已有权限恢复常规问题');
 const manyReads=Array.from({length:32},()=>({action:'read',path:'source/teacher.service.ts',success:true}));
 const preserved=await proposeRecovery({request:'修复失败断言',automaticRoutine:true,error:technicalError,events:manyReads,previousFailure:diagnosticEvent,aiService:{chat:async()=>{throw Error('未返回诊断');}}});
 assert.match(preserved.question.recovery.evidence.lastFailure.output,/failed assertion/);
 assert.equal(preserved.question.recovery.evidence.repeatedReads[0].count,32);
 let targetedRecovery = false;
 let inspectionAttempts = 0;
 const outcome = await runFactoryModelCoding({
  request: '实现当前模块并核验', automaticRoutine: true, allowCommands: true,
  signal: new AbortController().signal, onStep: () => {},
  tools: {
   command: ({command}) => command.startsWith('npm test')
    ? {status:'failed', exitCode:1, output:'具体失败断言 fixture'}
    : {status:'failed', exitCode:1, output:'没有匹配的搜索结果'},
  },
  aiService: {chat: async ({messages}) => {
   if (messages[0].content.startsWith('你是执行问题诊断助手')) return JSON.stringify({
    analysis:'检查需要处理', steps:['核对相关文件'], impact:'仅修改当前模块', decision:'continue', decisionReason:'routine',
   });
   const context = JSON.parse(messages[1].content);
   if (context.recoveryPlan?.diagnosticCode === 'FACTORY_FOCUSED_VERIFICATION') {
    targetedRecovery = true;
    assert.equal(context.recoveryPlan.evidence.lastFailure.command, 'npm test -- module');
    assert.match(context.recoveryPlan.evidence.lastFailure.output, /具体失败断言/);
    return JSON.stringify({action:'finish', summary:'已切换到定向处理'});
   }
   const command = inspectionAttempts++ === 0 ? 'npm test -- module' : 'grep -n missing source/example.ts';
   return JSON.stringify({action:'command', command});
  }},
 });
 assert(targetedRecovery);
 assert.match(outcome, /定向处理/);
 assert.equal(inspectionAttempts, 5, '首次停滞立即使用保留的核验失败，不用查询失败替换');
 const decision=await proposeRecovery({request:'实现功能',error:technicalError,automaticRoutine:true,aiService:{chat:async()=>JSON.stringify({
  analysis:'需要选定设计方向',steps:['确认界面设计方向'],impact:'界面风格选择',decision:'ask_user',decisionReason:'scope_change',userQuestion:'列表使用表格还是卡片？'
 })}});
 assert.equal(decision.question.recovery.autoContinue,false);
 assert.equal(decision.question.recovery.userQuestion,'列表使用表格还是卡片？');
 const missingOutput="ls: source/src/entities: No such file or directory\nsed: source/src/entities/student.entity.ts: No such file or directory";
 const list = directory => {
  if (directory === 'source/src') return { items: [{ name:'entities.ts' }, { name:'teacher' }] };
  throw Object.assign(Error('目录不存在'), {code:'ENOENT'});
 };
 const missingPathOptions={
  request:'实现教师模块',automaticRoutine:true,allowCommands:true,
  signal:new AbortController().signal,onStep:()=>{},
  tools:{
   list,
   command:()=>({status:'failed',exitCode:1,output:missingOutput}),
   read:path=>{
    if(path==='source/src/entities.ts')return {file:path,content:'export class Student {}',hash:'student-entity'};
    throw Object.assign(Error('文件不存在'), {code:'ENOENT'});
   },
  },
 };
 const pathActions=[
  {action:'command',command:'ls source/src/entities; sed -n 1p source/src/entities/student.entity.ts'},
  {action:'read',path:'source/src/entities/student.entity.ts'},
  {action:'read',path:'source/src/entities.ts'},
  {action:'finish',summary:'已确认实体定义'},
 ];
 const pathResult=await runFactoryModelCoding({...missingPathOptions, aiService:{chat:async({messages})=>{
  if(pathActions.length===3||pathActions.length===2){
   const {toolResult}=JSON.parse(messages.at(-1).content);
   assert(toolResult.pathRecovery.locations[0].candidates.includes('source/src/entities.ts'));
   assert.equal(toolResult.pathRecovery.locations[0].directory,'source/src');
   assert.match(toolResult.pathRecovery.instruction,/缺失父目录会自动创建/);
  }
  return JSON.stringify(pathActions.shift());
 }}});
 assert.equal(pathResult,'已确认实体定义');
 assert.equal(pathActions.length,0);
 const resumed=await runFactoryModelCoding({...missingPathOptions,
  checkpoint:{operations:[],recovery:{failureKind:'stalled'},lastFailure:{action:'command',output:missingOutput}},
  aiService:{chat:async({messages})=>{
   const {recoveryPlan}=JSON.parse(messages[1].content);
   assert.equal(recoveryPlan.diagnosticCode,'FACTORY_MISSING_PATH');
   assert(recoveryPlan.pathRecovery.locations.every(item=>item.candidates.includes('source/src/entities.ts')));
   return JSON.stringify({action:'finish',summary:'旧检查点已收到实际路径'});
  }},
 });
 assert.equal(resumed,'旧检查点已收到实际路径');
 let writesWithLargeReceipts=0, storedCheckpoint;
 const malformedActions=['[]','{"action":"finish"}','{"action":"finish","summary":" "}','{"action":"write","path":"saved.txt","content":"已保存","expectedHash":null}'];
 const repairedProtocol=await runFactoryModelCoding({
  request:'实现并保存文件',automaticRoutine:true,signal:new AbortController().signal,onStep:()=>{},
  onCheckpoint:value=>{storedCheckpoint=value;},
  tools:{
   write:()=>{writesWithLargeReceipts++;return {file:'saved.txt',hash:'saved-hash',content:'a'.repeat(30000)};},
   storeResult:()=>{throw Object.assign(Error('回执存储不可用'),{code:'ENOSPC'});},
  },
  aiService:{chat:async({messages})=>{
   if(malformedActions.length)return malformedActions.shift();
   const context=JSON.parse(messages[1].content);
   assert.equal(context.recoveryPlan.diagnosticCode,'FACTORY_TOOL_PROTOCOL');
   const {toolResult}=JSON.parse(messages.at(-1).content);
   assert.equal(toolResult.saved,true);
   assert.equal(toolResult.hash,'saved-hash');
   return JSON.stringify({action:'finish',summary:'保留成功写入'});
  }},
 });
 assert.equal(repairedProtocol,'保留成功写入');
 assert.equal(writesWithLargeReceipts,1);
 assert.equal(storedCheckpoint.operations.at(-1).success,true);
 const receiptRoot=require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'回执分页-'));
 try{
  const store=require('../electron/services/factoryToolResults.cjs').createToolResults({app:{getPath:()=>receiptRoot},runId:require('node:crypto').randomUUID()});
  const {resultId}=store.save({content:'甲'.repeat(22000)});
  const first=store.read({resultId,limit:20000});
  assert.equal(first.content.length,12000);
  const second=store.read({resultId,offset:first.nextOffset,limit:20000});
  assert.equal(JSON.parse(first.content+second.content).content.length,22000);
  assert.equal(second.nextOffset,undefined);
 }finally{require('node:fs').rmSync(receiptRoot,{recursive:true,force:true});}
 let networkTurns=0,networkWrites=0,networkWaits=0;
 const resumedNetwork=await runFactoryModelCoding({request:'实现模块',automaticRoutine:true,signal:new AbortController().signal,onStep:()=>{},
  waitForConnectionRetry:async(ms)=>{assert.equal(ms,3000);networkWaits++;},
  tools:{write:()=>({hash:'saved-'+ ++networkWrites})},
  aiService:{chat:async({messages})=>{
   const turn=networkTurns++;
   if(turn===0)return JSON.stringify({action:'write',path:'saved.ts',content:'已保存',expectedHash:null});
   if(turn===1)throw Object.assign(Error('断开'),{code:'ECONNRESET'});
   const {previousCheckpoint,recoveryPlan}=JSON.parse(messages[1].content);
   assert.equal(recoveryPlan.failureKind,'connection');
   assert(previousCheckpoint.operations.some(item=>item.path==='saved.ts'&&item.success));
   return JSON.stringify({action:'finish',summary:'网络恢复后继续'});
  }}
 });
 assert.equal(resumedNetwork,'网络恢复后继续');
 assert.equal(networkWaits,1);
 assert.equal(networkWrites,1);
 let tests=0,recovered=0;
 const repaired=await runFactoryModelCoding({
  request:'实现并核验当前模块',automaticRoutine:true,allowCommands:true,signal:new AbortController().signal,
  tools:{command:()=>{tests++;return {status:'failed',exitCode:2,output:'FAIL tests/teacher.spec.js\n  ● 学科教师 › 断言\nTests: 1 failed, 2 passed, 3 total'};}},
  onStep:step=>{if(step.action==='commentary'&&step.content.includes('已在原任务权限内调整'))recovered++;},
  aiService:{chat:async({messages})=>{
   const context=JSON.parse(messages[1].content);
   if(context.recoveryPlan?.diagnosticCode==='FACTORY_REPEATED_TEST_FAILURE')return '{"action":"finish","summary":"已切换至当前用例的定向诊断"}';
   return JSON.stringify({action:'command',command:'npm test -- --wrapper='+tests});
  }},
 });
 assert.match(repaired,/定向诊断/);
 assert.equal(tests,4,'不同命令包装应归并为同一测试失败');
 assert.equal(recovered,1);
 if(process.platform!=='win32'&&require('node:fs').existsSync('/bin/bash')){
  const {createFullAccessTools}=require('../electron/services/factoryFullAccessTools.cjs');
  const shell=createFullAccessTools({root:require('node:os').tmpdir(),signal:new AbortController().signal});
  const piped=await shell.command({command:"(printf '%s\\n' 'fixture test failed'; exit 7) | tail -1"});
  assert.equal(piped.exitCode,7);
  assert.equal(piped.status,'failed');
  assert.match(piped.output,/fixture test failed/);
 }
 console.log('问题恢复通过：真实停滞后只生成一次建议、等待用户且不执行修复、断网与无效建议保留人工处理入口、取消不转为待判定。');
})().catch(error=>{console.error(error);process.exitCode=1;});
