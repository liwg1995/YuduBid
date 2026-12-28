function normalizeColumnSpan(value) {
  const span = Number.parseInt(String(value || ''), 10);
  return Number.isFinite(span) && span > 1 ? Math.min(span, 1000) : 1;
}

class HtmlTableLayoutError extends Error {}

function htmlTableRows($, tableNode) {
  const rows = [];
  // HTML 解析器会补齐 tbody。跨行只在同一行组内生效，rowspan="0" 延伸到组末。
  for (const section of $(tableNode).children('thead,tbody,tfoot').toArray()) {
    const rowNodes = $(section).children('tr').toArray();
    const occupiedUntil = [];
    for (const [index, rowNode] of rowNodes.entries()) {
      let column = 0;
      const cells = [];
      for (const node of $(rowNode).children('th,td').toArray()) {
        // docx 会自动插入纵向合并的续格。这里只记录原始单元格和对应的逻辑列。
        while (occupiedUntil[column] > index) column++;
        const columnSpan = normalizeColumnSpan($(node).attr('colspan'));
        const span = Number.parseInt($(node).attr('rowspan'), 10);
        const remaining = rowNodes.length - index;
        const rowSpan = span === 0 ? remaining : span > 1 ? Math.min(remaining, span) : 1;
        for (let col = column; col < column + columnSpan; col++) {
          if (occupiedUntil[col] > index) {
            throw new HtmlTableLayoutError(`表格第 ${rows.length + 1} 行第 ${col + 1} 列的合并区域重叠，请核对跨行和跨列设置。`);
          }
          if (rowSpan > 1) occupiedUntil[col] = index + rowSpan;
        }
        cells.push({ node, columnIndex: column, columnSpan, rowSpan });
        column += columnSpan;
      }
      while (occupiedUntil[column] > index) column++;
      if (column < occupiedUntil.length && occupiedUntil.some((end, col) => col > column && end > index)) {
        throw new HtmlTableLayoutError(`表格第 ${rows.length + 1} 行第 ${column + 1} 列缺少单元格，请核对跨行区域前的列数。`);
      }
      if (column) rows.push({ cells, columnCount: column });
    }
  }
  return rows;
}

module.exports = { HtmlTableLayoutError, htmlTableRows };
