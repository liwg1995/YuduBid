// 真实 SQLite 和主进程任务。模式切换、正文改动与模型结果均在临时项目中完成。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { createQualityService } = require('../electron/services/bidQuality.cjs');
const { prepareReview } = require('../electron/services/consistencyReview.cjs');
const { reviewRows } = require('../electron/services/bidConsistencyTrace.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), '逐章复核-'));
const app = Object.assign(new EventEmitter(), { getPath:()=>dir });
const scope = { workflowKind:'technical-plan', projectId:'demo' };
const options = { imageQuantity:0, useSvgImages:false, useMermaidImages:false, useAiImages:false,
  useHtmlImages:false, useTechnicalDiagrams:false, enableConsistencyAudit:true, contentConcurrency:1 };
let database, store, manager, model='本地模型', result, onGroup, contextTokens;
const load = () => store.loadTechnicalPlan();
const audit = (action, extra) => manager.reviewChangedContent({ ...scope, action, ...extra });
const revision = (action, extra) => manager.contentRevision({ ...scope, action, ...extra });
const requests = [], writing = [], sizes = [];
let trimResult = '项目组复核材料。';
const inspect = () => createQualityService(()=>store).inspect(scope.projectId);
const ai = {
  contextLimits:()=>({modelKey:model,contextTokens,outputTokens:512}),
  getImageModelAvailability:()=>({available:false}),
  async chat(req) {
    writing.push(req.logTitle);
    return '项目总工期为60天。';
  },
  async collectJsonResponse(req) {
    if (!req.logTitle?.startsWith('一致性审计-')) {
      writing.push(req.logTitle);
      if (req.logTitle?.startsWith('正文精简-')) {
        return req.normalizer({operation:'replace',anchor:'复核过程说明',content:trimResult});
      }
      return req.normalizer?.({}) || {};
    }
    const chapters = req.messages.find(row=>row.content.startsWith('待审计正文分组')).content;
    sizes.push(req.messages.reduce((total, message) => total + message.content.length, 0));
    requests.push([...chapters.matchAll(/编号：([\d.]+)/g)].map(match=>match[1]));
    await onGroup?.(req);
    if (result instanceof Error) throw result;
    return req.normalizer(result || {conflicts:[]});
  },
};

function open() {
  database = createSqliteDatabase(app);
  store = createTechnicalPlanStore({app,db:database.db});
  manager = createTaskService({ app, aiService:ai,
    rejectionCheckStore:{loadRejectionCheck:()=>({})},
    duplicateCheckStore:{loadDuplicateCheck:()=>({})},
    technicalPlanStore:{
      listProjects:workflowKind=>({projects:workflowKind === scope.workflowKind ? [{id:scope.projectId}] : []}),
      forWorkflow:()=>store,
      loadTechnicalPlan:request=>request?.projectId === 'default' ? {} : load(),
      updateTechnicalPlan:patch=>store.updateTechnicalPlan(patch),
    },
  });
}
async function settled(field='contentGenerationTask', status='success') {
  for (let i=0; i<500 && manager.peekActiveTasks().length; i++) await delay(10);
  assert(!manager.peekActiveTasks().length, '任务未退出');
  const task = load()[field];
  assert.equal(task.status,status,task.error || task.logs.at(-1));
  return task;
}
async function generate(extra) {
  manager.startContentGeneration({...scope,generationOptions:options,...extra});
  return settled();
}
async function review(expected, status='success') {
  const preview=audit('preview');
  assert.equal(preview.count,expected);
  const original=load().outlineData;
  const task=load().contentGenerationTask;
  const calls=writing.length;
  audit('start',{stamp:preview.stamp});
  await settled('consistencyTask',status);
  assert.deepEqual(load().outlineData,original);
  assert.deepEqual(load().contentGenerationTask,task);
  assert.equal(writing.length,calls);
}
const save=(nodeId,content)=>store.saveChapterContent({nodeId,content});
const record=id=>load().consistencyTask.stats.consistency.rows.find(row=>row.id===id);

async function verify() {
  open();
  store.importTenderMarkdown({fileName:'九章测试.md',markdown:'# 服务项目\n按计划组织实施。'});
  const outline = Array.from({length:9},(_,i)=>({id:String(i+1), title:'实施安排'+(i+1),
    content:[1,8].includes(i) ? '项目总工期为30天。' : '交付第'+(i+1)+'类材料。'}));
  store.updateTechnicalPlan({outlineData:{outline},contentGenerationOptions:options,
    globalFacts:[{id:'f',title:'地点',content:'上海'},{id:'t',title:'周期',content:'合同约定7天'}],
    globalFactsTask:{type:'global-facts-generation',status:'success',task_id:'facts',progress:100,logs:[]}});
  await generate();
  assert.deepEqual(requests,[outline.map(ch=>ch.id)]);
  assert.equal(record('2').claims[0].unit,'天');
  assert.equal(record('2').claims[0].quote,'项目总工期为30天');
  assert.equal(record('2').status,'passed');
  database.close();
  open();
  const same=await generate();
  assert.equal(same.stats.content.audit_reused,9);
  assert.equal(same.stats.content.audit_extracted,0);
  const legacy = structuredClone(load());
  delete legacy.consistencyTask.stats.consistency.claimVersion;
  legacy.consistencyTask.stats.consistency.rows.find(row=>row.id==='2').claims = [];
  const refreshed = reviewRows(legacy);
  assert.equal(refreshed.extracted,9);
  assert.equal(refreshed.claims.get('2')[0].unit,'天');
  assert.equal(refreshed.trace.rows.find(row=>row.id==='2').status,'passed');
  assert.equal(requests.length,1);
  const unchanged=load().outlineData.outline;
  save('2','项目总工期为45天。');
  const stale=await inspect();
  assert(stale.issues.some(issue=>issue.title.includes('审计记录已过期') && issue.places[0].id==='2'));
  const difference=stale.issues.find(issue=>issue.title.includes('工期存在不同表述'));
  assert.deepEqual(difference.places.map(p=>[p.id,p.quote]),[['2','项目总工期为45天'],['9','项目总工期为30天']]);
  assert.equal(requests.length,1,'读取报告不能触发模型');
  const changed=await generate();
  assert.deepEqual(requests[1],['2']);
  assert.equal(changed.stats.content.audit_extracted,1);
  assert.equal(changed.stats.content.audit_cross_chapter,1);
  assert.equal(writing.length,0);
  assert.deepEqual(load().outlineData.outline.filter(ch=>ch.id!=='2'),unchanged.filter(ch=>ch.id!=='2'));
  console.log('九章重开续跑零请求，修改第 2 章只重查该章，本地报告定位第 2、9 章原句');
  const current=load();
  for (const extra of [{selectedBidSectionId:'第二标段'}, {tenderFile:{...current.tenderFile,writing:{id:'v2'}}},
    {globalFacts:[{id:'f',title:'地点',content:'南京'}]}, {techRequirements:'新增条款'},
    {contentGenerationOptions:{...options,bidGenerationScope:'complete'}},
    {bidAnalysisTasks:{deliveryAndServiceRequirements:{status:'success',content:'新交付要求'}}}]) {
    assert.equal(prepareReview({...current,...extra},ai).count,9);
  }
  const changedTitle=structuredClone(current);
  changedTitle.outlineData.outline[1].title='新部署方案';
  assert.equal(prepareReview(changedTitle,ai).count,1);
  model='另一文本模型';
  assert.equal(audit('preview').count,9);
  model='本地模型';
  const withImage=structuredClone(current);
  withImage.outlineData.outline[1].content+='\n\n![图](yibiao-asset://images/a.png)';
  assert.equal(prepareReview(withImage,ai).count,0);
  withImage.outlineData.outline[1].content+='\n\n```mermaid\ngraph TD\n A-->B\n```\n\n*图：节点关系*';
  assert.equal(prepareReview(withImage,ai).count,0,'配图不改变正文审计记录');
  withImage.outlineData.outline[1].content+='\n\n```text\n核对正文中的代码示例\n```';
  assert.equal(prepareReview(withImage,ai).count,1,'普通代码示例仍属于正文');
  const textBefore=load().outlineData;
  await generate({targetItemId:'2',regenerate:true,requirement:'明确实施周期'});
  assert.deepEqual(requests.at(-1),['2']);
  assert.match(load().outlineData.outline[1].content,/60天/);
  assert.deepEqual(load().outlineData.outline[8],textBefore.outline[8]);
  assert.equal(audit('preview').count,0);
  const {source}=await revision('inspect');
  await revision('start',{source,nodeIds:['3','4'],mode:'replace',find:'类材料',replace:'类资料'});
  await settled('revisionTask');
  const {draft}=await revision('inspect');
  assert.equal(draft.edits.length,2);
  await revision('apply',{id:draft.id,indices:[0,1]});
  await review(2);
  assert.deepEqual(requests.at(-1),['3','4']);
  assert.equal(audit('preview').count,0);
  console.log('标段、写作版本、全局事实、模型与章节路径隔离，单章重写和全文调整后仅审改动的正文');

  save('5','实施周期为5天。');
  const preview=audit('preview');
  assert.throws(()=>audit('start',{stamp:preview.stamp,projectId:'other'}),/变化/);
  save('5','实施周期为6天。');
  assert.throws(()=>audit('start',{stamp:preview.stamp}),/变化/);
  result = {};
  await review(1,'error');
  assert.equal(record('5').status,'failed');
  assert((await inspect()).issues.some(issue=>issue.title.includes('部分审计失败')));
  result = { conflicts:[{section_id:'5', fact_title:'周期', reason:'模拟错误引文', evidence:'实施周期为8天'}] };
  await review(1);
  assert.equal(record('5').status,'unverified');
  const unverified=await inspect();
  assert(unverified.issues.some(issue=>issue.title.includes('证据未核验')));
  assert(!JSON.stringify(unverified).includes('模拟错误引文'));
  result.conflicts[0].evidence='实施周期为6天';
  result.conflicts[0].fact_title='不存在的依据';
  await review(1);
  assert.equal(record('5').status,'unverified');
  result.conflicts[0].fact_title='周期';
  save('5','实施周期为6天。\n\n另一个阶段实施周期为6天。');
  await review(1);
  assert.equal(record('5').status,'unverified','不能按重复引文自动改稿');
  save('5','| 内容 | 数值 |\n| --- | --- |\n| 周期 | 10³ |');
  result.conflicts[0].evidence='103';
  await review(1);
  assert.equal(record('5').status,'unverified','不能把上标合并为普通整数');
  result.conflicts[0].evidence='10³';
  await review(1);
  assert.equal((await inspect()).issues.find(issue=>issue.detail==='模拟错误引文').places[0].position,'第 3 行第 2 列');
  save('5','实施周期为6天。');
  result.conflicts[0].evidence='实施周期为6天';
  await review(1);
  assert.equal(record('5').status,'conflict');
  assert((await inspect()).issues.some(issue=>issue.detail==='模拟错误引文' && issue.places[0].quote==='实施周期为6天'));
  save('5','已调整实施周期。');
  assert(!JSON.stringify(await inspect()).includes('模拟错误引文'));
  result=undefined;
  let release;
  onGroup=()=>new Promise(resolve=>{release=resolve;});
  const task=audit('start',{stamp:audit('preview').stamp});
  assert.throws(()=>manager.startContentGeneration(scope),/复核/);
  assert.throws(()=>audit('start',{stamp:preview.stamp}),/正在进行/);
  audit('stop',{taskId:task.task_id});
  release();
  await settled('consistencyTask','stopped');
  audit('start',{stamp:audit('preview').stamp});
  save('5','核对时又改了工期。');
  release();
  const lateTask=await settled('consistencyTask','error');
  assert.match(lateTask.error,/变化/);
  assert.notEqual(record('5').status,'passed');
  onGroup=undefined;
  await review(1);
  assert.equal(audit('preview').count,0);
  console.log('过期确认、响应缺字段、引文失配、人工核对、只读停止和重试通过');

  const state=load();
  const late=structuredClone(state);
  late.outlineData.outline[8].content='审核后人工编辑。';
  const rows=reviewRows(late).trace.rows;
  assert.equal(rows.filter(row=>row.status==='stale').length,1);
  const facts = '工期90日历天，温度-20.5℃，通过率95%，到场率95%。';
  const trimDraft = facts + '复核过程说明。'.repeat(120);
  save('1',trimDraft);
  for (trimResult of [facts.replace('90','190'),facts.replace('-20','+20'),facts.replace('日历天','工作日'),
    facts.replace('95%','95'),facts.replace('，到场率95%','')]) {
    const blocked = await generate({generationOptions:{...options,wordCountRepair:true,maximumWords:400}});
    assert(blocked.logs.some(line=>line.includes('数值或单位不符')));
    assert.equal(load().outlineData.outline[0].content,trimDraft);
  }
  trimResult = facts + '项目组复核材料。';
  save('1',trimDraft + '补充核对材料。');
  const beforeTrim = requests.length;
  const shortened = await generate({generationOptions:{...options,wordCountRepair:true,maximumWords:400}});
  assert.equal(load().outlineData.outline[0].content,trimResult);
  assert(shortened.logs.some(line=>line.includes('审计后正文发生变化')),shortened.logs.slice(-8).join(' '));
  assert.equal(record('1').status,'stale');
  assert.equal(audit('preview').count,1);
  assert.deepEqual(requests.slice(beforeTrim),[['1']],'字数修复不额外触发审计');
  console.log('审计后精简正文，报告只将该节标为过期，未额外请求模型');
  const start = requests.length;
  save('1','交付实施说明。'.repeat(31000));
  save('2','培训材料说明。'.repeat(31000));
  assert.equal(audit('preview').groups,2);
  onGroup=()=>manager.pauseContentGeneration(scope);
  manager.startContentGeneration({...scope,generationOptions:options});
  await settled('contentGenerationTask','paused');
  assert.equal(record('1').status,'passed');
  assert.notEqual(record('2').status,'passed');
  onGroup=undefined;
  await generate({resume:true});
  assert.deepEqual(requests.slice(start),[['1'],['2']]);
  assert.equal(audit('preview').count,0);
  console.log('两组复核暂停后续跑仅处理余组，已通过章节没有重复送审');
  save('1','编制测试资料。'.repeat(245));
  save('2','提交服务记录。'.repeat(245));
  save('3','校核维护资料。'.repeat(800));
  contextTokens=2048;
  const small=audit('preview');
  assert.deepEqual([small.groups,small.count,small.reused,small.oversized],[2,2,6,1]);
  contextTokens=8192;
  assert.throws(()=>audit('start',{stamp:small.stamp}),/变化/);
  contextTokens=2048;
  await review(2,'error');
  assert.deepEqual(requests.slice(-2),[['1'],['2']]);
  assert(sizes.slice(-2).every(size=>Math.ceil(size/2)+512<=contextTokens));
  assert.equal(record('3').status,'oversized');
  assert((await inspect()).issues.some(issue=>issue.title.includes('上下文上限') && issue.places[0].id==='3'));
  assert.equal(audit('preview').count,0);
  contextTokens=8192;
  await review(1);
  assert.deepEqual(requests.at(-1),['3']);
  console.log('按模型上下文分组，超限单节保留完整正文，扩大上限后仅送审该节');
  const interrupted=load().consistencyTask;
  interrupted.status='running';
  interrupted.stats.consistency.rows.find(row=>row.id==='7').status='pending';
  store.updateTechnicalPlan({consistencyTask:interrupted});
  database.close();
  open();
  assert.deepEqual(manager.getActiveTasks(),[]);
  assert.equal(load().consistencyTask.status,'error');
  assert.match(load().consistencyTask.error,/中断/);
  await review(1);
  assert.deepEqual(requests.at(-1),['7']);
  console.log('应用重启后恢复中断任务且保留八节通过记录');
  store.saveOutline(state.outlineData);
  assert(!load().consistencyTask,'编辑目录应清空审计记录');
}

verify().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  database?.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
});
