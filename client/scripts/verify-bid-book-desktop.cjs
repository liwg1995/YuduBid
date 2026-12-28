const assert = require('node:assert/strict');
const markdown = `# 投标须知
报价文件应单独成册。
# 第六章 投标文件格式
## 商务文件
### 投标函
### 投标人业绩表
#### 附表一 项目人员表
### 商务偏离表
### 营业执照
## 技术方案
## 报价文件
### 分项报价表
## 履约保证金（中标后提交）
# 第七章 合同条款
## 其他约定`;
const requirements = '商务文件、技术方案和报价文件，报价文件单独成册。';
const options = {bidGenerationScope:'complete',imageQuantity:0,useSvgImages:false,useMermaidImages:false,
  useAiImages:false,useHtmlImages:false,useTechnicalDiagrams:false,enableConsistencyAudit:false,contentConcurrency:1};
function seed(store) {
  const tasks = require('../electron/services/bidAnalysisTask.cjs').getBidAnalysisTasks('key');
  store.updateTechnicalPlan({contentGenerationTask:undefined,contentGenerationRuntime:undefined});
  store.importTenderMarkdown({fileName:'招标说明（样例）.md',markdown});
  store.updateTechnicalPlan({
    workflowKind:'technical-plan',step:'outline-generation',referenceKnowledgeDocumentIds:[],
    outlineData:{outline:[{id:'1',title:'旧目录',content:'原稿内容'}]},
    globalFacts:[{id:'f',title:'交付',content:'保留事实'}],
    contentGenerationTask:undefined,contentGenerationRuntime:undefined,
    bidAnalysisTasks:{...Object.fromEntries(tasks.map(({id,label})=>[id,{id,label,status:'success',content:'项目资料'}])),
      responseFileRequirements:{id:'responseFileRequirements',status:'success',content:requirements}},
    contentGenerationOptions:options,
  });
}

function respond(req) {
  assert.equal(req.progressLabel,'响应文件目录');
  const value=req.normalizer({outline:[
    {id:'2',title:'技术方案',description:'落实技术要求',children:[{title:'现场部署',description:'结合现场明确安装和交付步骤'}]},
    {id:'1.2',title:'投标人业绩表',description:'无效',children:[{title:'伪造业绩'}]},
  ]});
  req.validator(value);
  return value;
}

async function verify({open,click,evaluate,until,send,scope}) {
  const read=`window.yibiao.technicalPlan.loadState(${scope})`;
  const start=async()=>{
    await evaluate(`window.yibiao.tasks.startOutlineGeneration({...${scope},mode:'response-file'})`);
    await until('!!document.querySelector(".bid-book-dialog")');
  };
  for (const [mode,theme] of [['classic','dark'],['modern','light']]) {
    await send('Emulation.setDeviceMetricsOverride',{width:mode==='classic'?1100:1280,height:720,deviceScaleFactor:1,mobile:false});
    await open(mode,'outline-generation','.outline-count-summary',theme);
    const original=await evaluate(read+'.then(p=>JSON.stringify(p.outlineData))');
    await start();
    assert.equal(await evaluate('document.querySelectorAll(".bid-book-dialog input[type=checkbox]:disabled").length'),3);
    await click('.bid-book-dialog .document-outline-list > div:nth-child(3) button');
    assert(await evaluate('document.querySelector(".bid-book-evidence").innerText.includes("招标说明（样例）.md")'));
    assert.equal(await evaluate('document.querySelector(".bid-book-dialog select").value'),'form');
    assert.equal(await evaluate('document.querySelector(".bid-book-dialog select option[value=write]")'),null);
    await click('.bid-book-dialog .document-outline-list > div:nth-child(3) input');
    assert.equal(await evaluate('document.querySelector(".bid-book-dialog .document-outline-list > div:nth-child(4) input").checked'),false);
    await click('.bid-book-dialog .outline-question-actions button','取消生成');
    await until(read+'.then(p=>p.outlineGenerationTask.status==="stopped")');
    assert.equal(await evaluate(read+'.then(p=>JSON.stringify(p.outlineData))'),original);
    await start();
    await click('.bid-book-dialog .outline-question-actions .primary-action');
    await click('button','确认替换并清空');
    await until(read+'.then(p=>p.outlineGenerationTask.status==="success")');
    assert.equal(await evaluate(read+'.then(p=>p.outlineData.outline[0].children[1].children[0].book.mode)'),'form');
    assert.equal(await evaluate(read+'.then(p=>p.outlineData.outline[1].children[0].book.mode)'),'write');
    if (mode==='modern') {
      await open(mode,'content-edit','.chapter-tree-title',theme);
      await click('.ant-tree-switcher');
      await click('.chapter-tree-title','投标函');
      await until('document.querySelector(".modern-content-status")?.innerText==="原表填写"');
      assert(await evaluate('[...document.querySelectorAll("button")].some(b=>b.innerText==="重新生成此小节" && b.disabled)'));
    } else {
      await open(mode,'content-edit','.content-outline-item',theme);
      await click('.content-outline-text strong','投标函');
      await until('document.querySelector(".content-outline-item.is-active")?.innerText.includes("原表填写")');
      assert.equal(await evaluate('!!document.querySelector(".content-outline-item.is-active em.is-clickable")'),false);
    }
    await click(mode==='classic'?'.content-reader-actions button':'.modern-content-editor-actions button',mode==='classic'?'编辑':'编辑正文');
    await until('!!document.querySelector(".content-editing-layout,.modern-content-writing")');
    await click(mode==='classic'?'.content-reader-actions button':'.modern-content-editor-actions button',mode==='classic'?'取消':'取消编辑');
    console.log('通过',mode,theme,'整册范围、来源定位、选中层级、取消保留旧稿、确认替换和手填保护');
  }
}
module.exports = {seed,respond,verify,options};
