const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
// 13 起使用跨运行时的 Node-API 预编译模块。旧开发目录仍需匹配 Electron ABI。
if (!process.versions.electron && Number(require('better-sqlite3/package.json').version.split('.')[0]) < 13) {
  const result = require('node:child_process').spawnSync(require('electron'), [__filename],
    {env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit'});
  process.exit(result.status ?? 1);
}
const {Document,HeadingLevel,Paragraph,Packer} = require('docx');
const {createSqliteDatabase} = require('../electron/services/sqliteDatabase.cjs');
const {createTechnicalPlanStore} = require('../electron/services/technicalPlanStore.cjs');
const {getBidAnalysisTasks} = require('../electron/services/bidAnalysisTask.cjs');
const documents = require('../electron/services/outlineDocument.cjs');
const {createTaskService} = require('../electron/services/taskService.cjs');

async function test(root,app,db) {
  const file = path.join(root,'已有方案.docx');
  const buffer = await Packer.toBuffer(new Document({sections:[{children:[
    new Paragraph('不能传给模型的旧正文'),
    new Paragraph({text:'第一章 系统设计',heading:HeadingLevel.HEADING_1}),
    new Paragraph({text:'1.1 运行环境',heading:HeadingLevel.HEADING_2}),
    new Paragraph({text:'1.2 实施计划',heading:HeadingLevel.HEADING_2}),
    new Paragraph({text:'1.2.1 进度',heading:HeadingLevel.HEADING_3}),
    new Paragraph({text:'1.2.1.1 验证',heading:HeadingLevel.HEADING_4}),
    new Paragraph({text:'第二章 质量保障',heading:HeadingLevel.HEADING_1}),
  ]}]}));
  fs.writeFileSync(file,buffer);
  const md=path.join(root,'标题.md');
  fs.writeFileSync(md,'# 方案\n## 交付\n```\n# 不识别\n```\n#### 测试\n## 验收','utf8');
  assert.deepEqual((await documents.recognizeOutline(md)).map(row=>row.id),['1','1.1','1.1.1','1.2']);
  const txt=path.join(root,'目录.txt');
  fs.writeFileSync(txt,'目录\n1 总体方案......2\n1.1 分项......3\n1 总体方案\n1.1 分项\n内容。','utf8');
  assert.deepEqual(await documents.recognizeOutline(txt),[{id:'1',title:'总体方案'},{id:'1.1',title:'分项'}]);
  fs.writeFileSync(txt,'普通正文，没有标题。','utf8');
  await assert.rejects(documents.recognizeOutline(txt),/未识别到目录/);
  const pdf=path.join(root,'编号.pdf');
  const doc=new (require('@napi-rs/canvas').PDFDocument)();
  const page=doc.beginPage(500,500);
  page.font='20px Arial';
  page.fillText('1 System',20,50);
  page.fillText('1.1 Architecture',20,100);
  doc.endPage();
  fs.writeFileSync(pdf,doc.close());
  assert.deepEqual((await documents.recognizeOutline(pdf)).map(row=>row.title),['System','Architecture']);

  const { documentIndicators, batchIndicators, chapterWithIndicators } = require('../electron/services/documentIndicators.cjs');
  const unscored = {techRequirements:'未提及技术评分项',bidAnalysisTasks:{deliveryAndServiceRequirements:{
    content:JSON.stringify({warranty_period:'原文未提及',implementation_period:'合同签订后 30 日内交付'})}}};
  const table = '<table><tr><th>指标名称</th><th>最低要求</th></tr><tr><td>可用性</td><td>≥99.9%</td></tr></table>';
  const bank = documentIndicators(unscored,'# 性能指标\n'+table);
  assert.equal(bank.scores.length,0);
  assert.deepEqual(bank.clauses.map(row=>row.title),['可用性','交付期限']);
  assert.match(bank.clauses[0].standard,/最低要求.*≥99.9%/);
  assert.match(bank.clauses[1].standard,/30 日/);
  const business = documentIndicators({...unscored,contentGenerationOptions:{bidGenerationScope:'business'}},table);
  assert.deepEqual(business.clauses,[]);
  const long = documentIndicators({},'# 技术要求\n'+Array.from({length:600},(_,i)=>'设备 '+i+' 支持接口调试。').join('\n')+'\n应提供异地容灾演练方案。');
  const ranked = batchIndicators(long,[{title:'容灾演练',parents:['安全保障'],children:[]}]);
  assert(ranked.length<long.clauses.length && ranked.some(rule=>rule.standard.includes('异地容灾演练')));
  const stale = {description:'原方向',source_requirement_id:'T1',source_requirement_title:'旧参数'};
  assert.equal(chapterWithIndicators(unscored,{readTenderMarkdownForGeneration:()=>table},[{item:stale}])(stale),stale);
  console.log('通过 无技术评分、HTML 参数表、交付时限、商务范围、长清单筛选及失效映射保护');
  const store=createTechnicalPlanStore({app,db,fileService:{}});
  store.importTenderMarkdown({fileName:'双标段.md',markdown:[
    '# 第一标段 系统建设','## 技术指标','| 指标 | 最低要求 | 验证方式 |','| --- | --- | --- |',
    '| 并发用户数 | 不少于 500 人 | 压力测试 |','## 验收要求','验收时提交连续 72 小时的运行报告。',
    '# 第二标段 数据平台','## 技术指标','并发用户数不少于 8888 人。',
  ].join('\n')});
  store.saveSelectedBidSection('section-1');
  const requirements='【评分项名称】：进度管控\n【权重/分值】：满分 5 分\n【评分标准】：有实施计划得 5 分。\n【评分项名称】：合同约束\n【评分标准】：符合合同得 3 分。';
  const original=store.updateTechnicalPlan({
    bidAnalysisTasks:Object.fromEntries(getBidAnalysisTasks('key').map(item=>[item.id,{id:item.id,status:'success',content:item.id==='techRequirements'?requirements:'本项目资料'}])),
    outlineData:{outline:[{id:'1',title:'旧目录',description:'旧提示词',content:'旧正文'}]},
    globalFacts:[{id:'f',title:'事实',content:'已确认',updated_at:new Date().toISOString()}],
    contentGenerationPlans:{'1':{plan:{image:{needed:true}}}},
  });
  store.updateTechnicalPlan({contentGenerationRuntime:{old:true}});
  const current=()=>store.loadTechnicalPlan();
  let calls=0,fail=false;
  const aiService={collectJsonResponse:async request=>{
    calls++;
    const text=request.messages[1].content;
    assert(!text.includes('不能传给模型的旧正文'));
    assert(!text.includes('8888'));
    assert(text.includes('不少于 500 人') && text.includes('最低要求') && text.includes('72 小时'));
    assert(text.includes('满分 5 分') && text.includes('有实施计划得 5 分'));
    assert(text.includes('进度管控') && text.includes('按月分解') && text.includes('项目设计'));
    const chapters=JSON.parse(text.split('待处理目录（含上级路径）：')[1].split('\n')[0]);
    assert.deepEqual(chapters[0].children,['实施计划']);
    assert.equal(chapters[0].overview,true);
    assert.deepEqual(chapters[3].parents,['项目设计','实施计划','进度']);
    return {items:chapters.reverse().map(({id,title})=>({id,description:'围绕'+title+'明确责任与验收依据',
      indicatorIds:fail?['T99']:id==='1.1.1.1'?['R1','T1','T2']:['R1']}))};
  }};
  const service=createTaskService({app,aiService,technicalPlanStore:{forWorkflow:()=>store,loadTechnicalPlan:current,
    updateTechnicalPlan:patch=>store.updateTechnicalPlan(patch)}});
  const payload={workflowKind:'technical-plan',projectId:'default',fromDocument:true};
  const wait=async goal=>{
    for(let i=0;i<300;i++){
      const task=current().outlineGenerationTask;
      if (task?.status===goal || (task?.status==='running' && task?.stats?.outlineQuestion?.documentStage===goal)) return task;
      if (task?.status==='error') throw Error(task.error);
      await delay(20);
    }
    throw Error('超时 '+goal);
  };
  documents.chooseOutlineDocument=async()=>undefined;
  assert.equal(await service.startOutlineGeneration(payload),null);
  documents.chooseOutlineDocument=async()=>file;
  for (const action of ['stop','error','apply']) {
    const task=await service.startOutlineGeneration(payload);
    const preview=(await wait('preview')).stats.outlineQuestion;
    assert.match(preview.message,/2 个评分项、2 条技术与交付要求/);
    assert.deepEqual(preview.items.map(row=>row.id),['1','1.1','1.2','1.2.1','1.2.1.1','2']);
    const answer=(question,values)=>service.answerOutlineQuestion({taskId:task.task_id,questionId:question.id,answer:values});
    assert.throws(()=>answer(preview,{action:'generate',selectedIds:['1.2']}),/上级/);
    assert.deepEqual(current().outlineData,original.outlineData);
    fail=action==='error';
    answer(preview,{action:'generate',selectedIds:preview.items.map(row=>row.id).filter(id=>id!=='1.1'),items:[{id:'1',title:'项目设计'}],instructions:'按月分解'});
    assert.throws(()=>answer(preview,{}),/已处理/);
    if (fail) await wait('error');
    else {
      const review=(await wait('review')).stats.outlineQuestion;
      assert.deepEqual(review.items[3].indicatorIds,['R1','T1','T2']);
      assert.match(review.indicators.find(rule=>rule.id==='T1').standard,/压力测试/);
      assert.deepEqual(review.unmatched,['合同约束']);
      assert.equal(review.items[1].title,'实施计划');
      assert.deepEqual(current().outlineData,original.outlineData);
      answer(review,{action,items:[{id:'1.1',description:'人工确认的方向'}]});
      await wait(action==='stop'?'stopped':'success');
    }
    if (action!=='apply') {
      assert.deepEqual(current().outlineData,original.outlineData);
      assert.deepEqual(current().globalFacts,original.globalFacts);
      assert.deepEqual(current().contentGenerationRuntime,{old:true});
    }
    await delay(20);
  }
  const result=current();
  assert.equal(result.outlineData.outline[0].children[0].description,'人工确认的方向');
  assert.equal(result.outlineData.outline[0].children[0].source_requirement_title,'进度管控');
  assert.equal(result.outlineData.outline[0].children[0].children[0].children[0].id,'1.1.1.1');
  assert(!result.outlineData.outline[0].content);
  assert.equal(result.globalFacts.length,0);
  assert.equal(result.contentGenerationRuntime,undefined);
  assert.deepEqual(result.contentGenerationPlans,{});
  assert.equal(calls,4);
  assert.deepEqual(fs.readFileSync(file),buffer);
  const target = result.outlineData.outline[0].children[0].children[0].children[0];
  assert.equal(target.source_requirement_id,'R1,T1,T2');
  const received = [];
  aiService.collectJsonResponse = async request => {
    received.push(request.messages);
    return request.normalizer ? request.normalizer({}) : {};
  };
  aiService.chat = async request => { received.push(request.messages); return '按计划开展验收测试并提交运行记录。'.repeat(30); };
  store.updateTechnicalPlan({globalFacts:[{id:'f',title:'事实',content:'已确认'}],
    globalFactsTask:{task_id:'facts',type:'global-facts-generation',status:'success',logs:[],progress:100}});
  await service.startContentGeneration({workflowKind:'technical-plan',projectId:'default',
    generationOptions:{useAiImages:false,useSvgImages:false,imageQuantity:0,enableConsistencyAudit:false}});
  for (let n=0;n<250 && service.peekActiveTasks().length;n++) await delay(20);
  assert.equal(current().contentGenerationTask.status,'success',current().contentGenerationTask.error);
  const requests=received.map(messages=>messages.map(m=>m.content).join('\n'));
  const targetRequests = requests.filter(text=>text.includes('章节ID: '+target.id+'\n'));
  assert.equal(targetRequests.length,2);
  assert(!requests.some(text=>text.includes('章节ID: 2\n') && text.includes('不少于 500 人')));
  for (const text of targetRequests) {
    assert(text.includes('围绕验证') && text.includes('不少于 500 人') && text.includes('72 小时') && text.includes('有实施计划得 5 分'));
    assert(!text.includes('8888') && !text.includes('符合合同得 3 分'));
  }
  assert.equal(current().outlineData.outline[0].children[0].children[0].children[0].description,target.description);
  console.log('通过 仅使用选定标段，逐节关联评分、技术表格和验收指标，正文编排与写作都收到对应依据');
  console.log('通过 DOCX、PDF、Markdown、TXT、层级筛选、评分项映射、提示词编辑、错误与取消保护、SQLite 清理及重读');
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'文档目录验证-'));
const app={getPath:()=>root,once:()=>{}};
const database=createSqliteDatabase(app);
test(root,app,database.db).finally(()=>{database.close();fs.rmSync(root,{recursive:true,force:true});})
  .catch(error=>{console.error(error);process.exitCode=1;});
