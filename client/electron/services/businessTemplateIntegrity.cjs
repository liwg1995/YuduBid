const AdmZip = require('adm-zip');
const { DOMParser } = require('@xmldom/xmldom');
const { attachmentMarkerKey } = require('./businessAttachments.cjs');

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'word/document.xml';
const PART = /^word\/(?:document|header\d+|footer\d+)\.xml$/;
const structures = new Set(['p', 'tbl', 'tr', 'tc', 'sectPr']);
const controls = new Set(['br', 'tab', 'cr', 'fldChar', 'instrText', 'sym', 'drawing', 'pict', 'object', 'delText',
  'noBreakHyphen', 'softHyphen', 'footnoteReference', 'endnoteReference']);

function fail(location, reason) {
  throw new Error(`商务标模板完整性检查未通过（${location}）：${reason}，已停止导出，请核对原表及回填内容。`);
}

function isWord(node, name) {
  return node?.namespaceURI === WORD && node.localName === name;
}

function children(node, name) {
  return node ? Array.from(node.childNodes).filter(child => isWord(child, name)) : [];
}

function property(node, name) {
  return children(node, name)[0]?.getAttributeNS(WORD, 'val') ?? null;
}

// 忽略 Word 分散到多个 run 中的文字边界，保留制表符、换行、域和签章图形。
// 文本框里的独立段落另行核对，避免把同一段文字计算两遍。
function paragraphContent(paragraph, offsets) {
  let text = '';
  const marks = [], refs = [];
  function visit(node) {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1 || isWord(child, 'p') || isWord(child, 'tbl')) continue;
      if (isWord(child, 't')) {
        offsets?.set(child, text.length);
        text += child.textContent;
        continue;
      }
      if (child.namespaceURI === WORD && controls.has(child.localName)) {
        const detail = ['instrText', 'delText'].includes(child.localName) ? child.textContent :
          ['type', 'fldCharType', 'char', 'font', 'id'].map(name => child.getAttributeNS(WORD, name)).join('/');
        marks.push({ offset: text.length, token: child.localName + ':' + detail });
      }
      if (child.localName === 'signatureline') marks.push({ offset: text.length, token: 'signatureline' });
      for (const attr of ['id', 'embed', 'link']) {
        const ref = child.getAttributeNS(REL, attr);
        if (ref) refs.push(attr + ':' + ref);
      }
      visit(child);
    }
  }
  visit(paragraph);
  return { text, marks, refs };
}

// 记录计划中的改动，不能从已写回的结果反推允许修改的范围。
// 普通字段的 match.index 是同一文字组内的原始偏移，跨 run 时仍精确指向原占位符。
function createBusinessEdits(doc, part, edits) {
  const positions = new Map(Array.from(doc.getElementsByTagNameNS(WORD, 'p'), (p, i) => [p, i]));
  const offsets = new Map();
  return (node, value, marker, index = 0) => {
    let p = node;
    while (p && !isWord(p, 'p')) p = p.parentNode;
    if (!positions.has(p)) fail(part, '无法定位回填段落');
    if (marker && !offsets.has(node)) paragraphContent(p, offsets);
    edits.push({ part, paragraph: positions.get(p), value, marker, start: marker ? offsets.get(node) + index : 0 });
  };
}

function readPart(zip, name) {
  const invalid = () => fail(name, 'Word 文档结构无效');
  if (!zip.getEntry(name)) invalid();
  const doc = new DOMParser({ errorHandler: { warning: invalid, error: invalid, fatalError: invalid } })
    .parseFromString(zip.readAsText(name, 'utf8'), 'application/xml');
  const root = name === MAIN ? doc.getElementsByTagNameNS(WORD, 'body')[0] : doc.documentElement;
  if (!root) invalid();
  const paragraphs = [], tables = [];
  function tree(node) {
    const result = [];
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      if (child.namespaceURI !== WORD || !structures.has(child.localName)) {
        if (child.firstChild) result.push(...tree(child));
        continue;
      }
      const item = { kind: child.localName };
      if (item.kind === 'p') {
        Object.assign(item, paragraphContent(child));
        item.style = property(children(child, 'pPr')[0], 'pStyle');
        const label = /^\{\{([^{}]+)\}\}$/.exec(item.text.trim());
        if (label) item.slot = attachmentMarkerKey(label[1]);
        paragraphs.push(item);
      } else if (item.kind === 'tbl') {
        item.number = tables.push(item);
        item.layout = children(children(child, 'tblGrid')[0], 'gridCol').map(col => col.getAttributeNS(WORD, 'w'));
      } else if (item.kind === 'sectPr') {
        item.layout = ['headerReference', 'footerReference'].flatMap(name => children(child, name).map(node =>
          [name, node.getAttributeNS(WORD, 'type'), node.getAttributeNS(REL, 'id')]));
      } else if (item.kind === 'tc' || item.kind === 'tr') {
        const props = children(child, item.kind + 'Pr')[0];
        const names = item.kind === 'tc' ? ['gridSpan', 'vMerge', 'hMerge'] : ['gridBefore', 'gridAfter'];
        item.layout = names.map(name => property(props, name));
      }
      item.children = tree(child);
      result.push(item);
    }
    return result;
  }
  return { children: tree(root), paragraphs, tables };
}

