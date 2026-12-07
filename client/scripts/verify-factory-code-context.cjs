const assert=require('node:assert/strict');
const {runFactoryModelCoding}=require('../electron/services/factoryModelCoding.cjs');
(async()=>{let count=0,compacted=false;const files=new Map(),steps=[];const result=await runFactoryModelCoding({request:'生成四个源文件，核对后完成',signal:new AbortController().signal,onStep:step=>{steps.push(step);compacted ||= step.action==='context-compact';},aiService:{contextLimits:()=>({contextTokens:16000,outputTokens:2000}),chat:async({messages})=>{compacted ||= messages.some(item=>item.content.includes('较早的长内容已收起'));count++;return JSON.stringify(count<=4?{action:'write',path:'file'+count+'.js',content:'//'+String(count).repeat(34000),expectedHash:null}:count<=7?{action:'read',path:'file'+(count-4)+'.js'}:{action:'finish',summary:'已完成'});}},tools:{write:value=>{files.set(value.path,value.content);return {hash:'hash-'+value.path};},read:path=>({content:files.get(path),hash:'hash-'+path})}});assert.equal(result,'已完成');assert.equal(files.size,4);assert.equal(files.get('file1.js').length,34002);assert(compacted);assert(steps.some(item=>item.action==='context-compact'));console.log('通过：长代码历史整理后继续执行，原始文件内容保留，近期读取结果可用。');})().catch(error=>{console.error(error);process.exitCode=1;});

async function verifyCachePrefix() {
  let calls = 0;
  let prefix;
  const plan = { items: [{ id: 'requirement', status: 'pending' }] };
  const updated = { items: [{ id: 'requirement', status: 'in_progress' }] };
  const checkpoints = [];
  await runFactoryModelCoding({
    request: '整理阶段任务清单', taskPlan: plan, signal: new AbortController().signal,
    onStep: () => {}, onCheckpoint: value => checkpoints.push(value), tools: { taskUpdate: () => updated },
    aiService: { chat: async ({ messages }) => {
      calls++;
      const next = JSON.stringify(messages.slice(0, 2));
      if (calls === 1) {
        prefix = next;
        return JSON.stringify({ action: 'task_update', id: 'requirement', status: 'in_progress' });
      }
      assert.equal(next, prefix, '事项更新后，系统及初始任务前缀应逐字一致');
      assert.deepEqual(JSON.parse(messages.at(-1).content).toolResult, updated);
      return JSON.stringify({ action: 'finish', summary: '清单已更新' });
    } },
  });
  assert.equal(calls, 2);
  assert.deepEqual(checkpoints.at(-1).taskPlan, updated, '检查点应保存最新清单');
  let requested = false;
  await assert.rejects(runFactoryModelCoding({
    request: '过长'.repeat(3000), signal: new AbortController().signal, onStep: () => {},
    tools: {}, aiService: {
      contextLimits: () => ({ contextTokens: 4000, outputTokens: 1000 }),
      chat: async () => { requested = true; throw Error('超预算时不应请求服务商'); },
    },
  }), { code: 'FACTORY_CONTEXT_BUDGET' });
  assert.equal(requested, false);
  console.log('前缀缓存条件与预算通过：更新任务清单不改写前缀，最新清单落检查点，超预算不发出请求。');
}
verifyCachePrefix().catch(error => { console.error(error); process.exitCode = 1; });
