const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const AdmZip = require('adm-zip');
const { Document, Packer, Paragraph, Table, TableCell, TableRow } = require('docx');
const { createSqliteDatabase } = require('../electron/services/sqliteDatabase.cjs');
const { createTechnicalPlanStore } = require('../electron/services/technicalPlanStore.cjs');
const { chapterPolicies, candidates, reviewBidDocument, sourceRows } = require('../electron/services/bidBlind.cjs');
const { preflight, bindOutput, chapterMedia } = require('../electron/services/bidOutput.cjs');
const { fillTemplate } = require('../electron/services/businessTemplateService.cjs');
const { calculateQuote, quoteGroups, decimal, upperMoney, priceRole, priceScope, reviewBusinessFields, totalDifferences } = require('../src/shared/utils/bidQuote.mjs');
const { seed } = require('./verify-bid-finishing-desktop.cjs');

async function blindChecks(store) {
  seed(store);
  const load = () => reviewBidDocument(store, { action: 'load' });
  const confirm = (token, choices) => reviewBidDocument(store, { action: 'confirm', token, choices, terms: ['本单位标识'] });
  const initial = load();
  assert.equal(initial.confirmed, false);
  assert.equal((await preflight(store)).pending, true);
  assert.equal(initial.rules[0].target, 'technical');
  assert(initial.rules[0].source.includes('核对要求.md'));
  assert.equal(initial.rules[1].anonymous, false);
  assert(initial.pricing.some((row) => row.text.includes('四舍五入')));
  assert.throws(() => confirm(initial.token, [{ ...initial.rules[0], target: 'unspecified' }]), /范围/);
  const saved = confirm(initial.token, [initial.rules[0]]);
  assert.throws(() => confirm(initial.token, []), /变化/);
  assert.deepEqual(
    saved.targets.map((row) => row.id),
    ['2'],
  );
  assert.deepEqual(load().terms, ['本单位标识']);
  const report = await preflight(store);
  assert.equal(report.pending, false);
  assert.deepEqual(
    report.issues.map((row) => [row.id, row.stage]),
    [['2', '表格']],
  );
  const outline = store.loadTechnicalPlan().outlineData.outline;
  const bound = bindOutput(store, { outline, preflightStamp: report.stamp });
  bound.beforeWrite();
  assert.throws(() => bindOutput(store, { outline, exportMode: 'original-template' }), /原格式/);
  store.saveChapterContent({
    nodeId: '2',
    content: '本 单 位 标 识\n\n![原图](yibiao-asset://generated-images/lost.png)\n<table><tr>',
  });
  assert.throws(bound.beforeWrite, /变化/);
  assert.throws(() => bindOutput(store, { outline, preflightStamp: report.stamp }), /变化/);
  const recent = await preflight(store, ['2']);
  assert.deepEqual(
    recent.issues
      .filter((row) => row.blocking)
      .map((row) => row.stage)
      .sort(),
    ['匿名', '图片', '表格'].sort(),
  );
  assert(!JSON.stringify(recent.issues).includes('lost.png'));
  assert.equal((await preflight(store, ['1', '3'])).issues.length, 0);
  assert.deepEqual(chapterMedia({ content: '```markdown\n|A|B|\n|---|\n![图](missing)\n```' }), { issues: [], images: [] });
  const tests = [
    '技术标不采用暗标', '技术标采用明标', '本项目如采用暗标，则须匿名', '不得出现单位名称', '技术标允许彩色图片',
    '技术标禁止采用暗标', '技术标无需匿名', '技术卷为非暗标', '技术标不按暗标评审', '技术标暗标：不启用',
    '技术文件不用黑白印刷', '技术标黑白或彩色均可', '技术标和商务标采用暗标', '技术标是否使用灰度图片',
  ];
  for (const text of tests)
    assert(!candidates([{ text, heading: '', source: '原文' }]).rules.some((row) => row.anonymous || row.mono), text);
  assert(candidates([{ text: '技术标不允许使用彩色图片', heading: '', source: '条款' }]).rules[0].mono);
  const mixed = candidates([{ text: '技术文件采用暗标，商务文件要求署名', heading: '', source: '条款' }]);
  assert.deepEqual(mixed.rules.map(r => [r.target, r.anonymous]), [['technical', true], ['business', false]]);
  assert(!candidates([{ text: '技术文件与报价文件采用暗标', heading: '技术卷', source: '条款' }]).rules[0].anonymous);
  const basis = {
    id: 'v2',
    entries: [{ text: '技术标匿名', sources: [{ heading: '技术卷' }], citations: ['补遗 v2 第六条'] }],
  };
  const rows = sourceRows({ readWritingBasis: () => basis }, { tenderFile: { writing: basis } });
  assert.equal(candidates(rows).rules[0].source, '补遗 v2 第六条');
  const fake = {
    outlineData: {
      outline: [
        {
          id: '1',
          title: '技术卷',
          children: [
            { id: '1.1', title: '部署方案', section_purpose: 'general' },
            { id: '1.2', title: '签章页', children: [{ id: '1.2.1', title: '代理人' }] },
            { id: '1.3', title: '原表', book: { mode: 'form' } },
            { id: '1.4', title: '报价清单', section_purpose: 'pricing' },
          ],
        },
      ],
    },
  };
  assert.deepEqual([...chapterPolicies(fake, saved).keys()], ['1', '1.1']);
  store.importTenderMarkdown({ fileName: '多标段.md', markdown: '# 第一标段\n技术卷采用暗标。\n# 第二标段\n技术卷采用明标。' });
  const sections = store.loadTechnicalPlan().bidSections;
  assert.equal(sections.length, 2);
  store.saveSelectedBidSection(sections[0].id);
  const first = load();
  assert(!first.confirmed && first.rules.length === 1 && first.rules[0].anonymous);
  confirm(first.token, [first.rules[0]]);
  store.saveSelectedBidSection(sections[1].id);
  const second = load();
  assert(!second.confirmed && second.rules.length === 1 && !second.rules[0].anonymous);
  assert.throws(() => confirm(first.token, []), /变化/);
}

