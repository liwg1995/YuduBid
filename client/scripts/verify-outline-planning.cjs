// 离线执行真实调度，不请求外部模型。覆盖乱序、修订、限流、失败重试和旧答复。
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { getBidAnalysisTasks } = require('../electron/services/bidAnalysisTask.cjs');
const { chapterWithIndicators, technicalPoints } = require('../electron/services/documentIndicators.cjs');
const { planRoots, confirmPlan, branchInstructions, bindChildren, planReport, reviewItems } = require('../electron/services/outlinePlanning.cjs');
const { outlineBudget } = require('../src/shared/utils/planChapters.mjs');

const titles = ['部署实施','集中培训','驻场保障','验收测试','后续服务','质量管理'];
const roots = titles.map((title,i) => ({ id:String(i+1), title, description:'编制' + title + '工作' }));
const score = '【评分项名称】：集中培训\n【权重/分值】：20分\n【评分标准】：师资安排；场地；课时；教材；培训费用限制\n【数据来源】：采购文件第8页';
const plan = {
  workflowKind: 'technical-plan', projectId: 'default', projectOverview:'交付项目', techRequirements:score,
  bidAnalysisTasks:Object.fromEntries(getBidAnalysisTasks('key').map(({id}) => [id, {status:'success',content:id==='techRequirements' ? score : '已解析'}])),
  contentGenerationOptions:{minimumWords:30000,maximumWords:30000,sectionWords:1000},
  outlineData:{outline:[{id:'1', title:'旧目录', content:'旧正文'}]}, contentGenerationPlans:{'1':{text:'原编排'}},
};

function verifyPointOwnership() {
  const original = roots.filter(root => ['集中培训', '验收测试'].includes(root.title));
  const points = [
    { id:'S1.1', group:'集中培训', title:'师资', standard:'师资安排', source:'第 8 页' },
    { id:'S2.1', group:'验收测试', title:'验收', standard:'验收方式', source:'第 9 页' },
    { id:'T1', title:'交付要求', standard:'移交资料' },
  ];
  const {items, owners} = planRoots(original, [], points);
  const payload = {points};
  const accepted = confirmPlan(payload, items, owners, {items:[items[0], {...items[1], title:'最终验收'}]});
  const [training, acceptance] = accepted;
  const leaf = (root, ids) => ({id:root.id+'.1', title:root.title+'安排', source_requirement_id:ids});
  training.children = [leaf(training, 'S2.1,T1')];
  acceptance.children = [leaf(acceptance, 'S1.1')];
  const swapped = planReport(payload, accepted).points;
  assert.deepEqual(swapped.map(row=>row.wrongRoot), ['集中培训', '最终验收', undefined]);
  assert.deepEqual(swapped.map(row=>row.chapters.length), [0,0,1]);
  // 没有本次确认信息的历史任务继续按已有编号关联。
  assert.deepEqual(planReport({points}, accepted).points.map(row=>row.chapters.length), [1,1,1]);

  const attach = (root, ids) => {
    const guidance = branchInstructions(payload, root);
    root.children = [leaf(root, ids)];
    bindChildren(root.children, guidance.points, payload, root.id);
  };
  attach(training, 'S2.1,T1');
  attach(acceptance, 'S1.1');
  assert.equal(training.children[0].source_requirement_id, 'T1');
  assert.equal(acceptance.children[0].source_requirement_id, undefined);
  assert.deepEqual(planReport(payload, accepted).points, swapped);
  attach(training, 'S1.1,T1');
  const revised = planReport(payload, accepted).points;
  assert.equal(revised[0].wrongRoot, undefined);
  assert.deepEqual(revised[0].chapters, ['1.1 集中培训安排']);
  assert.equal(revised[1].wrongRoot, undefined);
  assert.equal(revised[1].chapters.length, 0);

  const reduced = {points};
  const retained = confirmPlan(reduced, items, owners, {items:items.slice(1)});
  const branch = retained[0];
  assert.equal(branch.id, '1');
  const guidance = branchInstructions(reduced, branch);
  assert.deepEqual(guidance.points.map(point=>point.id), ['S2.1','T1']);
  branch.children = [leaf(branch, 'S1.1,S2.1')];
  bindChildren(branch.children, guidance.points, reduced, branch.id);
  assert.equal(branch.children[0].source_requirement_id, 'S2.1');
  const report = planReport(reduced, retained).points;
  assert.deepEqual(report.map(row=>row.id), ['S1.1','S2.1','T1']);
  assert.deepEqual(report[0], {id:'S1.1', title:'师资', source:'第 8 页', excludedRoot:'集中培训', chapters:[]});
  assert.deepEqual(report[1].chapters, ['1.1 验收测试安排']);
  assert.deepEqual(planReport(reduced, retained, {selectedOnly:true}).points, report.slice(1));
  console.log('错章、跨章重复、局部修订、取消后重编号、原始来源与旧计划兼容通过');
}

