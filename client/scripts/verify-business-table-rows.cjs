// node --test scripts/verify-business-table-rows.cjs
// 仅模拟文件选择框和资信库快照。原表、导出、草稿重启和合并准备使用隔离工作区的真实 DOCX。
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const AdmZip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');
const { Document, Packer, Paragraph, Table, TableRow, TableCell } = require('docx');
const { createBusinessTemplateService, fillTemplate } = require('../electron/services/businessTemplateService.cjs');
const { batchQuoteValues, parseTablePaste, validateRows } = require('../src/shared/utils/businessTable.mjs');
const { calculateQuote, quoteGroups } = require('../src/shared/utils/bidQuote.mjs');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const key = 'technical-plan:default';
const asDocx = children => Packer.toBuffer(new Document({ sections: [{ children }] }));
const cell = (text, options = {}) => new TableCell({ children: [new Paragraph(text)], ...options });
const table = rows => new Table({ rows: rows.map(row => new TableRow({
  children: row.map(value => typeof value === 'string' ? cell(value) : value),
})) });
function contents(buffer) {
  const xml = new AdmZip(buffer).readAsText('word/document.xml', 'utf8');
  const body = new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(WORD, 'body')[0];
  const direct = (node, tag) => Array.from(node.childNodes).filter(n => n.namespaceURI === WORD && n.localName === tag);
  const text = node => Array.from(node.getElementsByTagNameNS(WORD, 't'), t => t.textContent).join('');
  return {
    paragraphs: direct(body, 'p').map(text),
    tables: direct(body, 'tbl').map(tbl => direct(tbl, 'tr').map(tr => direct(tr, 'tc').map(text))),
  };
}

async function workspace(t, children) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), '商务标台账 测试-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const original = await asDocx(children);
  const source = path.join(dir, '原始 招标文件.docx');
  await fs.writeFile(source, original);
  const state = { source, original, output: path.join(dir, '商务回填结果.docx'), markdown: '项目标段甲' };
  const library = { load(company) {
    assert.equal(company, 'company');
    return { certificates: [{ certificateId: 'c', name: '企业证明原件', number: '证-99' }] };
  } };
  state.open = () => createBusinessTemplateService({
    showOpenDialog: async () => ({ filePaths: [state.source] }),
    showSaveDialog: async () => ({ filePath: state.output, canceled: !state.output }),
  }, () => library, { getPath: () => path.join(dir, '中文 工作区') }, null, () => ({ markdown: state.markdown }));
  return state;
}

