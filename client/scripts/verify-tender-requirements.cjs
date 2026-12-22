const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.versions.electron) {
  const child = require('node:child_process').spawnSync(require('electron'), [__filename], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
  process.exit(child.status ?? 1);
}
const { analyze } = require('../electron/services/tenderRequirements.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const file = (markdown, category = '招标文件', scope = '') => ({
  fileName: category + '.md',
  category,
  id: category,
  markdown,
  scope,
});
const find = (report, title) => {
  const group = report.groups.find((g) => g.title === title);
  assert(group, '未识别 ' + title);
  return group;
};
const quote = (report, title) => find(report, title).options[0].sources[0];

function verifyScope() {
  const primary = file(
    '# 第一标段\n交货期为30天\n# 第二标段\n交货期为60天\n# 第三标段\n交货期为90天\n# 通用补遗\n质保期：3年',
  );
  const revision = file('# 第一、二标段补遗\n交货期由30天变更为45天', '补遗文件');
  const samples = [primary, revision, file('须提供测试样机', '技术规范', '第三标段')];
  const get = (lot) => analyze(samples, [], null, lot);
  assert.equal(find(get('n1'), '交货期').status, 'amended');
  assert.equal(find(get('n2'), '交货期').status, 'conflict');
  assert.equal(find(get('n3'), '交货期').options.length, 1);
  for (const lot of ['n1', 'n2', 'n3']) assert.equal(quote(get(lot), '质保期').quote, '质保期：3年');
  assert(!JSON.stringify(get('n1').groups).includes('样机'));
  assert(JSON.stringify(get('n3').groups).includes('样机'));
  const changed = analyze([
    file('系统并发量：500'),
    file('将原“系统并发量：500”更改为“系统并发量：700”', '补遗文件'),
  ]);
  assert.equal(find(changed, '系统并发量').status, 'amended');
  const ambiguous = analyze([primary, file('试运行周期：10天', '补遗文件', '除第一标段以外')]);
  assert.equal(find(ambiguous, '试运行周期').status, 'scope');
  const scores = analyze([
    file('安全方案：满足条件得4分'),
    file('安全方案：满足条件得4分', '评分标准'),
    file('安全方案：满足条件得5分', '评分标准'),
  ]);
  const group = find(scores, '安全方案');
  assert.equal(group.category, '技术评分');
  assert.equal(group.status, 'conflict');
  assert.equal(group.options.length, 2);
  assert.equal(group.options[0].sources.length, 2);
  const named = analyze(
    [file('通用内容\n系统集成\n机房维护'), file('须提供巡检记录', '技术规范', '运维包')],
    [
      { id: 'one', title: '建设包', includeRanges: [{ startLine: 2, endLine: 2 }] },
      { id: 'two', title: '运维包', includeRanges: [{ startLine: 3, endLine: 3 }] },
    ],
    'two',
  );
  assert.equal(named.lot, 's运维包');
  assert(!JSON.stringify(named.groups).includes('系统集成'));
  assert.equal(named.groups.length, 3);
  const html = analyze([
    file(
      '投标文件格式：正本一份\n<table><tr><th>参数名称</th><th>最低要求</th></tr><tr><td>容量</td><td>≥100GB</td></tr></table>',
    ),
  ]);
  assert.equal(quote(html, '容量').line, 2);
  assert(quote(html, '容量').headers.includes('最低要求'));
  const body = file(
    '第一标段 技术要求\n技术参数\n带宽：1Gbps\n补遗：带宽由1Gbps调整为2Gbps\n第二标段补遗\n内存：128GB\n通用条款\n第一标段交付期限为30日，第二标段交付期限为50日',
  );
  const first = analyze([body], [], null, 'n1');
  assert.equal(find(first, '带宽').status, 'amended');
  assert(!JSON.stringify(first.groups).includes('内存'));
  const second = analyze([body], [], null, 'n2');
  assert(!JSON.stringify(second.groups).includes('带宽'));
  assert(second.groups.some((g) => g.status === 'scope'));
  const cross = analyze([
    file('方案设计：完整得4分'),
    file('|评分项|评分标准|\n|---|---|\n|方案设计|完整得4分|', '评分标准'),
  ]);
  assert.equal(find(cross, '方案设计').options[0].sources.length, 2);
  assert.equal(analyze([file('8'.repeat(25000))]).groups.length, 1);
  const commonAfter = file('# 第一标段\n供货期：20天\n# 第二标段\n供货期：10天\n# 公共要求\n1.1 验收时间：30天');
  const parts = require('../electron/services/bidSectionSelection.cjs').detectBidSections(commonAfter.markdown);
  assert.equal(quote(analyze([commonAfter], parts, null, 'n1'), '验收时间').line, 6);
  console.log('通过  多标段、通用补遗、明确与不明确修订、评分条件、多处来源、已确认范围和 HTML 表格');
}