async function until(check) {
  for (let i=0; i<300; i++) { if (check()) return; await delay(5); }
  throw Error('等待任务超时');
}
async function verify(mode, { remove=false, retry=false, cancel=false, pass=false, pause=false } = {}) {
  const calls = [];
  let state = structuredClone(plan);
  const reviewMessages = [];
  if (remove) {
    // 被取消的首章仍有评分要求。交换两个保留章的编号，模拟审核模型未发现的错配。
    for (const title of ['验收测试','后续服务','部署实施']) {
      state.techRequirements += '\n【评分项名称】：' + title + '\n【评分标准】：' + title + '方案';
    }
    state.bidAnalysisTasks.techRequirements.content = state.techRequirements;
    state.referenceKnowledgeDocumentIds = ['kb'];
  }
  let active = 0, peak = 0, release;
  const gate = new Promise(done => { release = done; });
  const store = {
    loadTechnicalPlan:()=>state, forWorkflow(){return this;},
    updateTechnicalPlan:patch => (state={...state,...patch}),
  };
  const aiService = {
    reviewProfile:()=>({ concurrency:pause ? 2 : 6 }),
    async collectJsonResponse(req) {
      const label = req.progressLabel;
      calls.push(label);
      let raw;
      if (label==='一级目录') raw = {outline:roots};
      else if (label==='技术评分大类') raw = {groups:roots.map(item => ({...item,requirement_id:'R'+item.id}))};
      else if (label==='知识库补目录') raw = {additions:[{parent_id:'1.1', title:'培训反馈'}]};
      else if (label.includes('子目录')) {
        const title = titles.find(title => label.includes(title));
        const count = calls.filter(call => call===label).length;
        active++;
        peak=Math.max(peak,active);
        if (pause || cancel) await gate;
        await delay(8 - titles.indexOf(title));
        active--;
        if (retry && title==='驻场保障' && count===1) throw Error('模拟单章失败');
        const ids = title==='集中培训' ? ['S1.1','S1.2','S1.3','S1.4','S1.9',...(count===2 ? ['S1.5'] : [])] : [];
        if (remove && title==='验收测试') ids.push('S3.1','S4.1');
        if (remove && title==='后续服务') ids.push('S2.1');
        if (title==='集中培训') {
          assert(req.messages.some(row => row.content.includes('建议约 8 个普通末级小节')));
          if (count===2) assert(req.messages.some(row => row.content.includes('集中培训第1稿')));
        }
        raw = { children:[{title:'主要安排',children:[{title:title+'第'+count+'稿', indicatorIds:ids, content:'伪造正文'}]}] };
      } else {
        const passed = pass || label==='最终审核';
        reviewMessages.push(req.messages.at(-1).content);
        if (!passed) assert(req.messages.some(row => row.content.includes('S1.5 集中培训 · 培训费用限制')));
        raw = {passed, suggestions:passed ? [] : mode==='free' ? ['只需补充集中培训的费用限制'] :
          [{root_id:remove?'1':'2', reason:'遗漏培训费用限制', suggestion:'补齐费用限制'}]};
      }
      const value = req.normalizer(raw);
      req.validator?.(value);
      return value;
    },
  };
  const refs = [{id:'feedback', title:'培训反馈', resume:'收集评价', content:'培训结束后收集评价'}];
  const knowledgeBaseService = {readItems:()=>refs, getOutlineReferences:()=>({items:refs})};
  const service = createTaskService({aiService,technicalPlanStore:store,knowledgeBaseService});
  const scope = {workflowKind:'technical-plan',projectId:'default',mode};
  const question = () => state.outlineGenerationTask?.stats?.outlineQuestion;
  function answer(value, q = question()) {
    service.answerOutlineQuestion({taskId:state.outlineGenerationTask.task_id,questionId:q.id,answer:value});
  }
  service.startOutlineGeneration(scope);
  await until(() => question()?.items);
  const first = question();
  const selectedIds = first.items.slice(remove ? 1 : 0).map(item => item.id);
  assert.throws(()=>answer({selectedIds,leafTargets:{'2':-1}}),/整数/);
  answer({selectedIds,leafTargets:{'2':8}});
  assert.throws(()=>answer({selectedIds},first),/已处理/);
  if (cancel || pause) {
    await until(()=>active===(pause ? 2 : 3));
    if (cancel) {
      service.stopOutlineGeneration(scope);
      release();
      await until(()=>state.outlineGenerationTask.status==='stopped');
      assert.deepEqual(state.outlineData,plan.outlineData);
      assert.deepEqual(state.contentGenerationPlans,plan.contentGenerationPlans);
      return;
    }
    service.pauseOutlineGeneration(scope);
    release();
    await until(()=>state.outlineGenerationTask.status==='paused' && !active);
    await delay(25);
    assert.equal(calls.length,3);
    service.resumeOutlineGeneration(scope);
  }
  if (retry) {
    await until(()=>question()?.retryBranches);
    assert.deepEqual(state.outlineData,plan.outlineData);
    answer({action:'continue'});
  }
  if (!pass) {
    await until(()=>question()?.revisionItems);
    const revision = question().revisionItems;
    assert.deepEqual(revision.filter(item=>item.recommended).map(item=>item.title),['集中培训']);
    assert.throws(()=>answer({action:'revise',selectedIds:['99']}), /有效/);
    answer({action:'revise',selectedIds:[remove ? '1' : '2']});
  }
  await until(()=>state.outlineGenerationTask.status==='success');
  const result = state.outlineData.outline;
  assert.equal(peak,pause ? 2 : 3);
  assert.equal(calls.filter(label=>label!=='知识库补目录').length,(pass ? 8 : 10) - Number(remove) + Number(retry));
  assert.deepEqual(result.map(item=>item.title),titles.slice(remove ? 1 : 0));
  for (const [i,item] of result.entries()) {
    const node = item.children[0].children[0];
    assert.equal(node.id,(i+1)+'.1.1');
    assert.equal(node.content,undefined);
    assert.equal(node.title,item.title+'第'+((item.title==='集中培训'&&!pass)||(retry&&item.title==='驻场保障') ? 2 : 1)+'稿');
    if (mode==='aligned') assert.equal(item.source_requirement_id,'R'+(titles.indexOf(item.title)+1));
  }
  const report = state.outlineGenerationTask.stats.outlineReport;
  assert.equal(report.points.length,remove ? 8 : 5);
  assert.equal(report.points.filter(entry=>!entry.chapters.length).length,Number(pass) + (remove ? 3 : 0));
  if (remove) {
    const addition = result[0].children[0].children[1];
    assert.equal(addition.id, '1.1.2');
    assert.equal(addition.title, '培训反馈');
    assert.equal(addition.source_requirement_id, undefined);
    assert.deepEqual(report.points[0].chapters, ['1.1.1 集中培训第2稿']);
    assert.deepEqual(report.points.slice(5).map(row=>row.wrongRoot), ['验收测试','后续服务',undefined]);
    assert.equal(report.points[7].excludedRoot, '部署实施');
    for (const message of reviewMessages) {
      assert.match(message,/S2\.1/);
      assert.match(message,/S3\.1/);
      assert.doesNotMatch(message,/S4\.1/);
    }
    for (const root of result.filter(root=>['验收测试','后续服务'].includes(root.title))) {
      const leaf = root.children[0].children[0];
      assert.equal(leaf.source_requirement_id,undefined);
      assert.equal(leaf.source_requirement_title,undefined);
    }
  }
  assert.equal(report.points[4].source,'采购文件第8页');
  const item = result.find(root=>root.title==='集中培训').children[0].children[0];
  assert(!item.source_requirement_id.includes('S1.9'));
  assert.match(chapterWithIndicators(state,store,[{item}])(item).description,/师资安排/);
  const updated = {...state,techRequirements:score.replace('师资安排','培训方式')};
  assert.equal(chapterWithIndicators(updated,store,[{item}])(item).description,item.description);
  assert.deepEqual(state.contentGenerationPlans,{});
  console.log(mode, '总请求',calls.length,'峰值',peak,'未关联',report.points.filter(row=>!row.chapters.length).length);
}

(async () => {
  verifyPointOwnership();
  assert.equal(technicalPoints({},'# 技术要求\n系统应支持批量导入。')[0].id,'T1');
  const budget = outlineBudget([{id:'1',weight:3},{id:'2'},{id:'3'}],plan.contentGenerationOptions);
  assert.equal(budget.total,27);
  assert.equal(Object.values(budget.targets).reduce((a,b)=>a+b),27);
  assert(budget.targets['1']>budget.targets['2']);
  assert(!reviewItems(roots,{issues:[{text:'部署实施和集中培训需协调'}]}).some(item=>item.recommended));
  await verify('free');
  await verify('aligned');
  await verify('aligned',{pass:true});
  await verify('free',{pause:true});
  await verify('aligned',{remove:true,retry:true});
  await verify('free',{cancel:true});
  console.log('局部修订、章节来源、细项缺口、篇幅、并发暂停、重试和撤销保护通过');
})().catch(error=>{console.error(error); process.exitCode=1;});
