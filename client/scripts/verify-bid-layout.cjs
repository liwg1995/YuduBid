// 使用独立的临时目录，不读取用户项目。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { app } = require('electron');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const { createCanvas } = require('@napi-rs/canvas');
const { getGeneratedImagesDir } = require('../electron/utils/paths.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { inspectDocxStructure } = require('../electron/services/wordLayoutAudit.cjs');
const figures = require('../electron/services/bidFigure.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), '配图分页-'));
app.setPath('userData', root);

async function verifyAssetCache() {
  const folder = getGeneratedImagesDir(app);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, '重复插图.png');
  const outline = ['准备', '实施', '验收'].map((title, i) => ({
    id: String(i + 1), title, content: `![${title}示例](yibiao-asset://generated-images/重复插图.png)`,
  }));
  const canvas = createCanvas(64, 48);
  const ctx = canvas.getContext('2d');
  const read = fs.promises.readFile;
  const readSync = fs.readFileSync;
  let reads = 0;
  function count(fn) {
    return function (name, ...args) {
      if (name === file) reads++;
      return fn.call(this, name, ...args);
    };
  }
  try {
    fs.promises.readFile = count(read);
    fs.readFileSync = count(readSync);
    for (const color of ['#184674', '#d06920']) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const png = canvas.toBuffer('image/png');
      fs.writeFileSync(file, png);
      reads = 0;
      const result = await buildDocxResult({ documentScope: 'bid', exportMode: 'basic', outline });
      assert.equal(reads, 1, '同一图片应在每次导出中恰好读取一次');
      assert.deepEqual(result.warnings, []);
      const zip = new AdmZip(result.buffer);
      const doc = cheerio.load(zip.readAsText('word/document.xml'), { xmlMode: true });
      const rels = cheerio.load(zip.readAsText('word/_rels/document.xml.rels'), { xmlMode: true });
      const images = doc('a\\:blip').toArray();
      assert.equal(images.length, outline.length, '每章都应保留图片');
      for (const image of images) {
        const id = doc(image).attr('r:embed');
        const target = rels(`Relationship[Id="${id}"]`).attr('Target');
        assert(target && zip.readFile('word/' + target)?.equals(png), '插图必须引用本次导出时的图片内容');
      }
    }
  } finally {
    fs.promises.readFile = read;
    fs.readFileSync = readSync;
    fs.rmSync(file, { force: true });
  }
  console.log('通过跨章重复插图单次读取、同路径替换后重新读取及每张插图内容核对');
}

app
  .whenReady()
  .then(async () => {
    await verifyAssetCache();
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
    const template = require('../electron/services/bidTemplateFormat.cjs').cloneDefaultBidExportTemplate();
    const html = '<table><tr><th>表头</th></tr>' + '<tr><td>普通行</td></tr>'.repeat(7) + '</table>';
    const mixed = table + '\n| 91 | 记录 | ' + '完整记录'.repeat(200) + ' |\n\n' + html;
    const templateDoc = await buildDocxResult({documentScope:'bid', exportMode:'custom-template',exportFormat:template,
      outline:[{id:'1',title:'验收记录',content:mixed}]});
    const tableXml = new (require('adm-zip'))(templateDoc.buffer).readAsText('word/document.xml');
    assert.equal((tableXml.match(/<w:cantSplit\/>/g)||[]).length,99,'模板中的 Markdown 和 HTML 长表保护普通行');
    const draft = { title:'资源调度',kind:'collaboration',theme:'software',style:{size:9},
      items:['训练服务','资源调度','模型仓库','评测服务','注册中心','业务应用'].map((from,i,all)=>({
        from,to:all[(i+1)%all.length],label:'请求'+i,detail:'复核资源配置并明确部署条件'})) };
    const old = {draft,metrics:{width:1240,height:700,minText:15},
      notices:['按常用 Word 版心估算，最小字号约 4.7 磅，建议选自动比例、减少要点或拆图。','请检查连线']};
    assert.deepEqual(figures.printNotices(old),['请检查连线']);
    assert(figures.printNotices(old,{width:68,height:222}).some(s=>s.includes('最小字号')));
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
