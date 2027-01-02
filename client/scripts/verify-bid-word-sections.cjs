// 在内存中生成 DOCX 并核对包内的正文、样式、分节及嵌入卷。
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const { Document, Paragraph, Packer, PageOrientation, Header, TextRun } = require('docx');
const { buildDocxBuffer } = require('../electron/services/exportService.cjs');
const { combineBidWord } = require('../electron/services/combinedBidWord.cjs');
const { headingLabels } = require('../electron/services/planExpansionPreview.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');

const open = (buffer, part = 'word/document.xml') => cheerio.load(
  new AdmZip(buffer).readAsText(part, 'utf8'), { xmlMode: true });
const paragraph = ($, text) => $('w\\:p').filter((_, p) => $(p).find('w\\:t').text() === text).first();

function expansionTitles(buffer, disableLegal = false) {
  const zip = new AdmZip(buffer);
  if (disableLegal) {
    const part = 'word/numbering.xml';
    zip.updateFile(part, Buffer.from(zip.readAsText(part, 'utf8').replaceAll('<w:isLgl/>', '<w:isLgl w:val="off"/>'), 'utf8'));
  }
  const $ = open(buffer);
  const sections = $('w\\:body > w\\:p').filter((_, p) => $(p).find('w\\:outlineLvl').length).toArray().map(p => ({
    headingXml: $.xml(p), level: Number($(p).find('w\\:outlineLvl').attr('w:val')) + 1, title: $(p).find('w\\:t').text(),
  }));
  return headingLabels({ zip, sections }).map(entry => entry.title);
}

async function verifyLayout(exportMode, automatic) {
  const config = cloneDefaultBidExportTemplate();
  config.cover.enabled = true;
  config.cover.document_title = '投标书封面';
  config.auto_numbering_enabled = automatic;
  config.heading_level1_page_break_before = true;
  Object.assign(config.headings[0], { numbering_format: 'custom', numbering_template: '第{zh}章' });
  const custom = exportMode === 'custom-template';
  const content = [
    automatic ? '## 1.1 **文内**标准' : '## 文内标准', '本方确认。', '投标人（盖章）：示例单位', '法定代表人（签字）：______',
    '日期： 年 月 日', '签字盖章是常见要求。', '|名称|数量|\n|---|---|\n|样品|2|',
  ].join('\n\n');
  const buffer = await buildDocxBuffer({
    documentScope: 'bid', workflowKind: 'technical-plan', exportMode, exportFormat: config,
    includeToc: true, project_name: '验收项目', outline: [
      { id: '1', title: '1 一体化保障', content },
      { id: '2', title: '2026年度计划', content: '第二章。' },
    ],
  }, { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } });
  const $ = open(buffer);
  const styles = open(buffer, 'word/styles.xml');
  const entries = $('w\\:p').filter((_, p) => /^TOC/.test($(p).find('w\\:pStyle').attr('w:val')));
  assert.deepEqual(entries.toArray().map(p => $(p).find('w\\:t').text()), [
    (custom ? '第一章 ' : '1 ') + '一体化保障',
    (automatic ? '1.1 ' : '') + '文内标准',
    (custom ? '第二章 ' : '2 ') + '2026年度计划',
  ]);
  assert.equal(paragraph($, '目录').find('w\\:numPr').length, 0);
  assert.equal($('w\\:t').filter((_, t) => $(t).text() === '验收项目').length, 1);
  const headings = $('w\\:p').filter((_, p) => $(p).find('w\\:outlineLvl').length);
  assert.equal(headings.length, 3);
  assert.equal(headings.eq(1).find('w\\:t').text(), '文内标准');
  headings.each((i, p) => {
    assert.equal($(p).find('w\\:pStyle').length, 1);
    assert.equal($(p).find('w\\:numPr').length, Number(automatic));
    assert.equal($(p).find('w\\:pageBreakBefore').length, Number(custom && i === 2));
    assert.equal($(p).find('w\\:bookmarkStart').first().attr('w:name'), '_YdToc_' + (i + 1));
    assert(entries.eq(i).text().includes('PAGEREF _YdToc_' + (i + 1)));
  });
  for (let i = 1; i <= 9; i++) assert.equal(styles('[w\\:styleId="Heading' + i + '"]').length, 1);
  for (let i = 1; i <= 4; i++) assert.equal(styles('[w\\:styleId="TOC' + i + '"]').length, 1);
  if (custom && automatic) {
    const numbering = open(buffer, 'word/numbering.xml');
    const levels = numbering('w\\:abstractNum:has(w\\:numFmt[w\\:val="chineseCounting"]) w\\:lvl');
    assert.equal(levels.eq(0).find('w\\:isLgl').length, 0);
    assert.equal(levels.eq(0).find('w\\:lvlText').attr('w:val'), '第%1章');
    assert.equal(levels.eq(1).find('w\\:isLgl').length, 1);
    assert.equal(levels.eq(1).find('w\\:lvlText').attr('w:val'), '%1.%2');
    assert.equal(expansionTitles(buffer)[1], '1.1 文内标准');
    assert.equal(expansionTitles(buffer, true)[1], '一.1 文内标准');
  }
  if (!custom) assert.equal($('w\\:tblW').attr('w:w'), '5000');
  assert.equal(paragraph($, '本方确认。').find('w\\:keepNext').length, 1);
  for (const text of ['投标人（盖章）：示例单位', '法定代表人（签字）：______']) {
    assert.equal(paragraph($, text).find('w\\:keepNext, w\\:keepLines').length, 2);
  }
  assert.equal(paragraph($, '日期： 年 月 日').find('w\\:keepLines').length, 1);
  assert.equal(paragraph($, '日期： 年 月 日').find('w\\:keepNext').length, 0);
  assert.equal(paragraph($, '签字盖章是常见要求。').find('w\\:keepLines').length, 0);
  return buffer;
}

