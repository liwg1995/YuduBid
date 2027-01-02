import { neutralText } from './neutralText.mjs';
import { decimal } from './bidQuote.mjs';

export function validateRows(tables, batches = []) {
  if (!Array.isArray(batches) || batches.length > tables.length) throw new Error('商务明细表选择无效');
  const seen = new Set();
  let characters = 0;
  return Array.from(batches, batch => {
    const table = tables.find(t => t.id === batch?.id);
    if (!table || table.reason || seen.has(table.id)) throw new Error('模板已更换或表格不支持批量回填，请重新核对。');
    seen.add(table.id);
    if (!Array.isArray(batch.rows) || !batch.rows.length || batch.rows.length > 1000) throw new Error('每张表可填写 1 至 1000 条明细');
    const rows = Array.from(batch.rows, (row, n) => {
      if (!Array.isArray(row) || row.length !== table.columns.length) throw new Error('清单列数与原表不一致');
      const values = Array.from(row, (value, i) => {
        if (typeof value !== 'string' || value.length > 5000 || /[\u0000-\u001f\ufffe\uffff]|\{\{|\}\}/.test(value)) throw new Error('明细字段须为单行文本，不能包含插槽标记');
        characters += value.length;
        if (characters > 1000000) throw new Error('明细内容过长，请分批核对');
        if (table.kind === 'quote' && ['quantity', 'unitPrice', 'amount'].includes(table.columns[i].key) && decimal(value) == null) {
          throw new Error(`表 ${table.table} 第 ${n + 1} 条的${neutralText(table.columns[i].label)}须填写有效数值`);
        }
        return value.trim();
      });
      if (!values.some(Boolean)) throw new Error('清单中存在空白行');
      return values;
    });
    return { id: table.id, rows };
  });
}

// Excel 纯文本仅接受与可填列一致的矩形区域，不猜测错位、换行或混入的表头。
export function parseTablePaste(table, text) {
  if (text.length > 1100000) throw new Error('粘贴内容过长，请核对所选区域。');
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t').map(v => v.trim()));
  const headings = table.columns.map(c => c.label);
  if (rows[0].length === headings.length + 1 && /^(序号|序)$/.test(rows[0][0])) {
    if (!rows.slice(1).every((row, i) => row[0] === String(i + 1))) throw new Error('请去掉序号列后粘贴。');
    for (const row of rows) row.shift();
  }
  if (rows.some(row => row.length !== headings.length)) throw new Error('粘贴列数与可填列不符，请按预览顺序复制，去掉序号和固定单位。');
  if (rows[0].every((v, i) => v === headings[i])) rows.shift();
  else if (rows[0].some(v => headings.includes(v))) throw new Error('表头与原表不一致，请按预览顺序复制数据行。');
  if (rows.some(row => row.every((v, i) => v === headings[i]))) throw new Error('清单含重复表头，请只复制数据行。');
  if (!rows.length || rows.length > 1000) throw new Error('请粘贴 1 至 1000 条明细。');
  if (rows.some(row => row.some(v => v.startsWith('"') || v.endsWith('"')))) throw new Error('请先将带引号或换行的单元格整理为单行文本。');
  return rows;
}

export function batchQuoteValues(tables, batches) {
  const values = {};
  const labels = { quantity: '数量', unitPrice: '单价', amount: '合价' };
  for (const batch of batches) {
    const table = tables.find(t => t.id === batch.id);
    if (table?.kind !== 'quote') continue;
    batch.rows.forEach((row, n) => {
      const prefix = [table.scope, table.basis, '表' + table.table + '分项' + (n + 1)].filter(Boolean).join(' / ');
      table.columns.forEach(({ key }, i) => {
        if (Object.hasOwn(labels, key)) values[prefix + ' / ' + labels[key]] = row[i];
      });
    });
  }
  return values;
}
