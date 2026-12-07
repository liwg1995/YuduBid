const assert=require('node:assert/strict');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
const {createExecutionContinuation}=require('../electron/services/factoryExecutionContinuation.cjs');
(async()=>{
 const tracker=createExecutionContinuation();assert(tracker.observe({action:'write',path:'a'},{hash:'1'}));assert(!tracker.observe({action:'write',path:'a'},{hash:'1'}));assert(tracker.observe({action:'write',path:'a'},{hash:'2'}));assert(!tracker.observe({action:'write',path:'a'},{hash:'1'}));assert(!tracker.observe({action:'command',command:'ls'},{status:'passed'}));assert(tracker.observe({action:'run',script:'build'},{status:'passed'}));assert(!tracker.observe({action:'run',script:'build'},{status:'passed'}));
 let calls=0,diagnoses=0;const steps=[],saved=[];const original='只实现本批模块，不执行下一批';
 const result=await runFactoryModelCoding({request:original,signal:new AbortController().signal,onStep:step=>steps.push(step),onCheckpoint:value=>saved.push(value),taskPlan:{items:[{id:'one',title:'当前模块',status:'pending'}]},tools:{write:action=>({hash:'hash-'+action.path})},aiService:{chat:async({messages})=>{
  if(messages[0].content.startsWith('你是执行问题诊断助手')){diagnoses++;throw Error('不应为分段调用诊断模型');}const data=JSON.parse(messages[1].content);assert.equal(data.task,original);calls++;if(calls>96){assert(data.recoveryPlan.continuation);assert.equal(data.recoveryPlan.continuation.remaining[0].id,'one');assert(data.previousCheckpoint.operations.length);}return JSON.stringify(calls<=195?{action:'write',path:'file'+calls,content:'代码',expectedHash:null}:{action:'finish',summary:'本批完成，等待预览'});
 }}});assert.equal(result,'本批完成，等待预览');assert.equal(diagnoses,0);assert.equal(steps.filter(s=>s.action==='execution-continue'&&s.content).length,2);assert(saved.at(-1).taskPlan);
 let phase=0,diagnostic=0,write=true;const recovery=await runFactoryModelCoding({request:'实现当前模块',signal:new AbortController().signal,onStep:()=>{},tools:{write:()=>({hash:'repaired-'+phase})},aiService:{chat:async({messages})=>{if(messages[0].content.startsWith('你是执行问题诊断助手')){diagnostic++;phase++;write=true;return JSON.stringify({analysis:'工具发生临时错误',steps:['继续当前文件'],impact:'限当前工作区',decision:'continue',decisionReason:'routine'});}if(phase>=4)return JSON.stringify({action:'finish',summary:'四次取得进展后恢复成功'});if(write){write=false;return JSON.stringify({action:'write',path:'file'+phase,content:'修正',expectedHash:null});}throw Error('临时执行错误');}}});assert.equal(diagnostic,4);assert.match(recovery,/恢复成功/);
 let loops=0;await assert.rejects(()=>runFactoryModelCoding({request:'实现当前模块',signal:new AbortController().signal,onStep:()=>{},tools:{read:()=>{throw Error('指定文件持续不存在');}},aiService:{chat:async({messages})=>{if(messages[0].content.startsWith('你是执行问题诊断助手')){loops++;return JSON.stringify({analysis:'路径持续不可用',steps:['核对实际路径'],impact:'当前文件',decision:'continue',decisionReason:'routine'});}return JSON.stringify({action:'read',path:'missing'});}}}),error=>error.code==='FACTORY_ROUTINE_BLOCKED'&&!error.question&&error.recovery.failureKind==='stalled'&&/已保留文件和进度/.test(error.message)&&!error.message.includes('指定文件持续不存在'));assert.equal(loops,3);
 const {failureExcerpt,legacyRoutinePause}=require('../electron/services/factoryExecutionRecovery.cjs');
 const failedOutput='FAIL test/e2e.spec.ts\n● 教师端更新成绩\nExpected: 200\nReceived: 400\n'+'无关调用栈\n'.repeat(600)+'Tests: 4 failed, 29 passed';
 assert.match(failureExcerpt(failedOutput),/教师端更新成绩[\s\S]*Received: 400[\s\S]*4 failed/);
 assert(legacyRoutinePause({recovery:{failureKind:'stalled',reason:'连续两次自动调整均未取得有效进展，已保留进度。'}}));
 assert(!legacyRoutinePause({recovery:{failureKind:'stalled',userQuestion:'选哪个数据源？',reason:'连续两次自动调整均未取得有效进展'}}));
 let testRuns=0,reads=0,retained;
 await assert.rejects(()=>runFactoryModelCoding({request:'实现年级主任界面并排查 e2e',automaticRoutine:true,allowScripts:true,signal:new AbortController().signal,
  onStep:()=>{},onCheckpoint:value=>{retained=value;},tools:{
   run:()=>{testRuns++;return {status:'failed',exitCode:1,output:failedOutput};},
   read:file=>({file,content:'已有实现',hash:file}),
  },aiService:{chat:async({messages})=>{
   if(messages[0].content.startsWith('你是执行问题诊断助手'))return JSON.stringify({analysis:'本地检查失败',steps:['核对失败断言'],impact:'当前模块',decision:'continue',decisionReason:'routine'});
   return JSON.stringify(testRuns===0?{action:'run',script:'test:e2e'}:{action:'read',path:reads++%2?'source/frontend/Summary.vue':'source/test/e2e.spec.ts'});
  }}}),error=>error.code==='FACTORY_ROUTINE_BLOCKED'&&!error.question&&error.recovery.evidence.lastFailure.output.includes('Received: 400'));
 assert.equal(testRuns,1,'源码未变时保留旧检查结果');
 assert.equal(retained.recovery.diagnosticCode,'FACTORY_FOCUSED_VERIFICATION');
 const oversized=await runFactoryModelCoding({request:'读取现有实现',signal:new AbortController().signal,onStep:()=>{},
  tools:{read:()=>({file:'source/e2e.spec.ts',content:'x'.repeat(15000),hash:'fixture'})},
  aiService:{chat:async({messages})=>{
   if(messages.length===2)return JSON.stringify({action:'read',path:'source/e2e.spec.ts',limit:20000});
   const page=JSON.parse(messages.at(-1).content).toolResult;
   assert.equal(page.content.length,12000);assert.equal(page.nextOffset,12000);
   return JSON.stringify({action:'finish',summary:'已读取有效范围'});
  }}});
 assert.match(oversized,/有效范围/);
 let batchedCheckpoint,batchTurns=0;
 const files={'a.ts':{file:'a.ts',hash:'a1',content:'heading\nconst needle = 3;'},'b.ts':{file:'b.ts',hash:'b1',content:'second file'}};
 const read=file=>{if(!files[file])throw Object.assign(Error('缺少文件'),{code:'ENOENT'});return files[file];};
 const batchOptions={request:'实现当前批次',automaticRoutine:true,signal:new AbortController().signal,onStep:()=>{},tools:{read},onCheckpoint:value=>{batchedCheckpoint=value;}};
 await runFactoryModelCoding({...batchOptions,aiService:{chat:async({messages})=>{
  const turn=batchTurns++;
  const action={action:'read_many',files:[{path:'a.ts',contains:'needle'},{path:'b.ts'},{path:'absent.ts'}]};
  if(turn===0)return JSON.stringify(action);
  const result=JSON.parse(messages.at(-1).content).toolResult;
  if(turn===1){
   assert.equal(result.items[0].matches[0].line,2);
   assert.equal(result.items[1].content,'second file');
   assert(result.items[2].error);
   return JSON.stringify(action);
  }
  if(turn===2){
   assert.equal(result.items[0].alreadyRead,true);
   assert.deepEqual(result.items[0].lineNumbers,[2]);
   files['a.ts']={file:'a.ts',hash:'a2',content:'heading\nheading\nconst needle = 4;'};
   return JSON.stringify(action);
  }
  assert.equal(result.items[0].matches[0].line,3);
  return JSON.stringify({action:'finish',summary:'已检查'});
 }}});
 assert.equal(batchTurns,4);
 assert.equal(batchedCheckpoint.recentReads.length,2);
 files['b.ts']={file:'b.ts',hash:'b2',content:'内容已变化'};
 await runFactoryModelCoding({...batchOptions,checkpoint:batchedCheckpoint,aiService:{chat:async({messages})=>{
  const {previousReads}=JSON.parse(messages[1].content);
  assert.deepEqual(previousReads.map(item=>item.path),['a.ts']);
  assert.match(previousReads[0].excerpt,/第 3 行.*needle/);
  return JSON.stringify({action:'finish',summary:'已复用最新依据'});
 }}});
 let reviewCalls=0;await runFactoryModelCoding({request:'只读评审当前模块',review:true,signal:new AbortController().signal,onStep:()=>{},tools:{read:file=>({content:'实际代码',hash:file})},aiService:{chat:async()=>JSON.stringify(++reviewCalls<=100?{action:'read',path:'source'+reviewCalls}:{action:'finish',decision:'approve',issues:[],summary:'实际读取后评审完成'})}});assert.equal(reviewCalls,101);
 const controller=new AbortController();let requested=0;await assert.rejects(()=>runFactoryModelCoding({request:'实现模块',signal:controller.signal,onStep:step=>{if(step.action==='execution-continue'&&step.content)controller.abort();},tools:{write:action=>({hash:action.path})},aiService:{chat:async()=>JSON.stringify({action:'write',path:'x'+ ++requested,content:'代码',expectedHash:null})}}),/已停止/);assert.equal(requested,96);
 let edits=0,outputCalls=0;
 const compactEdit=await runFactoryModelCoding({request:'修复测试配置',signal:new AbortController().signal,onStep:()=>{},tools:{
  read:()=>({hash:'before',content:'enabled = false'}),
  write:action=>{assert.equal(action.content,'enabled = true');edits++;return {file:'config.ts',hash:'after',content:action.content};},
  run:script=>{assert.equal(script,'test');return {status:'passed',exitCode:0};},
 },allowScripts:true,aiService:{chat:async({messages})=>{
  switch(++outputCalls){
   case 1:throw Object.assign(Error('输出被截断'),{code:'FACTORY_OUTPUT_TRUNCATED'});
   case 2:assert.equal(messages.length,2,'截断策略保留工具回执配对');assert.match(JSON.parse(messages[1].content).outputRecovery,/replace/);return JSON.stringify({action:'replace',path:'config.ts',expectedHash:'before',find:'false',replacement:'true'});
   case 3:return JSON.stringify({action:'run',script:'npm test'});
   default:return JSON.stringify({action:'finish',summary:'定向修改并验证完成'});
  }
 }}});
 assert.equal(edits,1);assert.equal(compactEdit,'定向修改并验证完成');
 let chunks=0,attempts=0;const appendEvents=[];let report='已有核验结果\n';
 const outputError=()=>Object.assign(Error('模型输出达到 Token 上限被截断'),{code:'FACTORY_OUTPUT_TRUNCATED'});
 await assert.rejects(()=>runFactoryModelCoding({request:'核对本批并增量保存报告',signal:new AbortController().signal,onStep:step=>appendEvents.push(step),tools:{
  read:()=>({hash:'current',content:report}),
  write:action=>{assert.equal(action.expectedHash,'current');chunks++;report=action.content;return {file:'implementation.md',content:report,hash:'saved'};},
 },aiService:{chat:async({messages})=>{
  switch(++attempts){
   case 1:return JSON.stringify({action:'append',path:'implementation.md',expectedHash:'stale',content:'(不能写入)'});
   case 2:assert.match(messages.at(-1).content,/重新读取后追加/);return JSON.stringify({action:'append',path:'implementation.md',expectedHash:'current',content:'本轮报告片段\n'});
   default:throw outputError();
  }
 }}}),error=>error.code==='FACTORY_QUESTION'&&error.question.recovery.failureKind==='output_limit'&&!error.question.recovery.modelGenerated);
 assert.equal(attempts,5,'连续截断最多两次小步重试，不再调用诊断模型');assert.equal(chunks,1);
 assert.equal(report,'已有核验结果\n本轮报告片段\n');assert(appendEvents.some(step=>step.action==='write'&&step.success&&step.path==='implementation.md'));
 const delegation=[{answers:[{id:'delegate',value:'后续常规问题可自行判断并继续'}]}];
 let fileReads=0,focusedCalls=0;
 const file='source/service.ts',body='let value = false;\n'+'x'.repeat(9800);
 const focused=await runFactoryModelCoding({request:'实现本批功能',questionAnswers:delegation,signal:new AbortController().signal,onStep:()=>{},tools:{
  read:()=>({file,content:body,hash:'v1'}),write:action=>{assert(action.content.startsWith('let value = true;'));return {hash:'v2'};},
 },aiService:{chat:async({messages})=>{
  const input=JSON.parse(messages[1].content);
  if(input.recoveryPlan){assert.equal(input.recoveryPlan.focusFile,file);return JSON.stringify(++focusedCalls===1?{action:'replace',path:file,expectedHash:'v1',find:'false',replacement:'true'}:{action:'finish',summary:'已从读取循环恢复'});}
  const last=JSON.parse(messages.at(-1).content).toolResult;
  if(fileReads===2)assert.equal(last.nextOffset,2600,'自动合并同文件连续小分片');
  if(fileReads>=3)assert(last.alreadyRead,'已读取区间应返回轻量回执');
  const offset=fileReads++*200;
  return JSON.stringify({action:'read',path:file,offset,limit:200});
 }}});
 assert.equal(focused,'已从读取循环恢复');assert(fileReads<16,'提前从同文件小分片循环恢复');
 const oldOperations=Array.from({length:32},(_,index)=>({action:'read',path:file,offset:index*200,success:true,hash:'v1'}));
 const restored=await runFactoryModelCoding({request:'实现本批功能',questionAnswers:delegation,checkpoint:{operations:oldOperations,recovery:{reason:'执行没有取得进展：连续32次操作未保存有效产物。'}},signal:new AbortController().signal,onStep:()=>{},tools:{},aiService:{chat:async({messages})=>{
  const input=JSON.parse(messages[1].content);assert.equal(input.recoveryPlan.focusFile,file);assert.equal(input.previousCheckpoint.operations.length,32);
  return JSON.stringify({action:'finish',summary:'已使用旧检查点的定向续接计划'});
 }}});
 assert.match(restored,/定向续接/);
 let readsAfterRepair=0,readsBeforeRepair=0;
 const reset=await runFactoryModelCoding({request:'实现模块',signal:new AbortController().signal,onStep:()=>{},tools:{read:()=>({content:'原文件'}),write:()=>({hash:'changed'})},aiService:{chat:async({messages})=>{
  if(messages[0].content.startsWith('你是执行问题诊断助手'))return JSON.stringify({analysis:'此前重复读取',steps:['读取两个不同的文件再修订'],impact:'范围保留',decision:'continue',decisionReason:'routine'});
  if(!JSON.parse(messages[1].content).recoveryPlan)return JSON.stringify({action:'read',path:'initial-'+ ++readsBeforeRepair});
  readsAfterRepair++;
  return JSON.stringify(readsAfterRepair<3?{action:'read',path:'new-'+readsAfterRepair}:readsAfterRepair===3?{action:'write',path:'settings',content:'changed',expectedHash:null}:{action:'finish',summary:'已续接'});
 }}});assert.equal(reset,'已续接');assert.equal(readsBeforeRepair,32);
 console.log('执行续接通过：195次实际操作跨分段自动完成、无额外诊断调用、检查点与当前模块范围保留；有进展的多次修复可继续、无进展止损、只读评审可续接、取消立即生效。');
})().catch(error=>{console.error(error);process.exitCode=1;});
