const assert = require('node:assert/strict');

function seed(store) {
  store.importOriginalPlanMarkdown({fileName:'原方案.md',markdown:'# 网络巡检\n巡检粒度为13分钟。\n# 归档材料\n待确认的交接记录。'});
  const score = '【评分项名称】：网络巡检\n【权重/分值】：12分\n【评分标准】：巡检方法；巡检记录'
    + '\n【评分项名称】：技术培训\n【权重/分值】：3分\n【评分标准】：培训计划';
  store.updateTechnicalPlan({
    workflowKind:'technical-plan', step:'outline-generation', referenceKnowledgeDocumentIds:[],
    contentGenerationTask:undefined, contentGenerationRuntime:undefined,
    bidAnalysisTasks:{...store.loadTechnicalPlan().bidAnalysisTasks,techRequirements:{id:'techRequirements',status:'success',content:score}},
    contentGenerationOptions:{sectionWords:1000,minimumWords:30000,maximumWords:30000},
  });
}

function respond(req) {
  let raw;
  if (req.progressLabel==='一级目录') raw={outline:['网络巡检','设备部署','故障处置','技术培训'].map(title=>({title}))};
  else if (req.progressLabel?.includes('子目录')) {
    const ids = req.progressLabel.includes('网络巡检') ? ['S1.1'] : ['S1.2'];
    raw={children:[{title:'执行方法',children:[{title:'作业步骤',indicatorIds:ids}]}]};
  } else if (req.progressLabel?.includes('审核')) {
    raw={passed:req.progressLabel==='最终审核',suggestions:[{root_id:'2',reason:'缺少机房验收',suggestion:'补充设备部署验收'}]};
  } else if (req.logTitle==='原方案章节建议') raw={ids:['2.1.1'],reason:'可关联到设备部署'};
  else throw Error('意外的模型请求 ' + req.progressLabel);
  const value=req.normalizer(raw);
  req.validator?.(value);
  return value;
}

async function verify({open,click,evaluate,until,send,scope}) {
  for (const mode of ['classic','modern']) {
    await send('Emulation.setDeviceMetricsOverride',{width:mode==='classic'?1100:1280,height:720,deviceScaleFactor:1,mobile:false});
    await open(mode,'outline-generation','.outline-count-summary');
    await evaluate(`window.yibiao.tasks.startOutlineGeneration({...${scope},mode:'free'})`);
    await until('document.querySelectorAll(".outline-root-choice").length===4');
    await click('.outline-root-choice:has(input[value="技术培训"]) input[type=checkbox]');
    assert(await evaluate('document.querySelector(".outline-question-items").innerText.includes("27 节")'));
    await click('.outline-question-actions .primary-action');
    await click('.outline-question-dialog input[type=radio]');
    await until('document.querySelector(".outline-question-items")?.innerText.includes("更新 1 章，保留 2 章")');
    assert(await evaluate('document.querySelector(".outline-question-items input[type=checkbox]:checked").parentNode.innerText.includes("设备部署")'));
    await click('.outline-question-actions .primary-action');
    await click('.outline-tree-tools button','目录核对 · 2 项待核对');
    await until('document.querySelector(".outline-question-items")?.innerText.includes("巡检记录")');
    assert(await evaluate('document.querySelector(".outline-question-items").innerText.includes("章节不符，请核对「网络巡检」")'));
    assert(await evaluate('document.querySelector(".outline-question-items").innerText.includes("确认目录时未保留「技术培训」")'));
    await send('Emulation.setDeviceMetricsOverride',{width:1040,height:680,deviceScaleFactor:1.75,mobile:false});
    await until(`(() => {
      const list=document.querySelector('.outline-question-items');
      const dialog=document.querySelector('.outline-question-dialog').getBoundingClientRect();
      const close=document.querySelector('.outline-question-actions button');
      const box=close.getBoundingClientRect();
      return innerWidth===1040 && dialog.top>=0 && dialog.bottom<=innerHeight && list.scrollWidth<=list.clientWidth &&
        close.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    })()`);
    if (process.env.TENDER_SHOTS) {
      const {data}=await send('Page.captureScreenshot',{format:'jpeg',quality:86});
      require('node:fs').writeFileSync(require('node:path').join(process.env.TENDER_SHOTS,'report-'+mode+'.jpg'),Buffer.from(data,'base64'));
    }
    await click('.outline-question-actions button','关闭');
    await open(mode,'global-facts',mode==='classic' ? '.global-facts-command-bar' : '.modern-facts-overview');
    await click('button','原方案取材');
    await until('document.querySelector(".material-source")?.innerText.includes("交接记录")');
    await click('.original-materials button','取消');
    await open(mode,'content-edit','.plan-tools-trigger');
    await click('.plan-tools-trigger');
    await click('.plan-tools-menu strong','原方案取材');
    await until('document.querySelector(".material-source")?.innerText.includes("交接记录")');
    await click('.material-targets button','请 AI 建议归属');
    await click('.material-targets button','采用建议 · 2.1.1');
    await click('.material-targets input[type=checkbox]');
    await until('document.querySelector(".material-filters")?.innerText.includes("跨章共用 1")');
    await click('.original-materials footer .primary-action');
    await until('!document.querySelector(".original-materials")');
    assert.equal(await evaluate(`window.yibiao.tasks.originalPlanMaterials({...${scope},action:'preview'}).then(x=>x.rows[1].assigned.length)`),2);
    console.log('通过',mode,'目录确认、局部修订、评分缺口、原方案建议和跨章共用保存');
  }
}
module.exports = { seed, respond, verify };
