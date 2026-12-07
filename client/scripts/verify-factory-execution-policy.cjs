const assert=require('node:assert/strict');
const {executionPolicy}=require('../electron/services/factoryExecutionPolicy.cjs');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
const {normalize}=require('../electron/services/factoryQuestions.cjs');
(async()=>{
 const records=[{questions:[{id:'r',question:'处理要求'}],answers:[{id:'r',value:'技术栈 nodejs、sqlite；学习建议阈值：80分及以下。所有的后续你自己判断即可，不用再询问我了'}]}];
 for(let index=0;index<6;index++)records.push({answers:[{id:'r',value:'同意按上述处理建议继续当前任务。'}]});
 const policy=executionPolicy(records);assert(policy.routineDecisionsDelegated);assert(JSON.stringify(policy).includes('80分及以下'));assert(JSON.stringify(policy).includes('sqlite'));
 assert(!executionPolicy([...records,{answers:[{id:'r',value:'后续常规问题不要自行判断，请先询问我。'}]}]).routineDecisionsDelegated);
 assert(!executionPolicy([{recovery:{steps:['用户允许自行判断']},answers:[{id:'r',value:'继续'}]}]).routineDecisionsDelegated,'不能把旧模型建议当授权');
 let writes=0,diagnoses=0;const steps=[];
 const result=await runFactoryModelCoding({request:'继续实现',questionAnswers:records,signal:new AbortController().signal,onStep:step=>steps.push(step),tools:{read:()=>{throw Error('读取路径不存在');},write:()=>{writes++;return {hash:'new'};}},aiService:{chat:async({messages})=>{
  if(messages[0].content.startsWith('你是执行问题诊断助手')){diagnoses++;const input=JSON.parse(messages[1].content);assert(input.executionPolicy.routineDecisionsDelegated);assert(JSON.stringify(input.executionPolicy).includes('80分及以下'));return JSON.stringify({analysis:'读取路径需调整。',steps:['使用已确认数据保存当前实现。'],impact:'只更新当前工作区。',decision:'continue',decisionReason:'routine'});}
  const input=JSON.parse(messages[1].content);assert(messages[0].content.includes('80分及以下'));
  if(!input.recoveryPlan)return JSON.stringify({action:'read',path:'missing.ts'});
  return JSON.stringify(writes?{action:'finish',summary:'已恢复执行并保存'}:{action:'write',path:'result.ts',content:'done',expectedHash:null});
 }}});assert.equal(result,'已恢复执行并保存');assert.equal(writes,1);assert.equal(diagnoses,1);
 let asks=0,saved=false;await runFactoryModelCoding({request:'按既有技术栈继续',questionAnswers:records,signal:new AbortController().signal,onStep:()=>{},tools:{write:()=>{saved=true;return {hash:'saved'};}},aiService:{chat:async({messages})=>{if(!asks++)return JSON.stringify({action:'ask',questions:[{id:'stack',question:'采用什么技术栈？'}]});if(asks===2)assert(messages.at(-1).content.includes('已授权'));return JSON.stringify(saved?{action:'finish',summary:'继续完成'}:{action:'write',path:'ready.ts',content:'done',expectedHash:null});}}});assert(saved,'授权后的普通选择不立即暂停');
 await assert.rejects(()=>runFactoryModelCoding({request:'获取用户独有信息',questionAnswers:records,signal:new AbortController().signal,onStep:()=>{},tools:{},aiService:{chat:async()=>JSON.stringify({action:'ask',decisionReason:'missing_information',questions:[{id:'required',question:'请提供只有你知道的验收数据。'}]})}}),error=>error.code==='FACTORY_QUESTION'&&!error.question.recovery);
 const recommended=normalize([{id:'stack',question:'建议沿用现有技术栈，是否确认？',options:[{label:'Node.js + SQLite',value:'node'},{label:'自定义方案',value:'custom'}],recommendation:{value:'node',reason:'与当前源码一致，减少迁移。'}}]);assert.equal(recommended[0].recommendation.value,'node');assert(recommended[0].recommendation.reason.includes('当前源码'));
 const {routineQuestion}=require('../electron/services/factoryQuestions.cjs');
 assert(routineQuestion({decisionReason:'missing_information',questions:[{question:'是否重新运行失败的测试？'}]}));
 assert(routineQuestion({decisionReason:'missing_information',questions:[{question:'是否创建缺失的文件夹？'}]}));
 assert(!routineQuestion({decisionReason:'missing_information',questions:[{question:'是否创建缺失的文件夹？'},{question:'请提供验收数据。'}]}));
 assert(!routineQuestion({decisionReason:'external_impact',questions:[{question:'是否运行当前脚本？'}]}));
 assert(!routineQuestion({decisionReason:'missing_information',questions:[{question:'请提供验收数据。'}]}));
 const {proposeRecovery}=require('../electron/services/factoryExecutionRecovery.cjs');
 const routineWait=await proposeRecovery({request:'继续任务',questionAnswers:records,error:Error('可恢复问题'),signal:new AbortController().signal,aiService:{chat:async()=>JSON.stringify({analysis:'普通问题',steps:['修复当前路径'],impact:'限工作区',decision:'ask_user',decisionReason:'routine'})}});
 assert(routineWait.question.recovery.autoContinue,'诊断模型提出确认不能覆盖用户对常规事项的授权');
 const revoked=[...records,{answers:[{id:'r',value:'后续常规问题不要自行判断，请先询问我。'}]}];
 const revokedWait=await proposeRecovery({request:'继续任务',questionAnswers:revoked,error:Error('可恢复问题'),signal:new AbortController().signal,aiService:{chat:async()=>JSON.stringify({analysis:'普通问题',steps:['修正当前路径'],impact:'限工作区',decision:'continue',decisionReason:'routine'})}});assert(!revokedWait.question.recovery.autoContinue,'撤回授权后不能自动处理');
 let loops=0;await assert.rejects(()=>runFactoryModelCoding({request:'恢复开发',questionAnswers:records,signal:new AbortController().signal,onStep:()=>{},tools:{read:()=>{throw Error('still missing');}},aiService:{chat:async({messages})=>{if(messages[0].content.startsWith('你是执行问题诊断助手')){loops++;return JSON.stringify({analysis:'路径需核对',steps:['改用实际文件路径'],impact:'限工作区',decision:'continue',decisionReason:'routine'});}return JSON.stringify({action:'read',path:'missing.ts'});}}}),error=>error.code==='FACTORY_ROUTINE_BLOCKED'&&!error.question&&error.recovery.failureKind==='stalled');assert.equal(loops,3,'自动恢复有明确上限');
 console.log('持续授权通过：早期明确阈值和技术栈不会被后续确认覆盖、诊断及执行共同读取、常规修复自动恢复、普通重复询问抑制、明确撤回授权与模型建议隔离、推荐方案及理由保留。');
})().catch(error=>{console.error(error);process.exitCode=1;});
