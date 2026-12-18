const fs = require('node:fs');
const { createHash } = require('node:crypto');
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
  const resolveProperties = (properties, offset) => {
    let styleId = properties.children('w\\:pStyle').attr('w:val');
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
    // Word 可仅在多级列表的级别上关联标题样式，段落本身没有 ilvl。
    if (numId && numId !== '0' && ilvl == null && visited.size) {
      for (let i = 0; i < 9; i++) {
        const linkedStyle = numbering(definition(numId, i)).children('w\\:pStyle').attr('w:val');
        if (linkedStyle && visited.has(linkedStyle)) { ilvl = i; break; }
      }
    }
    const level = Number(ilvl || 0) + offset;
    if (!numId || numId === '0' || !definition(numId, level)) return;
    if (process.env.YIBIAO_PROFILE_EXPANSION === '1' && visited.size > 1) console.debug('[方案扩写] 继承编号', { styleDepth: visited.size, numId, ilvl: level });
    return { numId, ilvl: level };
  };
  const resolve = (section, targetLevel = section.level) => {
    const $ = cheerio.load(section.headingXml || '<p/>', { xmlMode: true });
    return resolveProperties($('w\\:pPr').first(), targetLevel - section.level);
  };
  // Word 的自动题注可能只把标题写进 w:t，序号和“图/表”前缀在域或编号样式里。
  const counters = new Map();
  const captionKind = (paragraph, info = {}) => {
    const simple = paragraph.find('w\\:fldSimple').filter((_, node) => /\bSEQ\s/i.test(node.attribs?.['w:instr'] || '')).first();
    const field = simple.attr('w:instr') || paragraph.find('w\\:instrText').text();
    const seq = field.match(/\bSEQ\s+"?(图|表|(?:YDB)?Figure(?:C\d+)?|(?:YDB)?Table)"?(?=\s|$)/i);
    if (seq) {
      const key = seq[1].toLowerCase();
      const cached = simple.find('w\\:t').text().trim();
      const value = /^\d+$/.test(cached) ? Number(cached)
        : Number(field.match(/\\r\s+(\d+)/i)?.[1] || (counters.get(key) || 0) + 1);
      counters.set(key, value);
      info.captionNumber = String(value);
      return /^(图|(?:YDB)?Figure)/i.test(seq[1]) ? '图' : '表';
    }
    const props = paragraph.children('w\\:pPr');
    const id = props.children('w\\:pStyle').attr('w:val');
    if (!id && !props.children('w\\:numPr').length) return;
    const name = styles(styleById.get(id)).children('w\\:name').attr('w:val') || id || '';
    const list = resolveProperties(props, 0);
    if (list) {
      const pattern = numbering(definition(list.numId, list.ilvl)).children('w\\:lvlText').attr('w:val');
      const prefix = pattern?.match(/^\s*([图表])\s*%/);
      if (prefix) {
        const key = list.numId + '/' + list.ilvl;
        const value = counters.has(key) ? counters.get(key) + 1 : start(list.numId, list.ilvl);
        counters.set(key, value);
        if ((pattern.match(/%[1-9]/g) || []).length === 1) info.captionNumber = String(value);
        return prefix[1];
      }
    }
    if (/caption|题注/i.test(name)) return 'caption';
  };
  return { numbering, definition, start, resolve, captionKind };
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
    return { id: section.id, title, level: section.level, synthetic: !section.headingXml, autoNumbered: title !== section.title };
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
  const result = readOriginalBlocks(source, section);
  cached.blocks.set(sectionId, result);
  return { sections, sectionId, blocks: result };
}

