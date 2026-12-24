const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck }, runRejectionCheckTask } = require('../electron/services/rejectionCheckTask.cjs');
const { __test__: { rejectionSheets } } = require('../electron/services/checkResultExportService.cjs');
const kinds = ['format', 'qualification', 'scoring', 'mandatory', 'fact'];
const keys = { format: 'complianceMatrix', mandatory: 'complianceMatrix', qualification: 'qualificationChecks', scoring: 'scoringMatrix', fact: 'factConsistencyChecks' };
const quotes = ['格式要求：保留模板备注。', '资格要求：提交营业执照。', '评分规则：报告每份2分，最高4分。', '响应要求：承诺服务期30天。', '项目信息：项目名称为甲。'];
const tenderContent = quotes.join('\n');
const bidContent = '保留模板备注。营业执照编号123。提交一份报告。承诺服务期30天。项目名称甲。';
const totalRows = (result) => Object.values(keys).filter((key, i, all) => all.indexOf(key) === i).reduce((sum, key) => sum + (result[key]?.length || 0), 0);
function serviceFor(mode, persistent = false, target = 'scoring') {
  const calls = {};
  const service = { collectJsonResponse: async ({ logTitle, messages }) => {
    const prompt = messages[0].content;
    if (logTitle === '建立招标要求清单') return { requirements: kinds.map((kind, index) => ({ kind, title: kind, requirement: quotes[index], quote: quotes[index], source: '审查表', ...(kind === 'scoring' ? { maxScore: 4 } : {}) })) };
    if (logTitle === '检索投标全文证据') {
      const batch = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
      return { evidence: batch.map((req) => ({ id: req.id, quotes: [bidContent], location: '正文' })) };
    }
    assert(['缺项复核与评分定稿', '重试单项核验定稿'].includes(logTitle));
    const req = JSON.parse(prompt.split('【要求】')[1].split('\n【全文证据】')[0]);
    calls[req.kind] = (calls[req.kind] || 0) + 1;
    for (const key of [...new Set(Object.values(keys))]) assert.equal(prompt.includes(`"${key}":`), key === keys[req.kind], '只提供本类别结果结构');
    const rows = {
      format: { requirement: req.requirement, response: '备注不完整', evidence: '正文', status: 'partial', risk: '缺固定文字' },
      qualification: { requirement: req.requirement, evidence: '证照编号123', status: 'met' },
      scoring: { scoringItem: '报告', scoringRule: req.requirement, evidence: '一份报告', status: 'covered', objective: true, estimatedScore: 2, scoreBasis: '1×2分', response: '已有一份报告' },
      mandatory: { requirement: req.requirement, response: '承诺30天', evidence: '服务期30天', status: 'met' },
      fact: { label: '项目名称', status: 'consistent', occurrences: [{ value: '甲', location: '正文' }] },
    };
    const payload = { requirementId: req.id, [keys[req.kind]]: [rows[req.kind]] };
    if (req.kind === target && mode && (persistent || calls.scoring === 1)) {
      if (mode === 'empty') payload[keys[req.kind]] = [];
      if (mode === 'many') payload.scoringMatrix.push({ ...rows.scoring });
      if (mode === 'wrong-key') { payload.complianceMatrix = payload.scoringMatrix; delete payload.scoringMatrix; }
      if (mode === 'missing-id') delete payload.requirementId;
      if (mode === 'wrong-id') payload.requirementId = 'other-requirement';
      if (mode === 'fields') delete rows.scoring.evidence;
      if (mode === 'status') rows.scoring.status = 'maybe';
      if (mode === 'json') throw new SyntaxError('Unexpected end of JSON input');
      if (mode === 'network') { const e = new Error('network unavailable'); e.code = 'ECONNRESET'; throw e; }
      if (mode === 'auth') { const e = new Error('unauthorized'); e.status = 401; throw e; }
      if (mode === 'abort') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    }
    return payload;
  } };
  return { service, calls };
}
(async () => {
  for (const mode of ['empty','many','wrong-key','missing-id','wrong-id','fields','status','json']) {
    for (const persistent of [false, true]) {
      const { service, calls } = serviceFor(mode, persistent);
      const logs = [], snapshots = [];
      const result = await runRejectionItemCheck(service, { mode: 'full', tenderContent, bidContent }, (text) => logs.push(text), (saved) => snapshots.push(saved));
      assert.equal(calls.scoring, 2, mode + '只重试一次');
      assert.equal(calls.mandatory, 1, '异常之后其他要求继续');
      assert.equal(calls.fact, 1);
      assert.equal(result.scoringMatrix[0].status, persistent ? 'unclear' : 'covered');
      assert.equal(result.scoringMatrix[0].estimatedScore, persistent ? undefined : 2);
      assert.equal(totalRows(result), 5, '要求不丢失');
      assert.equal(totalRows(snapshots[1]), 1, '早期快照不被后续数组改写');
      assert.equal(totalRows(snapshots.at(-1)), 5);
      assert(logs.some((text) => /单项定稿诊断.*评分.*招标原文第3行/.test(text)), '诊断包含具体要求类别及源行');
    }
  }
  for (const kind of kinds) {
    const { service, calls } = serviceFor('empty', true, kind);
    const result = await runRejectionItemCheck(service, { mode: 'full', tenderContent, bidContent }, () => {});
    const row = result[keys[kind]].find((item) => kind === 'format' || kind === 'mandatory' ? item.kind === kind : true);
    assert.equal(row.status, kind === 'qualification' ? 'manual' : 'unclear', kind + '单项异常保留为待核验');
    assert.equal(calls[kind], 2);
    assert.equal(totalRows(result), 5);
  }
  for (const mode of ['missing', 'root', 'json']) {
    for (const persistent of [false, true]) {
      const { service } = serviceFor();
      const original = service.collectJsonResponse;
      let evidenceCalls = 0;
      service.collectJsonResponse = async (request) => {
        if (!['检索投标全文证据', '重取未匹配的投标证据'].includes(request.logTitle)) return original(request);
        evidenceCalls += 1;
        const prompt = request.messages[0].content;
        const batch = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
        if (persistent || evidenceCalls === 1) {
          if (mode === 'json') throw new SyntaxError('Unexpected end of JSON input');
          if (mode === 'root') return {};
          return { evidence: batch.filter((req) => req.kind !== 'scoring').map((req) => ({ id: req.id, quotes: [bidContent] })) };
        }
        return { evidence: batch.map((req) => ({ id: req.id, quotes: [bidContent] })) };
      };
      const result = await runRejectionItemCheck(service, { mode: 'full', tenderContent, bidContent }, () => {});
      assert.equal(evidenceCalls, 2, mode + '证据重取最多一次');
      assert.equal(totalRows(result), 5, '证据异常不丢要求');
      assert.equal(result.scoringMatrix[0].status, persistent ? 'unclear' : 'covered');
      assert.equal(result.scoringMatrix[0].estimatedScore, persistent ? undefined : 2);
      if (mode === 'missing') assert.equal(result.qualificationChecks[0].status, 'met', '其他已核实证据不受单项漏回影响');
    }
  }
  const oversizedService = { collectJsonResponse: async ({ logTitle, messages }) => {
    if (logTitle === '建立招标要求清单') return { requirements: [{ kind: 'format', title: '保留备注', requirement: quotes[0], quote: quotes[0] }] };
    assert.equal(logTitle, '检索投标全文证据', '超长证据不截断后交给模型定稿');
    const prompt = messages[0].content;
    const batch = JSON.parse(prompt.split('【要求】')[1].split('\n【投标原文')[0]);
    const source = prompt.split(/【投标原文段\d+】\n/)[1];
    return { evidence: batch.map((req) => ({ id: req.id, quotes: [source], location: '正文' })) };
  } };
  const oversized = await runRejectionItemCheck(oversizedService, { mode: 'full', tenderContent: quotes[0], bidContent: '材料内容。'.repeat(24000) }, () => {});
  assert.equal(oversized.complianceMatrix.find((row) => row.kind === 'format').status, 'unclear');
  for (const mode of ['network','auth','abort']) {
    const { service, calls } = serviceFor(mode, true);
    service.reviewProfile = () => ({ key: 'serial-failure-regression', concurrency: 1 });
    const state = { bidDocument: { fileName: '投标.md' }, checkOptions: { mode: 'full', rejectionCheck: true, typoCheck: false, logicCheck: false }, invalidBidAndRejectionItems: { content: tenderContent } };
    let task = { task_id: 'regression', type: 'rejection-check-run' };
    const histories = [];
    const workspaceStore = {
      loadRejectionCheck: () => structuredClone(state), readDocumentMarkdown: (role) => role === 'bid' ? bidContent : tenderContent,
      createDocumentSignature: () => 'bid-signature', createRejectionCheckInputSignature: () => 'input-signature',
      updateRejectionCheck: (partial) => { Object.assign(state, structuredClone(partial)); histories.push(structuredClone(state)); return structuredClone(state); },
    };
    await runRejectionCheckTask({ aiService: service, workspaceStore, updateTask: (partial) => (task = { ...task, ...partial }), payload: {} });
    assert.equal(calls.scoring, 1, '服务中断不循环付费重试');
    assert.equal(calls.mandatory, undefined);
    assert.equal(state.rejectionCheckResult.status, 'error', '服务中断仍是真实失败');
    assert.equal(totalRows(state.rejectionCheckResult), 2, '已完成结论仍保留');
    assert(histories.some((saved) => saved.rejectionCheckResult?.status === 'running' && totalRows(saved.rejectionCheckResult) === 2), '过程中已保存检查点');
    let retained = 0;
    for (const saved of histories) {
      if (saved.rejectionCheckResult?.status !== 'running') continue;
      assert(totalRows(saved.rejectionCheckResult) >= retained, '后续进度更新不能清空已保存结果');
      retained = totalRows(saved.rejectionCheckResult);
    }
    const sheets = rejectionSheets(state);
    assert.equal(sheets.find((sheet) => sheet.name === '格式与框架异常').rows.length, 2, '已完成异常仍可导出');
  }
  console.log('通过：单项空/多条/错类别/错编号/缺字段/非法状态/坏JSON均最多重试一次；持续异常转待核验且不估分；其他要求继续；网络/鉴权/停止保留错误与已完成结果。');
})().catch((error) => { console.error(error); process.exitCode = 1; });
