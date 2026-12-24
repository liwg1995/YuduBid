const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Document, Packer, Paragraph, HeadingLevel } = require('docx');
const { prepareExpansion, saveExpansionChapter } = require('../electron/services/planExpansion.cjs');
const { runPlanExpansionTask } = require('../electron/services/planExpansionTask.cjs');
const { manageExpansion } = require('../electron/services/planExpansionReview.cjs');
const { expansionWords, repeatedParagraphs } = require('../src/shared/utils/expansionText.mjs');

async function verify() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'扩写复核-'));
  try {
    const file = path.join(root,'中文原稿.docx');
    const doc = new Document({ sections:[{children:['系统架构','背景'].flatMap(text=>[
      new Paragraph({text,heading:HeadingLevel.HEADING_1}),new Paragraph('原文'),
    ])}] });
    fs.writeFileSync(file,await Packer.toBuffer(doc));
    let state = {originalPlanFile:{sourcePath:file},workflowKind:'existing-plan-expansion'};
    const store = {
      loadTechnicalPlan:()=>structuredClone(state),
      updateTechnicalPlan:patch=>structuredClone(Object.assign(state,structuredClone(patch))),
    };
    prepareExpansion(store);
    const base = structuredClone(state);
    const reset = () => { state = structuredClone(base); };
    const ids = state.outlineData.outline.map(item=>item.id);
    const id = ids[0];
    const outline = () => state.outlineData.outline;
    const manage = input => store.updateTechnicalPlan(manageExpansion(state,input).patch);
    const run = (payload,collectJsonResponse,taskControl={}) => runPlanExpansionTask({
      workspaceStore:store, aiService:{collectJsonResponse}, updateTask:partial=>partial, payload,taskControl,
    });
    // 模型即使返回了能解析的 JSON，也可能明确标记正文因长度限制被截断。
    const originalFetch = global.fetch;
    try {
      let calls = 0;
      global.fetch = async () => {
        calls++;
        const content = JSON.stringify({paragraphs:['不完整的模型输出。'.repeat(100)]});
        return new Response(JSON.stringify({choices:[{message:{content},finish_reason:'length'}]}),
          {headers:{'content-type':'application/json'}});
      };
      const configStore = {load:()=>({text_model_provider:'custom', model_name:'样本模型',
        api_key:'fixture', base_url:'https://model.invalid/v1'})};
      const ai = require('../electron/services/aiService.cjs').createAiService({app:{getPath:()=>root},configStore});
      outline()[0].content = '人工核定的旧稿。';
      const before = structuredClone(outline());
      await assert.rejects(run({targetItemIds:[id],rewriteDirection:'补充验收步骤',generationOptions:{imageQuantity:0}},
        request=>ai.collectJsonResponse(request)), /截断|上限/);
      assert.equal(calls,1);
      assert.deepEqual(outline(),before);
      assert.match(state.contentGenerationSections[id].error,/截断|上限/);
      await run({resume:true},()=>({paragraphs:['重新生成完整正文。'.repeat(60)]}));
      assert.match(outline()[0].content,/重新生成完整正文/);
      assert.doesNotMatch(outline()[0].content,/不完整的模型输出/);

      // 第二个子节截断后不提交半份目录，继续时复用已保存的规划和第一节。
      reset();
      const original = structuredClone(outline());
      let child = 0;
      await assert.rejects(run({targetItemIds:[id],generationOptions:{
        autoSubchapters:true,subchapterCount:2,planFirst:true,imageQuantity:0,
      }},request=>{
        if (request.logTitle==='方案扩写-目录规划') {
          assert.equal(request.fail_on_truncated_output,true);
          return {intro:'总述',titles:['准备','实施']};
        }
        if (++child===1) return {paragraphs:['第一节的完整草稿']};
        return ai.collectJsonResponse(request);
      }), /截断|上限/);
      assert.deepEqual(outline(),original);
      assert.equal(calls,2);
      const retried = [];
      await run({resume:true},request=>{
        retried.push(request.logTitle);
        return {paragraphs:['第二节的完整草稿']};
      });
      assert.deepEqual(retried,['方案扩写-子节正文']);
      assert.deepEqual(outline().slice(1,3).map(item=>item.content),['第一节的完整草稿','第二节的完整草稿']);
    } finally {
      global.fetch = originalFetch;
      reset();
    }
    // 单节预览允许第一次扩写，不受其他勾选章节和已有插图影响。
    for (const picture of ['', '![现场图](yibiao-asset://generated-images/photo.png)\n\n*图：现场图*']) {
      reset();
      outline()[0].content=picture;
      const second=structuredClone(outline()[1]);
      const original=outline()[0].description;
      let prompt='';
      await run({targetItemIds:[id],rewriteDirection:'补充上线验收指标',generationOptions:{imageQuantity:0}},
        request=>{prompt+=JSON.stringify(request.messages);return {paragraphs:['新增验收步骤。'.repeat(100)]};});
      assert.match(prompt,/补充上线验收指标/);
      assert.match(outline()[0].content,/新增验收步骤/);
      assert.equal(outline()[0].description,original);
      assert.equal(outline()[0].content.split('photo.png').length,picture ? 2 : 1);
      assert.deepEqual(outline()[1],second);
    }
    reset();
    // 只重写扩写部分，原稿图片的替换标识不进入提示词且只保留一份。
    const override='<!-- yibiao-illustration:svg_52_'+'a'.repeat(64)+' -->\n![路线](yibiao-asset://generated-images/figure-abc.png)';
    assert.equal(require('../src/shared/utils/expansionText.mjs').expansionWords(override),0);
    outline()[0].content='过去的扩写内容\n\n'+override;
    await run({targetItemIds:[id],rewriteDirection:'补充测试',generationOptions:{imageQuantity:0}},
      request=>{assert.doesNotMatch(JSON.stringify(request.messages),/svg_52_/);return {paragraphs:['重写后的验收正文。'.repeat(100)]};});
    assert.equal(outline()[0].content.split(override).length,2);
    reset();
    // 重新生成时旧扩写稿不占新预算，暂停恢复后继续使用同一份分配。
    outline()[0].content = '旧'.repeat(800);
    const replace = {targetItemIds:ids, replaceExisting:true, generationOptions:{minimumWords:1000}};
    let requests = 0;
    await run(replace,()=>{requests++;return {paragraphs:['甲'.repeat(300)]};},{isPauseRequested:()=>requests>0});
    assert.equal(state.contentGenerationTask.stats.content.current_words,300);
    assert.equal(outline()[0].content.length,800);
    await run({resume:true},()=>({paragraphs:[++requests===2?'乙'.repeat(200):'丙'.repeat(500)]}));
    assert.equal(state.contentGenerationTask.stats.content.current_words,1000);
    assert.equal(state.contentGenerationTask.stats.content.minimum_words,1000);
    reset();
    const largeFile = path.join(root,'多节原稿.docx');
    const largeDoc = new Document({sections:[{children:Array.from({length:600},(_,i)=>[
      new Paragraph({text:'小节'+i,heading:HeadingLevel.HEADING_1}),
      new Paragraph('字'.repeat(i<381 ? 17 : 16)),
    ]).flat()}]});
    fs.writeFileSync(largeFile,await Packer.toBuffer(largeDoc));
    state = {originalPlanFile:{sourcePath:largeFile},workflowKind:'existing-plan-expansion'};
    prepareExpansion(store);
    const targetItemIds = outline().map(item=>item.id);
    assert.equal(targetItemIds.length,600);
    await run({targetItemIds,replaceExisting:true,generationOptions:{minimumWords:400000,allocation:'smart'}},
      ()=>{throw Error('不应请求模型');},{isPauseRequested:()=>true});
    const stats = state.contentGenerationTask.stats.content;
    assert.equal(stats.minimum_words,400000);
    assert.equal(stats.minimum_words-stats.current_words,400000);
    const assigned = Object.values(state.contentGenerationRuntime.section_phases).reduce((sum,phase)=>sum+phase.targetWords,0);
    assert.equal(assigned,400000);
    let active = 0, peak = 0;
    await run({targetItemIds:targetItemIds.slice(0,12),generationOptions:{contentConcurrency:10,maxAiImages:80,maxHtmlImages:55}},async()=>{
      peak = Math.max(peak,++active);
      await new Promise(resolve=>setTimeout(resolve,10));
      active--;
      return {paragraphs:['并发扩写验证']};
    });
    assert.equal(peak,10);
    assert.equal(state.contentGenerationOptions.contentConcurrency,10);
    assert.equal(state.contentGenerationOptions.maxAiImages,80);
    assert.equal(state.contentGenerationOptions.maxHtmlImages,55);
    reset();
    await run({targetItemIds:ids,generationOptions:{tableRequirement:'heavy'}},()=>({
      paragraphs:['保留业务流程正文'],tables:[{headers:['阶段','责任人'],rows:[['验收']]},{headers:['备注']},null],
    }));
    assert.equal(state.contentGenerationTask.status,'success');
    for (const item of outline()) {
      assert(item.content.includes('保留业务流程正文'));
      assert(item.content.includes('| 验收 |  |'));
      assert(item.content.includes('| 备注 |'));
    }
    reset();
    let calls = 0;
    const batch = {targetItemIds:ids,generationOptions:{minimumWords:1004,contentConcurrency:1}};
    await run(batch,()=>{calls++;return {paragraphs:['甲'.repeat(300)]};},{isPauseRequested:()=>calls>0});
    assert.equal(state.contentGenerationTask.status,'paused');
    assert.deepEqual(ids.map(key=>state.contentGenerationRuntime.section_phases[key].targetWords),[500,500]);
    await run({resume:true},()=>({paragraphs:[++calls===2?'乙'.repeat(200):'丙'.repeat(500)]}));
    assert.equal(calls,3);
    assert.equal(state.contentGenerationTask.status,'success');
    outline()[1].content='乙'.repeat(350);
    await run({resume:true},()=>({paragraphs:['丁'.repeat(150)]}));
    assert.equal(expansionWords(outline()[1].content),500,'旧快照全完成但不足字数时可追加补写');
    assert.equal(expansionWords('正文\n\n![图](yibiao-asset://abc)\n\n```mermaid\nA-->B\n```\n| -- | -- |'),2);
    assert.equal(repeatedParagraphs(ids.map(id=>({id,content:'重复'.repeat(40)}))).size,2);
    reset();
    for (const planFirst of [false,true]) {
      reset();
      outline()[0].content='上一版独有措辞';
      const calls=[];
      await run({targetItemIds:[id],replaceExisting:true,requirement:'突出现场测试',
        generationOptions:{autoSubchapters:true,planFirst,subchapterCount:planFirst ? 2 : undefined,enableConsistencyAudit:true}},
        request=>{
          const text=request.messages[0].content;
          calls.push(request.logTitle);
          assert(!text.includes('上一版独有措辞'));
          if (request.logTitle==='方案扩写-一致性审计') {
            assert(text.includes('原文') && text.includes('现场测试结果'));
            return {conflicts:[]};
          }
          assert(text.includes('突出现场测试'),request.logTitle);
          if (request.logTitle==='方案扩写-目录规划') return {intro:'新概述',titles:['准备','检查']};
          // 600 字分给两个子节，模拟响应要覆盖各自的预算，否则下一轮会重复返回同一段。
          if (request.logTitle==='方案扩写-子节正文') return {paragraphs:[('现场测试结果'+calls.length).repeat(50)]};
          if (request.logTitle==='方案扩写-下级目录') return {headings:[{title:'准备',start:2},{title:'检查',start:3}]};
          return {paragraphs:['新概述','现场测试准备','现场测试结果']};
        });
      assert.equal(calls.at(-1),'方案扩写-一致性审计');
      assert.equal(outline()[0].content,'新概述');
      assert.deepEqual(outline().slice(1,3).map(item=>item.title),['准备','检查']);
      assert.equal(state.contentGenerationRuntime.review.versions[id][0].content,'上一版独有措辞');
      assert.match(state.contentGenerationTask.logs.at(-1),/一致性审计完成 1 节.*已创建 2 个/);
    }
    reset();
    const added = saveExpansionChapter(state,{position:'child',anchorId:id,title:'应用集成',prompt:'说明接口接入'});
    state.outlineData = added.outlineData;
    outline()[0].content='旧版父节';
    outline()[1].content='旧版子节';
    const { expansionScope, isOverviewTitle } = require('../src/shared/utils/expansionChapterLabels.mjs');
    for (const title of ['1.1 概述','总体概况','软件系统概述（试验环境）','建设内容简介'])
      assert.equal(isOverviewTitle(title),true,title);
    assert.equal(isOverviewTitle('概述编写要求'),false);
    const sample = [{id:'a',description:'',content:''},{id:'b',description:'目录提示词',expansionLevel:2},{id:'c',description:'正文'}];
    const selection = (mode,overrides,existingMode) => expansionScope(sample,[{level:1},{level:2},{level:3}],['a','b','c'],mode,overrides,existingMode);
    assert.deepEqual(selection('auto').targets,['a','b','c']);
    assert.deepEqual(selection('auto',{b:'skip'}).targets,['a','c']);
    assert.deepEqual(selection('all').targets,['a','b','c']);
    assert.deepEqual(selection('leaves',{a:'write'}).targets,['a','c']);
    sample[1].content='旧概述';
    assert.deepEqual(selection('auto').targets,['a','b','c']);
    assert.deepEqual(selection('auto',{},'skip').targets,['a','c']);
    assert.equal(selection('auto').originalWords,2);
    assert.equal(selection('auto',{},'auto').replacedOverviewWords,3);
    assert.equal(selection('auto',{},'append').replacedOverviewWords,0);
    const beforeOverview = structuredClone(state);
    const overviewOptions = {minimumWords:3002,overviewIds:[id],allocation:'smart',autoSubchapters:true,contentConcurrency:1};
    const overviewBatch = {targetItemIds:[id,added.id],replaceExisting:true,generationOptions:overviewOptions};
    let parentDone = false;
    await run(overviewBatch, request=>{
      assert.equal(request.logTitle,'方案扩写');
      assert.match(request.messages[0].content,/只写精炼的概述.*应用集成/);
      assert.match(request.messages[0].content,/约 500 字/);
      parentDone=true;
      return {paragraphs:['总'.repeat(500)]};
    },{isPauseRequested:()=>parentDone});
    assert.deepEqual([id,added.id].map(key=>state.contentGenerationRuntime.section_phases[key].targetWords),[500,2502]);
    await run({resume:true},request=>{
      assert.equal(request.logTitle,'方案扩写');
      assert(!request.messages[0].content.includes('只写精炼的概述'));
      return {paragraphs:['详'.repeat(2502)]};
    });
    assert.equal(outline()[0].content.length,500);
    assert.equal(outline()[1].content.length,2502);
    state=structuredClone(beforeOverview);
    await run({...overviewBatch, generationOptions:{...overviewOptions,allocation:'manual'},
      sectionOptions:{[id]:{words:450,direction:''},[added.id]:{words:1200,direction:''}}},
      ()=>assert.fail('不应请求模型'),{isPauseRequested:()=>true});
    assert.deepEqual([id,added.id].map(key=>state.contentGenerationRuntime.section_phases[key].targetWords),[450,1200]);
    state=beforeOverview;
    const mixed = {targetItemIds:[id,added.id],replaceExisting:true,requirement:'明确验收方式',
      generationOptions:{contentConcurrency:2,autoSubchapters:true,enableConsistencyAudit:false,tableRequirement:'heavy'}};
    await run(mixed, async request=>{
      const text = request.messages[0].content;
      assert.match(text,/明确验收方式/);
      assert.doesNotMatch(text,/旧版父节|旧版子节/);
      if (request.logTitle==='方案扩写-下级目录') return {headings:[{title:'准备',start:2},{title:'验证',start:3}]};
      assert.equal(request.logTitle,'方案扩写','关闭审计不发起核验请求');
      assert.match(text,/补充表格设置：heavy/);
      const child = text.includes('说明接口接入');
      if (!child) await new Promise(resolve=>setTimeout(resolve,5));
      return {paragraphs:[child?'新子节':'新父节','准备数据','验证结果'],tables:[{headers:['项目'],rows:[['通过']]}]};
    });
    assert.deepEqual(outline().map(item=>item.content.split('\n')[0]),['新父节','新子节','准备数据','验证结果','准备数据','验证结果','']);
    assert.equal(outline()[1].id,added.id);
    assert.equal(outline().filter(item=>item.content.includes('| 通过 |')).length,2);
    assert.equal(state.contentGenerationRuntime.review.owners[outline()[2].id],added.id);
    assert.equal(state.contentGenerationRuntime.review.owners[outline()[4].id],id);
    reset();
    const split = {targetItemIds:[id],generationOptions:{autoSubchapters:true,subchapterCount:2}};
    const sections = prefix => async request=>request.logTitle==='方案扩写' ?
      {paragraphs:[prefix+'概述',prefix+'准备',prefix+'检查']} :
      {headings:[{title:prefix+'准备',start:2},{title:prefix+'检查',start:3}]};
    await run(split,sections('旧'));
    const manual = saveExpansionChapter(state,{position:'child',anchorId:id,title:'手动',prompt:'人工维护'});
    state.outlineData=manual.outlineData;
    await run({...split,rewriteScope:'tree',rewriteDirection:'调整方向'},sections('新'));
    assert.deepEqual(outline().map(item=>item.title),['系统架构','手动','新准备','新检查','背景']);
    const version = state.contentGenerationRuntime.review.versions[id][0];
    manage({action:'restore',id,key:version.key,includeChildren:true});
    assert.deepEqual(outline().map(item=>item.title),['系统架构','手动','旧准备','旧检查','背景']);
    assert.equal(outline()[0].content,'旧概述');
    manage({action:'down',id:manual.id});
    assert.equal(outline()[2].id,manual.id);
    manage({action:'delete',id:manual.id});
    assert.throws(()=>manage({action:'delete',id}),/原稿/);
    manage({action:'merge',id:outline()[1].id});
    assert(outline()[0].content.includes('旧准备'));
    reset();
    let childCalls = 0;
    await run({...split,generationOptions:{...split.generationOptions,planFirst:true}},async request=>{
      if (request.logTitle==='方案扩写-目录规划') return {intro:'总述',titles:['准备','实施']};
      return {paragraphs:[`子节${++childCalls}`]};
    },{isPauseRequested:()=>childCalls===1});
    assert.equal(outline().length,2);
    await run({resume:true},async request=>{
      assert.equal(request.logTitle,'方案扩写-子节正文');
      return {paragraphs:[`子节${++childCalls}`]};
    });
    assert.equal(childCalls,2);
    const children=outline().slice(1,3).map(item=>item.id);
    await run({...split,rewriteDirection:'重写',rewriteScope:'keep'},()=>({paragraphs:['重写'.repeat(70) + (++childCalls)]}));
    assert.deepEqual(outline().slice(1,3).map(item=>item.id),children);
    reset();
    const requested=[];
    await assert.rejects(run({targetItemIds:[id],generationOptions:{useMermaidImages:true,enableConsistencyAudit:true}},request=>{
      requested.push(request.logTitle);
      if (request.logTitle==='方案扩写') return {paragraphs:['冲突正文']};
      if (request.logTitle==='方案扩写-Mermaid图') return {needed:false};
      throw Error('模拟核验失败');
    }),/模拟核验失败/);
    await run({resume:true},request=>{
      requested.push(request.logTitle);
      return {conflicts:[{reference:'原文',addition:'冲突正文',reason:'模拟冲突'}]};
    });
    assert.deepEqual(requested,['方案扩写','方案扩写-Mermaid图','方案扩写-一致性审计','方案扩写-一致性审计']);
    assert(state.contentGenerationSections[id].error.includes('模拟冲突'));
    manage({id,action:'accept'});
    assert(!state.contentGenerationSections[id].error);
    reset();
    const figures = require('../electron/services/bidFigure.cjs');
    const draw = figures.draw;
    try {
      const options = {figureIndex:true,useSvgImages:true,svgMode:'flow',figureTheme:'software'};
      figures.draw = async()=>{throw Error('模拟绘图失败')};
      await run({targetItemIds:[id],generationOptions:options},()=>({paragraphs:['应保留的正文']}));
      assert.equal(state.contentGenerationTask.status,'success');
      assert.equal(state.contentGenerationOptions.figureIndex,true);
      assert.deepEqual(state.contentGenerationRuntime.review.figureFailures[id],['svg']);
      const savedText=outline()[0].content;
      assert(savedText.includes('应保留的正文'));
      let draws=0;
      figures.draw=async({kind,theme})=>({url:'yibiao-asset://generated-images/'+kind+'-'+theme+(++draws)+'.png',title:'业务图'});
      await run({targetItemIds:[id],retryFiguresOnly:true,generationOptions:options},()=>assert.fail('重试配图不应生成正文'));
      assert(outline()[0].content.startsWith(savedText));
      assert.equal(draws,1);
      assert.equal(state.contentGenerationRuntime.review.figureFailures[id],undefined);
      reset();
      await assert.rejects(run({targetItemIds:[id],generationOptions:{...options,enableConsistencyAudit:true}},request=>{
        if(request.logTitle==='方案扩写')return {paragraphs:['跨断点保留正文']};
        throw Error('核验中断');
      }),/核验中断/);
      await run({resume:true,applyChanges:true,generationOptions:{...options,svgMode:'cycle',figureTheme:'service'}},()=>assert.fail('不应重写正文'));
      assert(outline()[0].content.includes('cycle-service'));
      assert(!outline()[0].content.includes('flow-software'));
      assert.equal(draws,3);
      reset();
    } finally {figures.draw=draw;}
    const {augmentExpansion,normalizeExpansionOptions,countFigures}=require('../electron/services/planExpansionOptions.cjs');
    assert.equal(normalizeExpansionOptions({maxFiguresPerSection:7}).maxFiguresPerSection,7);
    assert.throws(()=>normalizeExpansionOptions({maxFiguresPerSection:0}),/每节配图上限/);
    assert.throws(()=>normalizeExpansionOptions({contentConcurrency:1.5}),/扩写并发速度/);
    const guardOptions={useTechnicalDiagrams:true,useAiImages:true,maxAiImages:1};
    const guard={item:{title:'测试'},content:'原内容',index:0,stopped:()=>false,
      aiService:{getImageModelAvailability:()=>({available:false}),collectJsonResponse:()=>assert.fail('不可用的配图不应发出请求')}};
    assert.equal((await augmentExpansion({...guard,options:guardOptions})).content,'原内容');
    assert.equal((await augmentExpansion({...guard,options:{useSvgImages:true,imageQuantity:0}})).content,'原内容');
    const existing='![图](yibiao-asset://generated-images/old.png)';
    assert.equal((await augmentExpansion({...guard,content:existing,options:{useMermaidImages:true,maxFiguresPerSection:1}})).content,existing);
    const flow = '  ~~~mermaid\r\ngraph LR\r\nA-->B\r\n  ~~~';
    assert.equal(countFigures(flow),1);
    assert.equal(countFigures('~~~text\n'+existing+'\n<img src="demo.png">\n~~~'),0);
    assert.equal(countFigures(flow+'\n'+existing),2);
    const {figureBlocks, illustrationBlocks, expansionArtwork}=require('../src/shared/utils/figureDocument.mjs');
    for (const example of ['~~~text\n'+existing+'\n~~~', '\x60'+existing+'\x60', '\\'+existing, '\x60<img src="demo.png">\x60']) {
      assert.equal(countFigures(example),0,example);
      assert.equal(expansionArtwork(example).removed,0);
      const doc = example+'\n'+existing;
      const blocks = figureBlocks(doc);
      assert.equal(blocks.length,1);
      assert.equal(blocks[0].index,0);
      assert.equal(blocks[0].start,example.length+1);
      assert.equal(illustrationBlocks(doc+'\n'+flow).length,2);
    }
    assert.equal((await augmentExpansion({...guard,content:flow,options:{useMermaidImages:true,maxFiguresPerSection:1}})).content,flow);
    const fifth = await augmentExpansion({
      ...guard, content:existing.repeat(4),
      options:normalizeExpansionOptions({useTechnicalDiagrams:true,maxFiguresPerSection:5}),
      configStore:{load:()=>({skill_settings:{skills:{'technical-diagram':{enabled:true}}}})},
      aiService:{collectJsonResponse:async()=>({needed:true,diagram:{nodes:[{id:'a'},{id:'b'}],arrows:[{from:'a',to:'b'}]}})},
      technicalDiagramService:{generateDiagram:async()=>({asset_url:'yibiao-asset://generated-images/fifth.png'})},
    });
    assert.equal(countFigures(fifth.content),5);
    await run(batch,()=>({paragraphs:['未完成']}),{isStopRequested:()=>true});
    assert.equal(state.contentGenerationTask.status,'stopped');
    console.log('通过：断点分配、缺字补写、正文统计、目录保护、历史恢复、子节分步生成、核验与配图断点、停止。');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
verify().catch(error=>{ console.error(error); process.exitCode=1; });
