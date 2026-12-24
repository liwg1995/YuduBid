const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runBidAnalysisTask } = require('../electron/services/bidAnalysisTask.cjs');
const { checkScoringCoverage, getCurrentCoverageReport } = require('../electron/services/scoringCoverage.cjs');
const { buildQualityReport } = require('../electron/services/bidQuality.cjs');
const { scoringRules } = require('../src/shared/utils/scoringRules.mjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');

async function verifyOwnershipAndConditions() {
  const title = '培训安排';
  const both = '明确培训时间和培训地点。';
  const delivery = '提供交付清单。';
  const tender = `|评分项|评分标准|分值|\n|---|---|---|\n|${title}|${both}|5分|\n|实施交付|${delivery}|4分|`;
  const met = requirement => ({ requirement, status: 'met', references: [0], reason: '正文已说明' });
  const time = met('培训时间');
  const place = met('培训地点');
  const missing = { requirement: '培训地点', status: 'missing', references: [], reason: '未找到地点' };
  const failed = [];
  async function verify(name, standard, conditions, expected, options = {}) {
    const quote = options.quote || '培训时间为周二。';
    const state = {
      tenderFile: { contentHash: 'fixture' },
      techRequirements: `【评分项名称】：${title}\n【评分标准】：${standard}\n【数据来源】：评分表`,
      outlineData: { outline: [{ id: '1', title: '实施安排', content: quote }] },
    };
    let calls = 0;
    const ai = { async chat({ messages }) {
      calls++;
      return JSON.stringify(JSON.parse(messages[1].content).passages
        ? { evidence: [{ section: 0, quote }] } : { conditions });
    } };
    const content = await checkScoringCoverage(ai, state, undefined, { tender, ...options.source });
    state.bidAnalysisTasks = { scoringCoverage: { status: 'success', content } };
    const report = getCurrentCoverageReport(state);
    const row = report.rows[0];
    const quality = await buildQualityReport(state);
    const section = quality.sections.find(s => s.category === 'scoring');
    const passed = expected === '已找到响应';
    if (row.label !== expected || section.matched !== Number(passed) || section.count !== Number(!passed) ||
        calls !== (options.unlocated ? 0 : 2) || (options.unlocated && row.source) ||
        (options.note && !options.note.test(row.notes.join('')))) {
      failed.push({ name, actual: row.label, expected, calls, matched: section.matched, notes: row.notes });
    }
    return { state, content };
  }
  await verify('唯一标准挂错行', delivery, [met('交付清单')], '待核验', { quote: delivery, unlocated: true });
  await verify('备注列出现同名标题不算归属', delivery, [met('交付清单')], '待核验', {
    unlocated: true, source: { tender: '|评分项|备注|标准|\n|---|---|---|\n|实施交付|培训安排|提供交付清单。|' },
  });
  await verify('仅命中同一格后半段', '培训地点。', [place], '待核验', { unlocated: true });
  await verify('仅命中同一格前半段', '明确培训时间', [time], '待核验', { unlocated: true });
  await verify('多文件错行', delivery, [met('交付清单')], '待核验', {
    quote: delivery, unlocated: true, source: { basis: { title: '评分表', entries: [{ text: tender, citations: [] }] } },
  });
  await verify('漏查地点', both, [time], '待核验', { note: /培训地点/ });
  await verify('重复时间不能补齐地点', both, [time, time], '待核验');
  for (const standard of ['明确培训时间与培训地点。', '（1）培训时间；（2）培训地点。', '1、培训时间；2、培训地点。']) {
    await verify('并列或编号条件漏项', standard, [time], '待核验', {
      source: { tender: '## 培训安排\n' + standard }, note: /培训地点/,
    });
  }
  await verify('整条笼统判满足', both, [met(both)], '待核验');
  await verify('明确缺少地点', both, [time, missing], '响应不足');
  await verify('正确匹配单条件', '说明培训时间。', [time], '已找到响应', {
    source: { tender: '【评分项名称】：培训安排\n【评分标准】：说明培训时间。' },
  });
  const complete = await verify('逆序完整且同一引文', both, [place, time], '已找到响应', {
    quote: '培训时间为周二，培训地点为一号会议室。',
  });
  const list = '提供培训时间、培训地点及培训对象，每项2分，最高6分。';
  await verify('三项漏一项', list, [time, place], '待核验', { source: { tender: title + '：' + list }, note: /培训对象/ });
  await verify('分值不作为独立条件', list, [time, place, met('培训对象')], '已找到响应', {
    source: { tender: title + '：' + list }, quote: '培训时间为周二，培训地点为一号会议室，培训对象为管理员。',
  });
  assert.deepEqual(failed, []);
  const old = JSON.parse(complete.content);
  old.version = 2;
  complete.state.bidAnalysisTasks.scoringCoverage.content = JSON.stringify(old);
  assert.equal(getCurrentCoverageReport(complete.state).status, 'stale', '旧评分结论不得继续用于报告和导出');
  assert.equal((await buildQualityReport(complete.state)).sections.find(s => s.category === 'scoring').status, 'stale');
}

