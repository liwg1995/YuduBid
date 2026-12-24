const assert = require('node:assert/strict');
const { focusedEvidence } = require('../electron/services/rejectionFocusedEvidence.cjs');
const { runRejectionCheckTask, __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');

const header = '|招标要求|实际响应|偏离情况|\n|---|---|---|\n';
const name = '集群虚IP切换时间';
const metric = name + '不大于10秒';
const answer = name + '为9秒';
const req = { kind:'mandatory', id:'a', quote:'★' + metric };
const table = header + '|' + metric + '|' + answer + '|无偏离|\n';
const lookup = (bid, tender = req.quote, items = [req]) => focusedEvidence(items, tender, bid, req.id).get(req.id);
for (const prefix of ['我方','本产品','实际响应：']) {
  const item = lookup('# 技术响应\n' + prefix + answer);
  assert.equal(item.decision.status, 'met');
  assert.match(item.records[0].location, /正文第2行/);
  assert.equal(item.records[0].quotes[0], prefix + answer);
}
assert.equal(lookup('我方' + name + '为12秒').decision.status, 'partial');
for (const bid of [
  '我方' + answer + '\n但仅限测试环境。', answer, metric, '我方' + metric, '# 采购要求\n我方' + answer, '本产品' + name + '为9MB',
  '我方' + answer + '\n我方' + name + '为12秒', '我方' + answer + '\n' + name + '暂不保证',
  header + '|' + metric + '||无偏离|\n我方' + answer,
  header + '|1）' + metric + '；1）另一个要求|1）' + answer + '|无偏离|',
]) assert.equal(lookup(bid), undefined, bid);
assert.equal(lookup('本产品' + name + '为9毫秒').decision.status,'met');
assert.equal(lookup('本产品' + name + '为11000毫秒').decision.status,'partial');
assert.equal(lookup('本产品' + name + '为9毫秒\n仅限测试环境。'),undefined);
assert.equal(lookup('我方' + answer, req.quote, [req,{ ...req, id:'b' }]), undefined);
assert.equal(lookup('# 接入交换机\n我方' + answer, req.quote, [{ ...req, source:'招标原文第3行 · ★ 条款 · 核心交换机' }]), undefined);
assert.equal(lookup(table + '# ' + name + '\n实际为12秒').decision.status, 'unclear');
assert.equal(lookup(table + '其他说明。\n'.repeat(50000) + name + '实测为12000毫秒。').decision.status, 'unclear');
const other = { ...req, id:'b', quote:'★数据备份耗时不超过50秒' };
const scoped = '投标时仅针对【数据备份耗时】须提交检测报告。';
assert.equal(lookup(table, scoped, [req,other]).decision.status, 'met');
assert.equal(lookup(table, scoped), undefined);
assert.equal(lookup(table, scoped + '投标时须提交测试报告。', [req,other]), undefined);
assert.equal(lookup(table, '投标时仅针对【' + name + '】须提交截图。'), undefined);

const page = ('对项目现场管理、进度计划与日常维护进行跟踪。'.repeat(45)).slice(0,799) + '\n';
const long = page.repeat(600);
const empty = prompt => JSON.parse(prompt.split('【要求】')[1].split(/\n【投标原文/)[0]).map(row => row.id);
async function coverage() {
  const run = async (bidContent, failPart = false) => {
    const calls = [], stages = [];
    const data = await runRejectionItemCheck({ async collectJsonResponse({ logTitle, messages }) {
      const prompt = messages[0].content;
      assert(['检索投标全文证据', '重取未匹配的投标证据'].includes(logTitle));
      calls.push(prompt);
      if (failPart && prompt.includes('文件末尾')) return { evidence:[] };
      return { emptyIds:empty(prompt) };
    } }, { mode:'special', tenderContent:req.quote, bidContent },
    (_, detail) => { if (detail?.work?.length) stages.push(detail.work[0]); });
    assert.equal(stages[0].stage,'rejection-search');
    assert(stages.every(stage => stage.completed <= stage.total));
    return { calls, row:data.complianceMatrix[0] };
  };
  const repeated = await run(long);
  assert.equal(repeated.calls.length, 3);
  assert.equal(repeated.row.status, 'missing');
  const revised = await run(long + '文件末尾', true);
  assert.equal(revised.row.status, 'unclear');
  assert.equal(revised.calls.filter(text => text.includes('文件末尾')).length, 4, '末尾跨段重叠，两段都要校验并重取');
  const split = await run(long + '# 第二台设备\n' + long);
  assert(split.calls.length > repeated.calls.length + 1, '不可跨设备标题合并');
  const unique = await run(Array.from({length:600}, (_, i) => String(i).padStart(6,'0') + page.slice(6)).join(''));
  assert.equal(unique.calls.length, 20, '未定位时完整检索每一段不同的正文');
}

async function repeatedEvidence() {
  const clauses = ['双机热备功能','故障自动接管','故障告警通知','定时发布功能','资源弹性扩展'];
  const source = clauses.map(s => '已实现' + s + '。').join('');
  const input = { mode:'special', tenderContent:clauses.map(q => '★支持' + q).join('\n'),
    bidContent:(source + page.slice(source.length)).repeat(600) };
  let calls = 0, groups = 0;
  const result = await runRejectionItemCheck({ async collectJsonResponse({ logTitle,messages }) {
    const prompt = messages[0].content;
    if (logTitle === '检索投标全文证据') {
      calls++;
      return {evidence:empty(prompt).map((id, i) => ({id, quotes:['已实现' + clauses[i] + '。']}))};
    }
    assert.equal(logTitle, '同类要求合并定稿');
    groups++;
    const items = JSON.parse(prompt.split('【逐项材料】')[1]);
    assert.equal(items.length, clauses.length);
    assert(items.every(item => item.ref && item.records.length === 20));
    return {verdicts:items.map(item => ({requirementId:item.id, ref:item.ref, status:'met',
      response:'已实现', evidence:item.records.at(-1).code}))};
  } },input,()=>{});
  assert.equal(calls,20,'相同段有证据时各段仍应独立核验');
  assert.equal(groups,1);
  assert.equal(result.complianceMatrix.filter(item => item.status === 'met').length,5);
}

async function incremental() {
  const cacheRows = new Map();
  const cache = { get:(stage,key) => structuredClone(cacheRows.get(stage + key)),
    set:(stage,key,value) => cacheRows.set(stage + key,structuredClone(value)) };
  const clauses = ['支持服务编排功能','支持集群故障接管功能'];
  const input = { mode:'special', tenderContent:clauses.map(q => '★' + q).join('\n'),
    bidContent:header + clauses.map(q => '|' + q + '|' + q + '|无偏离|').join('\n') + '\n' + long };
  let calls = 0;
  const service = { async collectJsonResponse({ logTitle, messages }) {
    calls++;
    const prompt = messages[0].content;
    assert(!prompt.includes('日常维护'));
    if (logTitle === '同类要求合并定稿') {
      const items = JSON.parse(prompt.split('【逐项材料】')[1]);
      return { verdicts:items.map(item => ({ requirementId:item.id, ref:item.ref, status:'met',
        response:'已明确承诺', evidence:item.records[0].code })) };
    }
    assert.equal(logTitle,'缺项复核与评分定稿');
    const item = JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
    return { requirementId:item.id, complianceMatrix:[{ requirement:item.quote, status:'met', response:'已承诺', evidence:'已定位' }] };
  } };
  const run = () => runRejectionItemCheck(service,input,()=>{},undefined,{cache});
  assert((await run()).complianceMatrix.every(item => item.status === 'met'));
  input.bidContent += '项目所在地为本市。';
  await run();
  assert.equal(calls,1,'无关段落修改不重做局部定稿');
  input.bidContent += '\n不支持服务编排功能。';
  assert.deepEqual((await run()).complianceMatrix.map(row => row.status),['unclear','met']);
  assert.equal(calls,2,'新增反例只重审受影响条款');
  input.bidContent = long + '\n# 技术响应\n' + clauses.map(q => '我方承诺' + q + '。').join('\n');
  const body = await run();
  assert.equal(calls,3,'正文中的直接功能承诺合并核验，不能按关键词判通过');
  assert(body.complianceMatrix.every(row => row.status === 'met' && row.evidence.includes('正文第')));
}

async function volume() {
  // 默认跑一千页。REJECTION_PAGES=10000 可复测万页，每页带唯一编号。
  const count = 300, pages = Number(process.env.REJECTION_PAGES || 1000);
  const labels = Array.from({length:count}, (_, i) => '服务' + String.fromCharCode(0x4e20 + i) + '切换时间');
  const bid = Array.from({length:pages}, (_, i) => String(i).padStart(6,'0') + page.slice(6) +
    (i < count ? '我方' + labels[i] + '为' + (i === count-1 ? 12 : 9) + '秒。\n' : '')).join('');
  const tender = ['|序号|重要性|指标项|指标要求|证明材料要求|', '|---|---|---|---|---|',
    ...labels.map((s,i) => '|' + (i+1) + '|★|' + s + '|' + s + '不大于10秒。|否|')].join('\n');
  let full = 0, patches = 0, ai = 0;
  const state = { bidDocument:{ fileName:'投标.md' }, invalidBidAndRejectionItems:{ content:'已提取' },
    checkOptions:{ mode:'technical', rejectionCheck:true, typoCheck:false, logicCheck:false } };
  const workspaceStore = {
    loadRejectionCheck:() => state,
    readDocumentMarkdown:role => role === 'bid' ? bid : tender,
    createDocumentSignature:() => 'bid', createRejectionCheckInputSignature:() => 'review',
    updateRejectionCheck(delta) { full++; return Object.assign(state, delta); },
    saveReviewProgress(delta) { patches++; Object.assign(state, delta); },
  };
  const start = performance.now();
  await runRejectionCheckTask({ workspaceStore, payload:{}, aiService:{ async collectJsonResponse() { ai++; throw Error('不应请求模型'); } },
    updateTask(partial, _, event) {
      if (event) assert(!event.rejectionCheckPatch.bidDocument && !event.rejectionCheckPatch.tenderDocument);
      return partial;
    } });
  assert.equal(ai,0);
  assert.equal(state.checkTask.status,'success');
  assert.equal(full,2);
  assert(patches < 30);
  const rows = state.rejectionCheckResult.complianceMatrix;
  assert.equal(rows.length,count);
  assert.equal(rows.filter(row => row.status === 'met').length,count-1);
  assert.equal(rows.at(-1).status,'partial');
  assert.equal(state.rejectionCheckResult.findings[0].severity,'high');
  console.log({pages, count, ai, full, patches, ms:Math.round(performance.now()-start)});
}

(async () => {
  await coverage();
  await repeatedEvidence();
  await incremental();
  await volume();
  console.log('通过：大标书全文覆盖、末尾反例、局部复核、重复空段、证明范围、分阶段估时和检查点合并。');
})().catch(error => { console.error(error); process.exitCode = 1; });

