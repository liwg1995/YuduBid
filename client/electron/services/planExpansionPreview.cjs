const fs = require('node:fs');
const path = require('node:path');
const cheerio = require('cheerio');
const { inspectOriginalDocx } = require('./planExpansion.cjs');
let cached;

// Numbering properties inherit independently: a child style may only override ilvl.
function createHeadingNumbering(source) {
  const styles = cheerio.load(source.zip.readAsText('word/styles.xml') || '<styles/>', { xmlMode: true });
  const numbering = cheerio.load(source.zip.readAsText('word/numbering.xml') || '<numbering/>', { xmlMode: true });
  const styleById = new Map(styles('w\\:style').toArray().map(node => [styles(node).attr('w:styleId'), node]));
  const nums = new Map(numbering('w\\:num').toArray().map(node => [numbering(node).attr('w:numId'), node]));
  const abstracts = new Map(numbering('w\\:abstractNum').toArray().map(node => [numbering(node).attr('w:abstractNumId'), node]));
  const override = (numId, level) => numbering(nums.get(numId)).children('w\\:lvlOverride').toArray().find(node => Number(numbering(node).attr('w:ilvl')) === level);
  const definition = (numId, level) => {
    const custom = override(numId, level);
    const own = custom && numbering(custom).children('w\\:lvl')[0];
    const abstractId = numbering(nums.get(numId)).children('w\\:abstractNumId').attr('w:val');
    return own || numbering(abstracts.get(abstractId)).children('w\\:lvl').toArray().find(node => Number(numbering(node).attr('w:ilvl')) === level);
  };
  const start = (numId, level) => Number(numbering(override(numId, level)).children('w\\:startOverride').attr('w:val') || numbering(definition(numId, level)).children('w\\:start').attr('w:val') || 1);
  const resolve = (section, targetLevel = section.level) => {
    const $ = cheerio.load(section.headingXml || '<p/>', { xmlMode: true });
    let properties = $('w\\:pPr').first(), styleId = properties.children('w\\:pStyle').attr('w:val');
    let numId, ilvl;
    const visited = new Set();
    while (properties.length || styleId) {
      const number = properties.children('w\\:numPr');
      numId ??= number.children('w\\:numId').attr('w:val');
      ilvl ??= number.children('w\\:ilvl').attr('w:val');
      if (!styleId || visited.has(styleId)) break;
      visited.add(styleId);
      const style = styleById.get(styleId);
      if (!style) break;
      properties = styles(style).children('w\\:pPr');
      styleId = styles(style).children('w\\:basedOn').attr('w:val');
    }
    const level = Number(ilvl || 0) + targetLevel - section.level;
    if (!numId || numId === '0' || !definition(numId, level)) return;
    if (process.env.YIBIAO_PROFILE_EXPANSION === '1' && visited.size > 1) console.debug('[方案扩写] 继承标题编号', { level: targetLevel, styleDepth: visited.size, numId, ilvl: level });
    return { numId, ilvl: level };
  };
  return { numbering, definition, start, resolve };
}

// Word stores automatic heading numbers separately from visible paragraph text.
function headingLabels(source) {
  const { numbering, definition: levelDefinition, start, resolve } = createHeadingNumbering(source);
  const counters = new Map();
  const chinese = value => {
    if (value < 10) return '零一二三四五六七八九'[value];
    if (value < 100) return `${value < 20 ? '' : chinese(Math.floor(value / 10))}十${value % 10 ? chinese(value % 10) : ''}`;
    return String(value);
  };
  const format = (value, type) => type?.startsWith('chineseCounting') ? chinese(value) : type === 'upperLetter' || type === 'lowerLetter' ? String.fromCharCode((type === 'upperLetter' ? 65 : 97) + (value - 1) % 26) : type === 'decimalZero' ? String(value).padStart(2, '0') : String(value);
  return source.sections.map(section => {
    const resolved = resolve(section);
    const numId = resolved?.numId, ilvl = resolved?.ilvl ?? 0;
    const definition = level => levelDefinition(numId, level);
    const current = definition(ilvl);
    const pattern = current && numbering(current).children('w\\:lvlText').attr('w:val');
    let title = section.title;
    if (numId && numId !== '0' && pattern && !pattern.includes('•')) {
      const values = counters.get(numId) || [];
      values[ilvl] = values[ilvl] === undefined ? start(numId, ilvl) : values[ilvl] + 1;
      values.length = ilvl + 1;
      counters.set(numId, values);
      const label = pattern.replace(/%([1-9])/g, (_, digit) => {
        const level = Number(digit) - 1, entry = definition(level);
        return format(values[level] || start(numId, level), entry && numbering(entry).children('w\\:numFmt').attr('w:val'));
      });
      title = `${label} ${title}`;
    }
    return { id: section.id, title, level: section.level, synthetic: !section.headingXml };
  });
}

