const fs = require('node:fs');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const cheerio = require('cheerio');
const MARKER = 'format-preserving-docx-v1:';
const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function inspectOriginalDocx(filePath, { indexCaptions = false } = {}) {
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
  const { headingLevel } = require('./wordParagraphStyles.cjs').wordParagraphStyles(zip.readAsText('word/styles.xml'));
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
    const level = headingLevel(styleId, direct);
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
    const paragraphs = range.map(node => node.name === 'w:tbl' ? `[原有表格]\n${text(node)}` : text(node));
    const plain = paragraphs.filter(Boolean).join('\n\n');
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
    // 旧版概述只替换普通正文，保留题注、书签、域、图片、表格和分节等结构。
    const prose = [];
    if (!start.opening) range.forEach((node, position) => {
      if (node.name !== 'w:p' || !bodyParagraph(node, start.index + 1 + position)) return;
      if ($(node).children().toArray().some(part => part.name !== 'w:pPr' &&
        (part.name !== 'w:r' || $(part).children().toArray().some(run => !['w:t','w:rPr','w:tab'].includes(run.name))))) return;
      prose.push({position, offset:node.startIndex, end:node.endIndex + 1});
    });
    const ordinary = new Set(prose.map(row=>row.position));
    // 只在确认整节概述后使用。范围到下一标题为止，不能跨入下级标题，也不能移除分节设置。
    const bodyRanges = range.flatMap(node => {
      if (!['w:p','w:tbl','w:sdt','w:customXml'].includes(node.name)) return [];
      if (!/<w:(?:sectPr|bookmarkStart|bookmarkEnd)\b/.test(raw(node)))
        return [{offset:node.startIndex, end:node.endIndex+1, xml:''}];
      const props = $(node).children('w\\:pPr').first();
      const section = props.find('w\\:sectPr').length ? raw(props[0]) : '';
      const marks = $(node).find('w\\:bookmarkStart,w\\:bookmarkEnd').toArray().map(raw).join('');
      return [{offset:node.startIndex, end:node.endIndex+1, xml:section || marks ? '<w:p>'+section+marks+'</w:p>' : ''}];
    });
    const retainedText = paragraphs.filter((value,i)=>value && !ordinary.has(i)).join('\n\n');
    return { prose, bodyRanges, retainedText, id: `docx_${hash.slice(0, 16)}_${start.index}`, title: start.title, level: start.level, styleId: start.styleId, description: plain, content: '', previewStart: range[0]?.startIndex, previewEnd: range.at(-1)?.endIndex + 1, headingXml: start.opening ? '' : raw(elements[start.index]), insertion, pPr, rPr: rPr?.length ? raw(rPr[0]) : '' };
  });
  if (!sections.length || sections.some(section => !Number.isInteger(section.insertion))) throw new Error('无法可靠定位原方案章节，请检查 Word 标题和正文结构。');
  const source = { hash, marker: MARKER + hash, zip, xml, sections };
  if (indexCaptions) {
    // 按原稿顺序计算自动编号，整节替换或删图不能改变后续原题注的旧编号。
    const { captionKind } = require('./planExpansionPreview.cjs').createHeadingNumbering(source);
    source.captions = new Map();
    for (const node of elements) {
      if (node.name !== 'w:p') continue;
      const info = {};
      const kind = captionKind($(node), info);
      if (kind) source.captions.set(node.startIndex, { ...info, captionKind: kind });
    }
  }
  return source;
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
  // 新增标题沿用原稿样式和多级编号，单独清零直接格式、样式及列表可能带来的缩进。
  const peer = localPeers[0] || peers[0];
  const $ = cheerio.load(peer?.headingXml || '<p/>', { xmlMode: true });
  const pPr = $('w\\:p').first().children('w\\:pPr');
  const styleId = peer?.styleId || peers.find(section => section.styleId)?.styleId;
  const direct = name => pPr.children('w\\:' + name).first().toString();
  const indent = '<w:ind w:left="0" w:firstLine="0" w:firstLineChars="0" w:leftChars="0" w:right="0" w:rightChars="0"/>';
  const layout = direct('spacing') + indent + '<w:jc w:val="left"/>';
  if (process.env.YIBIAO_PROFILE_EXPANSION === '1') {
    console.debug('[方案扩写] 新增标题格式', { level, styleId, originalIndent: direct('ind'), indent, numId: resolved?.numId });
  }
  const properties = styleId ? `<w:pStyle w:val="${escapeXml(styleId)}"/>` : '';
  // Join the source list so Word/WPS renumbers this heading and following peers together.
  const headingText = (numberProperties ? title : fallbackTitle).trim();
  return `<w:p><w:pPr>${properties}<w:keepNext/>${numberProperties || '<w:numPr><w:numId w:val="0"/></w:numPr>'}${layout}<w:outlineLvl w:val="${level - 1}"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${escapeXml(headingText)}</w:t></w:r></w:p>`;
}

function expansionInsertion(item, anchor, xml) {
  // 新增章节借用前一原稿章节的插入点，不能替换该原稿章节。
  if (isNewExpansionChapter(item)) return [{offset:anchor.insertion, xml}];
  if ((item.summaryOnly || item.sourceReplaced) && item.content?.trim()) return [...anchor.bodyRanges, {offset:anchor.insertion,xml}];
  const removal = item.summarySourceWords && item.content?.trim()
    ? anchor.prose.map(({offset,end}) => ({offset,end,xml:''})) : [];
  return [...removal, {offset:anchor.insertion, xml}];
}

function insertExpansionXml(original, inserts, insertedRanges) {
  // Several new headings and their prose can share the preceding original section's anchor.
  const parts = [];
  let cursor = 0, delta = 0;
  for (const { offset, end = offset, xml } of inserts.slice().sort((a,b)=>a.offset-b.offset || Number(!!a.end)-Number(!!b.end))) {
    if (offset < cursor) throw Error('原稿段落范围重叠，请重新检查目录。');
    if (xml) insertedRanges?.push({start:offset+delta,end:offset+delta+xml.length});
    delta += (xml?.length || 0) - (end-offset);
    parts.push(original.slice(cursor,offset),xml);
    cursor = end;
  }
  parts.push(original.slice(cursor));
  return parts.join('');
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
    return expansionInsertion(item, anchor, heading + body);
  });
  if (!inserts.length) return fs.readFileSync(filePath);
  const xml = require('./planExpansionTableFormatting.cjs').keepLongTableRows(insertExpansionXml(source.xml, inserts));
  source.zip.updateFile('word/document.xml', Buffer.from(xml, 'utf-8'));
  return source.zip.toBuffer();
}
module.exports = { MARKER, inspectOriginalDocx, prepareExpansion, validateAdditions, buildPreservedDocx,
  isNewExpansionChapter, planExpansionLayout, saveExpansionChapter, expansionHeadingXml, insertExpansionXml, expansionInsertion };
