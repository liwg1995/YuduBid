const assert = require('node:assert/strict');
const { app } = require('electron');
const AdmZip = require('adm-zip');
const { buildDocxResult } = require('../electron/services/exportService.cjs');
const { cloneDefaultBidExportTemplate, normalizeBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');

function paragraphFor(xml, text) {
  return [...xml.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)]
    .find(([paragraph]) => paragraph.includes(`<w:t xml:space="preserve">${text}</w:t>`))?.[0] || '';
}

async function verifyDefaultTable() {
  const { restoreTableDefaults } = require('../src/shared/utils/templateTable.mjs');
  const config = cloneDefaultBidExportTemplate();
  config.template_name = '保留自定义模板名';
  config.body_text.first_line_indent_chars = 3;
  config.image.max_width_percent = 45;
  config.page.margin_top_cm = 3;
  config.cover.enabled = true;
  config.headings[0].font = '楷体';
  Object.assign(config.table, { border_width: 3, column_widths: [{ value: 30, unit: '%' }], caption_enabled: false });
  config.table.header_row.font = '仿宋';
  const restored = restoreTableDefaults(config);
  assert.deepEqual(restored.table, cloneDefaultBidExportTemplate().table);
  assert.equal(config.table.header_row.font, '仿宋');
  for (const key of Object.keys(config)) {
    if (key !== 'table') assert.deepEqual(restored[key], config[key]);
  }
  assert.deepEqual(normalizeBidExportTemplate(restored).table, restored.table);
  const legacy = normalizeBidExportTemplate({ table: {
    header_row: { background_color: '#abc123' }, border_width: 1, cell_padding_pt: 6, full_width: true,
  } }).table;
  assert.equal(legacy.header_fill, true);
  assert.equal(legacy.inner_border_width, 1);
  assert.equal(legacy.cell_vertical_padding_pt, 6);
  assert.equal(legacy.full_width, true);

  const content = '| 分系统 | 职责 |\n| --- | --- |\n| 演示 | 核验 |\n\n<table><tr><th>类型</th></tr><tr><td>正文</td></tr></table>';
  const output = await buildDocxResult({ documentScope:'bid', exportMode:'custom-template', exportFormat:restored,
    outline:[{id:'1',title:'表格验收',content}] });
  const xml = new AdmZip(output.buffer).readAsText('word/document.xml');
  const tables = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g);
  assert.equal(tables.length, 2);
  for (const table of tables) {
    assert.match(table, /<w:tblW w:type="auto" w:w="0"\/><w:jc w:val="left"\/><w:tblInd w:type="dxa" w:w="0"/);
    assert.doesNotMatch(table, /<w:(?:trHeight|cantSplit|tblpPr|tcW)\b|<w:gridCol w:w/);
    assert.equal(table.match(/<w:tblHeader\/>/g).length, 1);
    assert.equal(table.match(/w:val="single" w:color="000000" w:sz="12"/g).length, 4);
    assert.equal(table.match(/w:val="single" w:color="000000" w:sz="4"/g).length, 2);
    const rows = table.match(/<w:tr>[\s\S]*?<\/w:tr>/g);
    assert.doesNotMatch(rows[0], /<w:shd/);
    assert.match(rows[0], /w:eastAsia="黑体"/);
    assert.match(rows[1], /w:eastAsia="宋体"/);
    for (const cell of table.match(/<w:tc>[\s\S]*?<\/w:tc>/g)) {
      assert.match(cell, /<w:sz w:val="24"/);
      assert.match(cell, /<w:vAlign w:val="center"/);
      assert.match(cell, /<w:jc w:val="center"/);
      assert.match(cell, /w:after="0" w:before="0" w:line="240" w:lineRule="auto"/);
      assert.match(cell, /w:left="0" w:right="0" w:firstLine="0" w:firstLineChars="0"/);
    }
  }
  console.log('新模板、仅还原表格、旧版兼容、Markdown 和 HTML 表格默认属性验证通过');
}

