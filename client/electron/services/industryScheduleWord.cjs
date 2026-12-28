const { Paragraph, BookmarkStart, BookmarkEnd, TextRun, Table, TableRow, WidthType, AlignmentType } = require('docx');
const { formCell, formParagraph } = require('./tenderResponseWord.cjs');

function scheduleBlocks(schedules, withBody) {
  return schedules.flatMap((form, index) => {
    const size = form.columns.length;
    const weights = form.columns.map((_, i) => {
      const width = form.widths?.[i];
      return width > 0 && width < 20000 ? width : form.serial && !i ? 560 : 1450;
    });
    const total = weights.reduce((a, b) => a + b, 0);
    function makeRow(structure, values, header = false) {
      const cells = structure?.cells || form.columns.map((_, col) => ({ col, span: 1, text: '' }));
      const blocks = cells.map(c => formCell(values ? values[c.col] : c.text, c, header));
      for (let i = cells.reduce((n, c) => n + c.span, 0); i < size; i++) blocks.push(formCell('', {}, header));
      return new TableRow({ children: blocks, tableHeader: header, cantSplit: header });
    }
    const rows = [
      ...form.header.map(row => makeRow(row, null, true)),
      ...form.rows.map((values, i) => makeRow(form.body[i], values)),
      ...form.footer.map(row => makeRow(row)),
    ];
    const title = new TextRun({ text: form.title, bold: true, size: 30, font: '黑体' });
    const head = withBody && !index ? [new BookmarkStart('YdSupplement',99999), title, new BookmarkEnd(99999)] : [title];
    return [
      new Paragraph({ children: head,
        alignment: AlignmentType.CENTER, pageBreakBefore: withBody || index > 0, spacing: { after: 180 }, keepNext: true }),
      new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, columnWidths: weights.map(w => Math.round(8800 * w / total)) }),
      ...form.notes.map(text => formParagraph(text)),
    ];
  });
}
module.exports = { scheduleBlocks };