// 预览与重新排版共用同一份原稿结构，导出时逐节读取，避免缓存整本图片。
function readOriginalBlocks(source, section, warn) {
  if (!source.relationMap) {
    const relationships = cheerio.load(source.zip.readAsText('word/_rels/document.xml.rels') || '<Relationships/>', { xmlMode: true });
    source.relationMap = new Map(relationships('Relationship').toArray().map(node => [relationships(node).attr('Id'), { target: relationships(node).attr('Target'), external: relationships(node).attr('TargetMode') === 'External' }]));
  }
  const relationMap = source.relationMap;
  const xml = Number.isInteger(section.previewStart) ? source.xml.slice(section.previewStart, section.previewEnd) : '';
  const $ = cheerio.load(`<root>${xml}</root>`, { xmlMode: true, withStartIndices: true });
  function unavailable(text) {
    warn?.(section.title + '：' + text);
    return { type: 'text', text: '【' + text + '】' };
  }
  function image(id, node) {
    const relation = relationMap.get(id);
    if (!relation || relation.external) return unavailable('外部图片未加载');
    const relative = String(relation.target || '').replace(/\\/g, '/');
    const target = path.posix.normalize(relative.startsWith('/') ? relative.slice(1) : path.posix.join('word', relative));
    if (!target.startsWith('word/')) return unavailable('图片路径不可用');
    const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml' }[path.posix.extname(target).toLowerCase()];
    const bytes = mime && source.zip.readFile(target);
    if (!bytes) return unavailable(`原稿图片 ${path.posix.basename(target)} 无法读取，请使用原格式导出`);
    const props = $(node).closest('wp\\:inline,wp\\:anchor').children('wp\\:docPr');
    const alt = props.attr('title') || props.attr('descr') || props.attr('name') || '原稿图片';
    // 同一张图片可在文档里使用多次。位置和内容指纹一起标识一次引用。
    const offset = section.previewStart + node.startIndex - '<root>'.length;
    const imageKey = offset + '_' + createHash('sha256').update(bytes).digest('hex');
    return { type: 'image', src: `data:${mime};base64,${bytes.toString('base64')}`, alt, imageKey };
  }
  function enabled(run, name) {
    const flag = $(run).children('w\\:rPr').children('w\\:' + name);
    return flag.length > 0 && !['false', '0', 'off'].includes(flag.attr('w:val'));
  }
  function paragraph(node) {
    const parts = [], fields = [];
    const bookmark = instruction => instruction?.match(/^\s*REF\s+"?([^\s"\\]+)/i)?.[1];
    function visit(child, formatting = {}) {
      if (child.type !== 'tag' || child.name === 'w:del' || child.name === 'w:pPr' || child.name === 'w:rPr') return;
      if (child.name === 'mc:AlternateContent') {
        const choice = $(child).children().toArray().find(option => $(option).find('a\\:blip,v\\:imagedata').length);
        visit(choice || $(child).children()[0] || {}, formatting);
        return;
      }
      if (source.captions && child.name === 'w:fldChar') {
        const kind = $(child).attr('w:fldCharType');
        if (kind === 'begin') fields.push({ instruction: '' });
        if (kind === 'separate' && fields.length) fields.at(-1).name = bookmark(fields.at(-1).instruction);
        if (kind === 'end') fields.pop();
        return;
      }
      if (child.name === 'w:instrText' && fields.length) fields.at(-1).instruction += $(child).text();
      if (child.name === 'w:t') {
        const refBookmark = source.captions && (fields.at(-1)?.name || bookmark($(child).closest('w\\:fldSimple').attr('w:instr')));
        parts.push({ type: 'text', text: $(child).text(), ...formatting, ...(refBookmark && { refBookmark }) });
        return;
      }
      if (child.name === 'w:tab' || child.name === 'w:br' || child.name === 'w:cr') { parts.push({ type: 'text', text: child.name === 'w:tab' ? '\t' : '\n' }); return; }
      if (child.name === 'a:blip' || child.name === 'v:imagedata') {
        const part = image($(child).attr('r:embed') || $(child).attr('r:id'), child);
        const extent = $(child).closest('wp\\:inline,wp\\:anchor').children('wp\\:extent');
        const width = Number(extent.attr('cx')) / 9525;
        const height = Number(extent.attr('cy')) / 9525;
        if (part.type === 'image' && width > 0 && height > 0 && Number.isFinite(width + height)) {
          part.displaySize = { width, height };
        }
        parts.push(part);
        return;
      }
      if (child.name === 'w:r') formatting = { bold: enabled(child, 'b'), italic: enabled(child, 'i') };
      for (const nested of child.children || []) visit(nested, formatting);
    }
    visit(node);
    return { type: 'paragraph', parts };
  }
  const prose = new Set(section.prose.map(entry=>entry.position));
  function blocks(nodes, depth = 0) {
    if (depth > 8) return [];
    return nodes.flatMap((node,index) => {
      if (node.name === 'w:p') {
        const block = paragraph(node);
        if (!depth && source.captions) {
          const offset = section.previewStart + node.startIndex - '<root>'.length;
          Object.assign(block, source.captions.get(offset));
          const names = $(node).find('w\\:bookmarkStart').toArray().map(mark => $(mark).attr('w:name')).filter(Boolean);
          if (names.length) block.bookmarks = names;
        }
        if (!depth && prose.has(index)) block.sourceProse = true;
        return [block];
      }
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
              const result = { column, colSpan, rowSpan: 1, blocks: blocks($(cell).children().toArray(), depth + 1) };
              cells.push(result);
              if (merge.attr('w:val') === 'restart') pending.set(column, result); else pending.delete(column);
            }
            column += colSpan;
          }
          return { cells, columnCount: column };
        });
        return [{ type: 'table', rows }];
      }
      // Content controls can contain ordinary paragraphs or tables.
      if (node.name === 'w:sdt' || node.name === 'w:sdtContent') return blocks($(node).children().toArray(), depth + 1);
      return [];
    });
  }
  return blocks($('root').children().toArray());
}
module.exports = { createHeadingNumbering, headingLabels, readPlanExpansionPreview, readOriginalBlocks };
