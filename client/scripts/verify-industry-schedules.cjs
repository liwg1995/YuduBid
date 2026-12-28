const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const Zip = require('adm-zip');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { scheduleTotals, scheduleReview } = require('../src/features/technical-plan/components/scheduleTotals.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '行业附表-'));
const app = Object.assign(new EventEmitter(), { getPath: () => dir });
let database, store, manager, reply, written, onWrite;
const wait = () => new Promise(resolve => setTimeout(resolve, 10));
function open() {
  database = createSqliteDatabase(app);
  store = createTechnicalPlanStore({ db: database.db, app });
  manager = createTaskService({
    app, aiService: { collectJsonResponse: request => reply(request) },
    technicalPlanStore: {
      forWorkflow: () => store, loadTechnicalPlan: () => store.loadTechnicalPlan(),
      updateTechnicalPlan: patch => store.updateTechnicalPlan(patch),
    },
    exportService: {
      async exportWord(payload, _, __, options) {
        const { buffer } = await buildDocxResult(payload, options);
        onWrite?.();
        options.beforeWrite(path.join(dir, '临时附表.docx'));
        written = new Zip(buffer).readAsText('word/document.xml');
        return { success: true };
      },
    },
  });
}
const run = (action, data = {}) => manager.industrySchedules({ projectId: 'demo', action, ...data });
const read = () => run('inspect');
const target = (view, form) => ({ id: form.id, signature: view.signature, revision: form.revision });
const byId = (view, id) => view.forms.find(t => t.id === id);
async function done(expected = 'success') {
  for (let i = 0; i < 300 && manager.peekActiveTasks().length; i++) await wait();
  const result = await read();
  assert.equal(result.task.status, expected, result.task.error);
  return result;
}
function sampleWord() {
  const zip = new Zip();
  const paragraph = value => '<w:p><w:r><w:t>' + value + '</w:t></w:r></w:p>';
  const cell = (value, props = '') => '<w:tc><w:tcPr>' + props + '</w:tcPr>' + paragraph(value) + '</w:tc>';
  const tr = (...cells) => '<w:tr>' + cells.join('') + '</w:tr>';
  const rows = [
    tr(cell('工种', '<w:vMerge w:val="restart"/>'), cell('按施工阶段投入劳动力（人）', '<w:gridSpan w:val="2"/>')),
    tr(cell('', '<w:vMerge/>'), cell('准备阶段'), cell('安装阶段')),
    tr(cell('焊工'), cell(''), cell('')),
    tr(cell('电工'), cell('____'), cell('待填写')),
    tr(cell('合计'), cell(''), cell('')),
  ];
  const xml = paragraph('附表三 劳动力计划表') + '<w:tbl>' + rows.join('') + '</w:tbl>' + paragraph('注：每班人数按人计。');
  zip.addFile('word/document.xml', Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + xml + '</w:body></w:document>'));
  const file = path.join(dir, '招标原件.docx');
  fs.writeFileSync(file, zip.toBuffer());
  return file;
}

async function checkCalendarDays() {
  const schedule = (start, end, days) => [['1', '施工', '安装', start, end, days, '完成验收']];
  const over = schedule('第1天', '第120天', '120日历天');
  const source = markdown => store.importTenderMarkdown({ fileName: '工程.md', markdown });
  const progress = view => target(view, byId(view, 'progress'));
  source('本项目施工工期不得超过90日历天。');
  const draft = await run('save', { ...progress(await read()), rows: over });
  const current = progress(draft);
  await assert.rejects(run('confirm', { ...current, rows: over }), /第 1 行超出招标工期 30 天/);
  assert.deepEqual(byId(await read(), 'progress').rows, over);
  await assert.rejects(run('confirm', { ...current, rows: schedule('第9天', '第1天', '9日历天') }), /早于/);
  await assert.rejects(run('confirm', { ...current, rows: schedule('第9天', '第11天', '2日历天') }), /共 3 天/);
  await assert.rejects(run('confirm', { ...current, rows: schedule('第90天', '第91天', '2日历天') }), /超出招标工期 1 天/);
  const good = await run('confirm', { ...current, rows: schedule('第90天', '第90天', '1日历天') });
  assert(byId(good, 'progress').confirmed);
  // 模拟旧版本已确认的数据，导出前仍需复核。
  store.saveSchedule('progress', { ...store.readSchedules().get('progress'), rows: over });
  await assert.rejects(run('export', { signature: good.signature, selected: [progress(good)] }), /超出招标工期 30 天/);
  for (const markdown of ['工期为90工作日。', '工期为90日历天。工期为120日历天。', '第一标段\n工期为90日历天。\n第二标段\n以合同为准。']) {
    source(markdown);
    const view = await run('confirm', { ...progress(await read()), rows: over });
    assert(byId(view, 'progress').confirmed);
  }
  store.saveSelectedBidSection('section-1');
  await assert.rejects(run('confirm', { ...progress(await read()), rows: over }), /超出招标工期 30 天/);
}

