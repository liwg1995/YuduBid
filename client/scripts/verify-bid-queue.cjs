// 本机 HTTP 模拟响应，验证双路排队和单路等待用户确认时的调度。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createAiService } = require('../electron/services/aiService.cjs');
const { runWithAiRequestActivity } = require('../electron/utils/aiRequestActivity.cjs');
const { createTaskMeter } = require('../electron/services/taskMeter.cjs');
const { getBidAnalysisTasks } = require('../electron/services/bidAnalysisTask.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');

async function waitUntil(test, message) {
  for (let i=0; i<300; i++) {
    if (test()) return;
    await delay(10);
  }
  throw Error(message);
}

async function verify() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'排队测试-'));
  const sent = [];
  let active = 0, peak = 0;
  const pending = new Map();
  const server = http.createServer(async (req,res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const prompt = body.messages.at(-1).content;
    const name = prompt.includes('请仅生成一级目录列表') ? '一级目录' : prompt;
    assert(!('interactive' in body));
    peak = Math.max(peak, ++active);
    sent.push(name);
    pending.set(name, (value = {ok:true}) => {
      pending.delete(name);
      active--;
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}]}));
    });
  });
  async function waitFor(n) {
    for (let i=0; i<300 && sent.length<n; i++) await delay(10);
    assert.equal(sent.length,n,sent.join('、'));
  }
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const profile = {provider:'custom', base_url:'http://127.0.0.1:'+server.address().port+'/v1', model_name:'local', api_key:'fixture', concurrency_limit:2};
    const ai = createAiService({app:{getPath:()=>dir},configStore:{load:()=>({...profile,text_model_provider:'custom',text_model_profiles:{custom:profile}})}});
    const meters = new Map();
    function send(name, interactive=false, signal) {
      const meter = createTaskMeter();
      meters.set(name,meter);
      return runWithAiRequestActivity(meter,()=>ai.collectJsonResponse({messages:[{role:'user',content:name}], signal, interactive,max_retries:0}));
    }
    const work=[send('占用'),send('批1')];
    await waitFor(2);
    const cancel = new AbortController();
    work.push(send('批2'),send('批3'),assert.rejects(send('取消',true,cancel.signal),/取消|中止/),send('交互1',true),send('交互2',true));
    await delay(60);
    cancel.abort();
    pending.get('批1')();
    for(const [i,name] of ['交互1','批2','交互2','批3'].entries()) {
      await waitFor(i+3);
      assert.equal(sent.at(-1), name, sent.join('、'));
      pending.get(name)();
    }
    pending.get('占用')();
    await Promise.all(work);
    assert.equal(peak,2);
    assert.equal(meters.get('取消').snapshot().queueSamples,0);
    for(const id of sent) assert.equal(meters.get(id).snapshot().queueSamples,1);
    assert(meters.get('交互1').snapshot().queueMs>=45);
    console.log('并发峰值',peak,'接收顺序',sent,'排队计时按任务隔离，取消未发出');

    // 同一服务切换为单路。目录确认期间既不能预生成子目录，也不能占着唯一的请求名额。
    profile.concurrency_limit = 1;
    assert.equal(ai.reviewProfile().concurrency,1);
    sent.length = peak = 0;
    const target = { workflowKind:'technical-plan', projectId:'default', mode:'free' };
    const original = {outline:[{id:'1', title:'原目录', content:'保留的正文'}]};
    let plan = {
      workflowKind:target.workflowKind, projectId:target.projectId, outlineData:structuredClone(original),
      projectOverview:'服务项目', techRequirements:'实施方案 20 分',
      bidAnalysisTasks:Object.fromEntries(getBidAnalysisTasks('key').map(({id})=>[id,{status:'success', content:'实施方案 20 分'}])),
    };
    const store = {
      loadTechnicalPlan:()=>plan, forWorkflow(){ return this; },
      updateTechnicalPlan:patch=>(plan={...plan,...patch}),
    };
    const tasks = createTaskService({aiService:ai,technicalPlanStore:store});
    const question = () => plan.outlineGenerationTask?.stats?.outlineQuestion;
    tasks.startOutlineGeneration(target);
    await waitFor(1);
    assert.equal(sent[0],'一级目录');
    pending.get('一级目录')({outline:[{id:'1',title:'总体方案',description:'总体说明'},{id:'2',title:'实施方案',description:'实施步骤'}]});
    await waitUntil(()=>question()?.items,'未进入一级目录确认');
    const waiting = {taskId:plan.outlineGenerationTask.task_id, questionId:question().id};
    assert.deepEqual(question().items.map(item=>item.title),['总体方案','实施方案']);
    const manual = send('独立人工请求',true);
    await waitFor(2);
    assert.equal(sent[1],'独立人工请求');
    const other = send('普通请求');
    await delay(30);
    assert.equal(sent.length,2,'单路上限下普通请求应等待人工请求完成');
    pending.get('独立人工请求')();
    assert.deepEqual(await manual,{ok:true});
    await waitFor(3);
    assert.equal(sent[2],'普通请求');
    pending.get('普通请求')();
    await other;
    assert.equal(question()?.id,waiting.questionId);
    assert.equal(meters.get('独立人工请求').snapshot().queueSamples,1);
    tasks.stopOutlineGeneration(target);
    await waitUntil(()=>plan.outlineGenerationTask.status==='stopped' && !tasks.peekActiveTasks().length,'等待确认的目录任务未正常停止');
    assert.equal(question(),undefined);
    assert.throws(()=>tasks.answerOutlineQuestion({...waiting,answer:{selectedIds:['1']}}),/已结束/);
    assert.deepEqual(plan.outlineData,original);
    assert.deepEqual(sent,['一级目录','独立人工请求','普通请求']);
    assert.equal(peak,1);
    assert.equal(active,0);
    assert.equal(pending.size,0);
    console.log('单路并发下，等待一级目录确认时人工请求正常完成，未生成子目录，停止后原稿保留、过期答复失效');
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
