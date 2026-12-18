const cheerio = require('cheerio');

// Word 保存的段落样式 ID 可能是数字或自定义名称，标题层级以大纲与样式定义为准。
function wordParagraphStyles(xml) {
  const $ = cheerio.load(xml || '<w:styles/>', { xmlMode: true });
  const styles = new Map();
  let normal = 'Normal';
  for (const node of $('w\\:style').toArray()) {
    const el = $(node);
    const id = el.attr('w:styleId');
    if (!id || (el.attr('w:type') && el.attr('w:type') !== 'paragraph')) continue;
    const name = el.children('w\\:name').attr('w:val') || id;
    const run = el.children('w\\:rPr');
    const fonts = run.children('w\\:rFonts');
    const bold = run.children('w\\:b');
    if (el.attr('w:default') === '1' || /^(Normal|正文)$/i.test(name)) normal = id;
    styles.set(id, {
      name, parent: el.children('w\\:basedOn').attr('w:val'),
      outline: el.children('w\\:pPr').children('w\\:outlineLvl').attr('w:val'),
      eastAsia: fonts.attr('w:eastAsia'), latin: fonts.attr('w:ascii') || fonts.attr('w:hAnsi'),
      size: run.children('w\\:sz').attr('w:val'),
      bold: bold.length ? !/^(?:0|false|off)$/i.test(bold.attr('w:val') || '') : undefined,
    });
  }
  function* chain(id) {
    const seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      const style = styles.get(id);
      yield { id, ...style };
      id = style?.parent;
    }
  }
  const levelOf = value => /^[0-8]$/.test(value) ? Number(value) + 1 : undefined;
  function headingLevel(id, direct) {
    if (direct !== undefined) return levelOf(direct);
    for (const style of chain(id)) {
      if (style.outline !== undefined) return levelOf(style.outline);
      const pattern = /^(?:Heading|标题)\s*([1-9])$/i;
      const known = pattern.exec(style.name || '') || pattern.exec(style.id);
      if (known) return Number(known[1]);
    }
  }
  function formatting(id) {
    const props = {};
    for (const style of chain(id)) {
      for (const key of ['eastAsia', 'latin', 'size', 'bold']) props[key] ??= style[key];
    }
    return { font: props.eastAsia || props.latin, size: props.size, bold: props.bold };
  }
  return { normal, headingLevel, formatting, ids: styles.keys() };
}

module.exports = { wordParagraphStyles };