function verifyTotals(original) {
  const labor = [['焊工', '0', '12'], ['电工', '2', '4']];
  assert.match(scheduleReview(original, labor).summary, /峰值 16 人 · 安装阶段/);
  assert.deepEqual(scheduleTotals(original, labor).map(item => item.col), [1, 2]);
  const filled = structuredClone(original);
  filled.footer[0].cells[1].text = '2人';
  filled.footer[0].cells[2].text = '18';
  const problems = scheduleTotals(filled, labor);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].col, 2);
  assert.match(problems[0].message, /合计 16 人，原表为 18/);
  assert.equal(filled.footer[0].cells[2].text, '18');
  const invalid = scheduleReview(filled, [['焊工', '0', '0.5'], ['电工', '2', '4']]);
  assert.match(invalid.summary, /暂不计算峰值/);
  assert.equal(invalid.issues.length, 1, '人数列不应在拒绝小数后仍给出小数合计');
  const equipment = {
    columns: ['序号', '额定功率', '数量', '单位', '单价', '面积（平方米）'], serial: true, body: [], seed: [],
    footer: [{ cells: ['合计', '99', '3', '', '999', '0.30'].map((text, col) => ({ text, col, span: 1 })) }],
  };
  const rows = [['1', '5', '1', '台', '10', '0.1'], ['2', '6', '2', '台', '20', '0.2'], ['3', '', '', '', '', '']];
  assert.deepEqual(scheduleTotals(equipment, rows), []);
  rows[1][3] = '套';
  assert.match(scheduleTotals(equipment, rows)[0].message, /第 2 行.*人工核对/);
  rows[1][3] = '台';
  rows[0][2] = '';
  assert.match(scheduleTotals(equipment, rows)[0].message, /第 1 行.*人工核对/);
  rows[0][2] = '1';
  rows[1][5] = '0.21';
  assert.match(scheduleTotals(equipment, rows)[0].message, /合计 0.31 平方米/);
  console.log('通过原表合计行、阶段人数、数量单位、空白行和小数精度核对');
}

