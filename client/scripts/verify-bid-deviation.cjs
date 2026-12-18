const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runBidAnalysisTask } = require('../electron/services/bidAnalysisTask.cjs');
const { getCurrentCoverageReport } = require('../electron/services/scoringCoverage.cjs');
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '评分核查-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => dir });
  const { db } = createSqliteDatabase(app);
  try {
    const store = createTechnicalPlanStore({ app, db });
    const quotes = [
      '工期不超过90天',
      '质保期不少于2年',
      '带宽至少100Mbps',
      '需异地备份',
      '容量至少10GB',
      '至少10台',
      '响应不超过60分钟',
      '支持中文',
      '提供巡检',
    ];
    const answers = [
      '工期120天',
      '质保期24个月',
      '带宽10Mbps',
      '',
      '容量1MB',
      '9台',
      '响应1小时',
      '无此引文',
      '提供巡检',
    ];
    const rules = quotes.map((quote, i) => ({ quote, category: ['工期', '质保期'][i] || '技术参数' }));
    store.importTenderMarkdown({ fileName: '招标.md', markdown: quotes.join('。') });
    const outline = [
      { id: 'a', title: '承诺', content: answers.filter((_, i) => i !== 7).join('。') },
      { id: 'b', title: '补充', content: '另有质保期12个月。' },
    ];
    store.updateTechnicalPlan({ outlineData: { outline } });
    let fail = true,
      extractions = 0;
    const aiService = {
      chat: async (request) => {
        if (request.logTitle === '偏离检查提取要求') {
          extractions++;
          return JSON.stringify({ rules });
        }
        const subset = JSON.parse(request.messages[1].content).rules;
        if (subset.length === 1 && fail) throw Error('模拟中断');
        const checks = subset.map(({ index, quote }) => {
          const n = quotes.indexOf(quote);
          const matches = answers[n]
            ? [{ section: 0, quote: answers[n], status: n === 0 ? 'deviation' : 'met', reason: '对照原文' }]
            : [];
          if (n === 1) matches.push({ section: 1, quote: '质保期12个月', status: 'deviation', reason: '不同承诺' });
          return { index, matches };
        });
        return JSON.stringify({ checks });
      },
    };
    const events = [];
    const run = () =>
      runBidAnalysisTask({
        aiService,
        workspaceStore: store,
        updateTask: (partial) => {
          events.push(partial);
          return { task_id: 'test', type: 'bid-analysis', logs: [], ...partial };
        },
        payload: { task_ids: ['deviationReview'] },
      });
    const report = () => getCurrentCoverageReport(store.loadTechnicalPlan(), undefined, 'deviationReview');
    await run();
    assert.equal(report().status, 'partial', store.loadTechnicalPlan().bidAnalysisTasks.deviationReview.error);
    assert.equal(report().rows.length, 8);
    assert.equal(events.at(-1).status,'error');
    assert.match(events.at(-1).error,/模拟中断/);
    assert(events.every(event=>event.progress<100));
    assert(events.some(event=>event.logs?.[0].includes('第 1/1 段')));
    assert(events.some(event=>event.logs?.[0].includes('正文第 1/1 批')));
    fail = false;
    await run();
    assert.equal(extractions, 1);
    assert.equal(report().status, 'current');
    assert.deepEqual(
      report().rows.map((row) => row.label),
      ['疑似偏离', '待核验', '待核验', '疑似遗漏', '待核验', '待核验', '已找到响应', '待核验', '已找到响应'],
    );
    assert.equal(report().rows[7].evidence.length, 0);
    assert.equal(getCurrentCoverageReport(store.loadTechnicalPlan()).status, 'missing');
    store.updateTechnicalPlan({ outlineData: { outline: [{ ...outline[0], content: '修改后' }] } });
    assert.equal(report().status, 'stale');
    aiService.chat = async request => {
      assert.equal(request.logTitle, '偏离检查提取要求');
      return '{"rules":[]}';
    };
    await run();
    assert.equal(events.at(-1).status,'success');
    assert.match(events.at(-1).reviewNotice,/未比对正文/);
    assert.equal(report().status,'current');
    assert.deepEqual(report().rows,[]);
    aiService.chat = async () => '无效返回';
    await run();
    assert.equal(events.at(-1).status,'error');
    assert.equal(events.at(-1).progress,0);
    assert.match(events.at(-1).error,/格式无效/);
    console.log('通过：偏离、遗漏、跨章节矛盾、单位换算、误引、续查和版本失效');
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