function applyEdits(source, edits, location) {
  const byParagraph = new Map();
  for (const change of edits) {
    const p = source.paragraphs[change.paragraph];
    if (!p || typeof change.value !== 'string') fail(location, '回填目标无效');
    if (!byParagraph.has(p)) byParagraph.set(p, []);
    byParagraph.get(p).push(change);
  }
  for (const [p, changes] of byParagraph) {
    let boundary = p.text.length;
    for (const { start, marker, value } of changes.sort((a, b) => b.start - a.start)) {
      if (!marker) {
        if (changes.length !== 1 || !/^[\s_＿]*$/.test(p.text)) fail(location, '空格回填覆盖了原文');
        p.text = value;
        continue;
      }
      if (!/^\{\{[^{}\r\n]+\}\}$/.test(marker) || !Number.isInteger(start) || start < 0 ||
          start + marker.length > boundary || !p.text.startsWith(marker, start)) fail(location, '字段与原占位符不一致');
      for (const mark of p.marks) {
        if (mark.offset >= start + marker.length) mark.offset += value.length - marker.length;
      }
      p.text = p.text.slice(0, start) + value + p.text.slice(start + marker.length);
      boundary = start;
    }
  }
}

// 在套用普通字段前保留原始克隆行。新增行不能继承上一条人员或业绩的数据。
function planRows(source, extraRows) {
  const plans = [];
  const used = new Set();
  for (const { table, afterRow, count } of extraRows) {
    const parent = source.tables[table - 1];
    const row = parent?.children[afterRow - 1];
    const location = `表 ${table} 第 ${afterRow} 行`;
    if (row?.kind !== 'tr' || used.has(row) || !Number.isSafeInteger(count) || count < 1 || count > 1000 ||
        row.children.some(cell => cell.kind !== 'tc' || cell.layout.some(value => value !== null) ||
          cell.children.length !== 1 || cell.children.some(p => p.kind !== 'p' || p.children.length || p.marks.length ||
            p.refs.length || p.slot || /签字|签名|签章|盖章|印章|签署/.test(p.text)))) fail(location, '扩行来源或列结构无效');
    used.add(row);
    plans.push({ parent, row, count, original: structuredClone(row) });
  }
  return plans;
}

function applyRows(source, plans, cells) {
  for (const { parent, row, count, original } of plans) {
    const index = parent.children.indexOf(row) + 1;
    const copies = Array.from({ length: count }, () => structuredClone(original));
    parent.children.splice(index, 0, ...copies);
  }
  const used = new Set();
  for (const { table, row, column, value } of cells) {
    const rows = source.tables[table - 1]?.children;
    const cell = rows?.[row - 1]?.children[column - 1];
    const p = cell?.children[0];
    const location = `表 ${table} 第 ${row} 行第 ${column} 列`;
    if (!cell || cell.kind !== 'tc' || cell.layout.some(v => v !== null) || cell.children.length !== 1 ||
        p.kind !== 'p' || p.children.length || p.marks.length || p.refs.length || p.slot ||
        used.has(cell) || typeof value !== 'string') fail(location, '清单回填目标无效');
    const serial = column === 1 && /^(序号|序)$/.test(rows[0].children[0]?.children[0]?.text?.replace(/\s/g, ''))
      && /^\d+$/.test(p.text.trim()) && value === String(row - 1);
    if (!serial && !/^(?:[\s_＿]*|\s*\{\{[^{}]+\}\}\s*)$/.test(p.text)) fail(location, '清单回填覆盖了原有文字或数字');
    used.add(cell);
    p.text = value;
  }
}

