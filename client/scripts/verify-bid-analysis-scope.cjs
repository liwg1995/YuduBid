// 临时 SQLite 工作区和固定模型响应。对照主进程任务、两套页面实际渲染项与恢复进度。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
if (!process.versions.electron) {
  const child = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE:'1' }, stdio:'inherit',
  });
  process.exit(child.status ?? 1);
}
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runBidAnalysisTask, getBidAnalysisTasks } = require('../electron/services/bidAnalysisTask.cjs');
const { createBusinessTemplateService } = require('../electron/services/businessTemplateService.cjs');
const { scoringRules } = require('../src/shared/utils/scoringRules.mjs');
const { Document, Paragraph, HeadingLevel, Packer } = require('docx');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

function component(file, stubs) {
  const source = path.resolve(__dirname, '../src/features/technical-plan/', file);
  const local = createRequire(source);
  const { outputText } = ts.transpileModule(fs.readFileSync(source,'utf8'), {compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,
  }});
  const exports = {};
  new Function('exports','require',outputText)(exports, id => stubs[id] ?? local(id));
  return exports;
}
function verifyPages() {
  const workflow = component('services/bidAnalysisWorkflow.ts', { '../../../shared/prompts':{} });
  let appearance;
  const Page = component('pages/BidAnalysisPage.tsx', {
    '../services/bidAnalysisWorkflow':workflow, './modernBidAnalysis.css':{},
    '../../../shared/ui':{useAppDialog:()=>({}),useToast:()=>({})},
    '../../../shared/uiAppearance':{getStoredUiAppearance:()=>appearance},
    '../../../shared/ui/ActivityWaiting':{}, '../../../shared/ui/TaskProgressSummary':{},
  }).default;
  for (const scope of ['technical','business','complete']) {
    for (const mode of ['key','full']) {
      const definitions = getBidAnalysisTasks(mode, scope);
      const expected = definitions.map(task=>task.id);
      assert.deepEqual(workflow.getBidAnalysisTasks(mode,scope).map(task=>task.id),expected);
      assert.equal(expected.length, mode==='full' ? 18 : {technical:5,business:6,complete:7}[scope]);
      for (appearance of ['classic','modern']) {
        const html = renderToStaticMarkup(createElement(Page,{generationScope:scope,mode,tasks:{},hasTenderFile:true,progress:0}));
        const labels = [...html.matchAll(/<button[^>]*>(?:<span>)?<strong>([^<]+)<\/strong>/g)].map(match=>match[1]);
        assert.deepEqual(labels.sort(),definitions.map(task=>task.label).sort());
        if (scope==='business' && mode==='key') assert.doesNotMatch(html,/技术评分/);
      }
    }
  }
  console.log('守矩、启象三种范围的关键项和完整解析共 12 种列表与后台一致');
}

