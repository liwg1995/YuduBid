const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
if (!process.versions.electron) {
  const child = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit',
  });
  process.exit(child.status ?? 1);
}
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createRejectionCheckStore } = require('../electron/services/rejectionCheckStore.cjs');
const { runRejectionCheckTask } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets, createXlsx } } = require('../electron/services/checkResultExportService.cjs');
const { normalizeReviewOptions, resultMode, reviewModes } = require('../src/shared/utils/rejectionModes.mjs');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'检查模式-'));
  const app = new EventEmitter();
  app.getPath = () => root;
  const database = createSqliteDatabase(app);
  try {
    const store = createRejectionCheckStore({ app, db: database.db });
    const read = () => store.loadRejectionCheck();
    const rows = [
      {kind:'mandatory',scope:'technical',quote:'★支持集群切换。'},
      {kind:'mandatory',scope:'rejection',quote:'未签字则投标无效。'},
      {kind:'mandatory',scope:'technical',quote:'切换耗时不得超过10秒。'},
      {kind:'scoring',scope:'technical',quote:'提供性能报告得2分。',maxScore:2},
      {kind:'scoring',scope:'business',quote:'每份业绩得3分。',maxScore:3},
      {kind:'qualification',quote:'应具备营业执照。'},
      {kind:'format',quote:'按目录排列。'},
      {kind:'mandatory',scope:'custom',quote:'提交联系人清单。',customItem:'核对联系人'},
      {kind:'fact',quote:'项目编号A01。'},
    ];
    const tender = rows.map(r=>r.quote).join('\n');
    const extraction = '预解析线索：未签字则投标无效。';
    const options = normalizeReviewOptions();
    assert.deepEqual(read().checkOptions,options);
    assert.equal(options.mode,'special');
    database.db.prepare('UPDATE rejection_check_meta SET check_options_json=?').run(JSON.stringify({rejectionCheck:true,typoCheck:true,logicCheck:true}));
    assert.deepEqual(read().checkOptions,options);
    store.updateRejectionCheck({
      tenderDocument:{role:'tender',fileName:'招标.md',source:'upload',content:tender},
      bidDocument:{role:'bid',fileName:'投标.md',source:'upload',content:'投标正文。'},
      invalidBidAndRejectionItems:{status:'success',content:extraction},
      customCheckItems:'核对联系人\n无依据事项',
    });
    const signatures = new Set();
    for (const mode of ['special','technical','full']) {
      const settings = normalizeReviewOptions({mode});
      if (mode!=='special') store.saveUiState({checkOptions:settings});
      assert.deepEqual(read().checkOptions,settings);
      const calls=[], retrieved=[];
      const service = { reviewProfile:()=>({key:'fixture',concurrency:3}), async collectJsonResponse({messages,logTitle,schemaName}) {
        const prompt=messages[0].content;
        calls.push(logTitle);
        if (schemaName!=='TenderRequirementReview') return {findings:[]};
        if (logTitle==='建立招标要求清单') {
          assert.notEqual(mode,'special','专项禁止再次生成要求清单');
          if (mode!=='full') {
            assert(prompt.includes(reviewModes[mode].label));
            assert(!prompt.includes(extraction));
          }
          return {requirements:rows};
        }
        if (logTitle==='检索投标全文证据') {
          const batch=JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
          retrieved.push(...batch.map(item=>item.quote));
          return {emptyIds:batch.map(item=>item.id)};
        }
        function verdict(req) {
          const row={requirement:req.quote,response:'未找到',evidence:'无',status:'missing'};
          const payload = req.kind==='qualification' ? {qualificationChecks:[row]} :
            req.kind==='scoring' ? {scoringMatrix:[{...row,scoringItem:req.quote,scoringRule:req.quote}]} :
            req.kind==='fact' ? {factConsistencyChecks:[{label:req.quote,status:'unclear'}]} : {complianceMatrix:[row]};
          return {requirementId:req.id,...payload};
        }
        if(logTitle==='同类要求合并定稿') return {verdicts:JSON.parse(prompt.split('【逐项材料】')[1]).map(verdict)};
        return verdict(JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]));
      }};
      let task={task_id:mode,type:'rejection-check-run',started_at:new Date().toISOString()};
      await runRejectionCheckTask({workspaceStore:store,aiService:service,payload:{},updateTask:patch=>(task={...task,...patch,updated_at:new Date().toISOString()})});
      const state=read(), result=state.rejectionCheckResult;
      assert.equal(result.status,'success',result.error);
      assert.equal(resultMode(result.inputSignature),mode);
      signatures.add(result.inputSignature);
      const expected = mode==='special'?[0,1,7]:mode==='technical'?[0,2,3]:rows.map((_,i)=>i);
      assert.deepEqual(retrieved.sort(),expected.map(i=>rows[i].quote).sort());
      assert.equal(calls.filter(x=>x==='建立招标要求清单').length, mode==='special'?0:1);
      if(mode==='special') assert(result.complianceMatrix.some(r=>r.requirement==='无依据事项'&&r.status==='unclear'));
      assert.equal(result.scoringMatrix.length,mode==='special'?0:mode==='technical'?1:2);
      if (mode==='full') assert.deepEqual(result.reviewScope,{qualification:'active',business:'active'});
      assert.equal(result.qualificationChecks.length,mode==='full'?1:0);
      assert.equal(state.typoCheckResult.status==='success',mode==='full');
      assert.equal(state.logicCheckResult.status==='success',mode==='full');
      const sheets = rejectionSheets(state);
      assert.equal(sheets[0].rows[1][0],reviewModes[mode].label);
      assert.equal(result.findings.filter(f=>f.severity==='high' && f.type==='rejectionItem').length,1,'★未响应须持久化为高风险废标项');
      assert.equal(sheets.find(s=>s.name==='废标项').rows.length,2,'每种模式均导出★废标项且不重复');
      if (mode==='special') assert.equal(sheets[0].rows[1][2],3,'同一项在响应表与废标项中只计一次');
      assert.equal(sheets.some(s=>s.name==='格式与框架异常'),mode==='full');
      assert.equal(sheets.some(s=>s.name==='技术评分'),mode==='technical');
      assert.equal(sheets.some(s=>s.name==='错别字汇总'),mode==='full');
      assert(createXlsx(sheets).length>0);
    }
    assert.equal(signatures.size,3);
    store.saveUiState({checkOptions:options});
    const stale = rejectionSheets(read());
    assert.equal(stale[0].rows[1][1],'未执行');
    assert(!JSON.stringify(stale).includes('每份业绩得3分'));
    const { registerBidReviewCapabilities, REJECTION_RUN_START_CAPABILITY_ID, createRejectionCheckSummary } = require('../electron/plugins/bidReviewCapabilities.cjs');
    const capabilities = new Map();
    registerBidReviewCapabilities({register(info, handler) {capabilities.set(info.id,handler);}}, {
      duplicateCheckStore:{}, rejectionCheckStore:store, fileService:{},
      taskService:{startRejectionCheck:()=>({task_id:'fixture',status:'running'})},
    });
    assert.notEqual(createRejectionCheckSummary(read()).checks.rejection.status,'success');
    store.saveUiState({checkOptions:normalizeReviewOptions({mode:'technical'})});
    capabilities.get(REJECTION_RUN_START_CAPABILITY_ID)({checks:{rejection:true}});
    assert.equal(read().checkOptions.mode,'technical');
    assert.deepEqual(store.clearRejectionCheck().state.checkOptions,options);
    const { runRejectionItemCheck } = require('../electron/services/rejectionCheckTask.cjs').__test__;
    const empty = {collectJsonResponse:async ({logTitle})=>{
      assert.equal(logTitle,'建立招标要求清单');
      return {requirements:[]};
    }};
    const noBasis = await runRejectionItemCheck(empty,{tenderContent:'普通说明。',bidContent:'投标正文。'},()=>{});
    assert.equal(noBasis.complianceMatrix.length,1);
    assert.equal(noBasis.complianceMatrix[0].status,'unclear');
    const fallback = await runRejectionItemCheck({async collectJsonResponse({logTitle,messages}){
      if(logTitle==='建立招标要求清单') return {requirements:[]};
      const req=JSON.parse(messages[0].content.split('【要求】')[1].split(/\n【(?:投标原文|全文证据)/)[0]);
      if (Array.isArray(req)) return {emptyIds:req.map(item=>item.id)};
      return {requirementId:req.id,complianceMatrix:[{requirement:req.quote,evidence:'无',response:'缺项',status:'missing'}]};
    }},{tenderContent:'7）★支持弹性伸缩。\n普通说明。',bidContent:'投标正文。'},()=>{});
    assert.equal(fallback.complianceMatrix[0].requirement,'7）★支持弹性伸缩。');
    console.log('通过：三种模式真实 SQLite 读写、旧配置与重置、范围隔离、无依据待核验、附加检查及 Excel。');
  } finally {
    database.close();
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