// 按附件实际分组复原预期位置。有同类多个插槽时逐处替换，没有插槽的组只允许放在正文末尾。
function applyAppendix(source, appendix) {
  const slots = new Set(source.paragraphs.map(p => p.slot).filter(Boolean));
  const groups = new Map();
  const tail = [];
  const [title, ...paragraphs] = readPart(new AdmZip(appendix), MAIN).paragraphs;
  let destination;
  for (const p of paragraphs) {
    const key = /^CredentialAttachmentGroup_(.+)$/.exec(p.style || '')?.[1];
    if (key) {
      if (slots.has(key)) {
        destination = [];
        groups.set(key, destination);
      } else destination = tail;
    }
    if (!destination) fail('正文', '附件分组无效');
    p.attachment = true;
    destination.push(p);
  }
  function insert(parent) {
    parent.children = parent.children.flatMap(item => {
      if (item.slot && groups.has(item.slot)) return groups.get(item.slot);
      if (item.children.length) insert(item);
      return [item];
    });
  }
  insert(source);
  if (tail.length) {
    const section = source.children.findIndex(child => child.kind === 'sectPr');
    const page = { kind: 'p', text: '', marks: [{ offset: 0, token: 'br:page////' }], refs: [], children: [] };
    source.children.splice(section < 0 ? source.children.length : section, 0, page, title, ...tail);
  }
}

function compare(expected, actual, location) {
  if (expected.length !== actual.length) fail(location, '原有段落或表格行列数量发生变化');
  for (let i = 0; i < expected.length; i++) {
    const a = expected[i], b = actual[i];
    if (a.kind !== b.kind) fail(location, '段落或表格顺序发生变化');
    const label = a.kind === 'tbl' ? '表 ' + a.number : a.kind === 'tr' ? '第 ' + (i + 1) + ' 行'
      : a.kind === 'tc' ? '第 ' + (i + 1) + ' 列' : '第 ' + (i + 1) + ' 段';
    const where = location + ' · ' + label;
    if (a.kind === 'p') {
      if (a.text !== b.text) fail(where, /签名|签章|签字|盖章|印章|签署/.test(a.text) ? '签字或盖章提示发生变化' : '原文或回填内容不一致');
      if (JSON.stringify(a.marks) !== JSON.stringify(b.marks) ||
          (a.attachment ? a.refs.length !== b.refs.length : JSON.stringify(a.refs) !== JSON.stringify(b.refs))) {
        fail(where, '换行、域、图形或签章引用发生变化');
      }
    } else if (JSON.stringify(a.layout) !== JSON.stringify(b.layout)) fail(where, '表格网格或合并关系发生变化');
    if (a.children.length || b.children.length) compare(a.children, b.children, where);
  }
}

// 原签章图片的引用编号可能还在，但若关系被重定向或媒体本身丢失，Word 也会显示空白。
function checkOriginalMedia(input, output) {
  function relationships(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const entries = doc.getElementsByTagNameNS('http://schemas.openxmlformats.org/package/2006/relationships', 'Relationship');
    return new Map(Array.from(entries, node => [node.getAttribute('Id'),
      JSON.stringify(['Target', 'Type', 'TargetMode'].map(name => node.getAttribute(name)))]));
  }
  for (const { entryName, header } of input.getEntries()) {
    if (entryName.startsWith('word/media/')) {
      const other = output.getEntry(entryName)?.header;
      if (!other || header.size !== other.size || header.crc !== other.crc) fail('图片', '原有图片或签章文件丢失或改变');
    } else if (/^word\/_rels\/(?:document|header\d+|footer\d+)\.xml\.rels$/.test(entryName)) {
      if (!output.getEntry(entryName)) fail('图片', '原有引用关系丢失');
      const original = input.readAsText(entryName, 'utf8');
      const changed = output.readAsText(entryName, 'utf8');
      if (original === changed) continue;
      const targets = relationships(changed);
      for (const [id, target] of relationships(original)) {
        if (targets.get(id) !== target) fail('图片', '原有引用关系发生变化');
      }
    }
  }
}

function assertBusinessTemplateIntegrity(before, after, { edits = [], appendix, extraRows = [], allowedCells = [] } = {}) {
  const input = new AdmZip(before), output = new AdmZip(after);
  const parts = zip => zip.getEntries().map(entry => entry.entryName).filter(name => PART.test(name)).sort();
  const names = parts(input);
  if (!names.includes(MAIN) || JSON.stringify(names) !== JSON.stringify(parts(output))) fail('商务标', '正文、页眉或页脚缺失');
  checkOriginalMedia(input, output);
  for (const part of names) {
    const source = readPart(input, part);
    const location = part === MAIN ? '正文' : part.replace(/^word\/(header|footer)(\d+)\.xml$/, (_, type, n) => (type === 'header' ? '页眉' : '页脚') + n);
    const plans = part === MAIN ? planRows(source, extraRows) : [];
    applyEdits(source, edits.filter(edit => edit.part === part), location);
    if (part === MAIN) {
      applyRows(source, plans, allowedCells);
      if (appendix) applyAppendix(source, appendix);
    }
    compare(source.children, readPart(output, part).children, location);
  }
}

module.exports = { createBusinessEdits, assertBusinessTemplateIntegrity };
