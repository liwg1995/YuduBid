const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Document, Footer, Header, Packer, PageBreak, Paragraph } = require('docx');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { runBidSectionExtractionTask } = require('../electron/services/bidSectionExtractionTask.cjs');
const { selectBidSectionMarkdown } = require('../electron/services/bidSectionSelection.cjs');
const { checkWordLayout, inspectDocxStructure } = require('../electron/services/wordLayoutAudit.cjs');
const { normalizeWordCount, resolveSectionWordTarget, wordBudgetGuidance } = require('../electron/services/generationWordBudget.cjs');

async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yibiao-technical-plan-acceptance-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => directory });
  const database = createSqliteDatabase(app);
  try {
    const store = createTechnicalPlanStore({ app, db: database.db });
    const lines = [
      '# 招标文件',
      '通用投标须知：各标段均需遵守。',
      '投标保证金按通用条款执行。',
      '## 采购范围',
      '一标段：道路工程。',
      '一标段施工范围包括路面与排水。',
      '二标段：桥梁工程。',
      '二标段施工范围包括桥面与支座。',
      '## 技术评分',
      '一标段评分要求：道路施工组织。',
      '二标段评分要求：桥梁施工组织。',
      '通用质量要求：执行现行标准。',
    ];
    store.importTenderMarkdown({ fileName: '合成多标段招标文件.md', markdown: lines.join('\n') });
    const updates = [];
    await runBidSectionExtractionTask({
      workspaceStore: store,
      aiService: { collectJsonResponse: async ({ messages }) => {
        assert.match(messages[1].content, /L000010/);
        return { sections: [
          { title: '一标段', includeRanges: [{ startLine: 5, endLine: 6 }, { startLine: 10, endLine: 10 }], evidence: [lines[4], lines[9]] },
          { title: '二标段', includeRanges: [{ startLine: 7, endLine: 8 }, { startLine: 11, endLine: 11 }], evidence: [lines[6], lines[10]] },
        ] };
      } },
      updateTask: (task) => updates.push(task),
    });
    const extracted = store.loadTechnicalPlan();
    assert.equal(extracted.bidSectionSource, 'evidence');
    assert.equal(extracted.bidSections.length, 2);
    assert.equal(updates.at(-1).status, 'success');

    store.saveSelectedBidSection(extracted.bidSections[0].id);
    const firstLot = store.readTenderMarkdownForGeneration();
    assert.match(firstLot, /通用投标须知/);
    assert.match(firstLot, /一标段评分要求/);
    assert.doesNotMatch(firstLot, /二标段施工范围|二标段评分要求/);
    await assert.rejects(runBidSectionExtractionTask({
      workspaceStore: store,
      aiService: { collectJsonResponse: async () => ({ section: extracted.bidSections }) },
      updateTask: () => {},
    }), /第 1\/1 段/);
    assert.deepEqual(store.loadTechnicalPlan().bidSections, extracted.bidSections);
    assert.equal(store.readTenderMarkdownForGeneration(), firstLot, '失败后仍使用原选定标段');

    store.saveSelectedBidSection(extracted.bidSections[1].id);
    const secondLot = store.readTenderMarkdownForGeneration();
    assert.match(secondLot, /通用质量要求/);
    assert.match(secondLot, /二标段评分要求/);
    assert.doesNotMatch(secondLot, /一标段施工范围|一标段评分要求/);
    const sharedLine = selectBidSectionMarkdown('一标段独有\n两标段共用\n二标段独有', 'a', [
      { id: 'a', title: '一标段', includeRanges: [{ startLine: 1, endLine: 2 }] },
      { id: 'b', title: '二标段', includeRanges: [{ startLine: 2, endLine: 3 }] },
    ]);
    assert.match(sharedLine, /两标段共用/);
    assert.doesNotMatch(sharedLine, /二标段独有/);

    const supplement = ['# 第一标段：系统', '工期90天', '# 第二标段：机房', '工期120天',
      '# 补遗通知 1', '本通知适用于全部标段，要求每周提交进度报告。',
      '# 第一标段补遗', '增加数据接口', '# 答疑', '仅适用于第2标段，增加配电柜。'].join('\n');
    store.importTenderMarkdown({ fileName: '含补遗的招标文件.md', markdown: supplement });
    const detected = store.loadTechnicalPlan().bidSections;
    assert.equal(detected.length, 2);
    const threeLots = '# 第一标段：主系统\nA\n# 第二标段：答疑系统\nB\n# 第三标段：其他\nC\n'
      + '通用补遗：提交日报。\n## 补遗通知\n本通知仅适用于第一、二标段，增加驻场人员。';
    for (const id of ['section-1', 'section-3', 'section-5']) {
      const applicable = selectBidSectionMarkdown(threeLots, id);
      assert.match(applicable, /提交日报/);
      assert.equal(applicable.includes('增加驻场人员'), id !== 'section-5');
    }
    for (const ranges of [detected, [
      { id: 'a', title: '第一标段', includeRanges: [{ startLine: 1, endLine: 2 }] },
      { id: 'b', title: '第二标段', includeRanges: [{ startLine: 3, endLine: 10 }] },
    ]]) {
      if (ranges !== detected) store.saveDetectedBidSections(ranges, store.readTenderMarkdown());
      for (const [i, section] of ranges.entries()) {
        store.saveSelectedBidSection(section.id);
        const scoped = store.readTenderMarkdownForGeneration();
        assert.match(scoped, /每周提交进度报告/);
        assert.match(scoped, i ? /增加配电柜/ : /增加数据接口/);
        assert.doesNotMatch(scoped, i ? /增加数据接口|90天/ : /增加配电柜|120天/);
      }
    }

    assert.equal(normalizeWordCount('1200.6'), 1201);
    assert.equal(resolveSectionWordTarget(0, 12000, 8), 1500);
    assert.equal(resolveSectionWordTarget(0, 20000, 209), 95);
    assert.equal(resolveSectionWordTarget(1200, 20000, 209), 95);
    const { wordTolerance } = require('../src/shared/utils/wordTolerance.mjs');
    assert.deepEqual(wordTolerance(20000, 20000), {lower:18000, upper:22000});
    assert.deepEqual(wordTolerance(0, 0), {lower:0, upper:0});
    assert.match(wordBudgetGuidance({ minimumWords: 8000, maximumWords: 12000, sectionWords: 1500 }), /12000/);

    const filePath = path.join(directory, '页眉页脚空白页-验收.docx');
    const document = new Document({ sections: [{
      headers: { default: new Header({ children: [new Paragraph('项目名称')] }) },
      footers: { default: new Footer({ children: [new Paragraph('页码')] }) },
      children: [
        new Paragraph(`第一页正文 ${'技术说明'.repeat(60)}`),
        new Paragraph({ children: [new PageBreak()] }),
        new Paragraph({ children: [new PageBreak()] }),
        new Paragraph(`第三页正文 ${'实施方案'.repeat(60)}`),
      ],
    }] });
    const documentBuffer = await Packer.toBuffer(document);
    await fs.writeFile(filePath, documentBuffer);
    const structure = inspectDocxStructure(documentBuffer);
    assert(structure.issues.some((issue) => issue.code === 'consecutive-page-breaks'));
    const audit = await checkWordLayout(filePath);
    if (audit.renderer === '内置分页预检') {
      assert.equal(audit.pageCount, 3);
      assert(audit.issues.some((issue) => issue.page === 2 && issue.code === 'blank-page'));
      assert(!audit.issues.some((issue) => issue.page === 1 && issue.code === 'blank-page'));
    } else {
      assert.equal(audit.pageCount, null);
      assert(audit.issues.some((issue) => issue.code === 'consecutive-page-breaks'));
    }
    console.log('多标段提取、切换、篇幅规则和 Word 分页自检验收通过');
  } finally {
    database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
