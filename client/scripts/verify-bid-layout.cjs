// 使用独立的临时目录，不读取用户项目。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { app } = require('electron');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { inspectDocxStructure } = require('../electron/services/wordLayoutAudit.cjs');
const figures = require('../electron/services/bidFigure.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '配图分页-'));
app.setPath('userData', root);
app
  .whenReady()
  .then(async () => {
    const outline = [];
    const table =
      '| 验收编号 | 核查对象 | 核查方式 |\n| --- | --- | --- |\n' +
      Array.from(
        { length: 90 },
        (_, i) => `| YS-${i + 1} | 第${i + 1}项服务记录 | 核对交付记录与确认单，逐条核验工单处理结果。 |`,
      ).join('\n');
    for (const [i, title] of ['实施准备', '验收范围', '交付确认'].entries()) {
      const payload = {
        title: title + '流程',
        items: ['材料提交', '记录核对', '签字确认'].map((label) => ({ label, detail: '复核' + title + '记录' })),
      };
      const figure = await figures.draw({
        app,
        aiService: { collectJsonResponse: async () => payload },
        title,
        content: title,
        kind: ['diagram', 'info', 'iso'][i],
      });
      const prose = Array.from(
        { length: 8 + i },
        (_, j) =>
          `第${j + 1}项检查由项目组负责。资料员汇总${title}所需的工单记录，复核人员逐项检查签字时间与交付日期，发现记录缺失时通知经办人补充材料。`,
      ).join('\n\n');
      const content = figures.append(prose, figure) + (i === 1 ? '\n\n验收检查清单\n\n' + table : '');
      outline.push({ id: String(i + 1), title, content, children: [] });
    }
    const options = { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } };
    const payload = {
      project_name: '交付验收方案 · 分页验证',
      outline,
      documentScope: 'bid',
      exportMode: 'word-optimization',
      figureIndex: true,
      includeToc: true,
    };
    const doc = await buildDocxResult(payload, options);
    const file = path.join(root, '交付验收方案.docx');
    fs.writeFileSync(file, doc.buffer);
    console.log(file);
    const xml = new (require('adm-zip'))(doc.buffer).readAsText('word/document.xml');
    const paragraphs = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || [];
    const pics = paragraphs.filter((p) => p.includes('<w:drawing>'));
    console.log({
      pictures: pics.length,
      linked: pics.filter((p) => p.includes('w:keepNext')).length,
      rows: (xml.match(/<w:cantSplit/g) || []).length,
      headers: (xml.match(/<w:tblHeader/g) || []).length,
      issues: inspectDocxStructure(doc.buffer).issues,
    });
    assert.equal(pics.length, 3);
    assert(pics.every((p) => p.includes('w:keepNext')));
    assert.equal((xml.match(/<w:cantSplit/g) || []).length, 91);
    assert.match(xml, /TOC /);
    assert.deepEqual(doc.warnings, []);
    assert.deepEqual(inspectDocxStructure(doc.buffer).issues, []);
    assert.equal((xml.match(/<w:tblHeader\/>/g) || []).length, 1);
    assert.equal((xml.match(/SEQ YDBFigure/g) || []).length, 3);
    assert.equal((xml.match(/SEQ YDBTable/g) || []).length, 1);
    const broken = new (require('adm-zip'))(doc.buffer);
    broken.updateFile(
      'word/document.xml',
      Buffer.from(
        xml
          .replaceAll('<w:keepNext/>', '')
          .replaceAll('<w:cantSplit/>', '')
          .replaceAll('<w:tblHeader/>', '')
          .replace(/(SEQ YDBFigure[^<]*>[\s\S]*?<w:t[^>]*>)1</, '$19<'),
      ),
    );
    const codes = inspectDocxStructure(broken.toBuffer()).issues.map((issue) => issue.code);
    for (const code of [
      'detached-figure',
      'detached-table',
      'orphan-heading',
      'table-header',
      'table-split',
      'caption-sequence',
    ])
      assert(codes.includes(code), code);
    const long = await buildDocxResult({
      ...payload,
      exportMode: 'basic',
      includeToc: false,
      outline: [
        { id: '1', title: '超长行', content: '| 记录 | 核对 |\n| --- | --- |\n| 1 | ' + '超长内容'.repeat(500) + ' |' },
      ],
    });
    const longXml = new (require('adm-zip'))(long.buffer).readAsText('word/document.xml');
    assert.equal((longXml.match(/<w:cantSplit\/>/g) || []).length, 1, '超长行可跨页');
    assert(!longXml.includes('TOC '));
    console.log('通过：图片与图题绑定、表题与重复表头、普通行和超长行、标题与编号、异常结构检测。');
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