test('中文路径、草稿重启和输出中性化，普通字段与清单同名隔离，扩行保留签字、单位与序号', async t => {
  const sourceName = '\u6613\u6807';
  const latinName = '\u0059\u0069\u0062\u0069\u0061\u006f';
  const signature = '法定代表人或委托代理人（签字）：________  投标人（盖章）：________  日期：____年__月__日';
  const footer = ['签字栏', '委托代理人（签字）：________', '单位盖章', ''];
  const doc = await workspace(t, [
    new Paragraph('原采购人：' + sourceName + '建设有限公司 ' + latinName),
    new Paragraph('联系人：{{姓名}}，投标人：{{企业名称}}'),
    table([['序号', '姓名', '岗位', '职称'], ['1', '{{姓名}}', '', ''], footer]),
    table([['序号', '设备名称', '规格型号', '单位', '数量'], ['1', '', '', '台', '']]),
    table([['序号', '项目名称', '项目编号'], ['1', '{{项目名称}}', '{{项目编号}}'], ['2', '{{项目名称}}', '{{项目编号}}']]),
    new Paragraph('当前项目：{{项目名称}}'),
    new Paragraph('{{附件：企业证书}}'),
    new Paragraph(signature),
  ]);
  const service = doc.open(), sender = {};
  assert.equal(await service.loadSession(sender, key), null);
  const template = await service.select(sender);
  assert.equal(template.name, path.basename(doc.source));
  assert.equal(template.attachmentSlots.certificateIds, 'positioned');
  assert.deepEqual(template.tables.map(t => t.kind), ['employee', 'equipment', 'project']);
  const [people, equipment, projects] = template.tables;
  assert.equal(people.capacity, 1);
  assert.equal(projects.capacity, 2);
  assert.equal(equipment.fixedUnit, '台');
  assert.deepEqual(equipment.columns.map(c => c.index), [1, 2, 4]);
  assert.deepEqual(template.locations.姓名.map(loc => loc.batchId), [undefined, people.id]);
  const values = { 姓名: '普通联系人', 企业名称: sourceName + '科技 & 服务', 项目名称: '当前投标工程', 项目编号: '不得串入空行' };
  const tableRows = [
    { id: people.id, rows: parseTablePaste(people, '序号\t姓名\t岗位\t职称\r\n1\t张一\t项目经理\t高级\r\n2\t李二\t质检员\t中级\r\n') },
    { id: equipment.id, rows: [['设备甲', 'X-1', '3'], ['设备乙', 'X-2', '7'], ['设备丙', 'X-3', '1']] },
    { id: projects.id, rows: [['历史工程', 'XM-101']] },
  ];
  const attachments = { companyId: 'company', employeeIds: [], projectIds: [], certificateIds: ['c'], imageIds: [] };
  const payload = { values, tableRows, selectedForms: [], companyId: attachments.companyId, attachmentIds: attachments };
  assert.equal(await service.saveSession(sender, key, payload), true);
  const restarted = doc.open(), next = {};
  const saved = await restarted.loadSession(next, key);
  assert.deepEqual(saved.tableRows, tableRows);
  assert.deepEqual(saved.template.tables, template.tables);
  assert.deepEqual(saved.values, values);
  const exportWord = prepare => restarted.export(next, saved.values, { ...saved.attachmentIds, companyId: saved.companyId }, prepare, saved.tableRows);
  assert.equal(await exportWord(), doc.output);
  const output = contents(await fs.readFile(doc.output));
  assert.deepEqual(output.paragraphs, ['原采购人：投标工具建设有限公司 投标工具', '联系人：普通联系人，投标人：投标工具科技 & 服务',
    '当前项目：当前投标工程', '企业证书', '企业证明原件', '证书编号：证-99', signature]);
  assert.deepEqual(output.tables, [
    [['序号', '姓名', '岗位', '职称'], ['1', '张一', '项目经理', '高级'], ['2', '李二', '质检员', '中级'], footer],
    [['序号', '设备名称', '规格型号', '单位', '数量'], ['1', '设备甲', 'X-1', '台', '3'],
      ['2', '设备乙', 'X-2', '台', '7'], ['3', '设备丙', 'X-3', '台', '1']],
    [['序号', '项目名称', '项目编号'], ['1', '历史工程', 'XM-101'], ['2', '', '']],
  ]);
  assert.equal(await exportWord(key), 'prepared');
  assert.equal(await restarted.getPreparedStatus(key), true);
  assert.deepEqual(contents(await restarted.getPrepared(key)), output);
  assert.equal(await restarted.getPrepared('technical-plan:other'), null);
  await restarted.saveSession(next, key, { ...payload, values: { ...values, 姓名: '已修改' } });
  assert.equal(await restarted.getPreparedStatus(key), false);
  assert.deepEqual(await fs.readFile(doc.source), doc.original);
});

test('签名模板原样准备，不允许追加附件或替换已准备的卷', async t => {
  const doc = await workspace(t, [new Paragraph('投标函'), new Paragraph('{{附件：企业证书}}')]);
  const zip = new AdmZip(doc.original);
  zip.addFile('_xmlsignatures/sig1.xml', Buffer.from('<Signature/>', 'utf8'));
  const signed = zip.toBuffer();
  await fs.writeFile(doc.source, signed);
  const service = doc.open(), sender = {};
  await service.loadSession(sender, key);
  await service.select(sender);
  assert.equal(await service.export(sender, {}, null, key), 'prepared');
  assert.deepEqual(await service.getPrepared(key), signed);
  const attachments = { companyId: 'company', employeeIds: [], projectIds: [], certificateIds: ['c'], imageIds: [] };
  await assert.rejects(service.export(sender, {}, attachments, key), /数字签名.*未签名/);
  assert.deepEqual(await service.getPrepared(key), signed);
  assert.deepEqual(await fs.readFile(doc.source), signed);
});

test('拒绝覆盖原文件、硬链接和旧模板的批次，取消对话框和来源变更不落盘', async t => {
  const doc = await workspace(t, [table([['证书名称', '证书编号'], ['', '']])]);
  const service = doc.open(), sender = {};
  await service.loadSession(sender, key);
  const { tables: [certificates] } = await service.select(sender);
  const batch = [{ id: certificates.id, rows: [['资质证书', '证-01']] }];
  const write = () => service.export(sender, {}, null, null, batch);
  const otherKey = 'technical-plan:other';
  await assert.rejects(service.export(sender, {}, null, otherKey, batch), /项目或招标文件已变化/);
  assert.equal(await service.getPrepared(otherKey), null);
  await fs.link(doc.source, doc.output);
  await assert.rejects(write(), /覆盖原模板/);
  doc.output = doc.source;
  await assert.rejects(write(), /覆盖原模板/);
  doc.output = '';
  assert.equal(await write(), null);
  assert.deepEqual(await fs.readFile(doc.source), doc.original);
  const next = path.join(path.dirname(doc.source), '变更的模板.docx');
  await fs.writeFile(next, await asDocx([new Paragraph('新版本'), table([['证书名称', '证书编号'], ['', '']])]));
  doc.source = next;
  await service.select(sender);
  await assert.rejects(write(), /模板已更换/);
  assert.throws(() => service.saveSession(sender, key, { selectedForms: [], tableRows: batch }), /模板已更换/);
  assert.equal(await service.export(sender, {}, null, key), 'prepared');
  doc.markdown = '切换标段乙';
  assert.equal(await service.getPrepared(key), null);
  assert.throws(() => service.saveSession(sender, key, { selectedForms: [] }), /招标文件已变化/);
  await assert.rejects(service.export(sender, {}, null, key), /项目或招标文件已变化/);
  assert.equal(await service.getPrepared(key), null);
});