function readPlanExpansionPreview(state, sectionId) {
  const file = state.originalPlanFile?.sourcePath;
  if (!file) throw new Error('请先导入 DOCX 原方案。');
  const stat = fs.statSync(file);
  if (!cached || cached.file !== file || cached.mtime !== stat.mtimeMs || cached.size !== stat.size) {
    cached = { file, mtime: stat.mtimeMs, size: stat.size, source: inspectOriginalDocx(file), blocks: new Map() };
  }
  const source = cached.source;
  if (state.outlineData?.project_overview !== source.marker) throw new Error('原稿已变化，请重新导入后查看。');
  cached.sections ??= headingLabels(source);
  const sections = cached.sections;
  if (!sectionId) return { sections };
  cached.sectionsById ??= new Map(source.sections.map((item) => [item.id, item]));
  const section = cached.sectionsById.get(sectionId);
  if (!section) throw new Error('原稿中未找到此章节。');
  if (cached.blocks.has(sectionId)) return { sections, sectionId, blocks: cached.blocks.get(sectionId) };
  if (!cached.relationMap) {
    const relationships = cheerio.load(source.zip.readAsText('word/_rels/document.xml.rels') || '<Relationships/>', { xmlMode: true });
    cached.relationMap = new Map(relationships('Relationship').toArray().map(node => [relationships(node).attr('Id'), { target: relationships(node).attr('Target'), external: relationships(node).attr('TargetMode') === 'External' }]));
  }
  const relationMap = cached.relationMap;
  const xml = Number.isInteger(section.previewStart) ? source.xml.slice(section.previewStart, section.previewEnd) : '';
  const $ = cheerio.load(`<root>${xml}</root>`, { xmlMode: true });
  function image(id) {
    const relation = relationMap.get(id);
    if (!relation || relation.external) return { type: 'text', text: '【外部图片未加载】' };
    const relative = String(relation.target || '').replace(/\\/g, '/');
    const target = path.posix.normalize(relative.startsWith('/') ? relative.slice(1) : path.posix.join('word', relative));
    if (!target.startsWith('word/')) return { type: 'text', text: '【图片路径不可用】' };
    const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml' }[path.posix.extname(target).toLowerCase()];
    const bytes = mime && source.zip.readFile(target);
    return bytes ? { type: 'image', src: `data:${mime};base64,${bytes.toString('base64')}`, alt: '原稿图片' } : { type: 'text', text: `【原稿图片 ${path.posix.basename(target)} 暂不支持预览，原格式导出仍保留】` };
  }
  function paragraph(node) {
    const parts = [];
    function visit(child, formatting = {}) {
      if (child.type !== 'tag' || child.name === 'w:del' || child.name === 'w:pPr' || child.name === 'w:rPr') return;
      if (child.name === 'w:t') { parts.push({ type: 'text', text: $(child).text(), ...formatting }); return; }
      if (child.name === 'w:tab' || child.name === 'w:br' || child.name === 'w:cr') { parts.push({ type: 'text', text: child.name === 'w:tab' ? '\t' : '\n' }); return; }
      if (child.name === 'a:blip' || child.name === 'v:imagedata') { parts.push(image($(child).attr('r:embed') || $(child).attr('r:id'))); return; }
      if (child.name === 'w:r') formatting = { bold: $(child).children('w\\:rPr').find('w\\:b').length > 0, italic: $(child).children('w\\:rPr').find('w\\:i').length > 0 };
      for (const nested of child.children || []) visit(nested, formatting);
    }
    visit(node);
    return { type: 'paragraph', parts };
  }
  function blocks(nodes, depth = 0) {
    if (depth > 8) return [];
    return nodes.flatMap(node => {
      if (node.name === 'w:p') return [paragraph(node)];
      if (node.name === 'w:tbl') {
        const pending = new Map();
        const rows = $(node).children('w\\:tr').toArray().map(row => {
          let column = 0;
          const cells = [];
          for (const cell of $(row).children('w\\:tc').toArray()) {
            const properties = $(cell).children('w\\:tcPr');
            const colSpan = Math.max(1, Number(properties.find('w\\:gridSpan').attr('w:val')) || 1);
            const merge = properties.find('w\\:vMerge');
            if (merge.length && merge.attr('w:val') !== 'restart' && pending.has(column)) {
              pending.get(column).rowSpan += 1;
            } else {
              const result = { colSpan, rowSpan: 1, blocks: blocks($(cell).children().toArray(), depth + 1) };
              cells.push(result);
              if (merge.attr('w:val') === 'restart') pending.set(column, result); else pending.delete(column);
            }
            column += colSpan;
          }
          return { cells };
        });
        return [{ type: 'table', rows }];
      }
      // Content controls can contain ordinary paragraphs or tables.
      if (node.name === 'w:sdt' || node.name === 'w:sdtContent') return blocks($(node).children().toArray(), depth + 1);
      return [];
    });
  }
  const result = blocks($('root').children().toArray());
  cached.blocks.set(sectionId, result);
  return { sections, sectionId, blocks: result };
}
module.exports = { createHeadingNumbering, headingLabels, readPlanExpansionPreview };