async function verifyProject(root, app, db, kind) {
  const xlsx = require('xlsx');
  const book = xlsx.utils.book_new();
  const sheet = xlsx.utils.aoa_to_sheet([
    ['标段', '参数名称', '最低要求', '建议值', '单位'],
    ['一标段', '并发请求', 500, null, '次'],
    [null, '并发请求', null, 500, '次'],
    ['二标段', '内存', 64, null, 'GB'],
  ]);
  sheet['!merges'] = [xlsx.utils.decode_range('A2:A3')];
  xlsx.utils.book_append_sheet(book, sheet, '参数表');
  const bytes = xlsx.write(book, { bookType: kind === 'technical-plan' ? 'xlsx' : 'xls', type: 'buffer' });
  const excelName = kind === 'technical-plan' ? '采购清单.xlsx' : '技术规范.xls';
  let picked = [];
  const fileService = {
    pickTenderFiles: async (dir) =>
      picked.map(([fileName, markdown, original]) => {
        const source = path.join(dir, fileName),
          textPath = source + '.txt';
        fs.writeFileSync(source, original || markdown, 'utf8');
        fs.writeFileSync(textPath, markdown, 'utf8');
        return { fileName, textPath, source, parserLabel: '本地' };
      }),
  };
  const make = () => createTechnicalPlanStore({ app, db, fileService });
  let store = make();
  if (kind !== 'technical-plan') store.updateTechnicalPlan({ workflowKind: kind });
  const primary =
    '# 第一标段\n交付期限：30日\n安全方案：满足得4分\n★必须支持双机热备\n# 第二标段\n交付期限：60日\n# 通用要求\n字体：宋体';
  store.importTenderMarkdown({ fileName: '主文件.md', markdown: primary });
  const first = store.loadTechnicalPlan().bidSections[0].id;
  store.saveSelectedBidSection(first);
  store.updateTechnicalPlan({
    techRequirements: '原解析',
    outlineData: { outline: [{ id: 'u', title: '标题', content: '人工终稿' }] },
  });
  const before = store.readTenderMarkdownForGeneration();
  const load = (lot) => store.reviewTenderRequirements({ action: 'load', lot });
  const confirm = (r, decisions) =>
    store.reviewTenderRequirements({ action: 'confirm', lot: r.lot, token: r.token, decisions });
  await assert.rejects(load(), /两份/);
  let draft = await store.manageTenderFiles({ action: 'begin' });
  const edit = async (action, id) => (draft = await store.manageTenderFiles({ action, token: draft.token, id }));
  const apply = (confirmReset = true) => store.manageTenderFiles({ action: 'apply', token: draft.token, attributes: draft.files, confirmReset });
  picked = [
    ['补遗.md', '交付期限由30日调整为45日'],
    ['评分标准.md', '安全方案：满足得4分'],
    [excelName, '设备清单', bytes],
  ];
  await edit('add');
  draft.files[1].scope = '一标段';
  draft.files[2].scope = '第一标段';
  await apply();
  const savedState = store.loadTechnicalPlan();
  const report = await load();
  assert.equal(report.lot, 'n1');
  assert(!JSON.stringify(report).includes(root));
  assert.equal(find(report, '交付期限').status, 'amended');
  assert.equal(find(report, '安全方案').options[0].sources.length, 2);
  assert.equal(find(report, '必须支持双机热备').category, '强制参数');
  assert.equal(find(report, '字体').category, '编制格式');
  const conflict = find(report, '并发请求');
  assert.equal(conflict.status, 'conflict');
  assert.equal(conflict.options.length, 2);
  const evidence = conflict.options[1].sources[0];
  assert.deepEqual(evidence.excel.addresses, ['B3', 'D3', 'E3']);
  assert.deepEqual(evidence.excel.merges, ['A2:A3']);
  assert(evidence.excel.inherited.includes('A2 一标段'));
  assert.match(evidence.excel.headers[0], /D1 建议值/);
  const second = await load('n2');
  assert.equal(find(second, '交付期限').options.length, 1);
  assert(!JSON.stringify(second.groups).includes('并发请求'));
  assert.equal(quote(second, '内存').excel.row, 4);
  await assert.rejects(confirm(report, []), /待核对/);
  const decision = { id: conflict.id, choice: conflict.options[0].id, category: '强制参数' };
  await assert.rejects(confirm(report, [{ ...decision, choice: 'forged' }]), /无效/);
  const reviewed = await confirm(report, [decision]);
  assert(reviewed.confirmedAt);
  await assert.rejects(confirm(report, [decision]), /变化/);
  assert(!(await load('n2')).confirmedAt);
  await edit('begin');
  await confirm(second, []);
  await assert.rejects(apply(), /变化/);
  await edit('cancel');
  store = make();
  assert.deepEqual((await load('n1')).decisions, [decision]);
  assert((await load('n2')).confirmedAt);
  assert.deepEqual(store.loadTechnicalPlan(), savedState);
  assert.equal(store.readTenderMarkdownForGeneration(), before);
  const toggle = (action, r, impactToken, primaryOnly = false) =>
    store.reviewTenderRequirements({ action, lot: r.lot, token: r.token, impactToken, primaryOnly, confirmReset: true });
  await assert.rejects(toggle('preview', await load('n2')), /投标范围/);
  const { impact } = await toggle('preview', reviewed);
  assert.equal(impact.chapters[0].hasText, true);
  store.updateTechnicalPlan({
    contentGenerationTask: {
      task_id: 'pending',
      type: 'content-generation',
      status: 'paused',
      progress: 55,
      logs: [],
    },
  });
  await assert.rejects(toggle('apply', reviewed, impact.stamp), /暂停|项目任务/);
  store.updateTechnicalPlan({ contentGenerationTask: undefined });
  await assert.rejects(toggle('apply', reviewed, 'old'), /已变化/);
  const move = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to.endsWith('writing.json')) throw Error('模拟切换失败');
      return move(from, to);
    };
    await assert.rejects(toggle('apply', reviewed, impact.stamp), /模拟切换/);
  } finally {
    fs.renameSync = move;
  }
  assert.equal(store.readTenderMarkdownForGeneration(), before);
  assert.equal(store.loadTechnicalPlan().techRequirements, '原解析');
  const switched = await toggle('apply', reviewed, impact.stamp);
  assert.equal(switched.state.outlineData.outline[0].content, '人工终稿');
  assert.equal(switched.state.tenderFile.writing.lot, 'n1');
  assert(!switched.state.techRequirements);
  assert.equal(store.readTenderMarkdown().trim(), primary);
  const applied = store.readTenderMarkdownForGeneration();
  assert.equal(store.readPrimaryTenderForSection(), before);
  assert.match(applied, /45日/);
  assert.match(applied, /最低要求/);
  assert.doesNotMatch(applied, /30日|60日|建议值|128GB/);
  assert.equal(make().readTenderMarkdownForGeneration(), applied);
  await require('./verify-tender-writing.cjs').verifyWriting(store, root);
  const current = await load();
  assert(current.writing.current);
  const edited = await confirm(current, [{ ...decision, choice: conflict.options[1].id }]);
  assert(!edited.writing.current);
  assert.equal(store.readTenderMarkdownForGeneration(), applied, '仅确认选项不能改变已启用版本');
  const replacement = await toggle('preview', edited);
  assert.equal(replacement.impact.count, store.readWritingBasis().entries.length);
  const revised = await toggle('apply', edited, replacement.impact.stamp);
  assert.notEqual(revised.state.tenderFile.writing.id, switched.state.tenderFile.writing.id);
  assert.match(store.readTenderMarkdownForGeneration(), /建议值/);
  assert.doesNotMatch(store.readTenderMarkdownForGeneration(), /最低要求/);
  await assert.rejects(toggle('preview', current), /已变化/);
  const reset = await confirm(await load(), [decision]);
  assert(!reset.writing.current);
  const rev = (await toggle('preview', reset, null, true)).impact;
  await toggle('apply', reset, rev.stamp, true);
  assert.equal(store.readTenderMarkdownForGeneration(), before);
  store.saveGlobalFacts([{ id: 'f1', title: '交付', content: '主文件' }]);
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, '人工终稿');
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (to.endsWith('requirements.json')) throw Error('模拟写入失败');
      return rename(from, to);
    };
    await assert.rejects(confirm(await load(), [{ ...decision, choice: 'none' }]), /模拟写入/);
  } finally {
    fs.renameSync = rename;
  }
  assert.deepEqual((await load()).decisions, [decision]);
  const approved = await load();
  const preview = await toggle('preview', approved);
  const active = await toggle('apply', approved, preview.impact.stamp);
  draft = await store.manageTenderFiles({ action: 'begin' });
  picked = [['补遗.md', '交付期限调整为50日']];
  await edit('replace', draft.files[1].id);
  await assert.rejects(apply(false), /确认/);
  assert.equal(store.readWritingBasis().id, active.state.tenderFile.writing.id);
  assert.match((await apply()).message, /已清空/);
  assert(!(await load()).confirmedAt);
  assert.equal(store.readWritingBasis(), undefined);
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, '人工终稿');
  await assert.rejects(confirm(reviewed, [decision]), /变化/);
  const snapshot = store.projectSnapshots({ action: 'list' })[0];
  store.projectSnapshots({ action: 'restore', id: snapshot.id });
  assert.deepEqual((await load()).decisions, [decision]);
  assert.equal(store.loadTechnicalPlan().outlineData.outline[0].content, '人工终稿');
  const excel = draft.files.find((f) => f.fileName === excelName);
  assert.equal(store.readWritingBasis().id, active.state.tenderFile.writing.id);
  assert.equal(store.readTenderMarkdownForGeneration(), applied);
  store.saveSelectedBidSection('');
  store.saveSelectedBidSection(first);
  assert.equal(store.readWritingBasis(), undefined);
  fs.appendFileSync(
    path.join(root, 'workspace', 'technical-plan', 'tender-source', excel.id + '.original'),
    '损坏',
    'utf8',
  );
  await assert.rejects(load(), /表格原件/);
  console.log('通过 ', kind, excelName, '表头、空列和合并坐标、冲突确认、保存失败、旧版本、进度隔离与快照恢复');
}
async function verifyIncrement(root, app, db, kind) {
  let picked;
  const make = () => createTechnicalPlanStore({ app, db, fileService: {
    pickTenderFiles: async dir => {
      const [fileName, text] = picked;
      const source = path.join(dir, fileName);
      fs.writeFileSync(source, text, 'utf8');
      fs.writeFileSync(source + '.txt', text, 'utf8');
      return [{ fileName, source, textPath: source + '.txt', parserLabel: '本地' }];
    },
  } });
  let store = make();
  if (kind !== 'technical-plan') store.updateTechnicalPlan({ workflowKind: kind });
  store.importTenderMarkdown({ fileName: '招标文件.md', markdown: '# 技术要求\n工期：90天\n质保期：3年' });
  const protectedText = '人工修改。\n\n```mermaid\n工期为90天\n```\n\n[工期为90天](https://example.com)';
  store.updateTechnicalPlan({
    globalFacts: [{ id: 'a', title: '工期', content: '90天' }],
    globalFactsTask: { task_id: 'facts', type: 'global-facts-generation', progress: 100, status: 'success', logs: [] },
    outlineData: { outline: [
      { id: '1', title: '实施计划', content: '工期为90天。' + protectedText },
      { id: '2', title: '验收要求', content: '工期为90天。' },
    ] },
  });
  const append = async (fileName, text) => {
    picked = [fileName, text];
    const { token } = await store.manageTenderFiles({ action: 'begin' });
    const draft = await store.manageTenderFiles({ action: 'add', token });
    if (draft.hasReview) {
      await assert.rejects(store.manageTenderFiles({ action: 'apply', token, attributes: draft.files }), /确认/);
    }
    await store.manageTenderFiles({ action: 'apply', token, attributes: draft.files, confirmReset: true });
  };
  const preview = async () => {
    const run = options => store.reviewTenderRequirements(options);
    const r = await run({ action: 'load' });
    const { token, lot } = await run({ action: 'confirm', token: r.token, lot: r.lot, decisions: [] });
    const { impact } = await run({ action: 'preview', token, lot });
    const apply = options => run({ action: 'apply', token, lot, impactToken: impact.stamp, ...options });
    return { impact, apply };
  };
  await append('补遗.md', '工期由90天调整为60天\n质保期：3年\n国产化适配：必须兼容国产系统');
  const { impact, apply } = await preview();
  assert(!impact.changes.some(c => c.title === '质保期'));
  assert.equal(impact.edits.length, 3, JSON.stringify(impact));
  assert(impact.changes.some(c => c.suggestSection));
  await assert.rejects(apply({}), /确认/);
  await assert.rejects(apply({ confirmReset: true, indices: [-1] }), /无效/);
  const indices = impact.edits.flatMap((e, i) => e.id === '2' ? [] : [i]);
  await assert.rejects(apply({ confirmReset: true, indices }), /无效/);
  assert.equal(store.loadTechnicalPlan().globalFacts[0].content, '90天');
  const { state, checks } = await apply({ confirmReset: true, keepFacts: true, indices });
  assert.equal(state.globalFacts[0].content, '60天');
  assert.equal(state.globalFactsTask.status, 'success');
  assert.equal(state.outlineData.outline[0].content, '工期为60天。' + protectedText);
  assert.equal(state.outlineData.outline[1].content, '工期为90天。');
  assert(checks.length > 0);
  const previous = store.readTenderMarkdownForGeneration();
  // 同一份已生效的补遗，移除预览与最终写入必须一致，且可从项目快照完整撤销。
  const originalState = store.loadTechnicalPlan();
  const startRemoval = async () => {
    const { token, files } = await store.manageTenderFiles({ action: 'begin' });
    const reduced = await store.manageTenderFiles({ action: 'remove', token, id: files[1].id });
    const request = { token, attributes: reduced.files };
    const { impact } = await store.manageTenderFiles({ ...request, action: 'removal-impact' });
    const commit = indices => store.manageTenderFiles({
      ...request, action: 'apply', impactToken: impact.stamp, confirmReset: true, indices,
    });
    return { impact, request, commit };
  };
  const beginEdit = await startRemoval();
  assert.equal(beginEdit.impact.scanned, 2);
  assert.equal(beginEdit.impact.edits.length, 1);
  assert.equal(beginEdit.impact.edits[0].proposed, '工期为90天');
  assert(beginEdit.impact.chapters[0].excerpt.includes('工期为60天'));
  assert(beginEdit.impact.changes[beginEdit.impact.edits[0].change].before[0].citations[0].includes('补遗.md'));
  assert.deepEqual(store.loadTechnicalPlan(), originalState);
  await assert.rejects(beginEdit.commit([0, 0]), /无效/);
  await assert.rejects(beginEdit.commit([-1]), /无效/);
  await assert.rejects(store.manageTenderFiles({
    ...beginEdit.request, action: 'apply', confirmReset: true, indices: [0],
  }), /检查正文/);
  await assert.rejects(store.manageTenderFiles({
    ...beginEdit.request, action: 'apply', attributes: beginEdit.request.attributes.map(f => ({ ...f, scope: '一标段' })),
    confirmReset: true, impactToken: beginEdit.impact.stamp, indices: [0],
  }), /变化/);
  db.exec("CREATE TEMP TRIGGER fail_body BEFORE UPDATE OF content ON technical_plan_outline_nodes BEGIN SELECT RAISE(ABORT, '模拟正文保存失败'); END");
  await assert.rejects(beginEdit.commit([0]), /模拟正文保存失败/);
  db.exec('DROP TRIGGER fail_body');
  assert.deepEqual(store.loadTechnicalPlan(), originalState);
  assert.equal(store.readTenderMarkdownForGeneration(), previous);
  const changed = await beginEdit.commit([0]);
  assert.equal(changed.state.tenderFile.fileCount, 1);
  assert.equal(changed.state.globalFacts.length, 0);
  assert.equal(changed.state.outlineData.outline[0].content, '工期为90天。' + protectedText);
  assert.equal(changed.state.outlineData.outline[1].content, '工期为90天。');
  store.projectSnapshots({ action: 'restore', id: store.projectSnapshots({ action: 'list' })[0].id });
  store = make();
  assert.equal(store.readTenderMarkdownForGeneration(), previous);
  assert.deepEqual(store.loadTechnicalPlan().outlineData, originalState.outlineData);
  const unique = '国产化适配：必须兼容国产系统。';
  const keep = '仍需按计划交付。';
  const updateBody = db.prepare("UPDATE technical_plan_outline_nodes SET content = ? WHERE node_id='2'");
  {
    const promise = '双方签约后的60天内完成全部部署。';
    const hidden = '机房须适配国产操作平台。';
    const prose = promise + hidden;
    updateBody.run(prose);
    const initial = await startRemoval();
    assert(!initial.impact.chapters.some(chapter => chapter.id === '2'));
    assert.equal(initial.impact.aiPlan.batches, 1);
    const review = (collectJsonResponse, other) => store.manageTenderFiles({
      ...initial.request, action: 'review-removal', impactToken: initial.impact.stamp, confirmReview: true, scope: { mode: 'all' }, ...other,
    }, { collectJsonResponse });
    const unexpected = () => assert.fail('未确认或过期时不能发出模型请求');
    await assert.rejects(review(unexpected, { confirmReview: false }), /确认/);
    await assert.rejects(review(unexpected, { impactToken: '过期' }), /核对/);
    for (const scope of [undefined, null, { mode: 'other' }, { mode: 'custom', ids: [] },
      { mode: 'custom', ids: ['2', '2'] }, { mode: 'custom', ids: ['不存在'] }, { mode: 'all', ids: ['2'] }])
      await assert.rejects(review(unexpected, { scope }), /章节|范围/);
    const options = initial.impact.aiPlan.options;
    assert.deepEqual(options.map(o => [o.id, o.related]), [['1', true], ['2', false]]);
    assert(!JSON.stringify(options).includes(promise));
    await assert.rejects(review(async req => {
      const { passages } = JSON.parse(req.messages[1].content);
      assert(passages.some(p => p.text.includes('工期为60天')));
      assert(!passages.some(p => p.text.includes(promise)));
      throw Error('关联范围已核实');
    }, { scope: { mode: 'related' } }), /关联范围已核实/);
    await assert.rejects(review(async () => ({})), /清单/);
    let started;
    const running = new Promise(resolve => { started = resolve; });
    const stopped = review(({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('已停止')), { once: true });
      started();
    }));
    await running;
    const { token } = initial.request;
    const status = await store.manageTenderFiles({ action: 'removal-review-progress', token });
    assert.equal(status.batch, 1);
    await store.manageTenderFiles({ action: 'stop-removal-review', token });
    assert.deepEqual(await stopped, { cancelled: true });
    updateBody.run('复核前人工保存。');
    await assert.rejects(review(unexpected), /变化/);
    updateBody.run(prose);
    await assert.rejects(review(async () => {
      updateBody.run('复核中人工保存。');
      return { findings: [] };
    }), /变化/);
    updateBody.run(prose);
    let requests = 0;
    const ai = await review(async req => {
      requests++;
      assert(req.fail_on_truncated_output);
      const { changes, passages } = JSON.parse(req.messages[1].content);
      assert(!req.messages[1].content.includes('example.com'));
      assert(!req.messages[1].content.includes('mermaid'));
      assert.deepEqual(passages.map(p => p.text), [prose]);
      const { id: passage } = passages.find(p => p.text === prose);
      const base = { passage, change: changes.find(c => c.title === '工期').id, quote: promise,
        reason: '约定期限来自补遗', advice: '建议核对交付日期', after: '篡改为10天' };
      return { findings: [
        base, base, { ...base, quote: '并不存在的承诺。' }, { ...base, change: 99999 },
        { ...base, quote: hidden, change: changes.find(c => c.title === '国产化适配').id },
      ] };
    }, { scope: { mode: 'custom', ids: ['2'] } });
    const examined = ai.impact;
    assert.deepEqual(examined.aiResult, { matched: 2, rejected: 2, editable: 1, scope: { mode: 'custom', chapters: 1, total: 2 } });
    assert.deepEqual(examined.edits.slice(0, initial.impact.edits.length), initial.impact.edits);
    assert.equal(examined.chapters.find(c => c.id === '2').aiNotes.length, 2);
    const chosen = examined.edits.findIndex(e => e.ai);
    await assert.rejects(review(unexpected), /核对/);
    assert.equal(examined.edits[chosen].proposed, promise.replace('60天', '90天'));
    assert.equal(store.loadTechnicalPlan().outlineData.outline[1].content, prose);
    const accept = () => store.manageTenderFiles({ ...initial.request, action: 'apply', impactToken: examined.stamp,
      confirmReset: true, indices: [chosen] });
    await assert.rejects(initial.commit([chosen]), /变化/);
    updateBody.run('保存前人工修改。');
    await assert.rejects(accept(), /变化/);
    updateBody.run(prose);
    const saved = await accept();
    assert.equal(requests, 1);
    assert.equal(saved.state.outlineData.outline[1].content, prose.replace('60天', '90天'));
    assert.equal(saved.state.outlineData.outline[0].content, originalState.outlineData.outline[0].content);
    store.projectSnapshots({ action: 'restore', id: store.projectSnapshots({ action: 'list' })[0].id });
    store = make();
    assert.equal(store.loadTechnicalPlan().outlineData.outline[1].content, prose);
    console.log('通过 ', kind, '主动深度复核、原文校验、跨章补充、取消、过期、按句应用和撤销');
  }
  updateBody.run(keep + unique + '\n\n' + unique + '\n\n- ' + unique + keep);
  const manual = await startRemoval();
  const deletions = manual.impact.edits.filter(edit => edit.removeSentence);
  assert.equal(deletions.length, 1, JSON.stringify(manual.impact.edits));
  assert.equal(deletions[0].original, unique);
  const sentenceResult = await manual.commit([manual.impact.edits.indexOf(deletions[0])]);
  assert.equal(sentenceResult.state.outlineData.outline[1].content, keep + '\n\n' + unique + '\n\n- ' + unique + keep);
  assert.equal(sentenceResult.state.outlineData.outline[0].content, originalState.outlineData.outline[0].content);
  store.projectSnapshots({ action: 'restore', id: store.projectSnapshots({ action: 'list' })[0].id });
  store = make();
  updateBody.run(originalState.outlineData.outline[1].content);
  const staleRemoval = await startRemoval();
  db.prepare("UPDATE technical_plan_outline_nodes SET content = '另一个窗口保存的正文' WHERE node_id='1'").run();
  await assert.rejects(staleRemoval.commit([0]), /变化/);
  db.prepare("UPDATE technical_plan_outline_nodes SET content = ? WHERE node_id='1'").run(originalState.outlineData.outline[0].content);
  await store.manageTenderFiles({ action: 'cancel', token: staleRemoval.request.token });
  console.log('通过 ', kind, '移除前检查、按句修改、结构保护、无效或过期勾选、事务回滚和快照撤销');
  const revision = store.readWritingSources().revision;
  const unchanged = await store.manageTenderFiles({ action: 'begin' });
  assert.equal(unchanged.basisFileCount, 2);
  await assert.rejects(store.manageTenderFiles({
    action: 'apply', token: unchanged.token, attributes: unchanged.files, confirmReset: true,
  }), /没有变化/);
  assert((await store.reviewTenderRequirements({ action: 'load' })).writing.current);
  await append('待纠正.md', '待补充指标：暂未启用');
  for (const action of ['分类', 'replace', 'remove']) {
    let draft = await store.manageTenderFiles({ action: 'begin' });
    const { token } = draft;
    assert.equal(draft.basisFileCount, 2);
    const file = draft.files.at(-1);
    if (action === '分类') {
      file.category = '技术规范';
      file.scope = '第一标段';
    } else {
      picked = ['已纠正.md', '已纠正指标：暂未启用'];
      draft = await store.manageTenderFiles({ action, token, id: file.id });
      await assert.rejects(store.manageTenderFiles({ action: 'apply', token, attributes: draft.files }), /确认/);
    }
    await store.manageTenderFiles({ action: 'apply', token, attributes: draft.files, confirmReset: true });
    store = make();
    const current = store.loadTechnicalPlan();
    const message = JSON.stringify({ kind, action, writing: !!current.tenderFile.writing, facts: current.globalFacts.length });
    assert.equal(current.tenderFile.writing?.id, state.tenderFile.writing.id, message);
    assert.equal(!!current.tenderFile.writing.pending, action !== 'remove');
    assert.equal(store.readWritingSources().revision, revision);
    assert.equal(store.readWritingSources().files.length, 2);
    assert.equal(store.readTenderMarkdownForGeneration(), previous);
    assert.deepEqual(current.globalFacts, state.globalFacts);
    assert.deepEqual(current.outlineData, state.outlineData);
  }
  for (const n of [1, 2]) {
    await append('补充要求' + n + '.md', '新增指标' + n + '：必须现场演示');
    store = make();
    const current = store.loadTechnicalPlan();
    assert.equal(current.tenderFile.writing.id, state.tenderFile.writing.id);
    assert(current.tenderFile.writing.pending);
    assert.equal(store.readWritingSources().files.length, 2);
    assert.equal(store.readTenderMarkdownForGeneration(), previous);
    assert.deepEqual(current.outlineData, state.outlineData);
    assert.deepEqual(current.globalFacts, state.globalFacts);
  }
  for (const [name, update] of [
    ['商务草稿', () => store.saveResponseDraft({ text: '刚保存的商务内容' })],
    ['专项附表', () => store.saveSchedule('work', { title: '刚保存的附表' })],
    ['全文调整草稿', () => store.saveRevisionDraft({ id: 'new' })],
    ['章节断点', () => store.updateTechnicalPlan({ contentGenerationSections: { '1': { status: 'error', error: '需重试' } } })],
    ['章节计划', () => store.updateTechnicalPlan({ contentGenerationPlans: { '1': { plan: { words: 1000 } } } })],
  ]) {
    const stale = await preview();
    update();
    await assert.rejects(stale.apply({ confirmReset: true }), /变化/, name + '发生变化后旧预览仍可清空新内容');
  }
  assert.equal(store.readResponseDraft().text, '刚保存的商务内容');
  assert.equal(store.readSchedules().get('work').title, '刚保存的附表');
  assert.equal(store.readRevision().draft.id, 'new');
  assert.equal(store.loadTechnicalPlan().contentGenerationSections['1'].error, '需重试');
  assert.equal(store.loadTechnicalPlan().contentGenerationPlans['1'].plan.words, 1000);
  const staleFiles = await store.manageTenderFiles({ action: 'begin' });
  const token = staleFiles.token;
  const reduced = await store.manageTenderFiles({ action: 'remove', token, id: staleFiles.files[1].id });
  store.saveSchedule('work', { title: '文件管理打开后又保存的附表' });
  await assert.rejects(store.manageTenderFiles({
    action: 'apply', token, attributes: reduced.files, confirmReset: true,
  }), /变化/);
  assert.equal(store.readSchedules().get('work').title, '文件管理打开后又保存的附表');
  await store.manageTenderFiles({ action: 'cancel', token });
  const next = await preview();
  assert.equal(next.impact.changes.length, 2);
  assert(next.impact.changes.every(c => c.kind === 'added'));
  store.saveGlobalFacts([{ id: 'a', title: '工期', content: '手动调整' }]);
  await assert.rejects(next.apply({ confirmReset: true }), /变化/);
  const last = await preview();
  const applied = await last.apply({ confirmReset: true });
  assert(!applied.state.tenderFile.writing.pending);
  assert.equal(store.readWritingSources().files.length, 4);
  assert.equal(applied.state.globalFacts.length, 0);
  assert.match(store.readTenderMarkdownForGeneration(), /新增指标2/);
  const snapshot = store.projectSnapshots({ action: 'list' })[0];
  store.projectSnapshots({ action: 'restore', id: snapshot.id });
  store = make();
  assert.equal(store.loadTechnicalPlan().globalFacts[0].content, '手动调整');
  assert(store.loadTechnicalPlan().tenderFile.writing.pending);
  assert.equal(store.readTenderMarkdownForGeneration(), previous);
  await append('分标段要求.md', '# 第一标段\n工期由60天调整为40天\n# 第二标段\n工期由60天调整为50天');
  const lots = await store.reviewTenderRequirements({ action: 'load' });
  assert.equal(lots.lot, 'n1');
  assert.deepEqual(lots.lots.map(l => l.id), ['n1', 'n2']);
  assert.equal(store.loadTechnicalPlan().tenderFile.writing.lot, 'all');
  const scoped = await preview();
  assert.equal(scoped.impact.scopeChanged, true);
  assert.deepEqual(scoped.impact.edits, []);
  await assert.rejects(store.reviewTenderRequirements({ action: 'load', lot: 'all' }), /标段已变化/);
  const beforeRemoval = store.loadTechnicalPlan();
  const saved = await store.manageTenderFiles({ action: 'begin' });
  const removal = await store.manageTenderFiles({ action: 'remove', token: saved.token, id: saved.files[1].id });
  const commitRemoval = { action: 'apply', token: saved.token, attributes: removal.files };
  await assert.rejects(store.manageTenderFiles(commitRemoval), /确认/);
  await store.manageTenderFiles({ ...commitRemoval, confirmReset: true });
  store = make();
  const afterRemoval = store.loadTechnicalPlan();
  assert(!afterRemoval.tenderFile.writing);
  assert.equal(afterRemoval.tenderFile.fileCount, saved.files.length - 1);
  assert.equal(afterRemoval.globalFacts.length, 0);
  assert.deepEqual(afterRemoval.outlineData, beforeRemoval.outlineData);
  assert.equal(store.readSchedules().size, 0);
  const removalSnapshot = store.projectSnapshots({ action: 'list' })[0];
  store.projectSnapshots({ action: 'restore', id: removalSnapshot.id });
  store = make();
  assert.equal(store.readTenderMarkdownForGeneration(), previous);
  const all = await store.manageTenderFiles({ action: 'begin' });
  for (const file of all.files) {
    await store.manageTenderFiles({ action: 'remove', token: all.token, id: file.id });
  }
  await store.manageTenderFiles({ action: 'apply', token: all.token, attributes: [], confirmPrimary: true, confirmReset: true });
  assert(!store.readWritingBasis());
  assert.equal(store.readTenderMarkdownForGeneration(), '');
  const cleared = make().loadTechnicalPlan();
  assert.equal(cleared.tenderFile, null);
  assert.equal(cleared.globalFacts.length, 0);
  if (kind === 'existing-plan-expansion') assert.deepEqual(cleared.outlineData, beforeRemoval.outlineData);
  else assert(!cleared.outlineData?.outline?.length);
  console.log('通过 ', kind, '移除已启用附件保留目录正文、快照恢复写作依据、移除全部后停用旧依据');
  console.log('通过 ', kind, '单项更新、正文保护、一致性检查、未启用附件纠正与撤回、连续追加与重开、草稿附表和章节进度过期保护、快照恢复和新增标段');
}