test('合并、固有数字、序号跳号、签署列、单位不一致、混合税别及标包歧义表不可批量改写', async t => {
  const doc = await workspace(t, [
    table([['姓名', '岗位'], [cell('', { columnSpan: 2 })]]),
    table([['数量', '单价', '合价'], ['8', '', '']]),
    table([['序号', '姓名', '岗位'], ['1', '', ''], ['3', '', '']]),
    table([['姓名', '岗位', '人员签字'], ['', '', '']]),
    table([['设备名称', '规格', '单位'], ['', '', '台'], ['', '', '套']]),
    table([['品名', '数量', '含税单价', '不含税合价'], ['', '', '', '']]),
    table([['包号', '数量', '单价', '合价'], ['', '', '', '']]),
    table([['设备名称', '数量', '单价（万元）', '合价（万元）'], ['', '', '', '']]),
    table([['姓名', '岗位', '公 章'], ['', '', '']]),
    table([['姓名', '岗位', '印章'], ['', '', '']]),
    table([['姓名', '岗位', '包名称'], ['', '', '']]),
    table([['数量', '单价', '合价', '不含税金额'], ['', '', '', '']]),
  ]);
  const service = doc.open(), sender = {};
  const { tables } = await service.select(sender);
  const reasons = [/合并/, /固定/, /序号/, /签署/, /单位/, /计税/, /分包/, /金额单位/, /签署/, /签署/, /分包/, /金额/];
  assert.equal(tables.length, reasons.length);
  for (const [i, plan] of tables.entries()) {
    assert.match(plan.reason, reasons[i]);
    await assert.rejects(service.export(sender, {}, null, key, [{ id: plan.id, rows: [['篡改']] }]), /不支持/);
  }
  assert.equal(await service.getPrepared(key), null);
  assert.equal(await service.export(sender, {}, null, key), 'prepared');
  assert.deepEqual(contents(await service.getPrepared(key)), contents(doc.original));
});

test('旧项目无清单仍能恢复，替换同标段草稿后旧商务卷不能再用于合并', async t => {
  const doc = await workspace(t, [new Paragraph('企业：{{企业名称}}')]);
  const service = doc.open(), sender = {};
  await service.loadSession(sender, key);
  await service.select(sender);
  const write = name => service.saveSession(sender, key, { values: { 企业名称: name }, selectedForms: [] });
  const folder = path.join(path.dirname(doc.source), '中文 工作区', 'workspace', 'technical-plan');
  const session = path.join(folder, 'business-session.zip');
  await write('原草稿');
  const legacy = new AdmZip(await fs.readFile(session));
  const data = JSON.parse(legacy.readAsText('session.json', 'utf8'));
  delete data.tableRows;
  delete data.quotes;
  legacy.updateFile('session.json', Buffer.from(JSON.stringify(data), 'utf8'));
  await fs.writeFile(session, legacy.toBuffer());
  const restored = await service.loadSession(sender, key);
  assert.deepEqual(restored.tableRows, []);
  assert.equal(restored.values.企业名称, '原草稿');
  await write('新草稿');
  await service.export(sender, { 企业名称: '新草稿' }, null, key);
  assert.equal(await service.getPreparedStatus(key), true);
  await fs.writeFile(session, legacy.toBuffer());
  assert.equal(await service.getPreparedStatus(key), false);
  assert.equal(await service.getPrepared(key), null);
});

