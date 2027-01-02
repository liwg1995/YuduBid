// node --test scripts/verify-business-template-integrity.cjs
// 使用 Word 原表、回填和附件的真实读写路径。所有样本只在内存中构造。
const assert = require('node:assert/strict');
const { test } = require('node:test');
const AdmZip = require('adm-zip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { Document, Footer, Header, ImageRun, Packer, Paragraph, Tab, Table, TableCell, TableRow, TextRun } = require('docx');
const { extractBusinessForms, listBusinessForms } = require('../electron/services/businessFormExtraction.cjs');
const { appendAttachmentWord, buildAttachmentWord } = require('../electron/services/businessAttachments.cjs');
const { fillTemplate } = require('../electron/services/businessTemplateService.cjs');
const { assertBusinessTemplateIntegrity: verify } = require('../electron/services/businessTemplateIntegrity.cjs');
const { neutralizeWordBuffer, neutralizeWordPackage } = require('../electron/services/wordNeutralText.cjs');
const { combineBidWord } = require('../electron/services/combinedBidWord.cjs');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MAIN = 'word/document.xml';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Z1cAAAAASUVORK5CYII=', 'base64');
const table = rows => new Table({ rows: rows.map(cells => new TableRow({
  children: cells.map(value => new TableCell({ children: [new Paragraph(value)] })),
})) });
const pack = children => Packer.toBuffer(new Document({ sections: [{
  headers: { default: new Header({ children: [new Paragraph('页眉 {{项目名称}}')] }) },
  footers: { default: new Footer({ children: [new Paragraph('文件尾注')] }) },
  children,
}] }));
function update(buffer, name, change) {
  const zip = new AdmZip(buffer);
  const current = zip.readAsText(name, 'utf8');
  const result = change(current);
  assert.notEqual(current, result, '样本中的篡改必须实际生效');
  zip.updateFile(name, Buffer.from(result, 'utf8'));
  return zip.toBuffer();
}
function mutate(buffer, change) {
  return update(buffer, MAIN, xml => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    change(doc);
    return new XMLSerializer().serializeToString(doc);
  });
}

test('抽取的真实商务原表允许跨 run、同段多次、换行后的字段和空白报价回填，保护签章、数字与页眉页脚', async () => {
  const tender = await pack([
    new Paragraph('招标须知，不应抽取'),
    new Paragraph('投标函'),
    new Paragraph({ children: [
      new TextRun('投标人：{{企'), new TextRun('业名称}}（盖章）'),
      new TextRun({ text: '项目 {{项目名称}}，再次确认 {{企业名称}}。', break: 1 }),
    ] }),
    table([['投 标 人：', '＿＿＿'], ['签字栏', '授权代表签字：________']]),
    table([['包号', '品名', '数量', '单价（元）', '金额'], ['01', '设备', '2.50', '', ''], ['', '合计', '', '', '250.00']]),
    new Paragraph('{{负责人签名}}'),
  ]);
  const before = extractBusinessForms(tender, [listBusinessForms(tender)[0].id]);
  const values = { 企业名称: '样例 & 企业', 项目名称: '一号工程', 投标人: '投标单位', '包号01 / 分项1 / 单价': '100', '包号01 / 分项1 / 合价': '250' };
  const result = fillTemplate(before, values);
  const after = result.toBuffer(), edits = result.edits;
  const xml = new AdmZip(after).readAsText(MAIN, 'utf8');
  for (const word of ['投标单位', '一号工程', '100', '250', '{{负责人签名}}']) assert(xml.includes(word), word);
  assert(!xml.includes('招标须知'));
  verify(before, after, { edits });
  for (const [part, from, to] of [[MAIN, '投标人：', '投标'], [MAIN, '盖章', ''], [MAIN, '签字栏', '签'], [MAIN, '2.50', '2.51'],
    [MAIN, '250.00', '25.00'], [MAIN, '一号工程', '错项目'], [MAIN, '{{负责人签名}}', '已签名'],
    ['word/header1.xml', '页眉', ''], ['word/footer1.xml', '文件尾注', '尾注']]) {
    assert.throws(() => verify(before, update(after, part, xml => xml.replace(from, to)), { edits }), /完整性检查未通过/);
  }
});