async function verifyCustomNumbering() {
  const config = cloneDefaultBidExportTemplate();
  config.auto_numbering_enabled = true;
  for (const [i, template] of ['第{zh}章', '（{ROMAN}）', '第{tail2}节', '条款{full}', '{circled}', '{alpha}'].entries()) {
    Object.assign(config.headings[i], { numbering_format: 'custom', numbering_template: template });
  }
  const source = { documentScope: 'bid', exportMode: 'custom-template', exportFormat: config, includeToc: true,
    outline: [{ id: '1', title: '总则', content: '## 范围\n\n### 细则\n\n#### 要求\n\n##### 附注\n\n###### 清单' }] };
  const buffer = await buildDocxBuffer(source);
  const $ = open(buffer);
  const num = open(buffer, 'word/numbering.xml');
  const levels = num('w\\:abstractNum:has(w\\:numFmt[w\\:val="chineseCounting"]) w\\:lvl');
  assert.equal(levels.eq(1).find('w\\:numFmt').attr('w:val'), 'upperRoman');
  assert.deepEqual(levels.slice(0, 4).toArray().map(level => num(level).find('w\\:isLgl').length), [0, 0, 1, 1]);
  const titles = ['第一章 总则', '（I） 范围', '第1.1节 细则', '条款1.1.1.1 要求'];
  assert.deepEqual(expansionTitles(buffer), [...titles, '① 附注', 'a 清单']);
  for (const [index, text] of titles.entries()) {
    assert.equal(paragraph($, text).find('w\\:pStyle').attr('w:val'), 'TOC' + (index + 1));
  }
  config.headings[1].numbering_template = '%1.{num}';
  const mixed = await buildDocxBuffer(source);
  assert.equal(expansionTitles(mixed)[1], '一.1 范围');
  assert.equal(paragraph(open(mixed), '一.1 范围').find('w\\:pStyle').attr('w:val'), 'TOC2');
  const mixedNum = open(mixed, 'word/numbering.xml');
  assert.equal(mixedNum('w\\:lvl:has(w\\:lvlText[w\\:val="%1.%2"]) w\\:isLgl').length, 0);
}

