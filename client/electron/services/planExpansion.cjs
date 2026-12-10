const fs = require('node:fs');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const MARKER = 'format-preserving-docx-v1:';
const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inspectOriginalDocx(filePath) {
  if (!/\.docx$/i.test(filePath || '') || !fs.existsSync(filePath)) throw new Error('方案扩写须导入 DOCX 原稿，才能保留 Word 格式。PDF、Markdown 和旧版 DOC 请先转换为 DOCX。');
  const buffer = fs.readFileSync(filePath);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const zip = new AdmZip(buffer);
  if (zip.getEntries().some(entry => entry.entryName.startsWith('_xmlsignatures/'))) throw new Error('原稿含数字签名，扩写会使签名失效，请先提供未签名的 DOCX 副本。');
  const xml = zip.readAsText('word/document.xml');
  if (!xml) throw new Error('原方案 DOCX 缺少正文结构');
  const $ = cheerio.load(xml, { xmlMode: true, withStartIndices: true, withEndIndices: true });
  const body = $('w\\:body').first();
  if (!body.length) throw new Error('原方案 DOCX 正文结构无法定位');
  const styles = cheerio.load(zip.readAsText('word/styles.xml') || '<w:styles/>', { xmlMode: true });
  const styleLevel = (id, seen = new Set()) => {
    if (!id || seen.has(id)) return undefined;
    seen.add(id);
    const style = styles('w\\:style').toArray().find(node => styles(node).attr('w:styleId') === id);
    if (!style) return /^(?:Heading|标题)[1-9]$/i.test(id) ? Number(id.match(/\d$/)[0]) : undefined;
    const level = styles(style).find('w\\:outlineLvl').attr('w:val');
    const name = styles(style).find('w\\:name').attr('w:val') || id;
    const known = /^(?:Heading|标题)\s*([1-9])$/i.exec(name) || /^(?:Heading|标题)([1-9])$/i.exec(id);
    return level !== undefined && Number(level) < 9 ? Number(level) + 1 : known ? Number(known[1]) : styleLevel(styles(style).find('w\\:basedOn').attr('w:val'), seen);
  };
  const text = node => $(node).find('w\\:t').toArray().map(child => $(child).text()).join('');
  const elements = body.children().toArray();
  if (elements.some(node => node.name === 'w:altChunk')) throw new Error('原稿包含嵌入式正文，暂不能可靠定位扩写位置，请先在 Word 中转换为普通正文。');
  const boundaries = elements.flatMap((node, index) => {
    if (node.name !== 'w:p') return [];
    // Do not mistake TOC fields or deleted text for insertion anchors.
    if ($(node).find('w\\:fldChar,w\\:instrText,w\\:del').length) return [];
    const properties = $(node).children('w\\:pPr');
    const direct = properties.find('w\\:outlineLvl').attr('w:val');
    const styleId = properties.find('w\\:pStyle').attr('w:val');
    const level = direct !== undefined && Number(direct) < 9 ? Number(direct) + 1 : styleLevel(styleId);
    return level && text(node).trim() ? [{ index, title: text(node).trim(), level, styleId }] : [];
  });
  const starts = boundaries.length ? [...(boundaries[0].index > 0 ? [{ index: 0, title: '原方案开头', level: 1, opening: true }] : []), ...boundaries] : [{ index: 0, title: '正文', level: 1, opening: true }];
  const headingIndices = new Set(boundaries.map(item => item.index));
  const raw = node => node ? xml.slice(node.startIndex, node.endIndex + 1) : '';
  const bodyParagraph = (node, index) => node.name === 'w:p' && !headingIndices.has(index)
    && text(node).trim() && !$(node).find('w\\:drawing,w\\:pict,w\\:fldChar,w\\:instrText,w\\:sectPr').length
    && !/^(?:图|表)\s*\d/.test(text(node).trim())
    && !/caption|题注/i.test($(node).children('w\\:pPr').children('w\\:pStyle').attr('w:val') || '')
    && !$(node).children('w\\:pPr').find('w\\:numId').toArray().some(entry => $(entry).attr('w:val') !== '0');
  const defaultBody = elements.find(bodyParagraph);
  const sections = starts.map((start, index) => {
    const end = starts[index + 1]?.index ?? elements.length;
    const range = elements.slice(start.index + (start.opening ? 0 : 1), end);
    const plain = range.map(node => node.name === 'w:tbl' ? `[原有表格]\n${text(node)}` : text(node)).filter(Boolean).join('\n\n');
    const paragraph = range.find(node => bodyParagraph(node, elements.indexOf(node))) || defaultBody;
    const properties = paragraph ? $(paragraph).children('w\\:pPr').first() : null;
    const run = paragraph ? $(paragraph).find('w\\:r').toArray().find(node => $(node).find('w\\:t').length) : null;
    const rPr = run ? $(run).children('w\\:rPr').first() : null;
    const raw = node => node ? xml.slice(node.startIndex, node.endIndex + 1) : '';
    let pPr = properties?.length ? raw(properties[0]) : '';
    // New prose must not join an existing numbered list, create a section or force a page break.
    pPr = pPr.replace(/<w:(?:numPr|sectPr)\b[^>]*>[\s\S]*?<\/w:(?:numPr|sectPr)>/g, '').replace(/<w:(?:pageBreakBefore|keepNext|outlineLvl)\b[^>]*\/>/g, '');
    pPr = pPr ? pPr.replace('</w:pPr>', '<w:numPr><w:numId w:val="0"/></w:numPr></w:pPr>') : '<w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr>';
    const last = range.at(-1);
    const following = starts[index + 1] ? elements[starts[index + 1].index] : elements.find(node => node.name === 'w:sectPr');
    // Keep section properties at the end of their original section.
    const sectionBreak = range.find(node => node.name === 'w:p' && $(node).children('w\\:pPr').find('w\\:sectPr').length);
    const insertion = sectionBreak?.startIndex ?? following?.startIndex ?? (last ? last.endIndex + 1 : elements[start.index]?.endIndex + 1);
    return { id: `docx_${hash.slice(0, 16)}_${start.index}`, title: start.title, level: start.level, styleId: start.styleId, description: plain, content: '', previewStart: range[0]?.startIndex, previewEnd: range.at(-1)?.endIndex + 1, headingXml: start.opening ? '' : raw(elements[start.index]), insertion, pPr, rPr: rPr?.length ? raw(rPr[0]) : '' };
  });
  if (!sections.length || sections.some(section => !Number.isInteger(section.insertion))) throw new Error('无法可靠定位原方案章节，请检查 Word 标题和正文结构。');
  return { hash, marker: MARKER + hash, zip, xml, sections };
}
function prepareExpansion(workspaceStore, options = {}) {
  const state = workspaceStore.loadTechnicalPlan();
  const source = inspectOriginalDocx(state.originalPlanFile?.sourcePath);
  if (state.outlineData?.outline?.length && state.outlineData.project_overview !== source.marker) throw new Error('此项目已有其他流程的正文，未覆盖原有内容。请新建“方案扩写”项目并导入 DOCX 原稿。');
  if (state.outlineData?.project_overview === source.marker) {
    if (options.requirement === undefined) return state;
    if (['running', 'pausing', 'stopping'].includes(state.contentGenerationTask?.status)) throw new Error('扩写任务执行中，请暂停后再修改扩写方向。');
    return workspaceStore.updateTechnicalPlan({ contentGenerationRuntime: { ...state.contentGenerationRuntime, requirement: String(options.requirement).trim().slice(0, 4000) } });
  }
  return workspaceStore.updateTechnicalPlan({ outlineData: { project_name: state.projectName || state.originalPlanFile.fileName, project_overview: source.marker, outline: source.sections.map(({ id, title, level, description }) => ({ id, title, level, description, content: '', children: [] })) }, step: 'outline-generation' });
}
function validateAdditions(value, maximum = 20) {
  if (!Array.isArray(value?.paragraphs) || !value.paragraphs.length || value.paragraphs.length > maximum || value.paragraphs.some(text => typeof text !== 'string' || !text.trim() || text.length > 8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) || /[\r\n]|^\s*(?:#{1,6}\s|\|)|```|!\[/.test(text))) throw new Error('扩写结果须为纯文字新增段落，不允许标题、表格、图片或修改操作。');
  return [...new Set(value.paragraphs.map(text => text.trim()))];
}
const isNewExpansionChapter = (item) => /^expansion-new-[a-f0-9-]{36}$/.test(item?.id || '');

function planExpansionLayout(source, outlineData) {
  if (outlineData?.project_overview !== source.marker) throw new Error('原稿与扩写结果不匹配，请重新导入 DOCX 原稿。');
  const ids = new Set();
  let originalIndex = 0;
  const layout = (outlineData.outline || []).map(item => {
    if (!item?.id || ids.has(item.id) || item.children?.length) throw new Error('方案扩写目录结构无效。');
    ids.add(item.id);
    if (isNewExpansionChapter(item)) {
      if (!Number.isInteger(item.expansionLevel) || item.expansionLevel < 1 || item.expansionLevel > 9
          || !item.title?.trim() || !item.description?.trim()) throw new Error('新增章节缺少标题、层级或正文生成提示词。');
      const anchor = source.sections[originalIndex - 1];
      if (!anchor) throw new Error('无法定位新增章节在原稿中的位置。');
      return { item, level: item.expansionLevel, anchor, added: true };
    }
    const section = source.sections[originalIndex++];
    if (item.id !== section?.id || item.title !== section.title) throw new Error('原稿章节结构已变化。');
    return { item, level: section.level, anchor: section, added: false };
  });
  if (originalIndex !== source.sections.length) throw new Error('原稿章节结构已变化。');
  const { headingLabels } = require('./planExpansionPreview.cjs');
  const { expansionChapterLabels } = require('../../src/shared/utils/expansionChapterLabels.mjs');
  const labels = expansionChapterLabels(outlineData.outline, headingLabels(source));
  return layout.map((entry, index) => ({ ...entry, numberedTitle: labels[index].title }));
}

function saveExpansionChapter(state, form) {
  const source = inspectOriginalDocx(state.originalPlanFile?.sourcePath);
  const current = state.outlineData;
  const layout = planExpansionLayout(source, current);
  const title = String(form.title || '').trim();
  const description = String(form.prompt || '').trim();
  if (!title || title.length > 120 || /[\r\n]/.test(title) || !description || description.length > 4000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(title + description)) {
    throw new Error('请填写章节标题（120 字以内）和正文生成提示词（4000 字以内）。');
  }

  const outline = [...current.outline];
  if (form.id) {
    const index = layout.findIndex(entry => entry.added && entry.item.id === form.id);
    if (index < 0) throw new Error('只能编辑新增章节。');
    outline[index] = { ...outline[index], title, description };
    return { id: form.id, outlineData: { ...current, outline } };
  }

  let index = outline.length;
  let expansionLevel = 1;
  if (form.position === 'sibling' || form.position === 'child') {
    const target = layout.findIndex(entry => entry.item.id === form.anchorId);
    const selected = layout[target];
    if (!selected || (!selected.added && !selected.anchor.headingXml)) throw new Error('请先选中一个原稿标题或新增章节。');
    index = target + 1;
    while (index < layout.length && layout[index].level > selected.level) index++;
    expansionLevel = selected.level + (form.position === 'child' ? 1 : 0);
  } else if (form.position !== 'root') {
    throw new Error('请选择新增章节的位置。');
  }
  if (expansionLevel > 9) throw new Error('Word 目录最多支持 9 级标题。');
  const id = 'expansion-new-' + crypto.randomUUID();
  outline.splice(index, 0, { id, title, description, expansionLevel });
  return { id, outlineData: { ...current, outline } };
}

function expansionHeadingXml(source, level, title, anchor, fallbackTitle = title) {
  const { createHeadingNumbering } = require('./planExpansionPreview.cjs');
  const { resolve } = createHeadingNumbering(source);
  const position = anchor ? source.sections.indexOf(anchor) : source.sections.length - 1;
  const nearby = [...source.sections.slice(0, position + 1).reverse(), ...source.sections.slice(position + 1)];
  const peers = nearby.filter(section => section.level === level);
  const preceding = source.sections.slice(0, position + 1);
  const parentIndex = preceding.findLastIndex(section => section.level < level);
  const localPeers = preceding.slice(parentIndex + 1).reverse().filter(section => section.level === level);
  const candidates = [...localPeers, ...preceding.slice().reverse().filter(section => section.level < level), ...peers];
  let resolved;
  for (const section of candidates) { resolved = resolve(section, level); if (resolved) break; }
  const numberProperties = resolved ? `<w:numPr><w:ilvl w:val="${resolved.ilvl}"/><w:numId w:val="${escapeXml(resolved.numId)}"/></w:numPr>` : '';
  const styleId = peers.find(section => section.styleId)?.styleId;
  const properties = styleId ? `<w:pStyle w:val="${escapeXml(styleId)}"/>` : '';
  // Join the source list so Word/WPS renumbers this heading and following peers together.
  const headingText = numberProperties ? title : fallbackTitle;
  return `<w:p><w:pPr>${properties}<w:keepNext/>${numberProperties || '<w:numPr><w:numId w:val="0"/></w:numPr>'}<w:outlineLvl w:val="${level - 1}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(headingText)}</w:t></w:r></w:p>`;
}

function insertExpansionXml(original, inserts) {
  // Several new headings and their prose can share the preceding original section's anchor.
  let xml = original;
  for (const { offset, xml: fragment } of inserts.slice().reverse()) {
    xml = xml.slice(0, offset) + fragment + xml.slice(offset);
  }
  return xml;
}

function buildPreservedDocx(filePath, outlineData) {
  const source = inspectOriginalDocx(filePath);
  const layout = planExpansionLayout(source, outlineData);
  const inserts = layout.flatMap(({ item, anchor, level, added, numberedTitle }) => {
    const content = String(item.content || '').trim();
    if (!content && !added) return [];
    const paragraphs = content ? validateAdditions({ paragraphs: content.split(/\n\s*\n/).filter(Boolean) }, 10000) : [];
    const heading = added ? expansionHeadingXml(source, level, item.title, anchor, numberedTitle) : '';
    const body = paragraphs.map(text => `<w:p>${anchor.pPr}<w:r>${anchor.rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`).join('');
    return [{ offset: anchor.insertion, xml: heading + body }];
  });
  if (!inserts.length) return fs.readFileSync(filePath);
  const xml = insertExpansionXml(source.xml, inserts);
  source.zip.updateFile('word/document.xml', Buffer.from(xml, 'utf-8'));
  return source.zip.toBuffer();
}
module.exports = { MARKER, inspectOriginalDocx, prepareExpansion, validateAdditions, buildPreservedDocx,
  isNewExpansionChapter, planExpansionLayout, saveExpansionChapter, expansionHeadingXml, insertExpansionXml };
