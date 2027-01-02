const AdmZip = require('adm-zip');
const { wordParagraphStyles } = require('./wordParagraphStyles.cjs');
const { hasWordSignature, signedWordError } = require('./wordNeutralText.cjs');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const textOf = (node) => Array.from(node.getElementsByTagNameNS(WORD, 't'), (item) => item.textContent).join('').trim();

function openDocument(buffer) {
  const zip = new AdmZip(buffer);
  if (!zip.getEntry('word/document.xml')) throw new Error('请选择有效的 Word 招标文件');
  const doc = new DOMParser().parseFromString(zip.readAsText('word/document.xml', 'utf8'), 'application/xml');
  const body = doc.getElementsByTagNameNS(WORD, 'body')[0];
  if (!body) throw new Error('招标文件缺少正文结构');
  const nodes = Array.from(body.childNodes).filter((node) => node.namespaceURI === WORD && node.localName !== 'sectPr');
  const styles = wordParagraphStyles(zip.readAsText('word/styles.xml'));
  return { zip, doc, body, nodes, styles };
}

function headingLevel(node, styles) {
  if (node.localName !== 'p') return null;
  const title = textOf(node);
  if (!title || title.length > 100 || /[。；;]/.test(title)) return null;
  const style = node.getElementsByTagNameNS(WORD, 'pStyle')[0]?.getAttributeNS(WORD, 'val') || '';
  if (/^toc/i.test(style) || node.getElementsByTagNameNS(WORD, 'instrText').length
    || /[.．·…]{3}|\t\s*\d+$/.test(title)) return null;
  const outline = node.getElementsByTagNameNS(WORD, 'outlineLvl')[0]?.getAttributeNS(WORD, 'val');
  const level = styles.headingLevel(style, outline);
  if (level) return level - 1;
  if (outline === '9') return null;
  if (/^第[一二三四五六七八九十百零\d]+[章节篇部分]/.test(title)) return 0;
  if (/^[一二三四五六七八九十]+[、．.]/.test(title)) return 1;
  if (/^[（(][一二三四五六七八九十\d]+[）)]/.test(title)) return 2;
  if (/^\d+[、．.]/.test(title)) return 2;
  if (/^(?:投标文件格式|商务标格式|商务文件格式|资格审查资料|授权委托书|法定代表人身份证明|投标函)(?:[（(].*[）)])?$/.test(title)) return 1;
  return null;
}

function listBusinessForms(buffer) {
  return formCandidates(openDocument(buffer));
}

// 整册复核只接受本册原表名称。段落和表号沿用模板字段定位规则，
// 不把其他表里的空白算到当前表上，也不使用选择器截短后的预览判断正文。
function reviewBusinessForms(buffer, expected) {
  const { nodes, styles } = openDocument(buffer);
  const forms = [], paragraphs = [null], tables = [null];
  let current;
  for (const node of nodes) {
    const text = textOf(node);
    if (node.localName === 'p') {
      const style = node.getElementsByTagNameNS(WORD,'pStyle')[0]?.getAttributeNS(WORD,'val') || '';
      const title = text.length <= 200 && !/^toc/i.test(style) && !node.getElementsByTagNameNS(WORD,'instrText').length && expected(text);
      if (title) {
        current = { title:text, lines:[], filled:false, missing:0 };
        forms.push(current);
      } else if (headingLevel(node,styles) !== null) current = undefined;
      paragraphs.push(current);
      if (title) continue;
    }
    if (node.localName === 'tbl') tables.push(current);
    for (let i = 0, count = node.getElementsByTagNameNS(WORD,'tbl').length; i < count; i++) tables.push(current);
    if (current && text) current.lines.push(text);
  }
  return { forms, paragraphs, tables };
}

function formCandidates({ nodes, styles }) {
  const headings = nodes.flatMap((node, start) => {
    const level = headingLevel(node, styles);
    return level === null ? [] : [{ start, level, title: textOf(node) }];
  });
  return headings.flatMap((heading, index) => {
    if (!/(?:投标|响应|商务).*(?:格式|表单)|资格审查|授权委托书|法定代表人身份证明|投标函|报价表|偏离表|承诺函|承诺书|业绩表|人员.*表|证书.*表/.test(heading.title)) return [];
    const end = headings.slice(index + 1).find((next) => next.level <= heading.level)?.start ?? nodes.length;
    const selected = nodes.slice(heading.start, end);
    return [{ id: String(heading.start), title: heading.title, start: heading.start, end,
      tableCount: selected.reduce((count, node) => count + (node.localName === 'tbl' ? 1 : 0) + node.getElementsByTagNameNS(WORD, 'tbl').length, 0),
      preview: selected.map(textOf).filter(Boolean).join('\n').slice(0, 1200) }];
  });
}

