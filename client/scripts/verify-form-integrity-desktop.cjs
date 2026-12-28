const assert = require('node:assert/strict');
const { bookAnswer, bookSourceKey, bookSourceRows } = require('../electron/services/bidBookOutline.cjs');

function seed(store) {
  const tasks = require('../electron/services/bidAnalysisTask.cjs').getBidAnalysisTasks('key', 'complete');
  store.updateTechnicalPlan({ contentGenerationTask: undefined, contentGenerationRuntime: undefined });
  const markdown = [
    '# 第六章 投标文件格式', '## 商务文件', '### 投标函', '说明：本表为必交项，必须提交。',
    '### 投标人业绩表', '说明：须填写。', '### 联合体协议书（如适用）', '### 财务报表（无需提交）',
    '### 承诺书', '说明：请签字盖章。',
  ].join('\n');
  store.importTenderMarkdown({ fileName:'整册依据.md', markdown });
  store.updateTechnicalPlan({
    contentGenerationOptions:{ bidGenerationScope:'complete', imageQuantity:0, contentConcurrency:1 },
    bidAnalysisTasks:Object.fromEntries(tasks.map(({ id,label }) => [id,{ id,label,status:'success',content:'项目要求' }])),
  });
  const state = store.loadTechnicalPlan();
  const rows = bookSourceRows(state,store,'complete');
  const book = { scope:'complete', rows, basis:'招标格式', sourceKey:bookSourceKey(state,'complete') };
  const outline = bookAnswer({ book }, {
    action:'apply',
    bookDecisions:rows.filter(row=>!row.excluded && row.title!=='投标函').map(({ id,mode })=>({ id,mode })),
  });
  const [performance,,,sign] = outline[0].children;
  performance.content = '项目名称：示例工程\n合同编号：【待填写】';
  sign.content = '我单位承诺按约交付。';
  store.updateTechnicalPlan({
    step:'content-edit', referenceKnowledgeDocumentIds:[],
    outlineData:{ project_name:'整册样例',outline },
    globalFacts:[{ id:'f',title:'交付',content:'项目要求' }],
  });
}

async function verify({ open,click,evaluate,until,send,scope }) {
  const outline = () => evaluate('window.yibiao.technicalPlan.loadState('+scope+').then(state=>JSON.stringify(state.outlineData))');
  const filter = async value => evaluate(`(() => {
    const select=document.querySelector('.quality-kind select');
    select.value='${value}';
    select.dispatchEvent(new Event('change',{ bubbles:true }));
  })()`);
  for (const [mode,theme,width] of [['classic','dark',1100],['modern','light',1280]]) {
    await send('Emulation.setDeviceMetricsOverride',{ width,height:720,deviceScaleFactor:1,mobile:false });
    await open(mode,'content-edit','.plan-tools-trigger',theme);
    const before = await outline();
    await click('.plan-tools-trigger');
    await click('.plan-tools-menu strong','综合质量报告');
    await click('.quality-sections[data-forms] button:last-child');
    await until('document.querySelector(".quality-detail")?.innerText.includes("未找到必交表")');
    assert.match(await evaluate('document.querySelector(".quality-detail").innerText'), /整册依据.md · 第 3 行/);
    assert(await evaluate('Array.from(document.querySelectorAll(".quality-sections,.quality-workspace,.quality-detail")).every(el=>el.scrollWidth<=el.clientWidth+1)'));
    await filter('exempt');
    await until('document.querySelector(".quality-detail")?.innerText.includes("财务报表")');
    await filter('unfilled');
    await until('document.querySelector(".quality-place")?.innerText.includes("业绩表")');
    await click('.quality-place');
    await until('!document.querySelector(".quality-dialog")');
    await click('button','导出 Word');
    await click('button','继续导出');
    await until('document.querySelector(".bid-output-dialog")?.innerText.includes("未找到必交表")');
    const preflight = await evaluate('document.querySelector(".bid-output-dialog").innerText');
    assert.match(preflight,/整册依据.md · 第 3 行/);
    assert.match(preflight,/表单仍有待填项/);
    assert(!preflight.includes('表单或手填材料待核对'), '已核对表单不应重复提示');
    assert(await evaluate('Array.from(document.querySelectorAll(".bid-output-dialog .bid-rule")).every(el=>el.scrollWidth<=el.clientWidth+1)'));
    await click('.bid-output-dialog .bid-output-issues summary');
    await until('document.querySelector(".bid-output-dialog details[open] p")?.innerText.length>0');
    await click('.bid-output-dialog button','返回检查');
    await until('!document.querySelector(".bid-output-dialog")');
    assert.equal(await outline(),before);
    console.log(mode+' '+theme+' 整册来源、待填筛选、只读定位通过');
  }
}
module.exports = { seed, verify };
