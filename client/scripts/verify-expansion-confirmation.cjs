const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
if (!process.versions.electron) {
  const result = require('node:child_process').spawnSync(require('electron'),[__filename],
    {env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit'});
  process.exit(result.status ?? 1);
}
const {Document,HeadingLevel,Paragraph,Packer,Table,TableRow,TableCell,ImageRun} = require('docx');
const {createSqliteDatabase} = require('../electron/services/sqliteDatabase.cjs');
const {createTechnicalPlanStore} = require('../electron/services/technicalPlanStore.cjs');
const {createKnowledgeBaseStore} = require('../electron/services/knowledgeBaseStore.cjs');
const {createTaskService} = require('../electron/services/taskService.cjs');
const {prepareExpansion,planExpansionLayout,inspectOriginalDocx,saveExpansionChapter,buildPreservedDocx} = require('../electron/services/planExpansion.cjs');
const {expansionWords} = require('../src/shared/utils/expansionText.mjs');
const figures = require('../electron/services/bidFigure.cjs');
const Zip = require('adm-zip');

async function test(root,app,db) {
  const file = path.join(root,'交互方案.docx');
  const caption = '图 203 信息交互设计关键交互链路', tableTitle = '表 80 信息交互设计明细表';
  const cell = '表'.repeat(211-expansionWords(caption+tableTitle));
  const original = await Packer.toBuffer(new Document({sections:[{children:[
    new Paragraph({text:'1.10 信息交互设计',heading:HeadingLevel.HEADING_2}),new Paragraph('甲'.repeat(1100)),
    new Paragraph(tableTitle),
    new Table({rows:[new TableRow({children:[new TableCell({children:[new Paragraph(cell)]})]})]}),
    new Paragraph({children:[new ImageRun({type:'png',data:require('@napi-rs/canvas').createCanvas(40,20).toBuffer('image/png'),transformation:{width:40,height:20}})]}),
    new Paragraph(caption),
    new Paragraph({text:'1.10.1 内部信息交互设计',heading:HeadingLevel.HEADING_3}),new Paragraph('乙'.repeat(100)),
    new Paragraph({text:'1.10.2 实施方案',heading:HeadingLevel.HEADING_3}),new Paragraph('丙'.repeat(100)),
  ]}]}));
  fs.writeFileSync(file,original);
  const store = createTechnicalPlanStore({app,db});
  const project = {workflowKind:'existing-plan-expansion',projectId:'review',expandOnly:true};
  store.updateTechnicalPlan(project);
  db.prepare("UPDATE technical_plan_meta SET original_plan_source_path=?, original_plan_markdown_path='example.md' WHERE id=1").run(file);
  const base = prepareExpansion(store);
  const [parent,a,b] = base.outlineData.outline.map(item=>item.id);
  const load = () => store.loadTechnicalPlan();
  const reset = (previous='') => {
    const outlineData = structuredClone(base.outlineData);
    outlineData.outline[1].content = previous;
    store.updateTechnicalPlan({outlineData,contentGenerationRuntime:undefined,contentGenerationTask:undefined,
      contentGenerationSections:{},contentGenerationOptions:undefined,referenceKnowledgeDocumentIds:[]});
  };
  const xml = () => new Zip(buildPreservedDocx(file,load().outlineData)).readAsText('word/document.xml');
  let respond,draws=0;
  figures.draw = async()=>{draws++;throw Error('模拟绘图失败');};
  const tasks = createTaskService({technicalPlanStore:store,knowledgeBaseService:createKnowledgeBaseStore({app,db}),
    configStore:{load:()=>({model_name:'selected',text_model_presets:{entries:[{id:'special',config:{
      provider:'custom',base_url:'http://127.0.0.1:1/v1',model_name:'obsolete',api_key:'fixture',
    }}]}})},
    aiService:{
      collectJsonResponse:async req=>respond(req.messages[0].content,req),
      withTextConfig:cfg=>({collectJsonResponse:async req=>respond(req.messages[0].content,req,cfg.model_name)}),
    }});
  const preview = payload=>tasks.previewPlanExpansion({...project,...payload});
  async function start(payload,stop=false) {
    tasks.startContentGeneration({...project,...payload});
    if (stop) tasks.stopContentGeneration(project);
    for(let n=0;n<500 && tasks.peekActiveTasks().length;n++) await delay(10);
    assert.equal(tasks.peekActiveTasks().length,0);
    return load().contentGenerationTask;
  }
  const success = async payload=>{
    const task=await start(payload);
    assert.equal(task.status,'success',task.error);
    return task.stats.content;
  };
  reset('原有扩写必须保留');
  respond=(_,req)=>new Promise((_,reject)=>req.signal.addEventListener('abort',()=>reject(Error('中断'))));
  const stopped=await start({targetItemIds:[a],replaceExisting:true},true);
  assert.equal(stopped.status,'stopped');
  store.saveOutlineConfig({outlineMode:'aligned',referenceKnowledgeDocumentIds:['已删除']});
  const failed=await start({targetItemIds:[b]});
  assert.match(failed.error,/知识库文档不存在/);
  assert(!load().contentGenerationRuntime?.expand_target_item_ids);
  assert.throws(()=>tasks.startContentGeneration({...project,resume:true}),/断点/);
  assert.equal(load().outlineData.outline[1].content,'原有扩写必须保留');

  reset('旧稿');
  const replace={targetItemIds:[a],replaceExisting:true,generationOptions:{minimumWords:600}};
  let calls=0;
  const initialPlan=await preview(replace);
  initialPlan.rows[0].modelPresetId='removed';
  respond=(text,req,model)=>{
    assert.equal(model,'selected');
    calls++;
    if(calls===1) tasks.pauseContentGeneration(project);
    return {paragraphs:[(calls===1?'草':'补').repeat(calls===1?500:1100)]};
  };
  const paused=await start({...replace,confirmedPlan:initialPlan});
  assert.equal(paused.status,'paused');
  assert.equal(load().outlineData.outline[1].content,'旧稿');
  assert.throws(()=>tasks.startContentGeneration({...project,resume:true,resumeTaskId:stopped.task_id}),/断点/);
  const resume={resume:true,resumeTaskId:paused.task_id,applyChanges:true,generationOptions:{minimumWords:1600}};
  const resumePlan=await preview(resume);
  assert.equal(resumePlan.rows[0].words,1600);
  assert.equal(resumePlan.rows[0].modelPresetId,undefined);
  assert.equal((await success({...resume,confirmedPlan:resumePlan})).current_words,1600);
  assert.equal(calls,2);

  reset();
  const resumedAppend={targetItemIds:[a],generationOptions:{minimumWords:500,allocation:'smart',enableConsistencyAudit:true}};
  respond=()=>{
    tasks.pauseContentGeneration(project);
    return {paragraphs:['已'.repeat(400)]};
  };
  assert.equal((await start({...resumedAppend,confirmedPlan:await preview(resumedAppend)})).status,'paused');
  const finishAudit={resume:true,applyChanges:true,generationOptions:resumedAppend.generationOptions};
  const auditPlan=await preview(finishAudit);
  assert.equal(auditPlan.rows[0].proseReady,true);
  assert.equal(auditPlan.rows[0].retained+auditPlan.rows[0].words,500);
  respond=(_,req)=>{assert.equal(req.logTitle,'方案扩写-一致性审计');return {conflicts:[]};};
  assert.equal((await success({...finishAudit,confirmedPlan:auditPlan})).current_words,500);

  reset('旧'.repeat(2900));
  const skip={targetItemIds:[b],skippedIds:[a],generationOptions:{minimumWords:4000}};
  calls=0;
  respond=(text)=>{
    const goal=Number(text.match(/新增字数目标：约 (\d+)/)[1]);
    if(++calls===1) tasks.pauseContentGeneration(project);
    return {paragraphs:[calls===1?'新'.repeat(300):'续'.repeat(goal)]};
  };
  const skipped=await preview(skip);
  assert.equal(skipped.skippedWords,3000);
  assert.equal(skipped.rows[0].words,900);
  assert.equal((await start({...skip,confirmedPlan:skipped})).status,'paused');
  const apply={resume:true,applyChanges:true,generationOptions:{minimumWords:4000}};
  const changed=await preview(apply);
  assert.equal(changed.rows[0].words,600);
  assert.equal((await success({...apply,confirmedPlan:changed})).current_words,4000);
  assert.equal(load().outlineData.outline.slice(1).reduce((sum,row)=>sum+expansionWords(row.description)+expansionWords(row.content),0),4000);

  reset();
  // 211 字来自原表和题注，概述不应在这 211 字后面追加。
  const options={allocation:'smart',minimumWords:550,useSvgImages:true,imageQuantity:100,tableRequirement:'heavy',autoSubchapters:true};
  // 同一模型结果下，对照确认页和真正落库的表格，验证明确的禁图表要求。
  for (const requirement of ['不要图表。','本节不需要任何图表。','请勿使用图表。','正文中不要出现图片和表格。','只写文字。','不配图，不配表。','不要图，只用表格。']) {
    reset();
    const request={targetItemIds:[b],replaceExisting:true,requirement,
      generationOptions:{...options,autoSubchapters:false,tableRequirement:'moderate',minimumWords:300}};
    const plan=await preview(request);
    const keepTable=requirement==='不要图，只用表格。';
    assert.equal(plan.rows[0].figure,'none',requirement);
    assert.equal(plan.rows[0].table,keepTable?'moderate':'none',requirement);
    respond=()=>({paragraphs:['扩写测试的正文'.repeat(45)],tables:[{headers:['数据','说明'],rows:[['测试项','表内信息']]}]});
    await success({...request,confirmedPlan:plan});
    assert.equal(load().outlineData.outline.find(item=>item.id===b).content.includes('表内信息'),keepTable,requirement);
  }
  reset();
  console.log('通过 普通小节禁图表指令、单独保留表格和实际落库结果');
  const summaryRequest={targetItemIds:[parent],replaceExisting:true,generationOptions:options};
  const summaryPlan=await preview(summaryRequest);
  const row=summaryPlan.rows[0];
  assert.deepEqual([row.summary,row.replaceBody,row.words,row.retained,row.figure,row.table],[true,true,500,0,'none','none']);
  const sampleTable={headers:['列名'],rows:[['表内信息']]};
  respond=(text,req)=>{
    assert.equal(req.logTitle,'方案扩写');
    assert.match(text,/概述全文长度：约 500 字/);
    return {paragraphs:['概'.repeat(524)],tables:[sampleTable]};
  };
  const report=await success({...summaryRequest,confirmedPlan:summaryPlan});
  assert.deepEqual([report.minimum_words,report.current_words],[500,524]);
  assert.equal(load().outlineData.outline[0].summaryOnly,true);
  assert.doesNotMatch(xml(),/<w:tbl>|<w:drawing>|图 203|表 80|表内信息/);
  assert.match(xml(),/内部信息交互设计/);
  assert.equal(load().outlineData.outline[0].description,base.outlineData.outline[0].description);
  assert.equal(draws,0);
  const single={...summaryRequest,replaceExisting:false,rewriteDirection:'只写概述，不要表格',rewriteWords:680};
  const custom=await preview(single);
  assert.equal(custom.rows[0].words,680);
  Object.assign(custom.rows[0],{words:720,table:'light',direction:'按本节确认的字数和表格设置'});
  respond=text=>{
    assert.match(text,/概述全文长度：约 720 字/);
    assert.match(text,/补充表格设置：light/);
    return {paragraphs:['改'.repeat(720)],tables:[sampleTable]};
  };
  await success({...single,confirmedPlan:custom});
  assert.match(load().outlineData.outline[0].content,/表内信息/);
  const version=load().contentGenerationRuntime.review.versions[parent][0];
  assert.equal(version.summaryOnly,true);
  const restored=require('../electron/services/planExpansionReview.cjs').manageExpansion(load(),{action:'restore',id:parent,key:version.key});
  store.updateTechnicalPlan(restored.patch);
  assert.equal(load().outlineData.outline[0].content,'概'.repeat(524));
  assert.doesNotMatch(xml(),/<w:tbl>|<w:drawing>/);

  // 488 字在目标范围内，但三段式展开仍须重新归纳。检查实际保存和 Word 段落。
  reset();
  const detailed=['总'.repeat(161)+'。','分'.repeat(162)+'。','验'.repeat(162)+'。'];
  const concise='归'.repeat(487)+'。';
  let attempts=0;
  respond=text=>{
    if (++attempts===1) return {paragraphs:detailed};
    assert.match(text,/概述实际 3 段/);
    return {paragraphs:[concise]};
  };
  const rewritten=await success({...summaryRequest,confirmedPlan:await preview(summaryRequest)});
  assert.equal(attempts,2,'三段概述应触发重新归纳');
  assert.equal(rewritten.current_words,488);
  assert.equal(load().outlineData.outline[0].content,concise);
  const parentParagraphs=()=>{
    const texts=xml().match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g).map(p=>p.replace(/<[^>]+>/g,''));
    const first=texts.indexOf('1.10 信息交互设计'), next=texts.indexOf('1.10.1 内部信息交互设计');
    assert.ok(first>=0 && next>first);
    return texts.slice(first+1,next);
  };
  assert.deepEqual(parentParagraphs(),[concise]);
  const pair=['范围'.repeat(125),'联系'.repeat(125)];
  respond=text=>{
    assert.match(text,/优先一段.*最多两段/);
    assert.doesNotMatch(text,/最多 20 段/);
    return {paragraphs:pair};
  };
  await success({...summaryRequest,confirmedPlan:await preview(summaryRequest)});
  assert.equal(load().outlineData.outline[0].content,pair.join('\n\n'));
  assert.deepEqual(parentParagraphs(),pair);
  attempts=0;
  respond=()=>{attempts++;return {paragraphs:detailed};};
  const rejected=await start({...summaryRequest,confirmedPlan:await preview(summaryRequest)});
  assert.match(rejected.error,/概述实际 3 段/);
  assert.equal(attempts,2);
  assert.equal(load().outlineData.outline[0].content,pair.join('\n\n'),'重试未通过须保留上版概述');
  assert.deepEqual(parentParagraphs(),pair);

  reset();
  const normal={targetItemIds:[a],replaceExisting:true,generationOptions:{minimumWords:0}};
  respond=text=>{
    assert.match(text,/最多 20 段/);
    return {paragraphs:detailed};
  };
  await success({...normal,confirmedPlan:await preview(normal)});
  assert.equal(load().outlineData.outline[1].content,detailed.join('\n\n'));

  reset();
  const overview=saveExpansionChapter(load(),{anchorId:a,position:'sibling',title:'系统概述',prompt:'说明系统范围'});
  store.updateTechnicalPlan({outlineData:overview.outlineData});
  const mix={targetItemIds:[parent,overview.id,b],generationOptions:{...options,minimumWords:3000}};
  const mixedPlan=await preview(mix);
  const lightPlan=await preview({...mix,generationOptions:{...mix.generationOptions,tableRequirement:'light'}});
  assert.deepEqual(lightPlan.rows.map(r=>r.table),['none','none','light'],'概述不占普通小节的少量表格名额');
  const globalFigures=await preview({...mix,requirement:'每节请绘制流程图。'});
  assert.deepEqual(globalFigures.rows.map(r=>r.figure),['none','none','auto']);
  const localFigures=await preview({...mix,requirement:'1.10 信息交互设计请绘制流程图。'});
  assert.equal(localFigures.rows[0].figure,'auto');
  assert.deepEqual(mixedPlan.rows.map(r=>[r.summary,r.words,r.figure,r.table]),
    [[true,500,'none','none'],[true,500,'none','none'],[false,1900,'auto','heavy']]);
  const manualRequest={...mix,generationOptions:{...options,allocation:'manual'},sectionOptions:{[overview.id]:{words:780,direction:'说明范围'}}};
  assert.deepEqual((await preview(manualRequest)).rows.map(r=>r.words),[500,780,600]);
  const childOnly={...mix,targetItemIds:[overview.id]};
  let summaryCalls=0;
  respond=text=>{
    assert.doesNotMatch(text,/本节是上级目录|补充必要的实施细节/);
    assert.match(text,/优先一段.*最多两段/);
    if (++summaryCalls===1) return {paragraphs:['（一）'+'超'.repeat(597)]};
    assert.match(text,/概述实际 600 字/);
    assert.match(text,/去掉分项编号/);
    return {paragraphs:['新'.repeat(500)]};
  };
  await success({...childOnly,confirmedPlan:await preview(childOnly)});
  assert.equal(summaryCalls,2);
  assert.match(xml(),/新{500}/);
  assert.match(xml(),/乙{100}/,'新增概述不得清除锚点所属的原文');
  respond=()=>({paragraphs:['新'.repeat(500)]});
  const parentAppend={targetItemIds:[parent],draft:{existingMode:'append'},generationOptions:options};
  const appendPlan=await preview(parentAppend);
  assert.equal(appendPlan.rows[0].retained,1311);
  assert.equal(appendPlan.rows[0].replaceBody,false);
  await success({...parentAppend,confirmedPlan:appendPlan});
  assert.match(xml(),/图 203/);
  assert.match(xml(),/<w:tbl>/);
  for (const request of [parentAppend,summaryRequest]) {
    reset();
    const approved=await preview(request);
    Object.assign(approved.rows[0],{words:680,table:'light'});
    respond=()=>{
      tasks.pauseContentGeneration(project);
      return {paragraphs:['概'.repeat(680)]};
    };
    assert.equal((await start({...request,confirmedPlan:approved})).status,'paused');
    const resume={resume:true,applyChanges:true,generationOptions:{...options,contentConcurrency:1}};
    const pending=await preview(resume);
    assert.equal(pending.rows[0].proseReady,true);
    assert.equal(pending.rows[0].table,'light');
    const goal=approved.rows[0].retained+680;
    assert.equal(pending.rows[0].retained+pending.rows[0].words,goal,'暂停后的概述只计一次');
    respond=()=>{throw new Error('不能重复请求已完成的概述');};
    const stats=await success({...resume,confirmedPlan:pending});
    assert.deepEqual([stats.current_words,stats.minimum_words],[goal,goal]);
  }
  reset();
  const scoped={targetItemIds:[parent,a],replaceExisting:true,generationOptions:{overviewIds:[parent],allocation:'smart',minimumWords:2400},
    requirement:'1.10 信息交互设计概括为500字。1.10.1 内部信息交互设计重点介绍组件。全篇请补充验收依据。',
    sectionOptions:{[a]:{words:0,direction:'过时方向'},[parent]:{words:4900,direction:'旧要求'}}};
  const plan=await preview(scoped);
  assert.deepEqual(plan.rows.map(row=>[row.summary,row.words]),[[true,500],[false,1900]]);
  assert(!JSON.stringify(plan).includes('过时方向') && !JSON.stringify(plan).includes('旧要求'));
  assert.equal(load().contentGenerationTask,undefined);
  Object.assign(plan.rows[1],{direction:'确认后的实施要求',table:'heavy',words:2000});
  respond=text=>{
    if(text.includes('概述全文长度')) {
      assert(text.includes('概述全文长度：约 500 字'));
      return {paragraphs:['概'.repeat(500)]};
    }
    assert(text.includes('确认后的实施要求') && text.includes('补充表格设置：heavy') && text.includes('约 2000 字'));
    return {paragraphs:['正文'.repeat(1000)]};
  };
  assert.equal((await success({...scoped,confirmedPlan:plan})).current_words,2500);
  assert(!xml().includes('甲'.repeat(1100)));
  assert(xml().includes('概'.repeat(500)));
  assert.equal(load().contentGenerationRuntime.review.records[a].direction,'确认后的实施要求');
  await assert.rejects(preview({...scoped,confirmedPlan:plan}),/章节已发生变化/);

  reset();
  const svg={targetItemIds:[a,b],generationOptions:{useSvgImages:true,imageQuantity:100},
    requirement:'1.10.1 内部信息交互设计说明数据流。请绘制数据流图，针对每条连线用表格解释。1.10.2 实施方案仅写施工步骤。'};
  const artwork=await preview(svg);
  assert.deepEqual(artwork.rows.map(row=>row.figure),['flow','auto']);
  assert(!artwork.rows[1].direction.includes('连线'));
  const noFigure={...svg,targetItemIds:[a],requirement:'1.10.1 不要配图，只写文字。'};
  respond=()=>({paragraphs:['禁图测试']});
  await success({...noFigure,confirmedPlan:await preview(noFigure)});
  assert.equal(draws,0);
  respond=()=>({paragraphs:['图示需要重试']});
  await success({...svg,targetItemIds:[a],requirement:'绘制配图'});
  assert.equal(draws,1);
  respond=()=>({paragraphs:['继续单独追加文字']});
  await success({targetItemIds:[a],generationOptions:{imageQuantity:0}});
  assert.deepEqual(load().contentGenerationRuntime.review.figureFailures[a],['svg']);
  const dismissed = require('../electron/services/planExpansionReview.cjs').manageExpansion(load(),{action:'dismissFigures',id:a});
  assert.equal(dismissed.patch.contentGenerationRuntime.review.figureFailures[a],undefined);
  assert.deepEqual(dismissed.patch.outlineData,load().outlineData);
  const old=load().outlineData.outline[1].content;
  const image='![素材](yibiao-asset://knowledge-images/test.png)';
  const manual=require('../electron/services/planExpansionReview.cjs').manageExpansion(load(),{
    action:'figure',id:a,expected:old,content:old+'\n\n'+image,
  });
  store.updateTechnicalPlan(manual.patch);
  await success({targetItemIds:[a],retryFiguresOnly:true,generationOptions:{...svg.generationOptions,maxFiguresPerSection:1}});
  assert.match(load().contentGenerationTask.logs.at(-1),/每节配图上限/);
  assert.deepEqual(load().contentGenerationRuntime.review.figureFailures[a],['svg']);
  figures.draw=async()=>({url:'yibiao-asset://generated-images/retry.png',title:'重试成功'});
  await success({targetItemIds:[a],retryFiguresOnly:true,generationOptions:svg.generationOptions});
  assert.equal(load().contentGenerationRuntime.review.figureFailures[a],undefined);

  assert(load().outlineData.outline[1].content.includes(image));
  assert(load().outlineData.outline[1].content.includes('retry.png'));

  const material='![素材](yibiao-asset://knowledge-images/kbimg-aaa%2Fsource.png)\n*图：素材*';
  const {expansionScope}=require('../src/shared/utils/expansionChapterLabels.mjs');
  const selected=expansionScope([{id:a,content:material}],[{id:a,level:2}],[a],'auto',{},'skip');
  assert.deepEqual(selected.targets,[a]);
  assert.equal(selected.addedWords,0);
  const changes={targetItemIds:[a],generationOptions:{imageQuantity:0},replaceExisting:true};
  reset(material);
  respond=()=>({paragraphs:['已补正文'.repeat(160)]});
  await success({...changes,confirmedPlan:await preview(changes)});
  assert(!load().outlineData.outline[1].content.includes(material),'整节重写不能夹入上版图片');
  assert.equal(load().contentGenerationRuntime.review.versions[a][0].content,material);
  reset(material);
  await success({...changes,replaceExisting:false});
  assert(load().outlineData.outline[1].content.includes(material),'普通追加保留预先插入的素材');

  const sectionSvg={targetItemIds:[a],generationOptions:svg.generationOptions};
  const {instructions}=require('../electron/services/bidFigureStudio.cjs');
  reset();
  for(const requirement of ['不要画任何图。','无需 UML 类图','不要绘制流程图','只写文字']){
    assert.equal((await preview({...sectionSvg,requirement})).rows[0].figure,'none');
  }
  for(const requirement of ['不要画状态图，改为时序图。','不用部署图,请绘制时序图','不要画流程图改用时序图']){
    assert.equal((await preview({...sectionSvg,requirement})).rows[0].figure,'auto');
    assert.equal(instructions(requirement).kind,'sequence');
  }
  // 真实存储下验证三种策略，后端也要过滤误传入的已写 ID。
  const policy={targetItemIds:[a,b],generationOptions:{imageQuantity:0,minimumWords:0,allocation:'smart'}};
  for (const mode of ['append','skip','replace']) {
    reset('上版独有正文');
    const req={...policy,draft:{existingMode:mode,selected:[a,b]},replaceExisting:mode==='replace'};
    const check=await preview(req);
    assert.deepEqual(check.rows.map(r=>r.id),mode==='skip'?[b]:[a,b]);
    const approvals=[];
    respond=text=>{approvals.push(text);return {paragraphs:['新生成条目']};};
    await success({...req,confirmedPlan:check});
    const loaded=load(),chapter=loaded.outlineData.outline[1];
    assert.equal(approvals.length,mode==='skip'?1:2);
    assert.equal(chapter.content.includes('上版独有正文'),mode!=='replace');
    assert.equal(chapter.content.includes('新生成条目'),mode!=='skip');
    assert.equal(xml().includes('乙'.repeat(100)),mode!=='replace');
    assert.equal(xml().includes('丙'.repeat(100)),mode!=='replace');
    assert(xml().includes('甲'.repeat(1100)),'未选择的上级不应变化');
    if(mode==='replace') {
      assert.equal(chapter.sourceReplaced,true);
      const previous=loaded.contentGenerationRuntime.review.versions[a][0];
      const {manageExpansion}=require('../electron/services/planExpansionReview.cjs');
      store.updateTechnicalPlan(manageExpansion(loaded,{action:'restore',id:a,key:previous.key}).patch);
      assert(xml().includes('上版独有正文') && xml().includes('乙'.repeat(100)));
      const newer=load().contentGenerationRuntime.review.versions[a][0];
      store.updateTechnicalPlan(manageExpansion(load(),{action:'restore',id:a,key:newer.key}).patch);
      assert(!xml().includes('乙'.repeat(100)) && load().outlineData.outline[1].sourceReplaced);
    }
  }
  reset('已有内容');
  await assert.rejects(preview({...policy,targetItemIds:[a],draft:{existingMode:'skip'}}),/已全部跳过/);
  const proportions={targetItemIds:[a,b],generationOptions:{imageQuantity:5,useSvgImages:true,tableRequirement:'light'}};
  reset();
  for (const [percentage,every,expected] of [[0,true,0],[5,false,1],[5,true,2],[100,false,2]]) {
    const result=await preview({...proportions,generationOptions:{...proportions.generationOptions,imageQuantity:percentage,illustrateEverySection:every}});
    assert.equal(result.rows.filter(row=>row.figure!=='none').length,expected);
  }
  for (const [tableRequirement,expected] of [['none',0],['light',1],['moderate',1],['heavy',2]]) {
    const result=await preview({...proportions,generationOptions:{...proportions.generationOptions,tableRequirement}});
    assert.equal(result.rows.filter(row=>row.table!=='none').length,expected);
  }
  const noChartText='```mermaid\nflowchart TD\nA-->B\n```';
  const withOnlyFigure=expansionScope([{id:a,content:noChartText}],[{id:a,level:1}],[a],'auto',{},'skip');
  assert.deepEqual(withOnlyFigure.targets,[a]);
  const perSvg={targetItemIds:[a],generationOptions:{imageQuantity:100,useSvgImages:true,svgMode:'cycle',maxFiguresPerSection:1}};
  reset(material);
  const capped=await preview(perSvg);
  assert.equal(capped.rows[0].figureAtLimit,true);
  assert.equal(capped.rows[0].figure,'none');
  const freshSvg={...perSvg,replaceExisting:true};
  const picked=await preview(freshSvg);
  assert.equal(picked.rows[0].figureAtLimit,false);
  Object.assign(picked.rows[0],{figure:'svg',svgMode:'unlisted'});
  await assert.rejects(preview({...freshSvg,confirmedPlan:picked}),/图型无效/);
  picked.rows[0].svgMode='umlClass';
  const kinds=[];
  figures.draw=async({kind})=>{kinds.push(kind);throw Error('仅本节图片重试');};
  respond=()=>({paragraphs:['独立图型测试']});
  await success({...freshSvg,confirmedPlan:picked});
  assert.equal(load().contentGenerationRuntime.confirmedRows[a].svgMode,'umlClass');
  assert.equal(load().contentGenerationRuntime.review.failedSvgModes[a],'umlClass');
  figures.draw=async({kind})=>{kinds.push(kind);return {url:'yibiao-asset://generated-images/retry.png',title:'本节类图'};};
  await success({...perSvg,retryFiguresOnly:true});
  assert.deepEqual(kinds,['umlClass','umlClass']);
  assert.equal(load().contentGenerationRuntime.review.failedSvgModes[a],undefined);
  assert.equal(load().outlineData.outline[1].sourceReplaced,true);
  reset();
  const visioService = require('../electron/services/visioFigure.cjs');
  const realDraw = visioService.drawVisio;
  const visioOnly = {targetItemIds:[a],generationOptions:{imageQuantity:100,useVisioImages:true,visio:{icons:true}}};
  const choice = await preview(visioOnly);
  assert.equal(choice.rows[0].figure, 'auto');
  respond=()=>({paragraphs:['核心交换机上联路由器，路由器连接防火墙。']});
  const seenVisio = [];
  Object.assign(choice.rows[0],{figure:'visio',visioMode:'invalid'});
  await assert.rejects(preview({...visioOnly,confirmedPlan:choice}),/有效的图型/);
  choice.rows[0].visioMode='network';
  try {
    visioService.drawVisio=async ({profile,settings})=>{
      seenVisio.push([profile.kind,settings.icons,settings.type]);
      if (seenVisio.length === 1) throw Error('模拟扩写绘图失败');
      return {title:'网络拓扑',url:'yibiao-asset://generated-images/visio-12345678-1234-1234-1234-123456789012.png'};
    };
    await success({...visioOnly,confirmedPlan:choice});
    assert.deepEqual(load().contentGenerationRuntime.review.figureFailures[a],['visio']);
    assert.equal(load().contentGenerationOptions.useVisioImages,true);
    respond=()=>assert.fail('重试图稿不改写正文');
    await success({...visioOnly,retryFiguresOnly:true});
    assert.deepEqual(seenVisio,[['network',true,'network'],['network',true,'network']]);
    assert.equal(load().contentGenerationRuntime.review.failedVisioModes?.[a],undefined);
    assert.match(load().outlineData.outline[1].content,/核心交换机[\s\S]*yibiao-illustration:visio/);
    assert.equal(load().contentGenerationRuntime.review.figureFailures[a],undefined);
    reset();
    respond=()=>({paragraphs:['核心交换机上联路由器，路由器连接防火墙。']});
    const mixed = {...visioOnly,generationOptions:{...visioOnly.generationOptions,useSvgImages:true,visio:{icons:true,priority:'chapter'}}};
    const override = await preview(mixed);
    Object.assign(override.rows[0],{figure:'visio',visioMode:'deployment'});
    await success({...mixed,confirmedPlan:override});
    assert.deepEqual(seenVisio.at(-1),['network',true,'deployment']);
    assert.equal(seenVisio.length,3);
    assert.equal(kinds.length,2);
    reset();
    const pinned = {...visioOnly,generationOptions:{...visioOnly.generationOptions,visioMode:'architecture'}};
    await success({...pinned,confirmedPlan:await preview(pinned)});
    assert.deepEqual(seenVisio.at(-1),['network',true,'architecture']);
    console.log('通过 扩写 Visio 固定图型、混合模式逐节指定、失败重试及非法图型拦截');
  } finally {
    visioService.drawVisio = realDraw;
  }
  reset();
  const selectedOne={...perSvg,rewriteDirection:'为本节补充可核验的要求',rewriteWords:880};
  assert.equal((await preview(selectedOne)).rows[0].words,880);
  const kb=createKnowledgeBaseStore({app,db});
  const folder=kb.createFolder('扩写条目');
  const doc=kb.createDocument({id:'ref-a',folder_id:folder.id,file_name:'方法.md',status:'success',progress:100});
  let prompt;
  for (const length of [900,1950,3050]) {
    reset();
    const source='前'.repeat(length)+'接口签名验收规则甲乙丙丁';
    kb.saveBlocks(doc.id,[{id:'block1',content:source}],[]);
    kb.saveMatchResult(doc.id,{finalItems:[{id:'item1',title:'方法',resume:'接口签名',content:source,source_block_ids:['block1']}]});
    store.updateTechnicalPlan({referenceKnowledgeDocumentIds:[doc.id]});
    respond=(_,req)=>{prompt=JSON.stringify(req.messages);return {paragraphs:['验收依据']};};
    await success({targetItemIds:[a],requirement:'核对接口签名',generationOptions:{imageQuantity:0}});
    assert(prompt.includes('规则甲乙丙丁'));
    const runtime=load().contentGenerationRuntime;
    assert(!JSON.stringify(runtime).includes('规则甲乙丙丁'));
    assert.equal(runtime.review.records[a].references[0].document,'方法.md');
  }
  const validate={targetItemIds:[b],requirement:'核对接口签名',generationOptions:{imageQuantity:0},checkReferences:true};
  const checked=await preview(validate);
  kb.updateDocument(doc.id,{status:'error',error:'模拟重新匹配失败'});
  const blocked=tasks.startContentGeneration({...project,...validate,confirmedPlan:checked});
  assert.equal(blocked.unavailableReferences[0].id,doc.id);
  assert.equal((await preview(validate)).unavailableReferences[0].name,'方法.md');
  const skipUnavailable={...validate,skipReferenceIds:[doc.id]};
  prompt='';
  await success({...skipUnavailable,confirmedPlan:await preview(skipUnavailable)});
  assert(prompt && !prompt.includes('规则甲乙丙丁'));
  assert.deepEqual(load().referenceKnowledgeDocumentIds,[doc.id]);
  const legacy=load().contentGenerationRuntime;
  store.updateTechnicalPlan({contentGenerationRuntime:{...legacy,context:{knowledgeItems:[{title:'旧版资料'}]}}});
  store.saveOutlineConfig({outlineMode:'aligned',referenceKnowledgeDocumentIds:[doc.id]});
  assert.equal(load().contentGenerationRuntime.context,undefined);
  assert.deepEqual(load().contentGenerationRuntime.review,legacy.review);
  kb.deleteDocument(doc.id);
  assert.equal((await preview(validate)).unavailableReferences[0].id,doc.id);

  // 重新生成以父节为单位处理已确认的自动子节，旧目录在整组提交前仍能导出。
  reset();
  const autoRequest={targetItemIds:[a],replaceExisting:true,generationOptions:{imageQuantity:0,
    autoSubchapters:true,subchapterCount:2,planFirst:true,minimumWords:0,enableConsistencyAudit:false}};
  const splitRequest={...autoRequest,generationOptions:{...autoRequest.generationOptions,planFirst:false}};
  const splitPlan=await preview(splitRequest);
  splitPlan.rows[0].modelPresetId='special';
  respond=(text,req,model)=>{
    assert.equal(model,'selected');
    assert.equal(req.logTitle,'方案扩写');
    tasks.pauseContentGeneration(project);
    return {paragraphs:['实施概述。'.repeat(70),'采集数据。'.repeat(70),'整理数据。'.repeat(70)]};
  };
  assert.equal((await start({...splitRequest,confirmedPlan:splitPlan})).status,'paused');
  assert.equal(load().contentGenerationRuntime.section_phases[a].prose,true);
  const splitModels=[];
  respond=(text,req,model)=>{
    assert.equal(req.logTitle,'方案扩写-下级目录');
    splitModels.push(model);
    return {headings:[{title:'采集',start:2},{title:'整理',start:3}]};
  };
  await success({resume:true});
  assert.deepEqual(splitModels,['selected']);
  // 预览页选择重写自动子节时没有逐节确认窗口，模型从单节入口传入。
  const childModels=[];
  respond=(text,req,model)=>{
    assert.equal(req.logTitle,'方案扩写-子节正文');
    childModels.push(model);
    return {paragraphs:['重写正文。'.repeat(80)]};
  };
  await success({...splitRequest,replaceExisting:false,rewriteDirection:'保留目录，补充交付依据',
    rewriteScope:'keep',rewriteModelPresetId:'special'});
  assert.deepEqual(childModels,['selected','selected']);
  reset();
  respond=(text,req)=>req.logTitle==='方案扩写-目录规划' ? {intro:'旧版上级概述。',titles:['旧接收','旧处理']}
    : {paragraphs:[text.includes('章节：旧接收')?'旧接收正文。'.repeat(60):'旧处理正文。'.repeat(60)]};
  await success({...autoRequest,confirmedPlan:await preview(autoRequest)});
  const oldIds=load().contentGenerationRuntime.section_phases[a].childIds;
  assert.equal(oldIds.length,2);
  const hand=saveExpansionChapter(load(),{anchorId:a,position:'child',title:'现场手动补充',prompt:'说明现场实际情况'});
  hand.outlineData.outline.find(it=>it.id===hand.id).content='人工确认段落。';
  store.updateTechnicalPlan({outlineData:hand.outlineData});
  const priorOutline=load().outlineData.outline;
  const disabled=await preview(autoRequest);
  assert.equal(disabled.rows[0].summary,true);
  assert.equal(disabled.rows[0].rebuild,undefined);
  // 默认重写不改变下级，取消确认也不会创建草稿。
  assert.deepEqual(load().outlineData.outline,priorOutline);
  const rebuildRequest={...autoRequest,targetItemIds:[a,...oldIds],generationOptions:{autoSubchapters:false,
    rebuildAutoSubchapters:true,minimumWords:900,contentConcurrency:4,imageQuantity:0,enableConsistencyAudit:false}};
  const rebuildPlan=await preview(rebuildRequest);
  assert.equal(rebuildPlan.rows.length,1);
  assert.equal(rebuildPlan.rows[0].summary,false);
  assert.equal(rebuildPlan.rows[0].words,900);
  assert.deepEqual(rebuildPlan.rows[0].rebuild,{titles:['旧接收','旧处理'],count:2});
  assert.equal((await preview({...rebuildRequest,generationOptions:{...rebuildRequest.generationOptions,subchapterCount:3}})).rows[0].rebuild.count,3);
  let generated=[];
  rebuildPlan.rows[0].modelPresetId='special';
  respond=(text,req,model)=>{
    assert.equal(model,'selected');
    if (req.logTitle==='方案扩写-目录规划') {
      assert.match(text,/现场手动补充/);
      assert.doesNotMatch(text,/旧接收|旧处理/);
      generated.push('目录');
      return {intro:'归'.repeat(500),titles:['新链路','新反馈']};
    }
    assert.equal(req.logTitle,'方案扩写-子节正文');
    if (text.includes('章节：新链路')) {
      generated.push('链路');
      tasks.pauseContentGeneration(project);
      return {paragraphs:['链'.repeat(200)]};
    }
    throw Error('不应在暂停后继续');
  };
  assert.equal((await start({...rebuildRequest,confirmedPlan:rebuildPlan})).status,'paused');
  assert.deepEqual(generated,['目录','链路']);
  assert.deepEqual(load().outlineData.outline,priorOutline);
  assert.match(xml(),/旧接收正文/);
  respond=()=>{throw Error('新反馈中断');};
  assert.match((await start({resume:true})).error,/新反馈中断/);
  assert.deepEqual(load().outlineData.outline,priorOutline);
  respond=(text,req,model)=>{
    assert.equal(model,'selected');
    assert.equal(req.logTitle,'方案扩写-子节正文');
    assert.match(text,/章节：新反馈/);
    generated.push('反馈');
    return {paragraphs:['馈'.repeat(200)]};
  };
  const rebuiltStats=await success({resume:true});
  assert.equal(rebuiltStats.current_words,900);
  assert.deepEqual(generated,['目录','链路','反馈']);
  const rebuilt=load(), history=rebuilt.contentGenerationRuntime.review.versions[a][0];
  assert.deepEqual(history.children.map(child=>child.id),oldIds);
  assert.deepEqual(rebuilt.outlineData.outline.map(it=>it.title),[priorOutline[0].title,priorOutline[1].title,'现场手动补充','新链路','新反馈',priorOutline.at(-1).title]);
  assert.match(xml(),/归{500}[\s\S]*人工确认段落[\s\S]*链{200}[\s\S]*馈{200}/);
  assert.doesNotMatch(xml(),/旧接收|旧处理/);
  for (const id of oldIds) {
    assert(!rebuilt.contentGenerationSections[id]);
    assert(!rebuilt.contentGenerationRuntime.review.owners[id]);
  }
  const {manageExpansion}=require('../electron/services/planExpansionReview.cjs');
  store.updateTechnicalPlan(manageExpansion(rebuilt,{action:'restore',id:a,key:history.key,includeChildren:true}).patch);
  assert.match(xml(),/旧接收正文/);
  assert.match(xml(),/人工确认段落/);
  assert.doesNotMatch(xml(),/新链路|新反馈/);
  const nested=saveExpansionChapter(load(),{anchorId:oldIds[0],position:'child',title:'人工补充的明细',prompt:'补充实际情况'});
  store.updateTechnicalPlan({outlineData:nested.outlineData});
  const protectedPlan=await preview({...rebuildRequest,targetItemIds:[a]});
  assert.deepEqual(protectedPlan.rows[0].rebuild,{titles:['旧处理'],count:1});
  respond=()=>{throw Error('不应执行旧确认');};
  assert.match((await start({...rebuildRequest,confirmedPlan:rebuildPlan})).error,/章节已发生变化/);
  assert.match(xml(),/人工补充的明细/);

  reset();
  const inserted=saveExpansionChapter(load(),{anchorId:a,position:'sibling',title:'新增设计',prompt:'说明设计'});
  store.updateTechnicalPlan({outlineData:inserted.outlineData});
  const labels=planExpansionLayout(inspectOriginalDocx(file),load().outlineData).map(row=>row.numberedTitle);
  assert.deepEqual(labels.slice(1),['1.10.1 内部信息交互设计','1.10.1-1 新增设计','1.10.2 实施方案']);
  assert(labels.every(label=>xml().includes(label)));
  assert.deepEqual(fs.readFileSync(file),original);
}
const root=fs.mkdtempSync(path.join(os.tmpdir(),'扩写确认-'));
const app=Object.assign(new (require('node:events').EventEmitter)(),{getPath:()=>root});
const database=createSqliteDatabase(app);
test(root,app,database.db).then(()=>console.log('通过：断点、逐节覆盖、概述、配图、自动目录重建和恢复、人工目录保护及手填编号。'))
  .catch(error=>{console.error(error);process.exitCode=1;})
  .finally(()=>{database.close();fs.rmSync(root,{recursive:true,force:true});});