async function quotes() {
  assert.equal(decimal('￥1,200.0025元'), 120000250000n);
  for (const value of ['1e5', '-1', '12,12', '待填写', '', '1.234567891']) assert.equal(decimal(value), undefined);
  assert.equal(upperMoney(10001000101n), '壹亿零壹万零壹元零壹分');
  const base = { quantity: '0.125', unitPrice: '8.04' };
  const lines = [base, base];
  assert.equal(calculateQuote({ lines }).total, '2.02');
  assert.equal(calculateQuote({ lines, round: 'total' }).total, '2.01');
  assert.equal(calculateQuote({ lines, truncate: true }).total, '2.00');
  assert.equal(calculateQuote({ lines, digits: 3 }).amounts[0], '1.005');
  assert.equal(calculateQuote({ lines: [{ quantity: '0.1', unitPrice: '0.2' }] }).total, '0.02');
  const empty = calculateQuote({ lines: [{ quantity: '4', unitPrice: '' }] });
  assert.equal(empty.total, undefined);
  assert(empty.issues.some((text) => text.includes('单价待填')));
  const cell = (text) => new TableCell({ children: [new Paragraph(text)] });
  const row = () => new TableRow({ children: ['{{数量}}', '{{单价}}', '{{合价}}'].map(cell) });
  const group = (lot, pack) => [
    new Paragraph(lot + ' ' + pack),
    new Table({ rows: [row(), row()] }),
    new Paragraph('{{投标总价}} {{投标总价（大写）}} {{最高限价}}'),
  ];
  const buffer = await Packer.toBuffer(
    new Document({
      sections: [{ children: [...group('第一标段', '第1包'), ...group('第一标段', '第2包'), ...group('第二标段', '第1包')] }],
    }),
  );
  const { fields } = fillTemplate(buffer);
  assert.equal(fields.length, 27);
  const values = Object.fromEntries(
    fields.map((key) => [
      key,
      key.endsWith('数量')
        ? '0.125'
        : key.endsWith('单价')
          ? '8.04'
          : key.endsWith('合价')
            ? '1.01'
            : key.endsWith('限价')
              ? '2.02'
              : key.includes('大写')
                ? '人民币贰元零贰分'
                : key.startsWith('第二标段')
                  ? '3.45'
                  : key.includes('第2包')
                    ? '2.03'
                    : '2.02',
    ]),
  );
  const original = JSON.stringify(values);
  const groups = quoteGroups(fields, values);
  assert.deepEqual(
    groups.map((g) => g.key),
    ['第一标段 / 第1包', '第一标段 / 第2包', '第二标段 / 第1包'],
  );
  assert.deepEqual(calculateQuote(groups[0]).issues, []);
  const problems = calculateQuote(groups[1]).issues;
  assert(problems.some((t) => t.includes('多0.01 元')) && problems.some((t) => t.includes('超过')));
  assert(problems.some((t) => t.includes('大小写不一致')));
  assert.equal(groups[2].totals[0].value, '3.45');
  assert.equal(JSON.stringify(values), original);
  const xml = new AdmZip(fillTemplate(buffer, values).toBuffer()).readAsText('word/document.xml');
  assert(xml.includes('2.02') && xml.includes('2.03') && xml.includes('3.45') && !xml.includes('{{'));
  const standardTable = new Table({
    rows: [
      ['包号', '品名', '数量', '单价（元）', '金额（元）'],
      ['01', '甲', '1.25', '', ''],
      ['02', '乙', '4', '8.01', '32.04'],
      ['', '合计', '', '', ''],
    ].map((row) => new TableRow({ children: row.map(cell) })),
  });
  const standard = await Packer.toBuffer(
    new Document({ sections: [{ children: [new Paragraph('第三标段'), standardTable] }] }),
  );
  const { fields: editable, fixed } = fillTemplate(standard);
  assert.deepEqual(editable, ['第三标段 / 包号01 / 分项1 / 单价', '第三标段 / 包号01 / 分项1 / 合价']);
  assert.equal(Object.keys(fixed).length, 4);
  const numbers = { [editable[0]]: '5.01', [editable[1]]: '6.26' };
  const joined = quoteGroups([...editable, ...Object.keys(fixed)], { ...numbers, ...fixed });
  assert.deepEqual(
    joined.map((group) => calculateQuote(group).total),
    ['6.26', '32.04'],
  );
  const protectedValues = Object.fromEntries(Object.keys(fixed).map((name) => [name, '9999']));
  const filled = new AdmZip(fillTemplate(standard, { ...numbers, ...protectedValues }).toBuffer()).readAsText(
    'word/document.xml',
  );
  assert(!filled.includes('9999') && filled.includes('32.04') && filled.includes('6.26'));
  const wrong = calculateQuote({ lines, uppers: [{ label: '大写', value: '贰元整' }] });
  assert(wrong.issues.some((text) => text.includes('大写与核对金额不一致')));
  assert.equal(priceScope('标段01包件号02'), '标段01 / 包件号02');
  for (const key of ['注册资本（大写）', '日期大写', '保证金金额', '最高限价（万元）'])
    assert.equal(priceRole(key), undefined);
  const table = rows => new Table({rows: rows.map(cells => new TableRow({children: cells.map(cell)}))});
  const prices = table([
    ['标段编号', '包件号', '数量', '单价（元）', '金额（元）'],
    ['01', '01', '3', '', ''],
    ['02', '01', '2', '{{单价}}', '{{合价}}'],
    ['第三标段', '第1包', '{{数量}}', '{{单价}}', '{{合价}}'],
  ]);
  const totals = table([
    ['标段', '包号', '投标总价'],
    ['01', '01', '{{投标总价}}'],
    ['02', '01', '{{投标总价}}'],
    ['第三标段', '第1包', '{{投标总价}}'],
  ]);
  const multi = await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph('第四标段 第2包'), prices, totals, new Paragraph('{{投标总价}}'),
  ] }] }));
  const identified = fillTemplate(multi);
  const scopes = ['标段01 / 包号01', '标段02 / 包号01', '第三标段 / 第1包', '第四标段 / 第2包'];
  const pricesByScope = ['9.00', '8.00', '7.00', '6.00'];
  const entries = identified.fields.map(field => {
    const i = scopes.indexOf(priceScope(field));
    assert(i >= 0, field);
    return [field, field.endsWith('数量') ? '1' : field.endsWith('单价') ? ['3', '4', '7'][i] : pricesByScope[i]];
  });
  const filledPrices = Object.fromEntries(entries);
  const grouped = quoteGroups([...identified.fields, ...Object.keys(identified.fixed)], {...filledPrices, ...identified.fixed});
  assert.equal(grouped.length, 4);
  for (const [i, key] of scopes.entries()) {
    const group = grouped.find(g => g.key === key);
    assert.deepEqual(group.totals.map(t => t.value), [pricesByScope[i]]);
    if (i < 3) assert.deepEqual(calculateQuote(group).issues, []);
    else assert.equal(group.lines.length, 0);
  }
  const multiXml = new AdmZip(fillTemplate(multi, filledPrices).toBuffer()).readAsText('word/document.xml');
  assert(!multiXml.includes('{{'));
  assert.deepEqual([...multiXml.matchAll(/>([6789]\.00)</g)].map(m => m[1]), [...pricesByScope.slice(0, 3), ...pricesByScope]);
}

