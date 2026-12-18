const cheerio = require('cheerio');
const { wordParagraphStyles } = require('./wordParagraphStyles.cjs');
const AdmZip = require('adm-zip');
const path = require('node:path');
const { cloneDefaultBidExportTemplate, SIZE_TO_PT } = require('./bidTemplateFormat.cjs');

const MAX_XML_BYTES = 30 * 1024 * 1024;

function readXml(zip, name) {
  const entry = zip.getEntry(name);
  if (!entry) return '';
  if (entry.header.size > MAX_XML_BYTES) throw new Error('Word 文档 XML 超过安全大小限制');
  const data = entry.getData();
  if (data.length > MAX_XML_BYTES) throw new Error('Word 文档 XML 超过安全大小限制');
  return data.toString('utf8');
}

function nearestChineseSize(halfPoints, fallback) {
  const points = Number(halfPoints) / 2;
  if (!Number.isFinite(points) || points <= 0) return fallback;
  return Object.entries(SIZE_TO_PT).reduce((best, next) => Math.abs(next[1] - points) < Math.abs(SIZE_TO_PT[best] - points) ? next[0] : best, fallback);
}

function readStyle(styles, id, fallback) {
  const { font, size, bold } = styles.formatting(id);
  return {
    ...fallback,
    ...(font ? { font } : {}),
    ...(size ? { size: nearestChineseSize(size, fallback.size) } : {}),
    ...(bold !== undefined ? { bold } : {}),
  };
}

function extractWordTemplate(buffer, fileName = 'Word 模板') {
  const zip = new AdmZip(buffer);
  const documentXml = readXml(zip, 'word/document.xml');
  if (!documentXml) throw new Error('不是有效的 DOCX 文档');
  const stylesXml = readXml(zip, 'word/styles.xml');
  const config = cloneDefaultBidExportTemplate();
  config.template_name = `${path.parse(fileName).name}（Word 提取）`.slice(0, 80);
  const styles = wordParagraphStyles(stylesXml);
  config.body_text = readStyle(styles, styles.normal, config.body_text);
  const headingIds = new Map();
  const chapters = [];
  const fields = [];
  const seenFields = new Set();
  const $ = cheerio.load(documentXml, { xmlMode: true });
  for (const [index, node] of $('w\\:p').toArray().entries()) {
    const paragraph = $(node);
    const text = paragraph.find('w\\:t').text().trim();
    if (!text) continue;
    const properties = paragraph.children('w\\:pPr');
    const id = properties.children('w\\:pStyle').attr('w:val');
    const level = styles.headingLevel(id, properties.children('w\\:outlineLvl').attr('w:val'));
    if (level && !paragraph.find('w\\:fldChar,w\\:instrText,w\\:del').length) {
      if (id && !headingIds.has(level)) headingIds.set(level, id);
      if (chapters.length < 300) chapters.push({ level, title: text.slice(0, 160), paragraph: index + 1 });
    }
    const candidates = [...text.matchAll(/\{\{\s*([^{}]{1,60})\s*\}\}|【\s*([^【】]{1,60})\s*】|([_＿]{3,})/g)];
    const controlName = paragraph.find('w\\:alias,w\\:tag').first().attr('w:val');
    if (controlName) candidates.push([controlName, controlName, '', '']);
    for (const candidate of candidates) {
      if (fields.length >= 300) break;
      const name = (candidate[1] || candidate[2] || `空白处 ${index + 1}`).trim();
      const key = `${index}:${name}`;
      if (seenFields.has(key)) continue;
      seenFields.add(key);
      fields.push({ name, paragraph: index + 1, context: text.slice(0, 160), fill_by: /签字|签章|盖章|手印|公章|签名/.test(name + text) ? 'manual' : 'ai' });
    }
  }
  for (const id of styles.ids) {
    const level = styles.headingLevel(id);
    if (level && !headingIds.has(level)) headingIds.set(level, id);
  }
  config.headings = config.headings.map((style, index) => readStyle(styles, headingIds.get(index + 1), style));
  if (!chapters.length && !fields.length) throw new Error('Word 文档中未识别到标题或待填字段，请检查是否使用了 Word 标题样式或占位符');
  return { config, manifest: { source_name: path.basename(fileName), chapters, fields } };
}

module.exports = { extractWordTemplate };