const business = '【评分项名称】：类似业绩\n【权重/分值】：10分\n【评分标准】：须提供合同，缺少签署页扣2分。\n【数据来源】：招标文件第8页\n通用评分说明：按表后说明核实。';
async function verifyScope(root, scope) {
  const app = {getPath:()=>path.join(root,scope),once(){}};
  const db = createSqliteDatabase(app);
  try {
    const fileService = {async pickTenderFiles(dir) {
      const fileName = '补充附件.md';
      const source = path.join(dir,fileName);
      fs.writeFileSync(source,'# 授权委托书\n仅附件才有的内容','utf8');
      return [{fileName, textPath:source, source, parserLabel:'本地'}];
    }};
    const store = createTechnicalPlanStore({app,db:db.db,fileService});
    store.importTenderMarkdown({fileName:'标段一.pdf',markdown:'# 投标函\n投标人：____\n\n# 评分表\n类似业绩 10 分'});
    store.updateTechnicalPlan({contentGenerationOptions:{bidGenerationScope:scope}});
    const calls = [];
    const run = () => runBidAnalysisTask({
      workspaceStore:store,payload:{mode:'key'},updateTask:patch=>({task_id:'sample',type:'bid-analysis',logs:[],...patch}),
      aiService:{
        async collectJsonResponse(req) {
          const task = getBidAnalysisTasks('full').find(row=>req.schemaName.endsWith('-'+row.id));
          calls.push(task.id);
          return Object.fromEntries(task.fields.map(id=>[id,'原文未明确']));
        },
        async chat(req) {
          const task = getBidAnalysisTasks('full').find(row=>'招标解析-'+row.label===req.logTitle);
          calls.push(task.id);
          if (task.id==='businessScoring') {
            for (const text of ['【权重/分值】','【评分标准】','【数据来源】','扣分','证明材料','表后说明','投标承诺']) assert(req.messages.at(-1).content.includes(text));
            return business;
          }
          return '原文未提及';
        },
      },
    });
    await run();
    const state = store.loadTechnicalPlan();
    assert.equal(state.bidAnalysisProgress,100);
    assert.equal(state.bidAnalysisTask.status,'success',state.bidAnalysisTask.error);
    assert.equal(calls.includes('techRequirements'),scope!=='business');
    assert.equal(calls.includes('businessScoring'),scope!=='technical');
    assert.equal(calls.includes('responseFileRequirements'),scope!=='technical');
    if (scope!=='technical') {
      const rules=scoringRules(state.bidAnalysisTasks.businessScoring.content);
      assert.equal(rules.length,1);
      assert.match(rules[0].standard,/缺少签署页扣2分/);
      store.updateTechnicalPlan({bidAnalysisTasks:{businessScoring:{status:'error',content:''}}});
      assert.equal(store.loadTechnicalPlan().bidAnalysisProgress,100); // 已结束项包含失败
      calls.length=0;
      await run();
      assert.deepEqual(calls,['businessScoring']);
      const {token} = await store.manageTenderFiles({action:'begin'});
      const draft = await store.manageTenderFiles({action:'add', token});
      assert.equal(draft.files.length,2);
      await store.manageTenderFiles({action:'apply',token,attributes:draft.files,confirmReset:true});
      const sender = {};
      const source = createBusinessTemplateService({},null,app,()=>store.getTenderSource(),
        ()=>({markdown:store.readPrimaryTenderForSection(),name:store.loadTechnicalPlan().tenderFile.fileName}));
      const forms=await source.inspectTenderForms(sender,'technical-plan:sample');
      assert.equal(forms.sourceKind,'reconstructed');
      assert.equal(forms.name,'标段一.pdf');
      const body=source.readTenderFormDraft(sender,forms.candidates.map(row=>row.id));
      assert.match(body,/投标人/);
      assert.doesNotMatch(body,/仅附件/);
      store.importTenderMarkdown({fileName:'扫描件.pdf',markdown:'![扫描页](scan.png)'});
      const scan=await source.inspectTenderForms(sender,'technical-plan:sample');
      assert.equal(scan.sourceKind,'reconstructed');
      assert.equal(scan.candidates.length,0);
      assert.match(store.readPrimaryTenderForSection(),/scan.png/);
      const file=path.join(root,'主文件.docx');
      const word = new Document({sections:[{children:[new Paragraph({heading:HeadingLevel.HEADING_1,text:'投标函'}),new Paragraph('投标人：____')]}]});
      fs.writeFileSync(file,await Packer.toBuffer(word));
      store.importTenderMarkdown({fileName:'主文件.docx',sourcePath:file,markdown:'# 投标函\n投标人：____'});
      assert.equal((await source.inspectTenderForms(sender,'technical-plan:sample')).sourceKind,'original-word');
      assert.throws(()=>source.readTenderFormDraft(sender,[]),/不需要重建/);
    }
    console.log(scope, Object.keys(state.bidAnalysisTasks).length, '项通过');
  } finally { db.close(); }
}
(async()=>{
  verifyPages();
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'成册范围-'));
  try { for (const scope of ['technical','business','complete']) await verifyScope(root, scope); }
  finally { fs.rmSync(root,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