async function verifyScheduleReview() {
  require('./verify-schedule-totals-desktop.cjs').seed(store);
  const data = await read();
  const labor = byId(data, 'labor');
  const land = byId(data, 'land');
  assert.deepEqual(data.claims.map(c => [c.type, c.value, c.unit]), [['labor', '6', '人'], ['land', '12.5', '平方米']]);
  const jobs = [['1', '焊工', '6', '1', '0', ''], ['2', '电工', '0', '5', '0', ''], ['3', '', '', '', '', '']];
  const before = structuredClone(jobs);
  const view = scheduleReview(labor, jobs, data.claims);
  assert.deepEqual(view.stages.map(s => s.message), ['准备阶段 6 人', '施工阶段 6 人', '收尾阶段 0 人']);
  assert.match(view.summary, /峰值 6 人 · 准备阶段、施工阶段/);
  assert.deepEqual(view.issues, []);
  assert.deepEqual(jobs, before);
  assert.equal(scheduleReview(labor, [jobs[2]]).summary, '');
  for (const input of ['', '1.5', '-1', '1 人次', '1 2', '不适用']) {
    const incomplete = scheduleReview(labor, [['1', '工种', '0', input, '3人', '']], data.claims);
    assert.match(incomplete.summary, /暂不计算峰值/);
    assert.deepEqual(incomplete.issues.map(s => [s.row, s.col]), [[0, 3]]);
  }
  const mismatch = scheduleReview(labor, [['1', '工种', '1', '5', '0', '']], data.claims);
  assert.match(mismatch.issues[0].message, /施工组织.*第 1 行.*6 人.*5 人/);
  const areas = [['1', '仓库', '0.1㎡'], ['2', '库房', '12.4平方米'], ['3', '未使用', '0'], ['4', '', '']];
  const area = scheduleReview(land, areas, data.claims);
  assert.equal(area.summary, '已填面积合计 12.5 平方米');
  assert.deepEqual(area.issues, []);
  for (const input of ['', '12亩', '-3', '1 2', '0.5 至 1']) {
    assert.match(scheduleReview(land, [['1', '库房', input]], data.claims).summary, /暂不合计/);
  }
  const statement = [
    '劳动力峰值不得超过 8 人。', '示例：临时用地总面积为 10 亩。', '劳动力峰值为 1.5 人。',
    '<!-- 劳动力峰值为 100 人。 -->', '```', '临时用地总面积为 30 平方米。', '```',
    '本项目劳动力峰值为 5 人。临时用地总面积为 12.50 ㎡。', '劳动力峰值为 5 人。',
  ].join('\n');
  store.updateTechnicalPlan({ outlineData: { outline: [{ id: '2', title: '施工', content: statement }] } });
  const refreshed = await read();
  assert.notEqual(refreshed.signature, data.signature);
  assert.deepEqual(refreshed.claims.map(c => [c.type, c.value]), [['labor', '5'], ['land', '12.50']]);
  assert.deepEqual(scheduleReview(land, areas, refreshed.claims).issues, []);
  assert.equal(store.readSchedules().size, 0, '只读核对应不写入附表');

  store.importTenderMarkdown({ fileName: '原表.md', markdown: [
    '## 临时用地表', '', '|用途|长（米）|宽（m）|数量（处）|面积（㎡）|',
    '|---|---|---|---|---|', '|办公区|2.1|4|2|16.81|',
  ].join('\n') });
  const source = (await read()).forms[0];
  assert.equal(source.type, 'land');
  const product = scheduleReview(source, source.rows);
  assert.deepEqual(product.issues.map(issue => [issue.row, issue.col]), [[0, 4]]);
  assert.match(product.issues[0].message, /2.1 × 4 × 2 ＝ 16.8 平方米.*16.81/);
  assert.equal(source.rows[0][4], '16.81');
  assert.deepEqual(scheduleReview(source, [['料场', '0.1', '0.2m', '3处', '0.06']]).issues, []);
  assert.deepEqual(scheduleReview(source, [['料场', '1', '2', '0', '0']]).issues, []);
  for (const bad of ['', '2.7', '3人']) {
    assert.equal(scheduleReview(source, [['仓库', '2', '5', bad, '10']]).issues[0].col, 3);
  }
  const mixed = scheduleReview(source, [['仓库', '2', '5厘米', '1', '10']]);
  assert.match(mixed.issues[0].message, /未复核面积乘积/);
  console.log('通过分阶段合计、并列峰值、正文明示与过期、缺值和零分离、用地总计、乘积精度及只读定位');
}