test('有计划的原行克隆与序号更新可通过，少行、丢列、错误合并和清单以外的覆盖会拦截', async () => {
  const before = await pack([
    table([['序号', '姓名', '岗位'], ['1', '{{姓名}}', ''], ['备注', '授权人盖章', '']]),
    new Paragraph('保留合同编号：S-2026-18，项目：{{项目名称}}'),
  ]);
  const [plan] = fillTemplate(before).tables;
  const batch = { id: plan.id, rows: [['甲', '项目经理'], ['乙', '工程师'], ['丙', '技术员']] };
  const options = fillTemplate(before, { 项目名称: '扩行后仍可定位', 姓名: '不得串入明细' }, [batch]);
  const after = options.toBuffer();
  const xml = new AdmZip(after).readAsText(MAIN, 'utf8');
  assert(xml.includes('扩行后仍可定位') && !xml.includes('不得串入明细'));
  assert.deepEqual(options.extraRows, [{ table: 1, afterRow: 2, count: 2 }]);
  verify(before, after, options);
  assert.throws(() => verify(before, after), /行列/);
  for (const change of [
    doc => { const row = doc.getElementsByTagNameNS(WORD, 'tr')[2]; row.parentNode.removeChild(row); },
    doc => { const cell = doc.getElementsByTagNameNS(WORD, 'tc')[5]; cell.parentNode.removeChild(cell); },
    doc => {
      const cell = doc.getElementsByTagNameNS(WORD, 'tc')[2];
      const props = cell.insertBefore(doc.createElementNS(WORD, 'w:tcPr'), cell.firstChild);
      props.appendChild(doc.createElementNS(WORD, 'w:vMerge'));
    },
  ]) assert.throws(() => verify(before, mutate(after, change), options), /行列|合并/);
  assert.throws(() => verify(before, update(after, MAIN, xml => xml.replace('工程师', '错岗位')), options), /回填内容/);
  const bad = { ...options, allowedCells: [...options.allowedCells, { table: 1, row: 5, column: 2, value: '' }] };
  assert.throws(() => verify(before, update(after, MAIN, xml => xml.replace('授权人盖章', '')), bad), /覆盖/);
});

test('同类附件重复插槽、单元格图片、未定位组追加到文末，保护未使用插槽、原签章图片及段落', async () => {
  const before = await pack([
    new Paragraph('附件原位置'), new Paragraph('{{附件：企业证书}}'),
    table([['原表', '{{附件:企业证书}}'], ['图片', '{{附件：证明图片}}']]),
    new Paragraph('{{附件：人员资料}}'),
    new Paragraph({ children: [new TextRun('原签章：'), new ImageRun({ type: 'png', data: png, transformation: { width: 10, height: 10 } })] }),
    new Paragraph('落款结束'),
  ]);
  const appendix = await buildAttachmentWord({
    certificates: [{ certificateId: 'c', name: '示例证书' }],
    projects: [{ projectId: 'p', projectName: '项目附件样例' }],
    images: [{ imageId: 'i', customName: '图片样例' }],
  }, { certificateIds: ['c'], projectIds: ['p'], imageIds: ['i'] }, () => png);
  const after = appendAttachmentWord(before, appendix);
  verify(before, after, { appendix });
  const text = new AdmZip(after).readAsText(MAIN, 'utf8');
  assert.equal(text.split('示例证书').length - 1, 2);
  assert(text.indexOf('项目附件样例') > text.indexOf('落款结束'));
  for (const word of ['示例证书', '项目附件样例', '落款结束', '{{附件：人员资料}}']) {
    assert.throws(() => verify(before, update(after, MAIN, xml => xml.replace(word, '')), { appendix }), /完整性/);
  }
  const media = new AdmZip(before).getEntries().find(entry => /^word\/media\/.+\.png$/.test(entry.entryName));
  const removed = new AdmZip(after);
  removed.deleteFile(media.entryName);
  assert.throws(() => verify(before, removed.toBuffer(), { appendix }), /签章文件/);
  const redirected = update(after, 'word/_rels/document.xml.rels', xml => xml.replace(media.entryName.slice(5), 'media/other.png'));
  assert.throws(() => verify(before, redirected, { appendix }), /引用关系/);
});

test('同名企业及人员字段只填普通位置，不写入签字盖章栏或签署列', async () => {
  const before = await pack([
    new Paragraph('姓名：{{法定代表人}}，投标人：{{企业名称}}（盖章）'),
    new Paragraph('签字：{{法定代表人}}'),
    new Paragraph({ children: [new TextRun('签字：'), new TextRun({ children: [new Tab(), '{{法定代表人}}'] })] }),
    table([['签 字', '{{法定代表人}}'], ['公章', '{{企业名称}}']]),
    table([['岗位', '人员签名'], ['负责人', '{{法定代表人}}']]),
  ]);
  const filled = fillTemplate(before, { 法定代表人: '张某', 企业名称: '示例企业' });
  const after = filled.toBuffer();
  const text = new AdmZip(after).readAsText(MAIN, 'utf8');
  assert.equal(text.split('张某').length - 1, 1);
  assert.equal(text.split('示例企业').length - 1, 1);
  assert.equal(text.split('{{法定代表人}}').length - 1, 4);
  verify(before, after, filled);
});

test('普通字段的值不能生成新的附件插槽并吞掉原位置', async () => {
  const before = await pack([new Paragraph('投标人（盖章）'), new Paragraph('{{企业名称}}')]);
  const filled = fillTemplate(before, { 企业名称: '{{附件：企业证书}}' });
  const appendix = await buildAttachmentWord({ certificates: [{ certificateId: 'c', name: '示例证书' }] }, { certificateIds: ['c'] });
  const after = appendAttachmentWord(filled.toBuffer(), appendix);
  assert.throws(() => verify(before, after, { edits: filled.edits, appendix }), /完整性检查未通过/);
});

