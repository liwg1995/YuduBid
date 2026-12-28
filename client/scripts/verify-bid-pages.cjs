const dir = require('./bid-test-directory.cjs')(__filename, '技术标分页-');
const assert = require('node:assert/strict');
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const AdmZip = require('adm-zip');
const { createCanvas } = require('@napi-rs/canvas');
const { buildDocxBuffer } = require('../electron/services/exportService.cjs');
const { checkWordLayout } = require('../electron/services/wordLayoutAudit.cjs');
const { enforce, pageRanges } = require('../electron/services/bidWordChapters.cjs');
const { checkPixels, bookmark } = require('../electron/services/bidOutput.cjs');
app.setPath('userData', dir);
const image = (color) => {
  const canvas = createCanvas(80, 80),
    ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 80, 80);
  return canvas.toBuffer('image/png');
};
function fixture() {
  const outline = Array.from({ length: 68 }, (_, i) => ({
    id: String(i + 1),
    chapterKey: 'sample-' + i,
    title: '章节要求与交付验收',
    content: '本章交付样本。',
  }));
  outline[0].content = '实施步骤与质量保障要求。'.repeat(450);
  outline[0].children = [
    { id: '1.1', title: '附表', chapterKey: 'sample-table', content: '|材料|数量|\n|---|---|\n' + '|样本|20|\n'.repeat(85) },
  ];
  return {
    documentScope: 'bid',
    workflowKind: 'technical-plan',
    exportMode: 'basic',
    includeToc: true,
    project_name: '采购方案',
    outline,
    scoringResponse: [{ title: '范围', details: '核对', chapterIds: ['1', '2', '68'] }],
  };
}

async function run() {
  const options = fixture(),
    { outline } = options;
  const buffer = await buildDocxBuffer(options);
  const zip = new AdmZip(buffer);
  const xml = zip.readAsText('word/document.xml');
  const marks = [...xml.matchAll(/<w:bookmarkStart [^>]*w:id="(\d+)"/g)].map((m) => m[1]);
  assert.equal(new Set(marks).size, marks.length);
  assert(marks.length >= 73);
  assert.match(xml, /\bTOC /);
  assert.match(zip.readAsText('word/settings.xml'), /<w:updateFields\b/);
  assert(!xml.includes('错误!未定义书签'));
  for (const match of xml.matchAll(/PAGEREF (ScoringChapter_\d+)/g)) assert(xml.includes('w:name="' + match[1] + '"'));
  assert.equal((xml.match(/PAGEREF ScoringChapter_/g) || []).length, 3);
  const file = path.join(dir, '目录和正文.docx');
  fs.writeFileSync(file, buffer);
  const chapters = require('../src/shared/utils/planChapters.mjs')
    .contentChapters(outline)
    .map(({ id, title, chapterKey }) => ({ id, title, chapterKey }));
  const tocRefs = [...xml.matchAll(/PAGEREF (_YdToc_\d+)/g)].map(m => m[1]);
  assert.equal(new Set(tocRefs).size, chapters.length);
  const headings = xml.match(/<w:p>[^]*?<\/w:p>/g).filter(p => p.includes('w:name="YdSec_'));
  assert.equal(headings.length, chapters.length);
  for (const [i, ref] of tocRefs.entries()) {
    assert(headings[i].includes('w:name="' + ref + '"'));
    assert(headings[i].includes('w:name="' + bookmark(chapters[i]) + '"'));
  }
  const audit = await checkWordLayout(file, chapters);
  assert.equal(audit.renderer, '内置分页预检', audit.note);
  const ranges = audit.ranges;
  console.log('内置预检', audit.pageCount, '页，定位', ranges.length, '节');
  assert.equal(ranges.length, chapters.length);
  assert(ranges[0].first >= 3 && ranges[0].last > ranges[0].first);
  assert(ranges[1].last > ranges[1].first && ranges[0].last === ranges[1].last);
  assert(ranges[2].first >= ranges[1].last && ranges.at(-1).last < audit.pageCount);
  assert.deepEqual(pageRanges(buffer, { pages: [{ fragments: [] }] }, chapters), []);
  const blank = await checkWordLayout(file, [{ id: 'wrong', title: chapters[0].title }]);
  assert.deepEqual(blank.ranges, []);
  assert.match(blank.note, /更新/);
  const red = image('#f05d42'),
    gray = image('#777777');
  assert.equal(await checkPixels(red), 'color');
  assert.equal(await checkPixels(gray), 'gray');
  const policy = { map: new Map([['1', { anonymous: true, mono: true }]]), terms: ['保密单位'] };
  // 破坏下一章（未开启暗标）的书签，不能把它算到上一章或将其商务内容改色。
  const next = bookmark(chapters[2]);
  for (const replacement of ['Removed', bookmark(chapters[1])]) {
    const broken = new AdmZip(buffer);
    broken.updateFile('word/document.xml', Buffer.from(xml.replace('w:name="' + next + '"', 'w:name="' + replacement + '"'), 'utf8'));
    const bytes = broken.toBuffer();
    await assert.rejects(enforce(bytes, outline, policy), /书签/);
    fs.writeFileSync(file, bytes);
    const failed = await checkWordLayout(file, chapters);
    assert.deepEqual(failed.ranges, []);
    assert.match(failed.note, /更新/);
  }
  await assert.rejects(enforce(buffer, [outline[1], outline[0], ...outline.slice(2)], policy), /书签/);
  const render = async (pic, prose = '施工说明') => {
    const outline = [
      { id: '1', title: '技术卷', content: prose + '\n\n![图示](data:image/png;base64,' + pic.toString('base64') + ')' },
      { id: '2', title: '商务卷', content: '保密单位\n\n![彩色图](data:image/png;base64,' + red.toString('base64') + ')' },
    ];
    const bytes = await buildDocxBuffer({ ...options, outline, scoringResponse: [] });
    return enforce(bytes, outline, policy);
  };
  const after = new AdmZip(await render(gray)).readAsText('word/document.xml');
  assert.match(after, /保密单位/);
  assert.match(after, /<w:color w:val="000000"/);
  await assert.rejects(render(red), (err) => err.issues?.[0]?.stage === '图像灰度' && err.issues[0].id === '1');
  await assert.rejects(render(gray, '保密单位'), (err) => err.issues?.[0]?.stage === '匿名');
  const missing = ['1', '2'].map((id) => ({ id, title: '图片', content: '![图示](yibiao-asset://generated-images/lost.png)' }));
  await assert.rejects(buildDocxBuffer({ ...options, outline: missing, scoringResponse: [] }), (err) => {
    assert.deepEqual(
      err.issues.map((row) => row.id),
      ['1', '2'],
    );
    assert(!JSON.stringify(err.issues).includes('lost.png'));
    return true;
  });
  console.log('跨页目录、重名章节、跨页父子与表格、更新域回退、成稿灰度和图片错误定位通过');
}
app.on('window-all-closed', () => {});
app
  .whenReady()
  .then(run)
  .then(
    () => app.exit(0),
    (err) => {
      console.error(err);
      app.exit(1);
    },
  );
