const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const { buildDocxBuffer } = require('../electron/services/exportService.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');
const { chapterMedia } = require('../electron/services/bidOutput.cjs');

const precheck = content => chapterMedia({ id: '1', title: '表格验收', content }).issues;

async function readTables(content, exportFormat) {
  const buffer = await buildDocxBuffer({
    documentScope: 'bid', workflowKind: 'technical-plan',
    exportMode: exportFormat ? 'custom-template' : 'basic', exportFormat,
    outline: [{ id: '1', title: '表格验收', content }],
  });
  const xml = new AdmZip(buffer).readAsText('word/document.xml');
  const $ = cheerio.load(xml, { xmlMode: true });
  return $('w\\:tbl').toArray().map(table => {
    const columns = $(table).find('w\\:gridCol').length;
    const rows = $(table).children('w\\:tr').toArray().map(row => {
      const cells = $(row).children('w\\:tc').toArray().map(cell => ({
        text: $(cell).find('w\\:t').text(),
        span: Number($(cell).find('w\\:gridSpan').attr('w:val') || 1),
        merge: $(cell).find('w\\:vMerge').attr('w:val') || '',
        fill: $(cell).find('w\\:shd').attr('w:fill'),
        width: Number($(cell).find('w\\:tcW').attr('w:w')),
      }));
      assert.equal(cells.reduce((n, cell) => n + cell.span, 0), columns, '每行必须与 Word 表格列网格对齐');
      return cells;
    });
    return rows;
  });
}

const layout = rows => rows.map(row => row.map(cell => [cell.text, cell.span, cell.merge]));

async function verify() {
  const content = [
    '<table><tr><th>部门</th><th>人员</th></tr><tr><td rowspan="2">项目组</td><td>甲</td></tr><tr><td>乙</td></tr></table>',
    '<table><tr><td rowspan="3" colspan="2">联合</td><td>甲</td><td rowspan="2">尾列</td></tr><tr><td>乙</td></tr><tr><td colspan="2">丙丁</td></tr></table>',
    '<table><tbody><tr><td rowspan="0" colspan="2">整行</td></tr><tr></tr></tbody><tbody><tr><td>甲</td><td>乙</td></tr></tbody></table>',
    '<table><tr><th colspan="2">表头</th></tr><tr><td>甲</td><td>乙</td></tr></table>',
  ].join('\n\n');
  assert.deepEqual(precheck(content), []);
  assert.deepEqual(precheck('普通段落。\n\n|甲|乙|\n|---|---|\n|1|2|'), []);
  const template = cloneDefaultBidExportTemplate();
  Object.assign(template.table, {
    first_column_enabled: true, full_width: false, table_width: { value: 4, unit: 'in' },
    column_widths: [{ value: 25, unit: '%' }],
  });
  template.table.first_column.background_color = '#123456';
  template.table.body_cell.background_color = '#667788';

  for (const format of [undefined, template]) {
    const [simple, mixed, grouped, horizontal] = await readTables(content, format);
    assert.deepEqual(layout(simple).slice(1), [
      [['项目组', 1, 'restart'], ['甲', 1, '']],
      [['', 1, 'continue'], ['乙', 1, '']],
    ]);
    if (format) {
      assert.equal(simple[1][0].fill, '123456');
      assert.equal(simple[2][1].fill, '667788', '纵并后的右侧单元格不能套用首列样式');
      assert.equal(simple[2][1].width, 4320, '右侧单元格占 4 英寸的 75%');
    }
    assert.deepEqual(layout(mixed), [
      [['联合', 2, 'restart'], ['甲', 1, ''], ['尾列', 1, 'restart']],
      [['', 2, 'continue'], ['乙', 1, ''], ['', 1, 'continue']],
      [['', 2, 'continue'], ['丙丁', 2, '']],
    ]);
    assert.deepEqual(layout(grouped), [
      [['整行', 2, 'restart']], [['', 2, 'continue']], [['甲', 1, ''], ['乙', 1, '']],
    ]);
    assert.deepEqual(layout(horizontal), [[['表头', 2, '']], [['甲', 1, ''], ['乙', 1, '']]]);
  }
  for (const [row, expected] of [
    ['<td colspan="2">丙</td>', /第 2 行第 2 列的合并区域重叠/],
    ['', /第 2 行第 1 列缺少单元格/],
  ]) {
    const html = `<table>\n<tr><td>甲</td><td rowspan="2">乙</td></tr>\n<tr>${row}</tr>\n</table>`;
    const issues = precheck(html);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].stage, '表格');
    assert.equal(issues[0].id, '1');
    assert.equal(issues[0].blocking, true);
    assert.match(issues[0].detail, expected);
    await assert.rejects(readTables(html), error => {
      assert.deepEqual(error.issues, issues);
      return true;
    });
    const inline = html.replaceAll('\n', '');
    const examples = [
      '```html\n' + html + '\n```',
      '~~~html\n' + html + '\n~~~',
      '行内 `' + inline + '` 和 ``' + inline + '``',
      '写法 ``<table><td rowspan="2">``',
    ].join('\n\n');
    assert.deepEqual(precheck(examples), []);
    assert.deepEqual(precheck(examples + '\n\n' + html), issues);
  }
  console.log('通过 HTML 表格横纵合并、行组边界、模板列宽与样式、代码示例排除、预检和 Word 报错一致性');
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
