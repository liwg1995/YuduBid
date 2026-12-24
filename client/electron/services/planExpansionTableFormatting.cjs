// 仅提取外观属性。原稿中的合并关系、修订、域、行高和浮动位置不能移植到新数据。
const appearance = {
  tblPr: 'tblStyle tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook tblStyleRowBandSize tblStyleColBandSize',
  trPr: 'cantSplit tblHeader tblCellSpacing jc',
  tcPr: 'tcBorders shd tcMar vAlign',
  pPr: 'pStyle keepNext keepLines pBdr shd spacing ind jc snapToGrid contextualSpacing textAlignment',
  rPr: 'rStyle rFonts b bCs i iCs color spacing sz szCs u highlight shd lang',
};
const selectors = Object.fromEntries(Object.entries(appearance).map(([key, names]) =>
  [key, names.split(' ').map(name => 'w\\:' + name).join(',')]));

function createTableFormatter($) {
  const cache = new WeakMap();
  const properties = (element, key) => {
    const node = element.children('w\\:' + key)[0];
    if (!node) return '';
    if (!cache.has(node)) {
      cache.set(node, $(node).children(selectors[key]).toArray().map(child => $.xml(child)).join(''));
    }
    return cache.get(node);
  };
  const templates = $('w\\:body').children('w\\:tbl').toArray().flatMap(node => {
    const table = $(node);
    const rows = table.children('w\\:tr').toArray().filter(row => $(row).children('w\\:tc').length);
    if (!rows.length) return [];
    const grid = table.children('w\\:tblGrid').children('w\\:gridCol').toArray();
    const columns = grid.length || $(rows[0]).children('w\\:tc').length;
    return [{ offset:node.startIndex, table, rows, grid, columns }];
  });

  return (doc, table, anchor) => {
    const rows = table.children('w\\:tr').toArray();
    const columns = doc(rows[0]).children('w\\:tc').length;
    if (!columns || !templates.length) return;
    // 同节优先，其次匹配列数，再选距离插入位置最近的表。
    const rank = item => (item.offset >= anchor.previewStart && item.offset < anchor.insertion ? 2 : 0)
      + Number(item.columns === columns);
    const distance = item => Math.abs(item.offset - anchor.insertion);
    const source = templates.reduce((best, item) => rank(item) > rank(best) ||
      (rank(item) === rank(best) && distance(item) < distance(best)) ? item : best);
    if (process.env.YIBIAO_DEBUG_TABLES === '1') {
      console.debug('[expansion:table-style]', { offset:source.offset, originalColumns:source.columns, columns, rows:rows.length });
    }
    const replace = (target, key, xml) => {
      target.children('w\\:' + key).remove();
      if (xml) target.prepend('<w:' + key + '>' + xml + '</w:' + key + '>');
    };
    const widths = source.grid.map(col => Number($(col).attr('w:w')));
    // 自动宽度表有时只写入 100 twips 的占位列。把它当作固定宽度会把新增表压成一条线。
    const auto = source.table.children('w\\:tblPr').children('w\\:tblW').attr('w:type');
    const placeholder = (!auto || auto === 'auto') && widths.every(width => width === 100);
    const sameGrid = !placeholder && widths.length === columns && widths.every(width => Number.isInteger(width) && width > 0);
    if (sameGrid) {
      table.children('w\\:tblGrid').children('w\\:gridCol').each((i, col) => {
        doc(col).attr('w:w', String(widths[i]));
      });
    }
    replace(table, 'tblPr', properties(source.table, 'tblPr'));
    const body = source.rows.slice(1).filter(row => !$(row).children('w\\:trPr').children('w\\:tblHeader').length);
    const samples = body.length ? body : source.rows.slice(1);
    rows.forEach((row, index) => {
      const sample = $(index && samples.length ? samples[(index - 1) % Math.min(samples.length, 2)] : source.rows[0]);
      const cells = sample.children('w\\:tc').toArray();
      if (!index || samples.length) {
        let trPr = properties(sample, 'trPr');
        if (!index && !trPr.includes('<w:tblHeader')) trPr += '<w:tblHeader/>';
        replace(doc(row), 'trPr', trPr);
      }
      doc(row).children('w\\:tc').each((column, cell) => {
        const ref = $(cells[Math.min(column, cells.length - 1)]);
        const oldWidth = doc(cell).children('w\\:tcPr').children('w\\:tcW').toString();
        const width = sameGrid ? '<w:tcW w:type="dxa" w:w="' + widths[column] + '"/>' : oldWidth;
        replace(doc(cell), 'tcPr', width + properties(ref, 'tcPr'));
        const paragraph = ref.children('w\\:p').first();
        const run = paragraph.children('w\\:r').has('w\\:t').first();
        const pPr = properties(paragraph, 'pPr');
        const rPr = properties(run, 'rPr') || properties(paragraph.children('w\\:pPr'), 'rPr');
        doc(cell).children('w\\:p').each((_, p) => {
          replace(doc(p), 'pPr', pPr);
          doc(p).children('w\\:r').each((_, r) => replace(doc(r), 'rPr', rPr));
        });
      });
    });
  };
}
// 只在合并后的导出副本中插入行分页属性，避免重新序列化原稿的域、书签和格式。
function keepLongTableRows(xml) {
  const $ = require('cheerio').load(xml, { xmlMode:true, withStartIndices:true, withEndIndices:true });
  const edits = [];
  function addFlag(node, key, flag, before) {
    const props = node.children('w\\:' + key);
    if (props.children('w\\:' + flag).length || props.children('w\\:' + key + 'Change').length) return;
    const value = '<w:' + flag + '/>';
    const tag = props[0] || node[0];
    const end = xml.indexOf('>', tag.startIndex);
    if (!props.length) {
      const after = key === 'trPr' && node.children('w\\:tblPrEx')[0];
      edits.push({index:after ? after.endIndex + 1 : end + 1, value:'<w:' + key + '>' + value + '</w:' + key + '>'});
    } else if (xml[end-1] === '/') {
      edits.push({index:end-1, remove:2, value:'>' + value + '</w:' + key + '>'});
    } else {
      const next = props.children().toArray().find(n => !before.includes(n.name));
      const index = next?.startIndex ?? xml.lastIndexOf('</w:' + key, tag.endIndex);
      if (index > end) edits.push({index, value});
    }
  }
  $('w\\:body').children('w\\:tbl').each((_, table) => {
    const rows = $(table).children('w\\:tr');
    if (rows.length < 8) return;
    const caption = $(table).prev('w\\:p');
    if (caption.length && require('./planExpansionReferences.cjs').readCaption('表', caption.find('w\\:t').text().trim())) {
      addFlag(caption, 'pPr', 'keepNext', ['w:pStyle']);
    }
    rows.each((_, row) => {
      const cells = $(row).children('w\\:tc');
      if (!cells.length || cells.find('w\\:tbl,w\\:drawing,w\\:object,w\\:pict,w\\:vMerge,w\\:br').length ||
          cells.toArray().some(cell => $(cell).text().trim().length > 240 || $(cell).children('w\\:p').length >= 5)) return;
      addFlag($(row), 'trPr', 'cantSplit', ['w:cnfStyle','w:divId','w:gridBefore','w:gridAfter','w:wBefore','w:wAfter']);
    });
  });
  const parts = [];
  let from = 0;
  for (const {index, remove=0, value} of edits) {
    parts.push(xml.slice(from,index), value);
    from = index + remove;
  }
  return parts.join('') + xml.slice(from);
}
module.exports = { createTableFormatter, keepLongTableRows };