async function test() {
  open();
  database.db.exec('DROP TABLE technical_plan_schedules; PRAGMA user_version=40');
  database.close();
  open();
  await checkCalendarDays();
  store.importTenderMarkdown({ fileName: '招标原件.docx', sourcePath: sampleWord(), markdown: '施工工期为90日历天。' });
  store.updateTechnicalPlan({ outlineData: { project_name: '测试', outline: [
    { id: '1', title: '施工计划', content: '焊工准备阶段3人，安装阶段12人。电工准备阶段2人，安装阶段4人。' },
  ] } });
  let data = await read();
  const original = data.forms[0];
  verifyTotals(original);
  assert.equal(original.source, 'DOCX');
  assert.equal(original.header.length, 2);
  assert.deepEqual(original.rows, [['焊工', '', ''], ['电工', '', '']]);
  assert.equal(original.footer.length, 1);
  for (const group of ['信息化', '工程']) assert.equal(data.forms.filter(f => f.group === group).length, 5);
  const first = target(data, original);
  await assert.rejects(run('confirm', { ...first, rows: original.rows }), /准备阶段/);
  await assert.rejects(run('save', { ...first, rows: [['木工', '', ''], ['电工', '', '']] }), /预填/);
  const prefill = [['焊工', '3', ''], ['电工', '', '']];
  data = await run('save', { ...first, rows: prefill });
  await assert.rejects(run('save', { ...first, rows: prefill }), /变化/);
  reply = async ({ messages }) => {
    const { evidence } = JSON.parse(messages[1].content);
    assert(evidence.some(e => e.text.includes('90日历天')));
    const a = evidence.find(e => e.text.startsWith('焊工')).id;
    const b = evidence.find(e => e.text.startsWith('电工')).id;
    return { rows: [
      { row: 1, cells: ['木工', '93', '12'], sources: [a] },
      { row: 2, cells: ['电工', '2', '999'], sources: [b] },
    ] };
  };
  await run('generate', target(data, data.forms[0]));
  data = await done();
  assert.deepEqual(data.forms[0].suggestion.rows, [['焊工', '3', '12'], ['电工', '2', '']]);
  assert.deepEqual(data.forms[0].rows, prefill);
  await assert.rejects(run('export', { signature: data.signature, selected: [target(data, data.forms[0])] }), /确认/);
  database.close();
  open();
  data = await read();
  data = await run('adopt', target(data, data.forms[0]));
  const validReply = reply;
  reply = async ({ messages }) => {
    const { evidence } = JSON.parse(messages[1].content);
    const welding = evidence.find(e => e.text.startsWith('焊工')).id;
    return { rows: [{ row: 2, cells: ['电工', '', '12'], sources: [welding] }] };
  };
  await run('generate', target(data, data.forms[0]));
  data = await done('error');
  assert.equal(data.forms[0].suggestion, undefined);
  assert.equal(data.forms[0].rows[1][2], '');
  reply = validReply;
  const rows = data.forms[0].rows;
  rows[1][2] = '4';
  data = await run('confirm', { ...target(data, data.forms[0]), rows });
  const team = byId(data, 'team');
  data = await run('confirm', { ...target(data, team), rows: [['1', '项目经理', '施工', '1', '全过程', '统筹进度 & 验收']] });
  const exportOptions = { signature: data.signature, selected: [target(data, data.forms[0]), target(data, byId(data, 'team'))] };
  await run('export', exportOptions);
  assert.equal(written.match(/<w:tbl>/g).length, 2);
  assert.match(written, /w:gridSpan w:val="2"/);
  assert.match(written, /w:vMerge w:val="continue"/);
  assert.match(written, /注：每班人数/);
  assert.match(written, /合计/);
  assert.match(written, /统筹进度 &amp; 验收/);
  assert(!written.includes('焊工准备阶段'));
  await run('export', { ...exportOptions, withBody: true });
  assert(written.includes('焊工准备阶段'));
  assert(written.indexOf('焊工准备阶段') < written.indexOf('附表三'));
  onWrite = () => store.saveChapterContent({ nodeId: '1', content: '修改后的施工工期。' });
  await assert.rejects(run('export', exportOptions), /变化/);
  onWrite = null;
  data = await read();
  assert(data.forms[0].stale && !data.forms[0].confirmed);
  await assert.rejects(run('export', { ...exportOptions, signature: data.signature }), /确认/);

  const md = ['# 第一标段', '', '## 设备配置清单', '', '| 序号 | 设备名称 | 型号 | 数量 |', '|---|---|---|---|', '|1|服务器|A-01|2|',
    '', '注：设备现场交付。', '', '# 第二标段', '', '## 临时用地表', '', '| 用途 | 面积 | 位置 | 需用时间 |', '|---|---|---|---|', '|第二标段机密|500|东侧|半年|'].join('\n');
  const backup = store.projectSnapshots({ action: 'create' })[0].id;
  store.importTenderMarkdown({ fileName: '工程.md', markdown: '## 施工进度计划表\n\n<table><thead><tr><th rowspan="2">工序</th><th colspan="2">任务</th></tr><tr><th>开始</th><th>结束</th></tr></thead><tr><td>安装</td><td></td><td></td></tr></table>\n\n注：日期按合同约定。' });
  const html = (await read()).forms[0];
  assert.equal(html.group, '招标原表');
  assert.equal(html.header[0].cells[1].span, 2);
  assert.equal(html.header[1].cells[0].merge, 'continue');
  assert.deepEqual(html.notes, ['注：日期按合同约定。']);
  store.importTenderMarkdown({ fileName: '标段.md', markdown: md });
  assert.equal(store.readSchedules().size, 0);
  store.saveSelectedBidSection('section-1');
  data = await read();
  assert.equal(data.forms.length, 11);
  assert.equal(data.forms[0].title, '设备配置清单');
  assert(!JSON.stringify(data).includes('第二标段机密'));
  reply = async ({ messages }) => {
    assert(!messages[1].content.includes('第二标段机密'));
    return { rows: [{ row: 1, cells: ['1', '不存在'], sources: [999] }] };
  };
  await run('generate', target(data, byId(data, 'hardware')));
  await done('error');
  assert.equal(store.readSchedules().size, 0);
  reply = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('中止')), { once: true }));
  const { task } = await run('generate', target(data, byId(data, 'hardware')));
  await run('stop', { taskId: task.task_id });
  await done('stopped');
  assert.equal(store.readSchedules().size, 0);
  store.projectSnapshots({ action: 'restore', id: backup });
  assert.deepEqual((await read()).forms[0].rows, rows);
  await verifyScheduleReview();
  console.log('行业附表通过：10 种模板、标段隔离、原表合并、建议核验、确认与过期、取消、快照、单独及合并导出。');
}
test().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  database?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