// 先按原文顺序计算列表值。抽章跳过前面的标题时，给保留区间分配独立列表起点，沿用原来的字体和编号格式。
function preserveHeadingNumbers({ zip, nodes, styles }, kept) {
  if (!zip.getEntry('word/numbering.xml')) return;
  const { createHeadingNumbering } = require('./planExpansionPreview.cjs');
  const { resolve, numbering: $, start, definition } = createHeadingNumbering({ zip });
  const lists = new Map($('w\\:num').toArray().map(node => [$(node).attr('w:numId'), $(node)]));
  let largest = 0;
  for (const id of lists.keys()) largest = Math.max(largest, Number(id) || 0);
  const counters = new Map();
  const styleNumbers = new Map();
  let changed = false;
  const serializer = new XMLSerializer();
  function setNumber(node, id, level) {
    const doc = node.ownerDocument;
    const props = node.getElementsByTagNameNS(WORD, 'pPr')[0];
    const num = doc.createElementNS(WORD, 'w:numPr');
    for (const [name, value] of [['ilvl', level], ['numId', id]]) {
      const el = doc.createElementNS(WORD, 'w:' + name);
      el.setAttributeNS(WORD, 'w:val', String(value));
      num.appendChild(el);
    }
    const old = props.getElementsByTagNameNS(WORD, 'numPr')[0];
    if (old && old.parentNode === props) props.replaceChild(num, old);
    else props.insertBefore(num, Array.from(props.childNodes).find(n => n.localName &&
      !['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl'].includes(n.localName)) || null);
  }
  for (const [index, node] of nodes.entries()) {
    if (node.localName !== 'p') continue;
    const props = node.getElementsByTagNameNS(WORD, 'pPr')[0];
    if (!props) continue;
    const direct = props.getElementsByTagNameNS(WORD, 'numPr').length;
    const style = props.getElementsByTagNameNS(WORD, 'pStyle')[0]?.getAttributeNS(WORD, 'val');
    if (!direct && !style) continue;
    let number = styleNumbers.get(style);
    if (direct || !styleNumbers.has(style)) {
      number = resolve({ headingXml: serializer.serializeToString(props), level: 1 });
      if (!direct) styleNumbers.set(style, number);
    }
    if (!number) continue;
    const { numId, ilvl } = number;
    const format = $(definition(numId, ilvl)).children('w\\:numFmt').attr('w:val');
    if (['none', 'bullet'].includes(format)) continue;
    const state = counters.get(numId) || { values: [] };
    counters.set(numId, state);
    const values = state.values;
    for (let k = ilvl + 1; k < values.length; k++) {
      const restart = $(definition(numId, k)).children('w\\:lvlRestart').attr('w:val');
      if (restart === undefined || Number(restart) > ilvl) values[k] = undefined;
    }
    values[ilvl] = values[ilvl] === undefined ? start(numId, ilvl) : values[ilvl] + 1;
    if (!kept(index)) { state.gap = true; continue; }
    if (headingLevel(node, styles) === null) continue;
    if (/^(?:第[一二三四五六七八九十百零\d]+[章节篇卷]|[一二三四五六七八九十]+[、．.]|[（(][一二三四五六七八九十\d]+[）)]|\d+(?:[.．]\d+)*(?:[、．.]|\s+))/.test(textOf(node))) {
      setNumber(node, 0, ilvl);
      state.gap = true;
      continue;
    }
    if (state.gap) {
      changed = true;
      state.id = ++largest;
      state.gap = false;
      const copy = lists.get(numId).clone().attr('w:numId', String(state.id));
      for (let level = 0; level <= ilvl; level++) {
        const value = values[level];
        if (!Number.isInteger(value)) continue;
        let override = copy.children('w\\:lvlOverride').filter((_, el) => Number($(el).attr('w:ilvl')) === level);
        if (!override.length) {
          copy.append('<w:lvlOverride w:ilvl="' + level + '"/>');
          override = copy.children('w\\:lvlOverride').last();
        }
        override.children('w\\:startOverride').remove();
        override.prepend('<w:startOverride w:val="' + value + '"/>');
      }
      $('w\\:num').last().after(copy);
    }
    if (state.id) setNumber(node, state.id, ilvl);
  }
  if (changed) zip.updateFile('word/numbering.xml', Buffer.from($.xml(), 'utf8'));
}