async function checkFieldReview() {
  const table = rows => new Table({ rows: rows.map(values => new TableRow({
    children: values.map(value => new TableCell({ children: [new Paragraph(value)] })),
  })) });
  for (const label of ['公 司 名 称：', '公　司　名　称：', '投 标 人：']) {
    const name = label.replace(/[\s：]/g, '');
    const source = await Packer.toBuffer(new Document({ sections: [{ children: [
      table([[label, ''], [label, '已填写'], ['未 知 名 称：', '']]),
    ] }] }));
    const filled = fillTemplate(source, { [name]: '企业样例' });
    assert.deepEqual(filled.fields, [name]);
    const xml = new AdmZip(filled.toBuffer()).readAsText('word/document.xml');
    assert.equal(xml.split('企业样例').length, 2);
    assert(xml.includes(label) && xml.includes('已填写') && xml.includes('未 知 名 称：'));
  }
  const original = await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph('投标函'),
    new Paragraph('投标总价（元）：100.00'),
    new Paragraph('投标总价（万元）：88'),
    new Paragraph('投标人 {{企业名称}}（盖章）'),
    new Paragraph('补充资料（选填）{{补充资料}}'),
    new Paragraph('{{负责人签名}} {{备注}} {{说明}}'),
    table([['开标一览表', '{{开标一览表总价}}'], ['投标总价（元）', '100.00']]),
    table([['序号', '名称', '数量', '单价', '金额'], ['1', '设备', '1', '', ''], ['2', '', '', '', '']]),
  ] }] }));
  const { fields, locations, fixed } = fillTemplate(original);
  assert.equal(locations['开标一览表总价'][0].source, '表 1 · 第 1 行');
  assert.equal(locations['分项1 / 单价'][0].source, '表 2 · 第 2 行');
  assert.equal(locations['分项2 / 数量'][0].spare, true);
  const emptyQuote = fillTemplate(await Packer.toBuffer(new Document({ sections: [{ children: [
    table([['数量', '单价', '金额'], ['', '', ''], ['', '', '']]),
  ] }] })));
  const emptyReview = reviewBusinessFields(emptyQuote.fields, {}, emptyQuote.locations);
  assert.equal(emptyReview.pending.length, 3);
  assert.equal(emptyReview.unused.length, 3);
  assert.equal(Object.values(fixed).filter(v => v === '100.00').length, 2);
  assert(!Object.values(fixed).includes('88'));
  const values = { '开标一览表总价': '100.01', '分项1 / 单价': '100', '分项1 / 合价': '100', 说明: '不适用' };
  const review = reviewBusinessFields(fields, values, locations);
  assert.deepEqual(review.pending, ['企业名称']);
  assert.deepEqual(review.signatures, ['企业名称', '负责人签名']);
  assert.deepEqual(review.optional, ['补充资料', '备注']);
  assert.deepEqual(review.exempt, ['说明']);
  assert.equal(review.unused.length, 3);
  const [group] = quoteGroups([...review.quoteFields, ...Object.keys(fixed)], { ...values, ...fixed });
  assert.equal(calculateQuote(group).total, '100.00');
  const differences = totalDifferences(group.totals);
  assert.deepEqual(differences.map(d => d.delta), ['0.01', '0.01']);
  assert(differences[0].first.includes('开标') && differences[0].other.includes('投标函'));
  const started = reviewBusinessFields(fields, { ...values, 企业名称: '样例', '分项2 / 数量': '0' }, locations);
  assert.deepEqual(started.pending, ['分项2 / 单价', '分项2 / 合价']);
  assert.deepEqual(started.signatures, review.signatures);
  const mixed = { '第1包含税总价': '100', '第1包开标总价（含税）': '100.01', '第1包不含税总价': '80',
    '第1包总价': '70', '第2包含税总价': '99', '第1包投标总价（美元）': '200' };
  const groups = quoteGroups(Object.keys(mixed), mixed);
  assert.deepEqual(groups.flatMap(g => totalDifferences(g.totals)).map(d => d.delta), ['0.01']);
  const xml = new AdmZip(fillTemplate(original, values).toBuffer()).readAsText('word/document.xml');
  assert(xml.includes('100.01') && xml.includes('100.00') && xml.includes('{{负责人签名}}'));
  console.log('通过商务原表定位、签署和选填、备用行启用、标包及税别隔离、原件总价差一分核对');
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '报价和匿名核对-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => dir });
  const database = createSqliteDatabase(app);
  try {
    await blindChecks(createTechnicalPlanStore({ app, db: database.db }));
    await quotes();
    await checkFieldReview();
    console.log('标段与写作依据、技术和署名隔离、过期导出、缺图和损坏表格、多包 Word 模板与小数报价复算通过');
  } finally {
    database.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