test('切换项目后返回的模板选择及保存新草稿后完成的旧准备任务不能覆盖当前状态', async t => {
  const doc = await workspace(t, [new Paragraph('企业：{{企业名称}}')]);
  const selection = Promise.withResolvers();
  const app = { getPath: () => path.join(path.dirname(doc.source), '中文 工作区') };
  const service = createBusinessTemplateService({ showOpenDialog: () => selection.promise }, null, app);
  const sender = {};
  await service.loadSession(sender, key);
  const selecting = service.select(sender);
  const other = 'technical-plan:other';
  await service.loadSession(sender, other);
  selection.resolve({ filePaths: [doc.source] });
  await assert.rejects(selecting, /项目.*变化/);
  await assert.rejects(service.export(sender, {}, null, other), /请先选择/);
  const building = Promise.withResolvers();
  const preparing = service.saveDraftWord({ content: '旧商务草稿', prepareKey: other }, () => building.promise);
  await service.saveSession(sender, other, { selectedForms: [] });
  building.resolve(doc.original);
  await assert.rejects(preparing, /草稿.*变化/);
  assert.equal(await service.getPrepared(other), null);
});

test('粘贴矩形范围、表头及序号，拒绝错列、插槽、越界空行和重复批次', async () => {
  const { tables } = fillTemplate(await asDocx([
    table([['序号', '姓名', '岗位'], ['1', '', '']]), table([['证书名称', '证书编号'], ['', '']]),
  ]));
  const [people] = tables;
  assert.deepEqual(parseTablePaste(people, '姓名\t岗位\r\n 王五 \t施工员\r\n'), [['王五', '施工员']]);
  assert.deepEqual(parseTablePaste(people, '张一\t项目经理\n李二\t质检员'), [['张一', '项目经理'], ['李二', '质检员']]);
  assert.throws(() => parseTablePaste(people, '姓名\t岗位\n甲\t技术员\n姓名\t岗位\n乙\t工程师'), /重复表头/);
  for (const text of ['序号\t姓名\t岗位\n2\t甲\t岗位甲', '岗位\t姓名\n项目经理\t甲', '甲\t岗位甲\t备注', '姓名\t岗位',
    '"跨行\n内容"\t岗位甲', '甲\t岗位甲\n'.repeat(1001)]) assert.throws(() => parseTablePaste(people, text));
  const valid = { id: people.id, rows: [[' 甲 ', '岗位甲']] };
  assert.deepEqual(validateRows(tables, [valid])[0].rows, [['甲', '岗位甲']]);
  assert.equal(valid.rows[0][0], ' 甲 ');
  assert.throws(() => validateRows(tables, [valid, valid]), /不支持/);
  for (const rows of [[], [['']], [['', '']], [['甲', '{{姓名}}']], [['甲', '跨\n行']], [['甲', '字'.repeat(5001)]],
    [[null, '空']], [new Array(2)], Array(1001).fill(['甲', '岗位甲'])]) assert.throws(() => validateRows(tables, [{ id: people.id, rows }]));
});

test('报价按标段、包号、含税和未税分组，不同表首行隔离并逐分复算', async () => {
  const quote = basis => table([['品名', '数量', basis + '单价（元）', basis + '合价（元）'], ['', '', '', '']]);
  const before = await asDocx([
    new Paragraph('第一标段 第1包'), quote('含税'), quote('含税'), quote('不含税'),
    new Paragraph('第一标段 第2包'), quote('含税'), new Paragraph('第二标段 第1包'), quote('含税'),
  ]);
  const { tables } = fillTemplate(before);
  const rows = [['甲', '0.125', '8.04', '1.01'], ['乙', '1', '2.00', '2.00'], ['丙', '2', '10', '20.01'],
    ['丁', '4', '1,000.01', '4,000.04'], ['戊', '1', '8.88', '8.88']];
  const batches = validateRows(tables, tables.map(({ id }, i) => ({ id, rows: [rows[i]] })));
  const values = batchQuoteValues(tables, batches);
  assert.equal(Object.keys(values).length, 15);
  const groups = quoteGroups(Object.keys(values), values);
  assert.deepEqual(groups.map(group => group.key), ['第一标段 / 第1包 · 含税', '第一标段 / 第1包 · 不含税',
    '第一标段 / 第2包 · 含税', '第二标段 / 第1包 · 含税']);
  assert.equal(groups[0].lines.length, 2);
  const results = groups.map(calculateQuote);
  assert.deepEqual(results.map(result => result.total), ['3.01', '20.00', '4000.04', '8.88']);
  assert.match(results[1].issues.join(' '), /多0.01 元/);
  assert.deepEqual([results[0], results[2], results[3]].flatMap(result => result.issues), []);
  const filled = fillTemplate(before, {}, batches);
  assert.deepEqual(contents(filled.toBuffer()).tables.map(t => t[1]), rows);
  for (const bad of ['1.0.0', '-1', '3元/台', '=1+1', '']) {
    assert.throws(() => validateRows(tables, [{ id: tables[0].id, rows: [['设备', bad, '8', '8']] }]), /有效数值/);
  }
});
