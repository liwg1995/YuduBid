// 在临时 SQLite 项目中跑真实任务调度、绘图和 Word 图片检查，只替换模型响应。
const root = require('./bid-test-directory.cjs')(__filename, '正文失败重试-');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { app } = require('electron');
app.setPath('userData', root);
const scope = { workflowKind:'technical-plan', projectId:'default' };
const original = '设计、开发、验收阶段分别核对成果。'.repeat(60);
const error = 'SVG 配图失败：拓扑连接缺少正文依据';
async function verify() {
  const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
  const store = require('../electron/services/technicalPlanStore.cjs').createTechnicalPlanStore({app,db:database.db});
  const read = () => store.loadTechnicalPlan();
  const calls = [];
  let reviewCount = 0;
  await assert.rejects(require('../electron/services/figureReview.cjs').reviewFigure(
    { collectJsonResponse: async () => ({}) }, original, { kind: 'cards', items: [] },
  ), /句号编号/);
  let pause, fail = false;
  const aiService = {
    chat: async req => {
      calls.push(req.logTitle);
      if (fail) throw Error('本地模拟写作失败');
      return '新的实施计划按阶段交付。';
    },
    collectJsonResponse: async req => {
      if (req.logTitle === '配图正文复核') {
        reviewCount++;
        return { issues: [] };
      }
      calls.push(req.logTitle);
      if (req.logTitle?.startsWith('一致性审计-')) return req.normalizer({conflicts:[]});
      if (req.logTitle==='Visio 配图') return require('../src/shared/utils/visioCatalog.mjs').visioExample('architecture');
      if (req.logTitle !== 'SVG 配图') return req.normalizer ? req.normalizer({}) : {};
      if (pause) { pause(); pause = undefined; }
      if (fail) throw Error('本地模拟配图失败');
      return {title:'阶段成果', items:['设计','开发','验收'].map(label => ({label,detail:'核对成果'}))};
    },
  };
  const service = require('../electron/services/taskService.cjs').createTaskService({app,technicalPlanStore:store,aiService});
  async function settled() {
    for (let i=0; i<600 && service.peekActiveTasks().length; i++) await delay(50);
    assert.equal(service.peekActiveTasks().length,0);
    return read();
  }
  const request = (mode, ids) => {
    const plan = read();
    return { ...scope, mode, sourceTaskId:plan.contentGenerationTask.task_id, items:ids.map(id => ({
      id, kind:mode === 'figure' ? 'svg' : 'text', svgMode:'cards', updatedAt:plan.contentGenerationSections[id]?.updated_at,
    })) };
  };
  try {
    store.importTenderMarkdown({ fileName:'演示.md',markdown:'# 实施计划' });
    const outline = Array.from({length:64}, (_,i) => ({ id:String(i+1), title:'部署环境'+(i+1), content:original+(i+1) }));
    store.updateTechnicalPlan({
      outlineData:{outline}, globalFacts:[{id:'fact',title:'范围',content:'交付'}],
      globalFactsTask:{task_id:'facts',type:'global-facts-generation',status:'success',progress:100,logs:[]},
      contentGenerationOptions:{useSvgImages:true,svgMode:'mesh',imageQuantity:1,enableConsistencyAudit:true,
        wordCountRepair:true,maximumWords:20000,layoutCheck:true},
      contentGenerationSections:Object.fromEntries(outline.map(({id}) => [id, Number(id)>62 ? {status:'error',error} : {status:'success'}])),
      contentGenerationTask:{task_id:'first',type:'content-generation',status:'error',logs:[],progress:100},
      referenceKnowledgeDocumentIds:['失效资料'],
    });
    const before = read();
    for (const invalid of [request('text',['64']),request('figure',['1']),request('figure',[]),request('figure',['63','63'])]) {
      assert.throws(() => service.retryContentGeneration(invalid));
    }
    const valid = request('figure',['63','64']);
    service.retryContentGeneration(valid);
    const out = await settled();
    assert.equal(out.contentGenerationTask.status,'success',JSON.stringify(out.contentGenerationTask.logs));
    assert.deepEqual(calls,['SVG 配图','SVG 配图']);
    assert.equal(reviewCount, 2);
    assert.deepEqual(out.outlineData.outline.slice(0,62),before.outlineData.outline.slice(0,62));
    for (const i of [62,63]) {
      const content = out.outlineData.outline[i].content;
      assert.equal(content.split('\n\n<!-- yibiao-illustration:svg -->')[0],outline[i].content);
      assert.equal(content.match(/yibiao-illustration:svg/g).length,1);
    }
    assert.equal(out.contentGenerationOptions.svgMode,'mesh');
    assert.throws(() => service.retryContentGeneration(valid));
    console.log('通过 62/64 节、超字数、失效知识库、指定两张卡片图、原稿与设置保护、重复和过期请求');
    const errors = {
      1:{status:'error',error:'正文生成失败'}, 2:{status:'error',error:'图片无法导出：资源丢失'},
      3:{status:'idle',content:''}, 4:{status:'error',error}, 5:{status:'error',error}, 6:{status:'error',error},
    };
    store.updateTechnicalPlan({contentGenerationSections:{...out.contentGenerationSections,...errors}, referenceKnowledgeDocumentIds:[]});
    assert.throws(() => service.retryContentGeneration(request('text',['2'])));
    assert.throws(() => service.retryContentGeneration(request('figure',['2'])));
    assert.throws(() => service.retryContentGeneration(request('text',['3'])));
    const start = read();
    calls.length = 0;
    fail = true;
    service.retryContentGeneration(request('text',['1']));
    const failed = await settled();
    assert.deepEqual(failed.outlineData.outline,start.outlineData.outline);
    assert.equal(failed.contentGenerationSections[1].status,'error');
    fail = false;
    service.retryContentGeneration(request('text',['1']));
    const written = await settled();
    assert.equal(written.outlineData.outline[0].content,'新的实施计划按阶段交付。',JSON.stringify(written.contentGenerationTask));
    assert.deepEqual(written.outlineData.outline.slice(1),start.outlineData.outline.slice(1));
    assert.equal(written.contentGenerationSections[3].status,'idle');
    assert.equal(written.contentGenerationSections[4].error,error);
    assert.equal(written.contentGenerationTask.status,'success',written.contentGenerationTask.error);
    assert.equal(written.contentGenerationTask.progress,100);
    assert.deepEqual(written.contentGenerationTask.stats.content.document,{total:64,succeeded:59,failed:4,pending:1});
    assert.equal(calls.filter(call=>call?.startsWith('正文生成-1-')).length,2);
    assert(!calls.some(call=>/审计|配图|精简|补写/.test(call)),JSON.stringify(calls));
    console.log('通过 仅写失败正文、失败保留旧稿、所选重试成功且全文统计保留其他失败项与空白节');
    fail = true;
    service.retryContentGeneration(request('figure',['4']));
    const missed = await settled();
    assert.deepEqual(missed.outlineData.outline,written.outlineData.outline);
    assert.match(missed.contentGenerationSections[4].error,/SVG 配图失败/);
    fail = false;
    calls.length=0;
    pause = () => service.pauseContentGeneration(scope);
    service.retryContentGeneration(request('figure',['4','5','6']));
    const paused = await settled();
    assert.equal(paused.contentGenerationTask.status,'paused');
    const completed = paused.contentGenerationRuntime.failureRetry.completed;
    assert(completed.length>0 && completed.length<3);
    assert.equal(paused.contentGenerationTask.progress,Math.round(completed.length/3*100));
    service.startContentGeneration({...scope,resume:true});
    const resumed = await settled();
    assert.equal(calls.length,3);
    assert.equal(resumed.contentGenerationTask.stats.content.retry_completed,3);
    assert.equal(resumed.contentGenerationTask.status,'success',resumed.contentGenerationTask.error);
    assert.deepEqual(resumed.contentGenerationTask.stats.content.document,{total:64,succeeded:62,failed:1,pending:1});
    assert.equal(resumed.contentGenerationRuntime,undefined);
    for (const id of [4,5,6]) assert.equal(resumed.contentGenerationSections[id].status,'success');
    assert.equal(resumed.contentGenerationSections[2].status,'error');
    assert.equal(resumed.contentGenerationSections[3].status,'idle');
    console.log('通过 补图失败保留正文、暂停恢复只补剩余图片、不重复插图');
    calls.length = 0;
    store.updateTechnicalPlan({
      contentGenerationOptions:{...resumed.contentGenerationOptions, imageQuantity:0, wordCountRepair:false, layoutCheck:false},
      contentGenerationSections:{...resumed.contentGenerationSections,
        2:{status:'error',error:'AI 配图失败：接口不可用'}, 3:{status:'error',error:'正文生成失败',content:''}},
    });
    const ai = request('figure',['2']);
    ai.items[0] = {...ai.items[0], kind:'ai', svgMode:undefined};
    service.retryContentGeneration(ai);
    const skipped = await settled();
    assert.match(skipped.contentGenerationSections[2].error,/生图模型不可用/);
    assert.equal(skipped.contentGenerationSections[2].content,original+'2');
    assert.equal(calls.length,0);
    service.startContentGeneration(scope);
    const full = await settled();
    assert.equal(full.contentGenerationTask.stats.content.retry_mode,undefined);
    assert(calls.some(call => call?.startsWith('一致性审计-')));
    assert(calls.some(call => call?.startsWith('正文生成-3-')));
    assert(!calls.some(call => call?.startsWith('正文生成-2-')));
    console.log('通过 不可用生图模型不触发写作，完整继续仍生成空缺正文并执行审计');
    const last = read();
    store.updateTechnicalPlan({contentGenerationSections:{...last.contentGenerationSections,
      1:{status:'error',error:'Visio 配图失败：图型不符',content:last.outlineData.outline[0].content}}});
    const retryVisio=request('figure',['1']);
    Object.assign(retryVisio.items[0],{kind:'visio',visioMode:'wrong'});
    assert.throws(()=>service.retryContentGeneration(retryVisio),/有效的 Visio/);
    calls.length=0;
    retryVisio.items[0].visioMode='architecture';
    service.retryContentGeneration(retryVisio);
    const fixed=await settled();
    assert.deepEqual(calls,['Visio 配图']);
    assert.match(fixed.outlineData.outline[0].content,/yibiao-illustration:visio/);
    assert.equal(fixed.contentGenerationSections[1].status,'success');
    assert.equal(fixed.contentGenerationOptions.imageQuantity,0);
    console.log('通过 仅重试失败 Visio 时指定图型，保留禁用全篇配图的设置');
  } finally { database.close(); }
}
app.whenReady().then(verify).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
