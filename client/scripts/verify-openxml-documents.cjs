'use strict';

// 用同一辅助进程连续处理损坏文档和有效文档，同时覆盖中文路径。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const AdmZip = require('adm-zip');
const rid = (process.platform === 'darwin' ? 'osx' : process.platform === 'win32' ? 'win' : 'linux') + '-' + process.arch;
const helper = process.argv[2] || path.resolve(__dirname, '../vendor/openxmlhelper', rid,
  process.platform === 'win32' ? 'openxmlhelper.exe' : 'openxmlhelper');

function source(xml) {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  zip.addFile('_rels/.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'));
  zip.addFile('word/document.xml', Buffer.from(xml));
  return zip.toBuffer();
}

const workspace = fs.mkdtempSync(path.join(os.tmpdir(), '标书文档验证-'));
try {
  const document = body => '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' + body + '</w:document>';
  const valid = source(document('<w:body><w:p><w:r><w:t>项目概述</w:t></w:r></w:p><w:sectPr/></w:body>'));
  const inputs = { '原稿.docx': valid, '根节点缺失.docx': source(''), '正文缺失.docx': source(document('')) };
  for (const [name, bytes] of Object.entries(inputs)) fs.writeFileSync(path.join(workspace, name), bytes);
  const readOnly = path.join(workspace, '只读原稿.docx');
  fs.writeFileSync(readOnly, valid);
  fs.chmodSync(readOnly, 0o400);
  const ranges = JSON.stringify({ version: 1, chapters: [{ title: '项目概述', startBlock: 0, endBlock: 1 }] });
  for (const name of ['正文缺失', '旧稿']) fs.writeFileSync(path.join(workspace, name + '.chapters.json'), ranges, 'utf8');
  fs.writeFileSync(path.join(workspace, '旧稿.docx'), valid);
  fs.mkdirSync(path.join(workspace, '占用.docx'));
  fs.writeFileSync(path.join(workspace, '占用.chapters.json'), '原索引', 'utf8');
  const extract = (input, output) => ({ action: 'extract-chapters', sources: [input], output,
    chapters: [{ title: '项目概述', startBlock: 0, endBlock: 1 }] });
  const render = { action: 'render-restricted-html-docx', export_format: {}, html: '<p>样张预览</p>' };
  const requests = {
    missing: extract('根节点缺失.docx', '失败.docx'),
    body: extract('正文缺失.docx', '旧稿.docx'),
    scan: { action: 'scan-template-fields', input: '正文缺失.docx' },
    conflict: extract('原稿.docx', '原稿.docx'),
    blocked: extract('原稿.docx', '占用.docx'),
    extract: extract('原稿.docx', '摘录.docx'),
    readOnly: extract('只读原稿.docx', '可编辑副本.docx'),
    replace: extract('原稿.docx', '摘录.docx'),
    valid: { action: 'scan-template-fields', input: '摘录.docx' },
    sample: render,
    whole: { ...render, whole_document: true,
      html: '<div data-yb-export-page-template="true"><p>原有章节</p></div><div><p>新增章节</p></div>' },
  };
  const dir = job => path.join(workspace, 'openxml-jobs', job);
  const signals = Object.entries(requests).map(([job, request]) => {
    fs.mkdirSync(dir(job), { recursive: true });
    fs.writeFileSync(path.join(dir(job), 'request.json'), JSON.stringify(request), 'utf8');
    return JSON.stringify({ v: 1, type: 'run', job });
  });
  const result = spawnSync(helper, ['--workspace', workspace], {
    input: signals.join('\n') + '\n', encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  const results = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(results.map(item => item.job), Object.keys(requests));
  for (const { job, ok } of results) {
    const output = JSON.parse(fs.readFileSync(path.join(dir(job), 'result.json'), 'utf8'));
    assert.equal(ok, output.ok);
    if (['missing', 'body', 'scan'].includes(job)) {
      assert.equal(ok, false);
      assert.match(output.error, /正文/);
    } else if (job === 'conflict' || job === 'blocked') {
      assert.equal(ok, false);
      if (job === 'conflict') assert.match(output.error, /不能覆盖/);
    } else assert(ok, job + ' ' + JSON.stringify(output));
  }
  assert(!fs.existsSync(path.join(workspace, '失败.docx')));
  for (const [name, bytes] of Object.entries(inputs)) assert.deepEqual(fs.readFileSync(path.join(workspace, name)), bytes);
  const xml = file => new AdmZip(file).readAsText('word/document.xml');
  assert.match(xml(path.join(workspace, '摘录.docx')), /项目概述/);
  assert.match(xml(path.join(workspace, '可编辑副本.docx')), /项目概述/);
  assert(fs.statSync(path.join(workspace, '可编辑副本.docx')).mode & 0o200);
  assert.equal(fs.statSync(readOnly).mode & 0o200, 0);
  assert.deepEqual(fs.readFileSync(readOnly), valid);
  fs.chmodSync(readOnly, 0o600);
  assert.match(xml(path.join(dir('sample'), 'preview.docx')), /样张预览/);
  assert.match(xml(path.join(dir('whole'), 'preview.docx')), /原有章节[\s\S]*新增章节/);
  assert.deepEqual(fs.readFileSync(path.join(workspace, '旧稿.docx')), valid);
  assert.equal(fs.readFileSync(path.join(workspace, '旧稿.chapters.json'), 'utf8'), ranges);
  assert.equal(fs.readFileSync(path.join(workspace, '占用.chapters.json'), 'utf8'), '原索引');
  assert(!fs.readdirSync(workspace).some(name => name.startsWith('.')));
  console.log(`[openxml] ${results.length} 项文档任务通过，只读原稿保留，异常任务未写出文件，后续提取、扫描、样张与整本导出正常`);
} finally {
  fs.rmSync(workspace, { recursive: true, force: true });
}