async function verifyHeadingsAndSignatures() {
  const content = [
    '## **1.1 设备测试**', '## **1.2** *交接标准*', '## 2026年度计划', '## 一体化保障',
    '## 5G建设', '确认本次报价。', '**投标人**：示例公司', '法定代表人：王某', '2026年12月31日',
  ].join('\n\n');
  const outline = [{ id: '1', title: '一体化技术', content }];
  const config = { skill_settings: { skills: { 'word-optimization': { enabled: true } } } };
  for (const options of [
    { documentScope: 'bid', exportMode: 'word-optimization' },
    // 旧配置没有完整的 9 级标题、页眉、边框等字段。
    { documentScope: 'bid', exportMode: 'custom-template', exportFormat: { auto_numbering_enabled: true, headings: [{}] } },
    { documentProfile: 'project-management' },
    { documentProfile: 'presales-proposal' },
    {},
  ]) {
    const $ = open(await buildDocxBuffer({ ...options, includeToc: true, outline }, { config }));
    const headings = $('w\\:p').filter((_, p) => $(p).find('w\\:outlineLvl').length);
    assert.deepEqual(headings.toArray().map(p => $(p).find('w\\:t').text()),
      ['一体化技术', '设备测试', '交接标准', '2026年度计划', '一体化保障', '5G建设']);
    headings.each((_, p) => assert.equal($(p).find('w\\:numPr').length, 1));
    const bid = options.documentScope === 'bid';
    if (bid) {
      assert.equal(paragraph($, '1.1 设备测试').find('w\\:pStyle').attr('w:val'), 'TOC2');
      assert.equal(paragraph($, '1.2 交接标准').find('w\\:pStyle').attr('w:val'), 'TOC2');
      assert.equal(headings.eq(1).find('w\\:b').length, 1);
      assert.equal(headings.eq(2).find('w\\:i').length, 1);
    }
    for (const text of ['投标人：示例公司', '法定代表人：王某']) {
      assert.equal(paragraph($, text).find('w\\:keepNext,w\\:keepLines').length, bid ? 2 : 0);
    }
    assert.equal(paragraph($, '2026年12月31日').find('w\\:keepLines').length, Number(bid));
  }
  const manual = open(await buildDocxBuffer({
    documentScope: 'bid', exportMode: 'custom-template', exportFormat: { auto_numbering_enabled: false },
    outline: [{ ...outline[0], content: content.replace('\n\n2026年12月31日', '') }],
  }));
  assert.equal(paragraph(manual, '1.1 设备测试').find('w\\:numPr').length, 0);
  assert.equal(paragraph(manual, '1.2 交接标准').find('w\\:i').length, 1);
  assert.equal(paragraph(manual, '投标人：示例公司').find('w\\:keepNext').length, 1);
}

async function verifyVolumes(technical) {
  const business = await Packer.toBuffer(new Document({ sections: [
    { children: [new Paragraph('商务卷首页')] },
    {
      properties: { page: {
        size: { width: 16838, height: 23811, orientation: PageOrientation.LANDSCAPE },
        margin: { left: 888, right: 999 }, pageNumbers: { start: 7 },
      } },
      headers: { default: new Header({ children: [new Paragraph('商务页眉')] }) },
      children: [
        new Paragraph('商务报价'), new Paragraph({ children: [new TextRun('供应商'), new TextRun('（盖章）：')] }),
        new Paragraph(''), new Paragraph('2026年12月31日'),
      ],
    },
  ] }));
  for (const source of [technical, await buildDocxBuffer({
    documentScope: 'bid', exportMode: 'basic',
    outline: [{ id: '1', title: '表尾', content: '|名称|数量|\n|---|---|\n|设备|1|' }],
  })]) {
    const merged = combineBidWord(source, business);
    const $ = open(merged);
    const body = $('w\\:body');
    const section = body.children('w\\:sectPr');
    assert.equal(section.length, 1);
    assert.equal(section.prev().is('w\\:altChunk'), true);
    assert.equal(section.prev().prev().find('w\\:sectPr w\\:pgSz').attr('w:orient'), 'portrait');
    assert.equal(section.children('w\\:type').attr('w:val'), 'nextPage');
    assert.equal(section.children('w\\:pgSz').attr('w:orient'), 'landscape');
    assert.equal(section.children('w\\:pgSz').attr('w:w'), '23811');
    assert.equal(section.children('w\\:pgMar').attr('w:left'), '888');
    assert.equal(section.children('w\\:pgNumType').attr('w:start'), '7');
    assert.equal(section.children('w\\:headerReference').length, 0);
    const zip = new AdmZip(merged);
    const rel = open(merged, 'word/_rels/document.xml.rels')('[Id="' + section.prev().attr('r:id') + '"]');
    const nested = zip.readFile('word/' + rel.attr('Target'));
    const imported = open(nested);
    assert.equal(imported('w\\:sectPr').length, 2);
    assert.equal(imported('w\\:t').text(), open(business)('w\\:t').text());
    assert.equal(paragraph(imported, '供应商（盖章）：').find('w\\:keepNext').length, 1);
    assert.equal(paragraph(imported, '2026年12月31日').find('w\\:keepLines').length, 1);
    assert.equal(open(business)('w\\:keepNext').length, 0);
  }
}

(async () => {
  await verifyLayout('basic', false);
  await verifyLayout('word-optimization', true);
  await verifyLayout('custom-template', false);
  await verifyCustomNumbering();
  await verifyHeadingsAndSignatures();
  await verifyVolumes(await verifyLayout('custom-template', true));
  console.log('目录与正文编号、封面、标题样式、签章栏、表格宽度和横向商务卷分节通过');
})().catch(error => { console.error(error); process.exitCode = 1; });
