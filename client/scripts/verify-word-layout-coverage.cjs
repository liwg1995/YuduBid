const dir = require('./bid-test-directory.cjs')(__filename, '长文版式-');
const assert = require('node:assert/strict');
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { Bookmark, Document, Packer, PageBreak, Paragraph, TextRun } = require('docx');
const { bookmark } = require('../electron/services/bidOutput.cjs');
const repair = require('../electron/services/contentLayoutRepair.cjs');
const audit = require('../electron/services/wordLayoutAudit.cjs');
app.setPath('userData', dir);

function verifyCounts() {
  const fixture = (n) => {
    const zip = new AdmZip();
    const heading = '<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>';
    zip.addFile('word/document.xml', Buffer.from('<w:document><w:body>' + heading.repeat(n) + '</w:body></w:document>', 'utf8'));
    return zip.toBuffer();
  };
  const blankPages = n => ({ pages: Array.from({ length: n }, () => ({ fragments: [] })) });
  for (const n of [23, 24, 25, 526]) {
    for (const report of [
      audit.inspectDocxStructure(fixture(n)),
      audit.inspectRenderedLayout(blankPages(n)),
      audit.inspectWordDocument(fixture(n - 12), blankPages(12)),
    ]) {
      assert.equal(report.issueCount, n);
      assert.equal(report.issues.length, Math.min(24, n));
      assert.equal(report.truncated, n > 24);
    }
  }
  assert.throws(() => audit.inspectRenderedLayout({ pages: [] }), /没有返回页面/);
  const paragraph = (spans, height = 100) => ({
    kind: 'paragraph', box: { y: 0, height },
    lines: [{ spans: spans.map(text => ({ text })) }],
  });
  const page = (...fragments) => ({ fragments, contentBox: { height: 100 } });
  const pages = Array(515).fill(page(paragraph(['内容'.repeat(46)])));
  pages[500] = page(paragraph(['  ', '  ']));
  pages[504] = page(paragraph([' 说明', ' ', '文字  ']));
  pages[508] = page(paragraph(['字'.repeat(88), ' ', '字 '], 20));
  pages[509] = page(paragraph(['字'.repeat(96)], 20), { kind: 'paragraph', lines: [{ drawings: [{}] }] });
  pages[510] = page({ kind: 'table', rows: [{ cells: [{ blocks: [paragraph(['短文'])] }] }] });
  const report = audit.inspectRenderedLayout({ pages });
  assert.equal(report.checkedPages, pages.length);
  assert.equal(report.issueCount, 3);
  assert.deepEqual(report.issues.map(item => [item.page, item.code]), [
    [501, 'blank-page'], [505, 'sparse-page'], [509, 'bottom-space'],
  ]);
  assert.match(report.issues[1].message, /5 字/);
  assert.equal(report.truncated, false);
}

async function verifyFailure(file) {
  const key = require.resolve('../electron/services/wordLayoutAudit.cjs');
  const saved = require.cache[key];
  const original = repair.readWordLayout;
  const replace = () => {
    const old = fs.statSync(file);
    const moved = path.join(dir, '此前导出.docx');
    fs.renameSync(file, moved);
    fs.copyFileSync(moved, file);
    fs.utimesSync(file, old.atime, old.mtime);
    fs.unlinkSync(moved);
  };
  try {
    for (const mode of ['failure', 'replace', 'replace-failure']) {
      repair.readWordLayout = async () => {
        if (mode !== 'failure') replace();
        if (mode !== 'replace') throw new Error('模拟分页失败');
        return audit.inspectRenderedLayout({ pages: [{ fragments: [] }] });
      };
      delete require.cache[key];
      const { checkWordLayout } = require(key);
      if (mode !== 'failure') {
        await assert.rejects(checkWordLayout(file, mode === 'replace' ? undefined : [{ id: '1' }]), /文件已变化/);
        continue;
      }
      const report = await checkWordLayout(file);
      assert.equal(report.renderer, '内置结构检查');
      assert.equal(report.pageCount, null);
      assert.equal(report.checkedPages, 0);
      assert.equal(report.truncated, false);
      assert.equal(report.issueCount, 0);
      assert.match(report.note, /模拟分页失败/);
    }
  } finally {
    repair.readWordLayout = original;
    require.cache[key] = saved;
  }
}

async function run() {
  verifyCounts();
  const file = path.join(dir, '长文整本版式自检.docx');
  const chapter = { id: '1', chapterKey: 'sample', title: '实施说明' };
  const children = [];
  const count = 512;
  for (let i = 0; i < count; i++) {
    if (i) children.push(new Paragraph({ children: [new PageBreak()] }));
    const text = new TextRun('第 ' + (i + 1) + ' 页。' + '施工进度与质量管理措施。'.repeat(32));
    children.push(new Paragraph({ children: [i ? text : new Bookmark({ id: bookmark(chapter), children: [text] })] }));
  }
  fs.writeFileSync(file, await Packer.toBuffer(new Document({ sections: [{ children }] })));
  const start = Date.now();
  const report = await audit.checkWordLayout(file, [chapter]);
  const elapsed = Date.now() - start;
  assert.equal(report.renderer, '内置分页预检', report.note);
  assert.equal(report.pageCount, count);
  assert.equal(report.checkedPages, count);
  assert.equal(report.issueCount, count - 3);
  assert.equal(report.issues.length, 24);
  assert.equal(report.truncated, true);
  assert.equal(report.ranges[0]?.first, 1);
  assert.equal(report.ranges[0]?.last, count);
  assert(Buffer.byteLength(JSON.stringify(report), 'utf8') < 16384);
  console.log('实测全书 ' + report.checkedPages + ' 页，提示 ' + report.issueCount + ' 处，显示 24 处，耗时 ' + elapsed + ' ms');
  fs.writeFileSync(file, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('正文修复原接口')] }] })));
  const layout = await repair.readWordLayout(file);
  assert.equal(layout.pages.length, 1);
  assert(layout.pages[0].fragments.length);
  await verifyFailure(file);
  console.log('分页末段检测、结构与合计截断边界、原接口、结构降级及同尺寸文件替换保护通过');
}

app.on('window-all-closed', () => {});
app.whenReady().then(run).then(
  () => app.exit(0),
  error => { console.error(error); app.exit(1); },
);
