const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runBidAnalysisTask } = require('../electron/services/bidAnalysisTask.cjs');
const { getCurrentCoverageReport } = require('../electron/services/scoringCoverage.cjs');
const { scoringRules } = require('../src/shared/utils/scoringRules.mjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');

async function main() {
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
    const { checkScoringCoverage } = require('../electron/services/scoringCoverage.cjs');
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
    console.log('通过：短承诺、跨段合并、空章、响应不足、错引及无出处降级、断点重试、Word 引用、版本失效。');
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