test('带数字签名标记的商务卷只能按原字节合并，禁止回填、扩行和抽取', async () => {
  const technical = await pack([new Paragraph('技术卷')]);
  const source = new AdmZip(await pack([
    new Paragraph('投标函'), new Paragraph('名称：{{公司}}'),
    table([['姓名', '岗位'], ['', '']]), table([['法定代表人', '____']]),
    new Paragraph('签字：____'), new Paragraph('日期：____年__月__日'),
  ]));
  // 仅模拟 Word 签名部件的存在，不依赖证书或本机签名工具。
  source.addFile('_xmlsignatures/sig1.xml', Buffer.from('<Signature/>', 'utf8'));
  const original = source.toBuffer();
  const inspected = fillTemplate(original, {}, [], { paginate: true });
  assert(inspected.fields.includes('公司'));
  assert.equal(inspected.toBuffer(), original);
  assert.equal(neutralizeWordBuffer(original), original);
  const merged = new AdmZip(combineBidWord(technical, neutralizeWordBuffer(original)));
  assert.deepEqual(merged.readFile('word/business-volume-1.docx'), original);
  const unsigned = /数字签名.*未签名的 DOCX 副本/;
  assert.throws(() => fillTemplate(original, { 公司: '示例单位' }), unsigned);
  assert.throws(() => fillTemplate(original, { 法定代表人: '示例负责人' }), unsigned);
  assert.throws(() => fillTemplate(original, {}, [{ id: inspected.tables[0].id, rows: [['甲', '岗位一'], ['乙', '岗位二']] }]), unsigned);
  const [form] = listBusinessForms(original);
  assert.throws(() => extractBusinessForms(original, [form.id]), unsigned);
});

test('签名卷存在需要中性化的旧称时明确拒绝，不修改正文、页眉或文档属性', async () => {
  const brand = '\u6613\u6807';
  for (const [creator, header, body] of [['示例', '采购', brand], [brand, '采购', '正文'], ['示例', brand, '正文']]) {
    const zip = new AdmZip(await Packer.toBuffer(new Document({ creator, sections: [{
      headers: { default: new Header({ children: [new Paragraph(header)] }) },
      children: [new Paragraph({ children: [new TextRun(body[0]), new TextRun(body.slice(1))] })],
    }] })));
    zip.addFile('_XMLSIGNATURES/sig1.xml', Buffer.from('<Signature/>', 'utf8'));
    const original = zip.toBuffer();
    assert.throws(() => neutralizeWordPackage(zip), /数字签名.*未签名/);
    assert.deepEqual(zip.toBuffer(), original);
    assert.throws(() => neutralizeWordBuffer(original), /数字签名.*未签名/);
  }
});

test('独立商务卷落款保持同页，跨文字片段、页眉和文档属性使用相同的中性名称', async () => {
  const brand = '\u6613\u6807';
  const before = await Packer.toBuffer(new Document({ creator: brand, sections: [{
    headers: { default: new Header({ children: [new Paragraph(brand + '项目')] }) },
    children: [
      new Paragraph({ children: [new TextRun(brand[0]), new TextRun(brand[1] + '资料')] }),
      new Paragraph({ children: [new TextRun('本次交易'), new TextRun('标的为设备，适用简易'), new TextRun('标准。')] }),
      new Paragraph('投标人：{{公司}}（盖章）'),
      new Paragraph('授权代表（签字）：______'),
      new Paragraph('日期：____年__月__日'),
    ],
  }] }));
  const result = fillTemplate(before, { 公司: '甲单位' }, [], { paginate: true });
  const filled = result.toBuffer();
  verify(before, filled, { edits: result.edits });
  const copy = new AdmZip(filled);
  copy.updateFile('docProps/app.xml', Buffer.from('<Properties><Company>' + brand + '</Company></Properties>', 'utf8'));
  const out = new AdmZip(neutralizeWordBuffer(copy.toBuffer()));
  const xml = out.readAsText(MAIN, 'utf8');
  const body = new DOMParser().parseFromString(xml, 'application/xml').documentElement.textContent;
  assert(body.includes('本次交易' + '标的为设备，适用简易' + '标准。'));
  assert.equal((xml.match(/<w:keepLines\b/g) || []).length, 3);
  assert.equal((xml.match(/<w:keepNext\b/g) || []).length, 3);
  for (const part of [MAIN, 'word/header1.xml', 'docProps/core.xml', 'docProps/app.xml']) {
    const text = new DOMParser().parseFromString(out.readAsText(part, 'utf8'), 'application/xml').documentElement.textContent;
    assert(!text.includes(brand + '资料') && !text.includes(brand + '项目') && text.includes('投标工具'), part);
  }
});