async function main() {
  await verifyOwnershipAndConditions();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '评分核查-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => dir });
  const { db } = createSqliteDatabase(app);
  try {
    const store = createTechnicalPlanStore({ app, db });
    const rules = [
      ['服务保障', '明确故障响应时间和恢复时间。'],
      ['培训', '说明培训时间和地点。'],
      ['交付', '提供交付清单。'],
      ['质保', '承诺质保期限。'],
      ['无出处', '提供额外人员证明。'],
    ];
    const tender = rules
      .slice(0, 4)
      .map(([title, text]) => '|' + title + '|' + text + '|5分|')
      .join('\n');
    const techRequirements = rules
      .map(([title, text]) => '**【评分项名称】：**' + title + '\n【评分标准】：' + text + '\n【数据来源】：评分表')
      .join('\n') + '\n【评分项名称】：服务保障\n【评分标准】：明确故障响应时间和恢复时间。\n【数据来源】：附件三';
    assert.equal(scoringRules(techRequirements)[0].title, '服务保障');
    assert.equal(scoringRules(techRequirements).length, 5);
    assert.match(scoringRules(techRequirements)[0].details, /评分表[\s\S]*附件三/);
    const entry = '【评分项名称】：培训\n【权重/分值】：3分\n【评分标准】：提供培训计划。\n【数据来源】：第一标段';
    for (const distinct of [entry.replace('培训', '演练'), entry.replace('3分', '5分'), entry.replace('第一标段', '第二标段'), entry.replace('提供', '调整')]) {
      assert.equal(scoringRules(entry + '\n' + distinct).length, 2);
    }
    store.importTenderMarkdown({ fileName: '评分表.md', markdown: tender + '\n# 附件三\n' + tender.split('\n')[0] });
    const response = '故障响应时间为30分钟。',
      recovery = '2小时内恢复。';
    const outline = [
      { id: '1', title: '运维', content: response },
      { id: '2', title: '培训安排', content: '培训时间为周二。' },
      { id: '3', title: '变更', content: '常规事项。'.repeat(2100) + recovery },
      { id: '4', title: '交付', content: '' },
    ];
    store.updateTechnicalPlan({ techRequirements, outlineData: { outline } });
    let interrupted = true,
      firstCalls = 0;
    const aiService = {
      chat: async (request) => {
        const { rule, passages, quotes } = JSON.parse(request.messages[1].content);
        if (rule.title === '无出处') throw Error('不得在缺失依据时判分');
        if (rule.title === '服务保障') firstCalls++;
        if (rule.title === '培训' && interrupted) throw Error('模拟中断');
        if (passages) {
          const evidence = [];
          for (const { content, section } of passages) {
            if (rule.title === '服务保障')
              for (const quote of [response, recovery]) if (content.includes(quote)) evidence.push({ quote, section });
            if (rule.title === '培训' && content.includes('周二'))
              evidence.push({ quote: '培训时间为周二。', section });
            if (rule.title === '质保') evidence.push({ quote: '并不存在的承诺', section });
          }
          return JSON.stringify({ evidence });
        }
        if (rule.title === '服务保障')
          assert.deepEqual(
            quotes.map((q) => q.quote),
            [response, recovery],
          );
        const conditions = (rule.title === '服务保障' ? ['故障响应时间', '恢复时间'] : ['培训时间', '地点']).map(
          (requirement, i) => ({
            requirement,
            status: quotes[i] ? 'met' : 'missing',
            reason: quotes[i] ? '有说明' : '未明确地点',
            references: quotes[i] ? [i] : [],
          }),
        );
        return JSON.stringify({ conditions });
      },
    };
    const run = () =>
      runBidAnalysisTask({
        aiService,
        workspaceStore: store,
        updateTask: (partial) => ({ task_id: 'mock', type: 'bid-analysis', logs: [], ...partial }),
        payload: { task_ids: ['scoringCoverage'] },
      });
    await run();
    const partial = getCurrentCoverageReport(store.loadTechnicalPlan());
    assert.equal(partial.status, 'partial');
    assert.equal(partial.rows.length, 1);
    const before = firstCalls;
    interrupted = false;
    await run();
    assert.equal(firstCalls, before);
    const state = store.loadTechnicalPlan();
    const report = getCurrentCoverageReport(state);
    assert.equal(report.status, 'current', state.bidAnalysisTasks.scoringCoverage.error);
    assert.match(report.content, /第 1、6 行/);
    assert.deepEqual(
      report.rows.map((row) => row.label),
      ['已找到响应', '响应不足', '疑似遗漏', '待核验', '待核验'],
    );
    assert.deepEqual(
      report.rows[0].evidence.map((item) => item.id),
      ['1', '3'],
    );
    assert(!report.content.includes('并不存在的承诺'));
    assert.equal(getCurrentCoverageReport(state, outline.slice(0, 2)).status, 'stale');
    assert.equal(getCurrentCoverageReport({ ...state, selectedBidSectionId: '不同标段' }).status, 'stale');
    const result = await buildDocxResult({
      documentScope: 'bid',
      exportMode: 'basic',
      outline,
      scoringResponse: scoringRules(techRequirements).map((item) => ({ ...item, chapterIds: [] })),
      scoringCoverageReport: report,
    });
    const xml = new (require('adm-zip'))(result.buffer).readAsText('word/document.xml');
    for (const keyword of ['响应不足', '疑似遗漏', '未明确地点', 'PAGEREF', '评分原文', response])
      assert(xml.includes(keyword), keyword);
    assert.match(xml, /第 1、6 行/);
    const repeated = JSON.parse(await checkScoringCoverage({ chat: async () => '{"evidence":[]}' },
      { ...state, techRequirements: entry }, undefined, { tender: '## 培训\n\n提供培训计划。\n## 培训\n\n提供培训计划。' }));
    assert.match(repeated.rows[0].notes[0], /第 3、6 行/);
    const twoLots = '# 第一标段\n|培训|提供培训计划。|3分|\n# 第二标段\n|培训|提供培训计划。|5分|';
    const independent = JSON.parse(await checkScoringCoverage({ chat: async () => '{"evidence":[]}' }, {
      ...state, bidSections: undefined, techRequirements: entry + '\n' + entry.replace('第一标段', '第二标段').replace('3分', '5分'),
    }, undefined, { tender: twoLots }));
    assert.deepEqual(independent.rows.map(item => item.source), ['提供培训计划。', '提供培训计划。']);
    assert.ok(independent.rows.every(item => !item.notes.join('').includes('合并核验')));
    const unscoped = JSON.parse(await checkScoringCoverage({ chat: () => assert.fail('不能跨标段核验') },
      { ...state, bidSections: undefined, techRequirements: entry.replace('第一标段', '评分表') }, undefined,
      { tender: twoLots.replace('5分', '3分') }));
    assert.equal(unscoped.rows[0].label, '待核验');
    for (const other of ['|培训|提供培训计划。|5分|', '|其他项目|提供培训计划。|3分|']) {
      const checked = JSON.parse(await checkScoringCoverage({ chat: () => assert.fail('有歧义的来源不能自动判分') },
        { ...state, techRequirements: entry }, undefined, { tender: '|培训|提供培训计划。|3分|\n' + other }));
      assert.equal(checked.rows[0].label, '待核验');
    }
    store.saveChapterContent({ nodeId: '1', content: '内容已修改' });
    assert.equal(getCurrentCoverageReport(store.loadTechnicalPlan()).status, 'stale');
    console.log('通过：评分项归属、多条件完整性、综合质量报告计数、跨段合并、空章、证据核验、断点重试、Word 引用、版本失效。');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
if (process.versions.electron && process.type === 'browser') {
  const { app } = require('electron');
  app
    .whenReady()
    .then(main)
    .then(() => app.exit(0))
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
} else
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
