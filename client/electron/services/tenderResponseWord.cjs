const { Paragraph, TextRun, Table, TableRow, TableCell, PageReference, BookmarkStart, BookmarkEnd, WidthType, AlignmentType, VerticalAlign } = require('docx');

const labels = { answer: '投标应答', status: '偏离情况', chapter: '响应章节', page: '起始页' };

function responseReferences(table) {
  const map = new Map();
  for (const row of table.entries) {
    if (row.chapterId && !map.has(row.chapterId)) map.set(row.chapterId, { bookmark: 'ResponseChapter_' + (map.size + 1) });
  }
  return map;
}

function paragraph(value, bold = false, center = false, color = '000000') {
  return new Paragraph({
    alignment: center ? AlignmentType.CENTER : AlignmentType.LEFT,
    indent: { firstLine: 0 }, spacing: { before: 40, after: 40, line: 280 },
    children: typeof value === 'string'
      ? [new TextRun({ text: value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ''), font: '宋体', size: 19, bold, color })]
      : [new PageReference(value.bookmark, { hyperlink: true })],
  });
}

function cell(value, source = {}, header = false) {
  const fill = source.fill || (header ? 'E7EFF8' : '');
  const [r, g, b] = fill ? fill.match(/../g).map(part => parseInt(part, 16)) : [255, 255, 255];
  const color = 0.299 * r + 0.587 * g + 0.114 * b < 130 ? 'FFFFFF' : '000000';
  return new TableCell({
    children: (typeof value === 'string' ? value.split('\n') : [value]).map(line => paragraph(line, header, header || typeof line !== 'string', color)),
    verticalAlign: VerticalAlign.CENTER,
    columnSpan: source.span || 1,
    verticalMerge: source.merge || undefined,
    shading: fill ? { fill } : undefined,
  });
}

function responseBlocks(table, references, withBody) {
  const entries = new Map(table.entries.map(row => [row.index, row]));
  // 仅回填所有数据行都可独立填写的空列。预填内容、跨行/列合并区域原样保留。
  const columns = new Map();
  const extra = [];
  const scoring = table.kind === '评分因素页码索引表';
  const roles = scoring ? ['chapter', 'page', 'answer', 'status']
    : table.kind.endsWith('偏离表') ? ['status', 'answer', 'chapter', 'page'] : Object.keys(labels);
  for (const role of roles) {
    const index = table.roles.indexOf(role);
    if (index >= 0 && table.entries.every(row => {
      const c = table.rows[row.index].cells.find(item => item.col === index);
      return c && !c.merge && c.span === 1 && !c.text;
    })) columns.set(index, role);
    else if (!scoring || role !== 'status') extra.push(role);
  }
  const hasStatus = [...columns.values()].includes('status');
  const headers = scoring ? { ...labels, answer: '评分依据及应答' } : labels;
  const rows = table.rows.map((row, i) => {
    const entry = entries.get(i);
    const ref = entry && references.get(entry.chapterId);
    if (withBody && entry?.chapterId && !ref?.title) throw Error('找不到应答章节，请重新核对原表。');
    const values = entry && {
      answer: [entry.answer || '待核验', entry.quote && entry.quote !== entry.answer ? '正文依据：' + entry.quote : '',
        scoring && !hasStatus && entry.status === '待核验' && entry.answer ? '（待核验）' : ''].filter(Boolean).join('\n'),
      status: entry.status, chapter: entry.chapterId ? entry.chapterId + ' ' + entry.chapterTitle : '—',
      page: entry.chapterId ? (withBody ? ref : '待排版') : '—',
    };
    const header = i < table.head;
    const cells = row.cells.map(c => cell(values && columns.has(c.col) ? values[columns.get(c.col)] : c.text, c, header));
    const used = row.cells.reduce((sum, c) => sum + c.span, 0);
    for (let n = used; n < table.width; n++) cells.push(cell('', {}, header));
    for (const role of extra) {
      cells.push(cell(header ? (i ? '' : headers[role]) : values?.[role] || '',
        header && table.head > 1 ? { merge: i ? 'continue' : 'restart' } : {}, header));
    }
    return new TableRow({ children: cells, tableHeader: header });
  });
  const weights = table.roles.concat(extra).map((role, i) => {
    const relativeWidth = table.widths?.[i];
    if (relativeWidth > 0 && relativeWidth < 20000) return relativeWidth;
    return { number: 650, answer: 2400, requirement: 2400, score: 1800, page: 720, chapter: 1350, status: 900 }[role] || 1200;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  return [
    new Paragraph({ children: [...(withBody?[new BookmarkStart('YdSupplement',99999),new BookmarkEnd(99999)]:[]),new TextRun({ text: table.kind, size: 30, bold: true })],
      alignment: AlignmentType.CENTER, pageBreakBefore: withBody, keepNext: true, spacing: { after: 140 } }),
    ...(table.title !== table.kind && table.rows[0].cells[0].text !== table.title ? [paragraph(table.title, true)] : []),
    new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: weights.map(w => Math.round(8800 * w / total)) }),
    ...table.notes.map(line => paragraph(line)),
  ];
}

module.exports = { responseReferences, responseBlocks, formCell: cell, formParagraph: paragraph };