async function verifyNumericBoundaries() {
  const { planUpdates } = require('../electron/services/tenderIncrement.cjs');
  const basis = id => ({ id, entries: [{ title: '工期', text: '工期：' + id + '天', category: '交付验收', citations: [] }] });
  const protectedLines = [
    '按原合同，工期为90天，现已作废。', '工期为90天，另计试运行时间。', '原合同约定,工期为90天。',
    '按原合同，\n工期为90天。', '按原合同：\r\n工期为90天。', '**原**工期为90天。', '工期为90天**以上**。', '**工期为90天**以上。', '[工期为90天](https://example.org)',
    '工期为90天[^旧]。', '工期为90天至120天。', '工期为90天？', '工期为90天！', '工期为90天以上。',
  ];
  const simple = ['工期为90天。', '- 工期为90天。', '1. 工期为90天。', '**工期为90天**。'];
  const outline = [...protectedLines, ...simple, '合同生效。本项目工期为90天；工期为90天。']
    .map((content, i) => ({ id: String(i + 1), title: '计划', content }));
  const { preview } = await planUpdates({ plan: { outlineData: { outline } }, before: basis('90'), after: basis('60'), sameScope: true });
  const unsafe = preview.edits.filter(e => Number(e.id) <= protectedLines.length).map(e => outline[Number(e.id) - 1].content);
  assert.deepEqual(unsafe, [], '误命中 ' + JSON.stringify(unsafe));
  assert.deepEqual(preview.edits.map(e => e.proposed), [...simple.map(() => '工期为60天'), '本项目工期为60天', '工期为60天']);
  const applied = await planUpdates({
    plan: { outlineData: { outline } }, before: basis('90'), after: basis('60'), sameScope: true,
    selection: { stamp: preview.stamp, keepFacts: false, indices: preview.edits.map((_, i) => i) },
  });
  assert.deepEqual(applied.rows.map(row => row.content), [
    ...simple.map(line => line.replace('90天', '60天')), '合同生效。本项目工期为60天；工期为60天。',
  ]);
  console.log('通过  数值修改跳过历史说明、附加条件、疑问句和 Markdown 分隔的片段');
}

