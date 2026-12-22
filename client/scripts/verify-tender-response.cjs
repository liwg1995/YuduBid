const assert = require('node:assert/strict');
const Zip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { createTenderResponseService } = require('../electron/services/tenderResponseService.cjs');
const { extractResponseTables } = require('../electron/services/tenderResponseSource.cjs');
const { coverageFingerprint } = require('../electron/services/scoringCoverage.cjs');

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const paragraph = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
const cell = (text, props = '') => '<w:tc><w:tcPr>' + props + '</w:tcPr>' + paragraph(text) + '</w:tc>';
const tr = (...cells) => '<w:tr><w:trPr><w:tblHeader w:val="0"/></w:trPr>' + cells.join('') + '</w:tr>';
const width2 = '<w:gridSpan w:val="2"/>';
const start = '<w:vMerge w:val="restart"/>';
const cont = '<w:vMerge/>';
function sourceTable() {
  const rows = [
    tr(cell('条款号', start), cell('技术要求', start), cell('投标人填写', width2)),
    tr(cell('', cont), cell('', cont), cell('投标响应'), cell('偏离情况')),
    tr(cell('A-01', start), cell('系统并发用户不少于500人'), cell(''), cell('')),
    tr(cell('', cont), cell('提供原厂授权证明'), cell(''), cell('')),
    tr('<w:tc><w:p><w:pPr><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr></w:p></w:tc>', cell('工期不超过90天'), cell(''), cell('')),
  ];
  const zip = new Zip();
  zip.addFile('word/numbering.xml', Buffer.from('<w:numbering xmlns:w="' + word + '">' +
    '<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:start w:val="2"/><w:numFmt w:val="decimalZero"/><w:lvlText w:val="A-%1"/></w:lvl></w:abstractNum>' +
    '<w:num w:numId="4"><w:abstractNumId w:val="7"/></w:num></w:numbering>'));
  const xml = paragraph('附件一 技术偏离表') + '<w:tbl>' + rows.join('') + '</w:tbl>' + paragraph('注：须提供佐证。');
  zip.addFile('word/document.xml', Buffer.from('<w:document xmlns:w="' + word + '"><w:body>' + xml + '</w:body></w:document>'));
  return zip.toBuffer();
}

