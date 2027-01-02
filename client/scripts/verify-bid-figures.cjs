const { reviewed } = require('./figure-review-fixture.cjs');
const { app } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict');
const figures = require('../electron/services/bidFigure.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '投标配图-'));
app.setPath('userData', dir);
app
  .whenReady()
  .then(async () => {
    // 按指定方向重写父子节，使用真实本地排版和模拟模型。
    const {Document,Paragraph,HeadingLevel,Packer} = require('docx');
    const file=path.join(dir,'交互原稿.docx');
    const original = await Packer.toBuffer(new Document({sections:[{children:[
      new Paragraph({heading:HeadingLevel.HEADING_2,text:'1.10 信息交互设计'}),new Paragraph('甲'.repeat(1631)),
      new Paragraph({heading:HeadingLevel.HEADING_3,text:'1.10.1 内部信息交互设计（模块之间的交互）'}),new Paragraph('乙'.repeat(1212)),
    ]}]}));
    fs.writeFileSync(file,original);
    const state={originalPlanFile:{sourcePath:file}};
    const workspaceStore={loadTechnicalPlan:()=>state,updateTechnicalPlan:patch=>Object.assign(state,structuredClone(patch))};
    const {prepareExpansion}=require('../electron/services/planExpansion.cjs');
    prepareExpansion(workspaceStore);
    const [parent,child]=state.outlineData.outline.map(row=>{row.content='旧版独有文字';return row.id;});
    const actors=['办公领域业务智能应用','智能应用集成框架','训练推理智算服务','模型训练推理数据管理'];
    const requirement='信息交互设计这一级，我希望就500字左右的话进行概括。内部信息交互这个三级标题，我希望围绕'+actors.join('、')+'，这四个方面之间的信息交互，说明互相之间的数据流向，同时绘制图，针对图中的每条线上的数据内容，用表进行说明';
    const entries=actors.map((from,i)=>({from,to:actors[(i+1)%4],label:'数据项'+i,detail:'数据描述'+i}));
    let parentCalls=0, drawn=0, childCalls=0;
    await require('../electron/services/planExpansionTask.cjs').runPlanExpansionTask({app,workspaceStore,updateTask:partial=>partial,
      payload:{targetItemIds:[parent,child],summaryIds:[parent],replaceExisting:true,requirement,
        generationOptions:{overviewIds:[parent],minimumWords:6000,allocation:'smart',imageQuantity:30,useSvgImages:true,tableRequirement:'moderate'}},
      aiService:{collectJsonResponse:({messages,logTitle})=>{
        if (logTitle==='配图正文复核') return reviewed({items:entries});
        const prompt=messages.map(m=>m.content).join(' ');
        assert(!prompt.includes('旧版独有文字'));
        if(logTitle==='SVG 配图'){
          assert(prompt.includes('每条线') && !prompt.includes('500字左右'));
          drawn++;
          return {title:'交互数据流向',items:entries};
        }
        assert.equal(logTitle,'方案扩写');
        if(prompt.includes('概述全文长度')){
          assert(!prompt.includes('每条线'));
          return {paragraphs:['概'.repeat(++parentCalls===1?1600:500)]};
        }
        assert(!prompt.includes('500字左右') && prompt.includes('每条线'));
        const words=Number(prompt.match(/本章新增字数目标：约 (\d+)/)[1]);
        const start=actors.join('、')+(++childCalls);
        return {paragraphs:[start+'交'.repeat(words-start.length)]};
      }}});
    const [overview,detail]=state.outlineData.outline;
    assert.equal(overview.content.length,500);
    assert.equal(overview.summarySourceWords,1631);
    assert.equal(parentCalls,2);
    assert.equal(drawn,1);
    assert.equal(state.contentGenerationRuntime.section_phases[child].targetWords,5500);
    assert(!detail.content.includes('旧版独有文字'));
    entries.forEach((row,i)=>assert(detail.content.includes(`| 0${i+1} | ${row.from} | ${row.to} | ${row.label} | ${row.detail} |`)));
    assert.deepEqual(fs.readFileSync(file),original);
    console.log('通过：概述篇幅纠偏、隔离扩写方向、四方交互绘图与逐线表。');
    // 复现旧项目重试：章节包含四个主模块和八个内部功能，旧记录固定为协作图。
    const { directionDetails, retrySvgMode } = require('../src/shared/utils/expansionDirections.mjs');
    const functions = '查询、校验、导入、导出、分析、统计、审批、归档';
    const nested = '四大模块为'+actors.join('、')+'。第一个模块内部包括'+functions+'。绘制模块之间的信息交互图及内部子模块。';
    assert.deepEqual(directionDetails(nested).participants,actors);
    assert.deepEqual(directionDetails('围绕'+actors.join('、')+'四大模块之间的信息交互').participants,actors);
    assert.equal(directionDetails('内部包括'+functions+'，绘制协作图。').participants,undefined);
    assert.equal(directionDetails('模块内部涉及'+functions+'，绘制交互图。').participants,undefined);
    assert.equal(retrySvgMode('auto','collaboration','collaboration',false,nested),'moduleExchange');
    assert.equal(retrySvgMode('scenarioPanorama','collaboration','collaboration',false,nested),'scenarioPanorama');
    assert.equal(retrySvgMode('cards','collaboration','collaboration',true,nested),'collaboration');
    const old=detail.content;
    const review=state.contentGenerationRuntime.review;
    review.figureFailures={[child]:['svg','image']};
    review.failedSvgModes={[child]:'collaboration'};
    review.figureDirections={[child]:nested};
    const retry = (svgRetries,collectJsonResponse)=>require('../electron/services/planExpansionTask.cjs').runPlanExpansionTask({
      app,workspaceStore,updateTask:partial=>partial,aiService:{collectJsonResponse},
      payload:{targetItemIds:[child],retryFiguresOnly:true,svgRetries,
        generationOptions:{useSvgImages:true,svgMode:'scenarioPanorama',imageQuantity:100,maxFiguresPerSection:2}},
    });
    const never=()=>assert.fail('请求前校验失败，不得调用模型');
    const conflict = {id:child,svgMode:'collaboration',direction:'交互参与方为'+functions};
    await assert.rejects(retry([{...conflict,id:parent}],never),/无效/);
    await assert.rejects(retry([conflict,conflict],never),/无效/);
    await assert.rejects(retry([{...conflict,svgMode:'unknown'}],never),/无效/);
    await retry([conflict],never);
    assert.match(state.contentGenerationRuntime.review.figureFailureReasons[child].svg,/8 个参与方/);
    const mixed=state.contentGenerationRuntime.review;
    assert.equal(mixed.figureDirections[child],nested);
    assert.equal(mixed.failedSvgDirections[child],conflict.direction);
    const {readSvgRetries}=require('../electron/services/planExpansionConfirmation.cjs');
    assert.equal(readSvgRetries([child],mixed,{svgMode:'auto'})[child].direction,conflict.direction);
    assert.match(state.contentGenerationTask.logs.join(' '),/每张图需要 2 至 6 个/);
    assert.equal(state.outlineData.outline[1].content,old);
    await retry([{...conflict,direction:'参与方为未见对象、其他对象'}],never);
    assert.match(state.contentGenerationRuntime.review.figureFailureReasons[child].svg,/找不到参与方/);
    let requests=0;
    await retry([{id:child,svgMode:'moduleExchange',direction:nested}],({logTitle,messages})=>{
      if (logTitle==='配图正文复核') return reviewed({items:entries});
      assert.equal(logTitle,'SVG 配图');
      assert.match(messages[0].content,/多模块信息交互图/);
      assert(messages.some(m=>m.content.includes(JSON.stringify(actors))));
      if (!requests++) return {title:'图稿',items:[{from:'甲',to:'乙'}]};
      return {title:'模块交互',modules:actors.map(label=>({label,detail:'接收、处理'})),
        items:entries.map(row=>({...row,relation:'实线'}))};
    });
    assert.equal(requests,2);
    assert.match(state.contentGenerationTask.logs.join(' '),/第 2\/3 次 · 正在渲染/);
    const finished=state.contentGenerationRuntime.review;
    assert.deepEqual(finished.figureFailures[child],['image']);
    assert.equal(finished.figureDirections[child],nested);
    assert(!finished.failedSvgDirections[child]);
    assert(!finished.failedSvgModes[child]);
    assert(!finished.figureFailureReasons[child]?.svg);
    assert(state.outlineData.outline[1].content.startsWith(old));
    assert.equal(state.outlineData.outline[0].content,overview.content);
    assert.deepEqual(fs.readFileSync(file),original);
    console.log('通过：子功能与参与方分离、旧图型覆盖、重试范围、请求前拦截、实际渲染及正文保护。');
    const payload = {
      title: '项目实施阶段',
      items: ['需求确认', '方案设计', '实施交付', '运行评估'].map((label) => ({
        label,
        detail: '核对实施依据与交付条件',
      })),
    };
    const {autoLayout, chooseLayout, createLayoutPlan} = require('../electron/services/bidFigureLayouts.cjs');
    const chapters = Array.from({length: 209}, (_,i) => ({id:String(i),title:'需求分析',content:'功能范围'}));
    const plan = figures.planLayouts(chapters);
    const assigned = chapters.map(row => plan.get(row.id));
    const counts = new Map();
    for (const [i,kind] of assigned.entries()) {
      assert.notEqual(kind, assigned[i-1]);
      counts.set(kind,(counts.get(kind)||0)+1);
    }
    assert.equal(counts.size,4);
    assert(Math.max(...counts.values())-Math.min(...counts.values()) <= 1);
    console.log('209 节同类内容图型分布',Object.fromEntries(counts));
    const concurrent = createLayoutPlan(['a','b','c']);
    concurrent.reserve('c','flow');
    concurrent.reserve('a','flow');
    assert.equal(concurrent.reserve('b','flow'),'info');
    for (const kind of ['bars','trend','share','gantt','mesh','sequence','org','cycle']) {
      assert.equal(chooseLayout(kind,[kind,kind]),kind);
    }
    const layered = figures.planLayouts(chapters.slice(0,6).map(row=>({...row,title:'总体架构'})));
    assert.deepEqual(chapters.slice(0,6).map(row=>layered.get(row.id)),
      ['architecture','exploded','architecture','exploded','architecture','exploded']);
    for (const kind of ['auto','architecture']) {
      const result = await figures.draw({app,kind,title:'总体架构',content:'系统架构',previousLayouts:['architecture'],
        aiService:{ collectJsonResponse:async req=>req.logTitle==='配图正文复核'?reviewed(payload):payload }});
      assert.equal(result.kind,kind==='auto'?'exploded':'architecture');
    }
    assert.equal(autoLayout('技术设计','按业务流程依次执行'), 'flow');
    assert.equal(autoLayout('项目组织架构'), 'org');
    assert.equal(autoLayout('部署架构'), 'modules');
    assert.equal(autoLayout('工期计划','第1至2天、第3至4天、第5至6天'), 'gantt');
    assert.notEqual(autoLayout('工期计划','阶段一、阶段二'), 'gantt');
    assert.equal(autoLayout('星形网络拓扑'), 'network');
    assert.equal(autoLayout('设备数量','甲区10台，乙区15台，丙区20台'),'bars');
    assert.equal(autoLayout('资源占比','甲区20%，乙区30%，丙区50%'),'share');
    assert.equal(autoLayout('响应趋势','首轮10ms，次轮9ms，末轮7ms'),'trend');
    assert.notEqual(autoLayout('设备数量','甲区10台'),'bars');
    for (const length of [3,4,5]) {
      const labels = Array.from({length},(_,i)=>'节点'+(i+1));
      const items = labels.map((label,i)=>({label, detail:(i===0?100-15*(length-1):15)+'%',links:[labels[(i+1)%length]]}));
      const source = items.map(row=>row.label+'：'+row.detail).join('，');
      const links = items.map(row=>row.label+'连接'+row.links[0]).join('，');
      for (const kind of ['bars','trend','share','mesh']) {
        const spec = {title:'项目数据',items};
        await assert.rejects(figures.compose(spec,kind,'software','缺少依据'));
        const svg = await figures.compose(spec,kind,'software',kind==='mesh'?links:source);
        assert((await figures.rasterize(svg)).length>5000);
      }
      await assert.rejects(figures.compose({title:'趋势',items:[...items].reverse()},'trend','software',source),/顺序/);
      items[0].detail='1%';
      await assert.rejects(figures.compose({title:'占比',items},'share','software',source+'，节点1：1%'),/100%/);
      items[0].detail='1台';
      await assert.rejects(figures.compose({title:'对比',items},'bars','software',source+'，节点1：1台'),/相同单位/);
    }
    const scenarios = { cluster:'集群部署', exploded:'分层设计', sequence:'接口调用流程', swimlane:'审批流转', rack:'机柜部署', fishbone:'故障原因分析', funnel:'筛选流程', wbs:'工作分解' };
    for (const [kind,title] of Object.entries(scenarios)) {
      assert.equal(autoLayout(title), kind);
      assert.equal(autoLayout('技术说明', title), kind);
    }
    for (const kind of [...Object.keys(scenarios),'mindmap','modules','ring','pyramid','cards']) {
      for (const length of [3,4,5]) {
        const items = Array.from({length},(_,i)=>({label:'实施阶段重点项'+i,detail:'核查'.repeat(10)}));
        const actors = items.map((_,i)=>'项目实施责任方'+i);
        items.forEach((row,i)=>Object.assign(row,{from:actors[i],to:actors[(i+1)%length],owner:actors[i]}));
        const spec = {title:'项目实施技术要求与验收控制重点事项',items};
        if (['sequence','swimlane'].includes(kind)) await assert.rejects(figures.compose(spec,kind),/参与方/);
        const svg = await figures.compose(spec,kind,'software',actors.join('、'));
        const png = await figures.rasterize(svg);
        assert(png.length>5000);
      }
    }
    for (const kind of ['info', 'diagram', 'iso']) {
      const result = await figures.draw({
        app,
        aiService: { collectJsonResponse: async req => req.logTitle === '配图正文复核' ? reviewed(payload) : payload },
        title: '测试',
        content: '测试',
        kind,
      });
      const file = path.join(dir, 'workspace', 'generated-images', result.url.split('/').pop());
      assert(fs.statSync(file).size > 5000);
      assert(!/script|href=|foreignObject/i.test(fs.readFileSync(file.replace('.png', '.svg'), 'utf8')));
      console.log(kind, file);
    }
    const svg=text=>`<svg width="1240" height="700" xmlns="http://www.w3.org/2000/svg">${text}</svg>`;
    await assert.rejects(figures.rasterize(svg('<text x="15" y="50">交付流程</text><text x="16" y="50">检查</text>')),/重叠/);
    await assert.rejects(figures.rasterize(svg('<text x="1238" y="50">截断文字</text>')),/截断/);
    const base=path.join(dir,'workspace','generated-images');
    const {nativeImage}=require('electron');
    const solid=nativeImage.createFromBitmap(Buffer.alloc(64*64*4,255),{width:64,height:64});
    fs.writeFileSync(path.join(base,'blank.png'),solid.toPNG());
    const first=fs.readdirSync(base).find(file=>file.startsWith('figure-')&&file.endsWith('.png'));
    fs.copyFileSync(path.join(base,first),path.join(base,'other.png'));
    const examples=[first,'other.png','blank.png','absent.png'].map((file,i)=>({id:String(i),title:'第'+i+'节',content:'![图示](yibiao-asset://generated-images/'+file+')'}));
    const {auditFigures}=require('../electron/services/bidFigureAudit.cjs');
    const report=await auditFigures(examples);
    assert.deepEqual(report.issues.map(row=>row.nodeId),['1','2','3']);
    assert.match(report.issues[0].reason,/重复/);
    assert.match(report.issues[1].reason,/空白/);
    assert.deepEqual(report.missing,['3']);
    assert.deepEqual((await auditFigures(examples,['1'])).issues,[],'按实际导出范围去重');
    assert.equal(figures.slots(1, 30), 1);
    assert.equal(figures.slots(12, 0), 0);
    await assert.rejects(figures.compose({ ...payload, title: '<script>' }, 'info'));
    const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
    const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
    const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');
    const db = createSqliteDatabase(app);
    try {
      const store = createTechnicalPlanStore({ app, db: db.db });
      store.updateTechnicalPlan({outlineData:state.outlineData,contentGenerationRuntime:state.contentGenerationRuntime});
      assert.equal(store.loadTechnicalPlan().outlineData.outline[0].summarySourceWords,1631,'重新读取时应保留概述替换范围');
      const previous=state.contentGenerationRuntime.review.versions[parent][0];
      const restored=require('../electron/services/planExpansionReview.cjs').manageExpansion(state,{action:'restore',id:parent,key:previous.key});
      assert.equal(restored.patch.outlineData.outline[0].summarySourceWords,undefined);
      assert.equal(restored.patch.outlineData.outline[0].content,'旧版独有文字');
      store.updateTechnicalPlan({contentGenerationRuntime:undefined});
      const outline = Array.from({ length: 4 }, (_, i) => ({
        id: String(i + 1),
        title: '平台架构' + (i + 1),
        description: '建设实施',
        children: [],
      }));
      const options = {
        useMermaidImages: false,
        useSvgImages: true,
        imageQuantity: 30,
        useHtmlImages: false,
        useAiImages: false,
        useTechnicalDiagrams: false,
        enableConsistencyAudit: false,
        contentConcurrency: 1,
        minimumWords: 0,
      };
      store.updateTechnicalPlan({
        contentGenerationOptions: options,
        outlineData: { outline, project_name: '测试' },
        globalFacts: [{ id: 'a', title: '交付', content: '分阶段实施' }],
        globalFactsTask: {
          task_id: 'facts',
          type: 'global-facts-generation',
          status: 'success',
          progress: 100,
          logs: [],
        },
      });
      let chats = 0,
        images = 0,
        imageStatus = 503;
      const aiService = {
        chat: async () => {
          chats++;
          return '系统实施包括需求、设计、开发和验收。';
        },
        collectJsonResponse: async (req) => req.logTitle==='配图正文复核'?reviewed(payload):(req.normalizer ? req.normalizer({}) : payload),
        getImageModelAvailability: () => ({ available: true }),
        generateImage: async () => {
          images++;
          throw require('../electron/utils/imageRequestError.cjs').imageRequestError(
            Object.assign(Error('模拟生图失败'), { status: imageStatus }), 'generate',
          );
        },
      };
      const run = (generationOptions) =>
        runContentGenerationTask({
          app,
          aiService,
          workspaceStore: store,
          payload: { generationOptions },
          updateTask: (partial) => ({
            task_id: 'task',
            type: 'content-generation',
            status: 'running',
            logs: [],
            ...partial,
          }),
        });
      await run(options);
      const result = store.loadTechnicalPlan();
      const body = result.outlineData.outline;
      assert.equal(
        body.filter((row) => row.content?.includes('figure-')).length,
        1,
        JSON.stringify(result.contentGenerationTask.logs.slice(-8)),
      );
      const docx = await require('../electron/services/exportService.cjs').buildDocxResult(
        {
          project_name: '测试',
          outline: body,
          documentScope: 'bid',
          exportMode: 'word-optimization',
          figureIndex: true,
        },
        { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } },
      );
      const xml = new (require('adm-zip'))(docx.buffer).readAsText('word/document.xml');
      assert.doesNotMatch(xml, /yibiao-illustration:/);
      assert.match(xml, /插图清单/);
      assert.match(xml, /图 1  项目实施阶段/);
      assert.deepEqual(docx.warnings, []);
      assert(
        new (require('adm-zip'))(docx.buffer).getEntries().some((file) => file.entryName.startsWith('word/media/')),
      );
      const check = () => figures.figureAction({ store }, { action: 'check' });
      assert.deepEqual((await check()).missing, []);
      const imagePath = require('../electron/services/exportService.cjs').resolveAssetImagePath(
        body[0].content.match(/yibiao-asset:[^)]+/)[0],
      );
      fs.renameSync(imagePath, imagePath + '.bak');
      assert.deepEqual((await check()).missing, ['1']);
      fs.renameSync(imagePath + '.bak', imagePath);
      store.saveChapterContent({ nodeId: '1', content: '已审核正文' });
      assert(store.chapterVersions('1')[0].content.includes('figure-'));
      store.updateTechnicalPlan({
        contentGenerationTask: { task_id: 'p', type: 'content-generation', status: 'paused', logs: [] },
        contentGenerationRuntime: { phase: 'generating' },
      });
      const saved = store.saveContentGenerationOptions({ ...options, contentConcurrency: 3, maxAiImages: 2 });
      assert.equal(saved.outlineData.outline[0].content, '已审核正文');
      assert.equal(saved.contentGenerationTask.status, 'paused');
      assert.equal(saved.contentGenerationRuntime.phase, 'generating');
      for (const limit of [0, 2]) {
        store.updateTechnicalPlan({
          outlineData: { outline },
          contentGenerationSections: {},
          contentGenerationPlans: {},
          contentGenerationTask: null,
        });
        images = 0;
        imageStatus = 503;
        chats = 0;
        const opts = {
          ...options,
          illustrateEverySection: true,
          imageQuantity: 100,
          useSvgImages: false,
          useAiImages: true,
          maxAiImages: limit,
        };
        await run(opts);
        assert.equal(images, limit * 3, 'HTTP 503 每张最多重试两次');
        if (limit) assert.match(store.loadTechnicalPlan().contentGenerationTask.error, /2 个小节失败/);
        const old = chats;
        const bodies = store.loadTechnicalPlan().outlineData.outline.map(item => item.content);
        images = 0;
        imageStatus = 401;
        await run(opts);
        assert.equal(images, limit, 'HTTP 401 每张只请求一次');
        assert.equal(chats, old, '重试配图不能重写正文');
        assert.deepEqual(store.loadTechnicalPlan().outlineData.outline.map(item => item.content), bodies);
      }
      for (const length of [900, 1100, 1200]) {
        store.updateTechnicalPlan({
          generationSettingsSnapshot: {minimumWords:1000,maximumWords:1000},
          outlineData: { outline: [{ id: '1', title: '测试', children: [] }] },
          contentGenerationSections: {}, contentGenerationPlans: {}, contentGenerationTask: null,
        });
        aiService.chat = async () => '测'.repeat(length);
        await run({...options, imageQuantity:0, minimumWords:1000, maximumWords:1000, wordCountRepair:true});
        const state = store.loadTechnicalPlan().contentGenerationTask;
        assert.equal(state.status,'success',JSON.stringify(state.logs.slice(-4)));
        assert.equal(Boolean(state.stats.content.word_limit_warning),length>1100);
        if(length<=1100) assert(!state.logs.some(line=>/开始正文扩写|开始逐节精简/.test(line)));
      }
      console.log('通过：SVG 生成、Word 嵌图、暂停改并发、正文历史、AI 配图限额和独立重试');
    } finally {
      db.db.close();
    }
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