async function verifyRemovalBoundaries() {
  const { planUpdates } = require('../electron/services/tenderIncrement.cjs');
  const row = (title, value) => ({ title, text: title + '：' + value, category: '技术要求', citations: ['条款'] });
  const before = { id: 'old', entries: [row('交付地点','北京'), row('服务期','30天'), row('验收方式','现场验收'), row('指标1','支持离线复核')] };
  const primary = [row('交付地点','杭州'), row('服务期','1个月'), row('验收方式','现场验收或线上验收')];
  const plan = { workflowKind: 'existing-plan-expansion', outlineData: { outline: [
    { id: 'docx_original', title: '第一部分', description: '交付地点为北京。', content: '' },
    { id: 'docx_replaced', title: '第二部分', description: '交付地点为北京。', content: '已替换。', sourceReplaced: true },
    { id: '3', title: '验收方案', content: '验收方式为现场验收。服务期为30天。', children: [
      { id: '3.1', title: '现场', content: '交付地点为北京。其他手工编辑。' },
      { id: '3.2', title: '现场', content: '交付地点为北京。' },
      { id: '3.3', title: '测试', content: '指标10需核实，指标1支持离线复核。' },
    ] },
  ] } };
  const input = { plan, before, primary, after: null, removal: true, sameScope: true };
  const { preview } = await planUpdates(input);
  assert.equal(preview.scanned, 6);
  assert(preview.chapters.some(item => item.sourceExcerpt === '交付地点为北京。'));
  assert(!preview.chapters.some(item => item.id === 'docx_replaced'));
  assert(preview.chapters.some(item => item.title === '验收方案 / 测试'));
  assert.deepEqual(preview.edits.map(e => [e.id,e.proposed]), [['3.1','交付地点为杭州'],['3.2','交付地点为杭州']]);
  const exact = row('国产化适配', '必须兼容国产系统');
  const byValue = await planUpdates({ ...input, before: { entries: [exact] }, primary: [],
    plan: { outlineData: { outline: [
      { id: 'docx_read', title: '原文', description: '设备必须兼容国产系统。' },
      { id: 'other', title: '采购清单', content: '技术配置必须兼容国产系统。' },
    ] }, workflowKind: 'existing-plan-expansion' },
  });
  assert.equal(byValue.preview.chapters.length, 2);
  assert.equal(byValue.preview.chapters[0].excerpt, '技术配置必须兼容国产系统。');
  assert.equal(byValue.preview.chapters[1].sourceExcerpt, '设备必须兼容国产系统。');
  assert.equal(byValue.preview.edits.length, 0);
  for (const destination of [
    { ...row('交付地点', '杭州'), sources: [{ scope: '范围待核对' }] },
    row('交付地点', '杭州和北京'),
  ]) {
    const check = await planUpdates({ ...input, primary: [destination] });
    assert.equal(check.preview.edits.length, 0);
    assert(check.preview.chapters.some(item => item.id === '3.1'));
  }
  const scoped = await planUpdates({ ...input, sameScope: false });
  assert.equal(scoped.preview.edits.length, 0);
  const selection = { stamp: preview.stamp, keepFacts: false, indices: [] };
  assert.deepEqual((await planUpdates({ ...input, selection })).rows, []);
  const changed = await planUpdates({ ...input, selection: { ...selection, indices: [0] } });
  assert.deepEqual(changed.rows, [{ kind: 'chapter', id: '3.1', content: '交付地点为杭州。其他手工编辑。' }]);
  assert.equal(plan.outlineData.outline[0].description, '交付地点为北京。');
  assert.equal(plan.outlineData.outline[2].children[1].content, '交付地点为北京。');
  console.log('通过  附件移除逐章选择、同名子章、原稿只读、单位变化、并列条件和标段变化保护');
}