async function main() {
  const markdown = [
    '# 技术要求', '',
    '| 序号 | 技术要求 | 投标响应 | 偏离情况 |',
    '|---|---|---|---|',
    '|A.1|系统并发用户不少于500人|||',
    '|A.2|质保期至少3年|||',
    '|A.3|工期不超过90天|||',
    '|A.4|带宽至少100Mbps|||',
    '|A.5|提供原厂授权证明|||',
    '|A.6|存储容量不少于20GB|||',
    '|A.7|支持异地灾备|||',
    '', '注：以合同为准。', '',
    '## 商务偏离表', '',
    '<table><tr><th>条款号</th><th>商务条款</th><th>应答</th></tr><tr><td rowspan="2">B</td><td>付款方式</td><td>预填</td></tr><tr><td>付款日期</td><td></td></tr></table>',
    '', '## 评分细则', '', '| 评分因素 | 评分标准 | 分值 |', '| --- | --- | --- |', '| 服务 | 支持异地灾备 | 3 |',
  ].join('\n');
  const source = sourceTable();
  const doc = (await extractResponseTables({ source, markdown } )).tables[0];
  assert.equal(doc.kind, '技术偏离表');
  assert.equal(doc.head, 2);
  assert.deepEqual(doc.entries.map(e => e.number), ['A-01', 'A-01', 'A-02']);
  const scoped = await extractResponseTables({ markdown, source, scoped: true });
  assert.equal(scoped.tables.length, 3);
  assert.equal(scoped.tables[1].entries[1].number, 'B');
  assert.deepEqual(scoped.tables.map(t => t.kind), ['技术要求点对点应答表', '商务偏离表', '评分因素页码索引表']);
  assert(!JSON.stringify(scoped).includes('须提供佐证'));
  assert.deepEqual((await extractResponseTables({ markdown: '无表格' })).tables, []);

  const state = { selectedBidSectionId: 'A', outlineData: { outline: [
    { id: '1', title: '技术方案', children: [{ id: '1.1', title: '应答依据', content:
      '系统并发用户支持1000人。质保期为3年。工期120天。带宽1Gbps。存储容量25GB。存储容量30GB。异地双活服务。' }] },
  ] } };
  const check = { source: '支持异地灾备', label: '已找到响应', notes: [], evidence: [{ id: '1.1', quote: '异地双活服务' }] };
  state.bidAnalysisTasks = { deviationReview: { status: 'success', content: JSON.stringify({
    version: 2, fingerprint: coverageFingerprint(state), total: 1, rows: [check],
  }) } };
  let draft;
  const store = { loadTechnicalPlan: () => state, readTenderMarkdownForGeneration: () => markdown,
    readResponseDraft: () => draft, saveResponseDraft: value => { draft = value; }, getTenderSource: () => null };
  let exported;
  const exporter = { async exportWord(payload, _, __, options) {
    const { buffer } = await buildDocxResult(payload, options);
    options.beforeWrite('测试.docx');
    exported = new Zip(buffer).readAsText('word/document.xml');
    return { success: true };
  } };
  const service = createTenderResponseService(() => store, exporter);
  const data = await service.inspect();
  const rows = data.tables[0].rows;
  assert.deepEqual(rows.map(r => r.status), ['正偏离', '无偏离', '负偏离', '待核验', '待核验', '待核验', '待核验']);
  assert.equal(rows[4].chapterId, '');
  assert.match(rows[5].reason, /多处/);
  assert.equal(rows[6].answer, '异地双活服务。');
  const request = { tableIndex: 0, kind: data.kinds[0], rows, fingerprint: data.fingerprint, mode: 'save' };
  rows[4].status = '无偏离';
  await assert.rejects(service.submit(request), /缺少正文依据/);
  rows[4].status = '待核验';
  rows[0].answer = '实测支持 1000 人 <示例> & 核验';
  rows[0].edited = true;
  await service.submit(request);
  assert.equal((await service.inspect()).tables[0].rows[0].answer, rows[0].answer);
  await service.submit({ ...request, mode: 'body' });
  assert.match(exported, /PAGEREF ResponseChapter_1/);
  assert.equal(exported.match(/w:name="ResponseChapter_1"/g)?.length, 1);
  assert.match(exported, /&lt;示例&gt; &amp; 核验/);
  assert.match(exported, /注：以合同为准/);
  assert.match(exported, /正文依据：系统并发用户支持1000人/);
  assert.match(exported, /待核验/);
  await service.submit({ ...request, mode: 'table' });
  assert.doesNotMatch(exported, /PAGEREF|bookmarkStart/);
  assert.match(exported, /待排版/);
  await service.submit({ ...request, tableIndex: 1, rows: data.tables[1].rows, kind: data.kinds[3], mode: 'table' });
  assert.match(exported, /预填/);
  assert.match(exported, /w:vMerge/);

  await service.submit({ ...request, tableIndex: 2, rows: data.tables[2].rows, kind: data.kinds[4], mode: 'table' });
  assert.match(exported, /评分依据及应答/);
  assert.doesNotMatch(exported, /偏离情况/);

  const sample = { ...doc, entries: doc.entries.map((entry, i) => ({
    ...entry, status: '待核验', chapterId: i ? '' : '1.1', chapterTitle: '应答依据', answer: i ? '' : '提供并发服务',
  })) };
  const native = new Zip((await buildDocxResult({ documentScope: 'bid', outline: state.outlineData.outline, exportMode: 'basic' },
    { responseTable: sample })).buffer).readAsText('word/document.xml');
  const xml = new DOMParser().parseFromString(native, 'application/xml');
  const parsed = xml.getElementsByTagNameNS(word, 'tr');
  assert.equal(parsed.length, 5);
  assert.equal(parsed[2].getElementsByTagNameNS(word, 'tc').length, 6);
  assert.match(native, /w:gridSpan w:val="2"/);
  assert.match(native, /w:vMerge w:val="continue"/);
  assert.match(native, /注：须提供佐证/);
  assert.match(native, /A-02/);

  state.outlineData.outline[0].children[0].content = '系统并发用户支持200人。';
  await assert.rejects(service.submit(request), /变化/);
  const after = (await service.inspect()).tables[0];
  assert(after.stale);
  assert.equal(after.rows[0].previous, rows[0].answer);
  assert.equal(after.rows[0].status, '负偏离');
  assert.equal(after.rows[6].answer, '');
  state.outlineData.outline[0].children[0].content += '系统并发用户预计1000人。';
  const snapshot = await service.inspect();
  assert.equal(snapshot.tables[0].rows[0].status, '待核验');
  exporter.exportWord = async (p, a, b, options) => {
    state.selectedBidSectionId = 'B';
    options.beforeWrite('尚未写入.docx');
  };
  await assert.rejects(service.submit({ ...request, fingerprint: snapshot.fingerprint, mode: 'body', rows: snapshot.tables[0].rows }), /变化/);
  console.log('招标原表识别、标段隔离、证据比对、修改失效、单表与正文 Word 页码域验证通过');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
