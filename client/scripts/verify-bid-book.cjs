// 临时 SQLite + 实际任务调度，仅替换模型。覆盖整册核对、留稿和正文写入边界。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { setTimeout:delay } = require('node:timers/promises');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { generateBook,bookAnswer } = require('../electron/services/bidBookOutline.cjs');
const { contentChapters } = require('../src/shared/utils/planChapters.mjs');
const { seed,respond,options } = require('./verify-bid-book-desktop.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'整册目录-'));
const app = Object.assign(new EventEmitter(),{getPath:()=>dir});
const scope = {workflowKind:'technical-plan',projectId:'demo'};
const logs = [], writing = [];
let database,store,manager;
const load = ()=>store.loadTechnicalPlan();
const ai = {
  getImageModelAvailability:()=>({available:false}),
  async collectJsonResponse(req) {
    logs.push(req.progressLabel || req.logTitle);
    if (req.progressLabel==='响应文件目录') return respond(req);
    return req.normalizer?.({}) || {};
  },
  async chat(req) {
    writing.push(JSON.stringify(req.messages));
    return '编制现场交付计划，按约定开展现场部署，验收后移交项目组。';
  },
};
function open() {
  database = createSqliteDatabase(app);
  store = createTechnicalPlanStore({app,db:database.db});
  manager = createTaskService({app,aiService:ai,
    rejectionCheckStore:{loadRejectionCheck:()=>({})},duplicateCheckStore:{loadDuplicateCheck:()=>({})},
    technicalPlanStore:{forWorkflow:()=>store,loadTechnicalPlan:p=>p?.projectId==='default'?{}:load(),
      listProjects:kind=>({projects:kind===scope.workflowKind?[{id:scope.projectId}]:[]}),
      updateTechnicalPlan:patch=>store.updateTechnicalPlan(patch)},
  });
}
async function wait(check,field='outlineGenerationTask') {
  for (let i=0;i<500;i++) {
    const task = load()[field];
    if (check(task)) return task;
    if (task?.status==='error') throw Error(task.error || task.logs.at(-1));
    await delay(10);
  }
  throw Error('任务超时 '+JSON.stringify(load()[field]?.logs));
}
const decisions = q=>q.book.rows.filter(item=>!item.excluded).map(({id,mode,description})=>({id,mode,description}));
const apply = q=>({action:'apply',bookDecisions:decisions(q)});
async function start() {
  manager.startOutlineGeneration({...scope,mode:'response-file'});
  const task=await wait(task=>task?.stats?.outlineQuestion);
  const q=task.stats.outlineQuestion;
  return {q,answer:answer=>manager.answerOutlineQuestion({taskId:task.task_id,questionId:q.id,answer})};
}
const finish = (status='success',field)=>wait(t=>t?.status===status && !manager.peekActiveTasks().length,field);

async function verify() {
  open();
  seed(store);
  const before=load();
  database.db.exec('ALTER TABLE technical_plan_outline_nodes DROP COLUMN book_json; ALTER TABLE technical_plan_meta DROP COLUMN blind_policy_json; PRAGMA user_version=42');
  database.close();
  open();
  assert.deepEqual(load().outlineData,before.outlineData);
  assert.equal(database.db.pragma('user_version',{simple:true}),database.schemaVersion);
  const first=await start();
  assert.deepEqual(first.q.book.rows.map(item=>item.mode),['group','form','form','form','respond','manual','group','write','form','form','form']);
  assert.equal(first.q.book.rows.filter(item=>item.excluded).length,3);
  assert.match(first.q.book.rows[2].citation,/招标说明（样例）.md · 第 6 行/);
  assert(!JSON.stringify(first.q).includes('伪造业绩'));
  assert.throws(()=>first.answer({action:'apply',bookDecisions:[{id:'1.2.1',mode:'form'}]}),/上级/);
  assert.throws(()=>first.answer({action:'apply',bookDecisions:[{id:'3',mode:'manual'}]}),/不允许/);
  assert.throws(()=>first.answer({action:'apply',bookDecisions:[{id:'1',mode:'group'},{id:'1.1',mode:'write'}]}),/不允许/);
  first.answer({action:'stop'});
  await finish('stopped');
  assert.deepEqual(load().outlineData,before.outlineData);
  assert.deepEqual(load().globalFacts,before.globalFacts);

  const stale=await start();
  assert.throws(()=>first.answer(apply(first.q)),/结束|处理/);
  store.updateTechnicalPlan({projectOverview:'已变更项目概述'});
  stale.answer(apply(stale.q));
  await finish('error');
  assert.match(load().outlineGenerationTask.error,/已变化/);
  assert.deepEqual(load().outlineData,before.outlineData);
  const current=await start();
  const answer=apply(current.q);
  answer.bookDecisions[1].citation='错误引用';
  answer.bookDecisions[1].title='擅改原表名称';
  answer.bookDecisions.at(-1).description='核实交付要求';
  current.answer(answer);
  await finish();
  const outline=load().outlineData.outline;
  assert.equal(outline.length,2);
  assert.equal(outline[0].children[0].title,'投标函');
  assert.match(outline[0].children[0].book.citation,/招标说明/);
  assert.equal(outline[1].children[0].description,'核实交付要求');
  assert.equal(load().globalFacts.length,0);
  assert(!load().contentGenerationTask);
  const report=await require('../electron/services/bidQuality.cjs').buildQualityReport(load());
  assert(report.issues.some(issue=>issue.title==='原表填写待核对' && issue.source.includes('招标说明')));
  assert(report.issues.some(issue=>issue.title==='逐条应答待核对'));
  assert(!report.issues.some(issue=>issue.title==='仅保留标题待核对'));
  database.close();
  open();
  assert.deepEqual(load().outlineData.outline,outline);
  console.log('通过 42 版升级、来源、附表、报价独立卷、中标后提交、取消与过期答复、确认后重启');
  store.updateTechnicalPlan({globalFacts:[{id:'f',title:'地点',content:'上海'}],
    globalFactsTask:{type:'global-facts-generation',status:'success',task_id:'facts',progress:100,logs:[]}});
  assert.throws(()=>store.saveChapterContent({fillEmptyChapters:[{nodeId:'1.1',content:'误填'}]}),/批量回填/);
  store.saveChapterContent({nodeId:'1.1',content:'投标函手工原稿'});
  for (const extra of [{targetItemId:'1.1'},{expandOnly:true,targetItemIds:['1.2','2.1']}]) {
    assert.throws(()=>manager.startContentGeneration({...scope,generationOptions:options,...extra}),/手工/);
  }
  const {reviewBidDocument}=require('../electron/services/bidBlind.cjs');
  const {token}=reviewBidDocument(store,{action:'load'});
  const review=reviewBidDocument(store,{action:'confirm',token,terms:['仅限本机检查'],
    choices:[{id:'manual',target:'technical',anonymous:true,mono:true}]});
  assert.deepEqual(review.targets.map(item=>item.title),['现场部署']);
  manager.startContentGeneration({...scope,generationOptions:options,regenerate:true});
  await finish('success','contentGenerationTask');
  const rows=contentChapters(load().outlineData.outline);
  assert.deepEqual(rows.filter(item=>item.content).map(item=>item.title),['投标函','现场部署']);
  assert.equal(rows[1].content,'投标函手工原稿');
  assert(writing.length);
  assert(writing.some(text=>text.includes('执行已确认的匿名要求') && text.includes('黑白灰度图表')));
  assert(!writing.some(text=>text.includes('仅限本机检查')));
  assert.equal(load().contentGenerationTask.stats.content.generation_total,1);
  const edited=load().outlineData;
  const children=edited.outline[0].children;
  [children[0],children[3]]=[children[3],children[0]];
  children[0].id='1.1'; children[3].id='1.4';
  children[3].title='修改后的标题';
  children[3].book={mode:'write'};
  const saved=store.saveOutline(edited);
  assert.equal(saved.outlineData.outline[0].children[3].book.mode,'form');
  assert.equal(saved.outlineData.outline[0].children[3].book.originalTitle,'投标函');
  assert(!contentChapters(saved.outlineData.outline).some(c=>c.content));
  assert(!saved.contentGenerationTask);
  console.log('通过 全篇重新生成仅写技术正文、保留手填原稿、拦截定向重写和扩写、手动换序不解除保护');
  store.updateTechnicalPlan({contentGenerationOptions:{...options,bidGenerationScope:'business'}});
  const count=logs.length;
  const business=await start();
  assert.equal(logs.length,count);
  assert.match(business.q.book.rows.find(item=>item.title==='技术方案').excluded,/商务标/);
  business.answer(apply(business.q));
  await finish();
  assert.deepEqual(load().outlineData.outline.map(item=>item.title),['商务文件']);

  const basis = {id:'active',entries:['附件甲','附件乙'].map((file,i)=>({
    text:'只保留该附件对应表格',sources:[{fileId:'file'+i,line:i+3,heading:'投标文件格式 / 商务资料 / 人员表'}],
    citations:[file+'.docx v1 · 第 '+(i+3)+' 行'],
  }))};
  const state = {tenderFile:{writing:{id:'active'}},responseFileRequirements:'商务资料'};
  const confirmed = {loadTechnicalPlan:()=>state,readWritingBasis:()=>basis,readTenderMarkdownForGeneration(){throw Error('禁止回读旧原文');}};
  const run = async (plan,store,service)=>generateBook({scope:'business',plan,store,log(){},taskControl:{
    checkpoint:async()=>{},ask:async q=>bookAnswer(q,apply(q)),
  },aiService:service,original:''});
  const multi=await run(state,confirmed,ai);
  assert.deepEqual(multi.map(item=>item.children[0].book.citation),['附件甲.docx v1 · 第 3 行','附件乙.docx v1 · 第 4 行']);
  const fallback={responseFileRequirements:'提交投标函、授权委托书。'};
  const model={collectJsonResponse:async req=>req.normalizer({outline:[{title:'投标函',citation:'虚构来源',children:[{title:'错误说明'}]},{title:'授权委托书'}]})};
  const pending=await run(fallback,{loadTechnicalPlan:()=>fallback},model);
  assert(!pending[0].book.citation);
  assert.equal(pending[0].children.length,0);
  assert.equal(pending[0].book.basis,'响应文件要求');
  assert(contentChapters(pending).every(c=>c.book.mode==='form'));
  const {analyze}=require('../electron/services/tenderRequirements.cjs');
  const {confirmedBasis}=require('../electron/services/tenderWritingBasis.cjs');
  const files=['甲','乙'].map(id=>({id,fileName:id+'.md',category:'招标文件',version:1,
    markdown:'# 第一标段\n## 附件'+id+'\n### 人员表\n| 人员 | 姓名 |\n| --- | --- |\n| 技术人员 | 待填 |\n# 第二标段\n### 业绩表\n其他材料：请按表填写。'}));
  const real=confirmedBasis(analyze(files,[],'','n1'),{decisions:[],revision:1},'v1','');
  const verified={...fallback,tenderFile:{writing:{id:real.id}}};
  const attachments=await run(verified,{readWritingBasis:()=>real,loadTechnicalPlan:()=>verified},model);
  const attachmentsText=JSON.stringify(attachments);
  assert(!attachmentsText.includes('业绩表'));
  assert.deepEqual(attachments.slice(-2).map(item=>item.children[0].book.citation),['甲.md v1 · 第 6 行','乙.md v1 · 第 6 行']);
  const text='# 第一标段\n## 投标文件格式\n### 第一标段的表\n# 第二标段\n## 投标文件格式\n### 投标报价表\n### 技术方案\n报价文件无需单独成册。';
  const {detectBidSections,selectBidSectionMarkdown}=require('../electron/services/bidSectionSelection.cjs');
  const sections=detectBidSections(text);
  const regularPrice=await run(fallback,{loadTechnicalPlan:()=>fallback,
    readTenderMarkdownForGeneration:({keepLineNumbers})=>selectBidSectionMarkdown(text,sections.at(-1).id,sections,keepLineNumbers)},ai);
  assert.deepEqual(regularPrice.map(c=>c.title),['投标报价表']);
  assert.match(regularPrice[0].book.citation,/第 6 行/);
  const file=path.join(dir,'商务附件.md');
  fs.writeFileSync(file,'# 商务文件\n## 投标函\n## 项目人员表\n# 技术方案\n# 报价文件','utf8');
  const doc=require('../electron/services/documentOutlineTask.cjs');
  const imported=await doc.generateDocumentOutline({file,plan:load(),store,log(){},aiService:ai,knowledge:()=>'',tender:'',
    taskControl:{signal:new AbortController().signal,checkpoint:async()=>{},ask:async q=>{
      if (q.documentStage==='preview') return doc.documentAnswer(q,{action:'generate',selectedIds:['1','1.2','2','3'],items:[{id:'1.2',title:'人员安排'}]});
      assert.equal(q.book.scope,'business');
      return bookAnswer(q,apply(q));
    }}});
  assert.equal(imported.length,1);
  assert.equal(imported[0].children[0].book.mode,'form');
  assert.equal(imported[0].children[0].title,'人员安排');
  assert.equal(imported[0].children[0].book.originalTitle,'项目人员表');
  assert.match(imported[0].children[0].book.citation,/商务附件.md · 目录 1.2/);
  console.log('通过 两标段同名附件、原文行号、无需单独成册、手选文档改名与跳号、空表单质量提示');
  console.log('通过 商务标隔离、多附件同名表、无格式降级标记和模型虚构来源过滤');
}
verify().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  database?.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
});