async function main() {
  await verifyDefaultTable();
  const config = cloneDefaultBidExportTemplate();
  assert.equal(config.table.first_column_enabled, false);
  const legacy = cloneDefaultBidExportTemplate();
  delete legacy.table.first_column_enabled;
  assert.equal(normalizeBidExportTemplate(legacy).table.first_column_enabled, false);
  legacy.table.first_column.background_color = '#123456';
  assert.equal(normalizeBidExportTemplate(legacy).table.first_column_enabled, true);
  config.table.header_fill = true;
  config.table.header_row.background_color = '#112233';
  config.table.first_column.background_color = '#123456';
  config.table.first_column.text_color = '#883344';
  config.table.body_cell.background_color = '#667788';
  config.table.body_cell.text_color = '#226644';
  for (const enabled of [false,true,false]) {
    config.table.first_column_enabled = enabled;
    const saved = normalizeBidExportTemplate(config);
    assert.equal(saved.table.first_column.background_color, '#123456');
    const output = await buildDocxResult({
      documentScope:'bid', exportMode:'custom-template', exportFormat:saved,
      outline:[{id:'1',title:'表格测试',content:'| 阶段 | 任务 |\n| --- | --- |\n| 准备 | 测试 |'}],
    });
    const xml = new AdmZip(output.buffer).readAsText('word/document.xml');
    const cells = xml.match(/<w:tc>[\s\S]*?<\/w:tc>/g);
    assert.equal(cells.length,4);
    assert.match(cells[0],/w:fill="112233"/);
    assert.match(cells[2],enabled ? /w:fill="123456"/ : /w:fill="667788"/);
    assert.match(cells[2],enabled ? /w:color w:val="883344"/ : /w:color w:val="226644"/);
    assert.match(cells[3],/w:fill="667788"/);
  }
  Object.assign(config.body_text, { line_spacing_mode: 'exact', line_spacing_multiple: 28.6, line_spacing_unit: 'pt' });
  Object.assign(config.headings[1], { line_spacing_mode: 'exact', line_spacing: 30, line_spacing_unit: 'pt' });
  config.body_text.first_line_indent_chars = 2;
  config.body_text.spacing_before_pt = 6;
  config.body_text.spacing_after_pt = 10;
  config.headings[1].first_line_indent_chars = 1.5;
  const result = await buildDocxResult({
    documentScope: 'bid',
    exportMode: 'custom-template',
    exportFormat: config,
    project_name: '模板验收',
    outline: [{ id: '1', title: '章节', children: [{ id: '1.1', title: '子节', content: '正文第一段。\n\n## 内嵌标题\n\n正文第二段。\n\n- 列表正文' }] }],
  });
  const zip = new AdmZip(result.buffer);
  const document = zip.readAsText('word/document.xml');
  const styles = zip.readAsText('word/styles.xml');
  assert.match(styles, /<w:ind[^>]*w:firstLine="480"[^>]*w:firstLineChars="200"/);
  assert.match(paragraphFor(document, '正文第一段。'), /<w:ind[^>]*w:left="0"[^>]*w:firstLineChars="200"/);
  assert.match(paragraphFor(document, '正文第一段。'), /<w:spacing[^>]*w:after="200"[^>]*w:before="120"/);
  assert.match(paragraphFor(document, '子节'), /<w:ind[^>]*w:firstLineChars="150"/);
  assert.match(paragraphFor(document, '内嵌标题'), /<w:ind[^>]*w:firstLineChars="150"/);
  assert.match(paragraphFor(document, '正文第二段。'), /<w:ind[^>]*w:firstLineChars="200"/);
  assert.match(paragraphFor(document, '列表正文'), /<w:ind[^>]*w:leftChars="200"[^>]*w:hangingChars="100"/);
  for (const xml of [styles, document, zip.readAsText('word/numbering.xml')]) {
    assert.doesNotMatch(xml, /w:lineRule="exactly"/);
  }
  for (const text of ['正文第一段。','正文第二段。','列表正文']) {
    assert.match(paragraphFor(document, text), /w:line="572" w:lineRule="exact"/);
  }
  for (const text of ['子节','内嵌标题']) {
    assert.match(paragraphFor(document, text), /w:line="600" w:lineRule="exact"/);
  }
  assert.match(styles, /w:line="572" w:lineRule="exact"/);
  const sample = cloneDefaultBidExportTemplate();
  Object.assign(sample.cover, { enabled: true, document_title: '封面验收', bold: false });
  Object.assign(sample.page, {
    orientation: 'landscape', margin_left_cm: 0, footer_distance_cm: 0.2,
    header_enabled: true, header_text: '页眉验收', header_footer_style: 'frame',
    header_color: '#123456', chrome_accent_color: '#654321', footer_enabled: true,
    footer_text: '页脚验收', page_number_enabled: true, page_number_start: 5,
  });
  Object.assign(sample.table, {
    border_width: 0, header_fill: false, full_width: false, alignment: '右对齐',
    table_width: { value: 4, unit: 'in' }, column_widths: [{ value: 25, unit: '%' }],
    row_height: { value: 12.7, unit: 'mm' }, row_rule: 'exact', vertical_alignment: 'bottom',
    caption_bold: true, caption_italic: true, caption_alignment: '左对齐',
  });
  Object.assign(sample.body_text, { spacing_before_unit: 'auto', line_spacing_mode: 'at-least', line_spacing_multiple: 2.54, line_spacing_unit: 'cm' });
  const content = '格式测试。\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n<table><tr><th colspan="2">合并</th></tr><tr><td>内容</td><td>输出</td></tr></table>';
  const render = async () => new AdmZip((await buildDocxResult({
    documentScope: 'bid', exportMode: 'custom-template', exportFormat: normalizeBidExportTemplate(sample),
    outline: [{ id:'1', title:'验收', content }],
  })).buffer);
  const file = await render();
  const xml = file.readAsText('word/document.xml');
  const tables = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g);
  assert.equal(tables.length, 2);
  for (const table of tables) {
    assert.match(table, /<w:tblW w:type="dxa" w:w="5760"\/>/);
    assert.match(table, /<w:jc w:val="right"/);
    assert.match(table, /<w:top w:val="none"/);
    assert.match(table, /<w:gridCol w:w="1440"\/><w:gridCol w:w="4320"/);
    assert.match(table, /<w:trHeight w:val="720" w:hRule="exact"/);
    assert.match(table, /<w:vAlign w:val="bottom"/);
    assert.doesNotMatch(table.split('</w:tr>')[0], /<w:shd/);
  }
  assert.match(tables[1], /<w:tcW w:type="dxa" w:w="5760"/);
  assert.match(paragraphFor(xml,'格式测试。'), /w:line="1440" w:lineRule="atLeast"/);
  assert.match(paragraphFor(xml,'格式测试。'), /w:beforeAutospacing="true"/);
  assert.doesNotMatch(paragraphFor(xml,'封面验收'), /<w:b\/>/);
  assert.match(xml, /w:orient="landscape"/);
  assert.match(xml, /<w:pgMar[^>]*w:left="0"/);
  assert.match(xml, /w:footer="113"/);
  assert.match(xml, /w:start="5"/);
  const header = file.readAsText('word/header1.xml');
  assert.match(header, /页眉验收/);
  assert.match(header, /w:color w:val="123456"/);
  assert.match(header, /w:color="654321"/);
  assert.match(file.readAsText('word/footer1.xml'), /页脚验收/);
  Object.assign(sample.table, {
    table_width: { value:0, unit:'%' }, column_widths: [], cell_width: { value:2.54, unit:'cm' },
    row_height: { value:10, unit:'%' }, row_rule:'atLeast', caption_enabled:false,
  });
  Object.assign(sample.body_text, { line_spacing_mode:'multiple', line_spacing_multiple:0.8 });
  const auto = (await render()).readAsText('word/document.xml');
  assert.match(auto, /<w:tblW w:type="dxa" w:w="2880"/);
  assert.match(auto, /<w:trHeight w:val="964" w:hRule="atLeast"/);
  assert.match(paragraphFor(auto, '格式测试。'), /w:line="192" w:lineRule="auto"/);
  assert.doesNotMatch(auto, /SEQ YDBTable/);
  const caption = paragraphFor(xml, '表 ');
  assert.match(caption, /<w:b\/>/);
  assert.match(caption, /<w:i\/>/);
  assert.match(caption, /<w:jc w:val="left"/);

  const dual = cloneDefaultBidExportTemplate();
  dual.page.two_column = true;
  dual.table.full_width = true;
  Object.assign(dual.image, { max_width_percent: 50, alignment: '右对齐', caption_font:'楷体', caption_italic:true });
  const png = require('@napi-rs/canvas').createCanvas(1000, 200).toDataURL('image/png');
  const dualFile = await buildDocxResult({
    documentScope:'bid', exportMode:'custom-template', exportFormat:dual,
    outline:[{ id:'1', title:'双栏测试', content:'![示例](' + png + ')\n\n' + content }],
  });
  const dualXml = new AdmZip(dualFile.buffer).readAsText('word/document.xml');
  assert.match(dualXml, /<w:cols w:space="480" w:num="2"/);
  assert.match(dualXml, /<w:tblW w:type="dxa" w:w="4579"/);
  assert.match(dualXml, /<wp:extent cx="1447800"/);
  const imageParagraph = dualXml.match(/<w:p>[\s\S]*?<\/w:p>/g).find(p => p.includes('<wp:extent'));
  assert.match(imageParagraph, /<w:jc w:val="right"/);
  assert.match(paragraphFor(dualXml, '图 '), /楷体/);
  assert.match(paragraphFor(dualXml, '图 '), /<w:i\/>/);
  assert.match(dualXml, /SEQ YDBFigure/);
  assert.match(dualXml, /SEQ YDBTable/);
  console.log('模板导出通过，含固定 28.6 磅、标题、列表、封面、页面、页眉页脚、表格尺寸及合并单元格');
}

main().then(() => {
  app?.exit(0);
}).catch((error) => {
  console.error(error);
  if (app) app.exit(1);
  else process.exitCode = 1;
});