async function verifySemanticBoundaries() {
  const { planUpdates } = require('../electron/services/tenderIncrement.cjs');
  const { reviewRemoval, scopedInput } = require('../electron/services/tenderRemovalReview.cjs');
  const { reviewScope } = require('../src/shared/utils/tenderReviewScope.mjs');
  const files = require('../package.json').build.files;
  for (const file of ['src/shared/prompts/tenderRemovalReview.cjs', 'src/shared/utils/tenderReviewScope.mjs'])
    assert(files.includes(file), file + ' 必须随安装包提供');
  const row = (title, days) => ({ title, text: title + '：' + days + '天', category: '技术要求', citations: ['测试'] });
  const clause = '签约后60天内完成供货。';
  const before = { id: 'test', entries: [row('交付周期',60),row('部署周期',60)] };
  const primary = [row('交付周期',90),row('部署周期',120)];
  const plan = {workflowKind:'existing-plan-expansion',outlineData:{outline:[
    { id:'docx_a', title:'原稿节', description:clause, content:'' },
    { id:'docx_b', title:'替换节', description:'已被替换的原稿文字', sourceReplaced:true, content:'保留手工补充。' },
    { id:'1', title:'准备阶段', content:clause },
    { id:'2', title:'交接时间', content:'历史合同曾约定60天交货。' },
    { id:'3', title:'范围边界', content:'合同约定160天交货。' },
    { id:'4', title:'重复引文', content:clause + clause },
    { id:'5', title:'时间安排', content:'交付周期为60天。' },
    { id:'6', title:'保障安排', content:'测试交付后保留备份。'.repeat(900) },
  ]}};
  const input = { plan, before, primary, removal:true, sameScope:true };
  const { preview, aiInput } = await planUpdates({...input, prepareAi:true});
  assert(preview.aiPlan.includesOriginal && preview.aiPlan.batches >= 2);
  const onlyOriginal = { mode: 'custom', ids: ['docx_a'] };
  const source = scopedInput(preview.aiPlan, aiInput, onlyOriginal);
  assert.equal(reviewScope(preview.aiPlan, onlyOriginal).includesOriginal, true);
  assert.deepEqual(source.groups.flat().map(p => [p.nodeId, p.readOnly]), [['docx_a', true]]);
  const subset = { mode: 'custom', ids: ['6', '2'] };
  const selected = scopedInput(preview.aiPlan, aiInput, subset);
  const estimate = reviewScope(preview.aiPlan, subset);
  assert.equal(estimate.includesOriginal, false);
  assert.equal(estimate.batches, selected.groups.length * selected.rules.length);
  assert.deepEqual(selected.groups.flat(), aiInput.groups.flat().filter(p => ['2', '6'].includes(p.nodeId)));
  assert.throws(() => scopedInput({ ...preview.aiPlan, options: [] }, aiInput, { mode: 'related' }), /请选择/);
  let calls = 0;
  const service = { collectJsonResponse: async ({ messages }) => {
    calls++;
    assert(!messages[1].content.includes('已被替换的原稿文字'));
    const { passages } = JSON.parse(messages[1].content);
    const findings = passages.flatMap(({ id, title, text }) => {
      if (title === '保障安排' || title === '替换节') return [];
      const note = {passage:id,change:1,quote:title==='重复引文' ? clause : text,reason:'旧时间',advice:'核实期限'};
      return title==='准备阶段' ? [note,{...note,change:2}] : [note];
    });
    return {findings};
  }};
  const run = (svc, checkpoint) => reviewRemoval(aiInput, svc, new AbortController().signal, () => {}, checkpoint);
  const review = await run(service);
  assert.equal(calls,preview.aiPlan.batches);
  const result = await planUpdates({...input,aiReview:{ ...review, base:preview.stamp }});
  assert.equal(result.preview.aiResult.rejected,1);
  assert.equal(result.preview.aiResult.editable,0);
  assert.equal(result.preview.edits.length,1); // 只保留原有的明确建议。
  assert(result.preview.chapters.find(c => c.id === 'docx_a').aiNotes[0].readOnly);
  let batch = 0;
  const checkpoint = {};
  await assert.rejects(run({collectJsonResponse: async req => {
    if (++batch===2) throw Error('中断');
    return service.collectJsonResponse(req);
  }}, checkpoint), /中断/);
  assert.equal(checkpoint.done, 1);
  await assert.rejects(reviewRemoval(source, service, new AbortController().signal, () => assert.fail(), checkpoint), /范围已变化/);
  const callsBeforeResume = calls;
  assert.deepEqual(await run(service, checkpoint), review);
  assert.equal(calls - callsBeforeResume, preview.aiPlan.batches - 1);
  console.log('通过  分批深度复核和继续、原稿只读、重复和缺失引文、历史说明、多项冲突、局部失败保护');
}

async function main() {
  await verifySemanticBoundaries();
  await verifyRemovalBoundaries();
  verifyScope();
  await verifyNumericBoundaries();
  for (const kind of ['technical-plan', 'existing-plan-expansion']) {
    for (const verify of [verifyIncrement, verifyProject]) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), '核对多份文件-'));
      const app = { getPath: () => root, once() {} };
      const { db } = createSqliteDatabase(app);
      try {
        await verify(root, app, db, kind);
      } finally {
        db.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