function extractBusinessForms(buffer, ids, preserveNumbers = true) {
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string')) throw new Error('请选择需要提取的表单章节');
  const source = openDocument(buffer);
  if (hasWordSignature(source.zip)) throw signedWordError('提取商务表单');
  const candidates = formCandidates(source);
  const selected = [...new Set(ids)].map((id) => candidates.find((entry) => entry.id === id));
  if (selected.some((entry) => !entry)) throw new Error('表单章节已变化，请重新读取招标文件');
  const { zip, doc, body, nodes } = source;
  const kept = index => selected.some(({ start, end }) => index >= start && index < end);
  if (preserveNumbers) preserveHeadingNumbers(source, kept);
  for (const [index, node] of nodes.entries()) {
    if (!kept(index)) body.removeChild(node);
  }
  zip.updateFile('word/document.xml', Buffer.from(new XMLSerializer().serializeToString(doc), 'utf8'));
  return zip.toBuffer();
}
module.exports = { listBusinessForms, extractBusinessForms, reviewBusinessForms };

const FORM_TITLE = /(?:投标|响应|商务).*(?:格式|表单)|资格审查|授权委托书|法定代表人身份证明|投标函|报价表|偏离表|承诺函|承诺书|业绩表|人员.*表|证书.*表/;

function listMarkdownBusinessForms(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const headings = [];
  let fence;
  const codeLines = new Set();
  lines.forEach((line, start) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      codeLines.add(start);
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      return;
    }
    if (fence) { codeLines.add(start); return; }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line);
    const title = (heading ? heading[2] : line.trim()).replace(/^\*\*(.*?)\*\*$/, '$1');
    if (!title || title.length > 100 || /[。；;]|[.．·…]{3}|\|/.test(title)) return;
    let level = heading ? heading[1].length - 1 : null;
    if (level === null) {
      if (/^第[一二三四五六七八九十百零\d]+[章节篇部分]/.test(title)) level = 0;
      else if (/^[一二三四五六七八九十]+[、．.]/.test(title)) level = 1;
      else if (/^[（(][一二三四五六七八九十\d]+[）)]|^\d+[、．.]/.test(title)) level = 2;
      else if (FORM_TITLE.test(title) && /(?:格式|资料|书|函|表)$/.test(title)) level = 1;
    }
    if (level !== null) headings.push({ start, level, title });
  });
  const candidates = headings.flatMap((heading, index) => {
    if (!FORM_TITLE.test(heading.title)) return [];
    const end = headings.slice(index + 1).find((next) => next.level <= heading.level)?.start ?? lines.length;
    const content = lines.slice(heading.start, end).join('\n');
    const pipeTables = (content.match(/^\s*\|?\s*:?-{3,}:?\s*\|.*$/gm) || []).length;
    return [{ id: String(heading.start), title: heading.title, start: heading.start, end,
      tableCount: pipeTables + (content.match(/<table\b/gi) || []).length, preview: content.slice(0, 1200) }];
  });
  for (let start = 0; start < lines.length; start += 1) {
    if (codeLines.has(start)) continue;
    let end;
    if (/^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[start + 1] || '') && lines[start].includes('|')) {
      end = start + 2;
      while (end < lines.length && lines[end].includes('|') && lines[end].trim() && !codeLines.has(end)) end += 1;
    } else if (/<table\b/i.test(lines[start])) {
      end = start;
      while (end < lines.length && !/<\/table>/i.test(lines[end])) end += 1;
      if (end === lines.length) continue;
      end += 1;
    }
    if (!end || candidates.some((entry) => entry.start <= start && entry.end >= end)) continue;
    candidates.push({ id: String(start), title: `独立表格（第 ${start + 1} 行）`, start, end, tableCount: 1, preview: lines.slice(start, end).join('\n').slice(0, 1200) });
    start = end - 1;
  }
  return candidates.sort((a, b) => a.start - b.start);
}

function extractMarkdownBusinessForms(markdown, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string')) throw new Error('请选择需要提取的表单章节');
  const candidates = listMarkdownBusinessForms(markdown);
  const selected = [...new Set(ids)].map((id) => candidates.find((entry) => entry.id === id));
  if (selected.some((entry) => !entry)) throw new Error('表单章节已变化，请重新读取招标文件');
  return String(markdown).split(/\r?\n/).filter((_, index) => selected.some(({ start, end }) => index >= start && index < end)).join('\n');
}
module.exports.listMarkdownBusinessForms = listMarkdownBusinessForms;
module.exports.extractMarkdownBusinessForms = extractMarkdownBusinessForms;
