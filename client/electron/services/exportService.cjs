const { tableGeometry, contentArea } = require('../../src/shared/utils/templateTable.mjs');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { fileURLToPath } = require('node:url');
const { app, dialog, nativeImage, shell } = require('electron');
const AdmZip = require('adm-zip');
const { visioAsset, VISIO_WIDTH_MM, visioForWord } = require('./visioFigure.cjs');
const { registerVisio, embedVisio } = require('./visioWord.cjs');
const { assertProjectFigure, readReportSvg, isReportVector } = require('./feasibilityReportFigures.cjs');
const { neutralWordText, neutralizeWordBuffer, neutralizeWordPackage } = require('./wordNeutralText.cjs');
const { ReferenceRun, collectReferenceRuns, createExpansionReferences, readCaption } = require('./planExpansionReferences.cjs');
const { qualityBlocks } = require('./bidQualityWord.cjs');
const { scheduleBlocks } = require('./industryScheduleWord.cjs');
const { responseReferences, responseBlocks } = require('./tenderResponseWord.cjs');
const { combineBidWord, openBusinessWord } = require('./combinedBidWord.cjs');
const { keepBidSignatures, hasBidSignatureLabel } = require('./bidWordPagination.cjs');
const { formatHeadingNumber } = require('./wordHeadingNumber.cjs');
const cheerio = require('cheerio');
const { HtmlTableLayoutError, htmlTableRows } = require('./htmlTableLayout.cjs');
const mammoth = require('mammoth');
const { getSafeImageDimensions } = require('../utils/safeImageDimensions.cjs');
const { createCanvas, GlobalFonts, loadImage: loadCanvasImage } = require('@napi-rs/canvas');
const { getGeneratedImagesDir, getImportedImagesDir, getKnowledgeImageLibraryDir } = require('../utils/paths.cjs');
const { parseWordMarkdown } = require('./wordMarkdown.cjs');
const { normalizeMermaidForExport } = require('../../src/shared/utils/mermaidSource.mjs');
const { createLocalImageRenderService } = require('./localImageRenderService.cjs');
const { findFeasibilityImportedImage } = require('../utils/importedImages.cjs');
const { assertRemoteHttpUrl, fetchRemoteWithTimeout, readResponseBuffer } = require('../utils/secureHttp.cjs');
const localImageRenderService = createLocalImageRenderService();
const {
  AlignmentType,
  BorderStyle,
  BookmarkStart, BookmarkEnd,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  ImageRun,
  LevelFormat,
  LevelSuffix,
  LineRuleType,
  PageBreak,
  Packer,
  Paragraph,
  PageNumber,
  PageReference,
  PageOrientation,
  NumberFormat,
  ShadingType,
  SimpleField,
  SectionType,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
} = require('docx');
const { SIZE_TO_PT, normalizeBidExportTemplate } = require('./bidTemplateFormat.cjs');

const MAX_IMAGE_WIDTH = 520;
const PAPER_DIMENSIONS_MM = { a4: { width: 210, height: 297 }, a3: { width: 297, height: 420 }, a5: { width: 148, height: 210 }, b4: { width: 250, height: 353 }, b5: { width: 176, height: 250 }, letter: { width: 215.9, height: 279.4 }, legal: { width: 215.9, height: 355.6 }, '16k': { width: 184, height: 260 } };
const NUMBERING_REFERENCE_PREFIX = 'technical-plan-numbering';
const DOCX_TABLE_WIDTH_TWIPS = 9000;
const REMOTE_IMAGE_FETCH_TIMEOUT_MS = 12000;
const WORD_OPTIMIZATION_HEADING_REFERENCE = 'word-optimization-heading-numbering';
const WORD_OPTIMIZATION_IMAGE_MAX_WIDTH = 520;
const WORD_OPTIMIZATION_IMAGE_MAX_HEIGHT = 620;
const PROJECT_MANAGEMENT_IMAGE_MAX_WIDTH = 560;
const PROJECT_MANAGEMENT_IMAGE_MAX_HEIGHT = 620;
const PRESALES_PROPOSAL_IMAGE_MAX_WIDTH = 430;
const PRESALES_PROPOSAL_IMAGE_MAX_HEIGHT = 500;
const DEFAULT_IMAGE_MAX_HEIGHT = 620;
const WORD_OPTIMIZATION_TABLE_SEQ_ID = 'YDBTable';
const WORD_OPTIMIZATION_FIGURE_SEQ_ID = 'YDBFigure';
const WORD_TWO_CHARS_TWIPS = 480;
const PROJECT_MANAGEMENT_TABLE_FONT_SIZE = 24;
const CANVAS_CJK_FONT_ALIAS = 'YuduBidCJK';
let canvasCjkFontsRegistered = false;

function horizontalizeMermaidForProjectManagement(code) {
  const source = String(code || '');
  return source.replace(
    /^(\s*(?:graph|flowchart))\s+(TD|TB|BT)\b/im,
    (_match, prefix) => `${prefix} LR`,
  );
}

function looksLikeMarkdownTemplate(value) {
  const source = String(value || '').trim();
  if (!source) return false;
  return /^#{1,6}\s+\S/m.test(source)
    || /^\|.+\|$/m.test(source)
    || /^\s*[-*]\s+\S/m.test(source)
    || /\*\*[^*]+\*\*/.test(source)
    || /(?:会议纪要|变更申请单|Action Items|Change Request)/i.test(source);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchImageWithTimeout(url, timeoutMs = REMOTE_IMAGE_FETCH_TIMEOUT_MS) {
  const safeUrl = assertRemoteHttpUrl(url, '导出图片地址不安全');
  const response = await fetchRemoteWithTimeout(safeUrl, {
    timeoutMs: Math.max(1000, Number(timeoutMs) || REMOTE_IMAGE_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) return { response, arrayBuffer: null };
  const buffer = await readResponseBuffer(response, 16 * 1024 * 1024);
  return { response, arrayBuffer: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) };
}

function clampPercent(value) {
  return Math.max(0, Math.min(Math.round(Number(value) || 0), 100));
}

function reportProgress(context, progress, message, extra = {}) {
  if (!context?.onProgress) return;
  try {
    context.onProgress({
      phase: extra.phase || 'running',
      progress: clampPercent(progress),
      message,
      warnings: [...(context.warnings || [])],
      ...extra,
    });
  } catch (error) {
    console.warn('[export-word] progress callback failed', error);
  }
}

function reportConversionProgress(context, message) {
  const stats = context?.stats || {};
  const total = Math.max(1, (stats.leafCount || 0) + (stats.mermaidCount || 0));
  const done = Math.min(total, (context.convertedLeafCount || 0) + (context.convertedMermaidCount || 0));
  reportProgress(context, 10 + (done / total) * 78, message);
}

function addWarning(context, message) {
  if (context?.chapterIssues && context.currentChapter && /图片无法导出|Mermaid 图未渲染/.test(message)) {
    const mermaid=message.includes('Mermaid 图未渲染');
    context.chapterIssues.push(require('./bidOutput.cjs').issue(context.currentChapter,mermaid?'流程图':'图片',
      mermaid?'流程图转换失败，请检查代码。':'图片无法写入，请检查或替换章节图片。'));
    // 章节错误只返回可定位的信息，避免把模型输出、网址和文件路径写入日志或进度。
    return;
  }
  if (context?.warnings) {
    context.warnings.push(message);
  }
  console.warn(`[export-word] ${message}`);
}

function addUnsupportedHtmlWarning(context, tagName) {
  const tag = String(tagName || '').toLowerCase();
  if (!tag) return;
  if (!context.unsupportedHtmlTags) {
    context.unsupportedHtmlTags = new Set();
  }
  if (context.unsupportedHtmlTags.has(tag)) {
    return;
  }
  context.unsupportedHtmlTags.add(tag);
  addWarning(context, `HTML 标签 <${tag}> 导出时已降级，请核对 Word 内容。`);
}

function compactText(value, maxLength = 140) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function countMermaidBlocks(content) {
  const source = String(content || '');
  return (source.match(/```mermaid[\s\S]*?```/gi) || []).length
    + (source.match(/!\[[^\]]*\]\(\s*<?https?:\/\/mermaid\.ink\/(?:img|svg)\//gi) || []).length;
}

function isLegacyMermaidImageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol)
      && url.hostname.toLowerCase() === 'mermaid.ink'
      && /^\/(?:img|svg)\//i.test(url.pathname);
  } catch {
    return false;
  }
}

function decodeLegacyMermaidImageUrl(value) {
  const url = new URL(value);
  const encoded = decodeURIComponent(url.pathname.replace(/^\/(?:img|svg)\//i, '').split('/')[0]);
  const compressed = encoded.startsWith('pako:');
  const base64 = encoded.replace(/^(?:pako|base64):/i, '');
  if (!base64 || base64.length > 180_000 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(base64)) {
    throw new Error('旧版 Mermaid 链接内容无效');
  }
  let decoded;
  try {
    const bytes = Buffer.from(base64, 'base64url');
    const data = compressed ? zlib.inflateSync(bytes, { maxOutputLength: 120_000 }) : bytes;
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(data).trim();
  } catch {
    throw new Error('旧版 Mermaid 链接编码损坏');
  }
  let code = decoded;
  if (decoded.startsWith('{')) {
    try {
      code = JSON.parse(decoded).code;
    } catch {
      throw new Error('旧版 Mermaid 图表数据无效');
    }
  }
  if (typeof code !== 'string' || !code.trim() || code.length > 120_000) {
    throw new Error('旧版 Mermaid 链接没有可用图表代码');
  }
  return code;
}

function countOutlineStats(items = [], includeParents = false) {
  let leafCount = 0;
  let mermaidCount = 0;

  for (const item of items || []) {
    if (item.children?.length) {
      const childStats = countOutlineStats(item.children, includeParents);
      leafCount += childStats.leafCount;
      mermaidCount += childStats.mermaidCount;
    }
    if (!item.children?.length || (includeParents && item.content?.trim())) {
      leafCount += 1;
      mermaidCount += countMermaidBlocks(item.content);
    }
  }

  return { leafCount, mermaidCount };
}

function sanitizeFilename(value) {
  return neutralWordText(value || '标书文档')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || '标书文档';
}

function cleanText(value) {
  return String(value || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function escapeXml(value) {
  return cleanText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripInlineMarkdown(value) {
  return String(value || '')
    .replace(/!\[([^\]]*)]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .trim();
}

function markdownToPlainBlocks(content) {
  const blocks = [];
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  let paragraphLines = [];
  let inFence = false;
  let fenceLines = [];

  const flushParagraph = () => {
    const text = stripInlineMarkdown(paragraphLines.join(' ').replace(/\s+/g, ' '));
    if (text) blocks.push({ type: 'paragraph', text });
    paragraphLines = [];
  };

  const flushFence = () => {
    const text = fenceLines.join('\n').replace(/\n+$/, '');
    if (text.trim()) blocks.push({ type: 'code', text });
    fenceLines = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^```/.test(line.trim())) {
      if (inFence) {
        flushFence();
        inFence = false;
      } else {
        flushParagraph();
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (heading) {
      flushParagraph();
      blocks.push({ type: 'heading', level: heading[1].length, text: stripInlineMarkdown(heading[2]) });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushParagraph();
      const text = splitMarkdownTableCells(line).join('\t');
      if (text && !/^:?-{3,}:?(\t:?-{3,}:?)+$/.test(text)) {
        blocks.push({ type: 'paragraph', text });
      }
      continue;
    }
    paragraphLines.push(line.replace(/^\s*(?:[-*+]|\d+[.)、])\s+/, ''));
  }

  flushParagraph();
  if (inFence) flushFence();
  return blocks;
}

function outlineToMarkdown(items = [], level = 1, lines = []) {
  for (const item of items || []) {
    const title = String(item?.title || '').trim();
    if (title) lines.push(`${'#'.repeat(Math.max(1, Math.min(6, level)))} ${title}`);
    if (item?.content?.trim()) {
      lines.push('', String(item.content).trim(), '');
    }
    if (item?.children?.length) {
      outlineToMarkdown(item.children, level + 1, lines);
    }
  }
  return lines.join('\n');
}

function outlineItemToMarkdown(item, level = 1, includeTitle = true, lines = []) {
  const title = String(item?.title || '').trim();
  if (includeTitle && title) lines.push(`${'#'.repeat(Math.max(1, Math.min(6, level)))} ${title}`);
  if (item?.content?.trim()) {
    lines.push('', String(item.content).trim(), '');
  }
  if (item?.children?.length) {
    for (const child of item.children) {
      outlineItemToMarkdown(child, includeTitle ? level + 1 : level, true, lines);
    }
  }
  return lines.join('\n');
}

function wordParagraphXml(text, options = {}) {
  const chunks = String(text || '').split('\n');
  const runPropertiesXml = options.runPropertiesXml || '';
  const runs = chunks.map((chunk, index) => {
    const breakXml = index > 0 ? '<w:br/>' : '';
    return `${breakXml}<w:t xml:space="preserve">${escapeXml(chunk)}</w:t>`;
  }).join('');
  const paragraphPropertiesXml = options.paragraphPropertiesXml
    || (options.style ? `<w:pPr><w:pStyle w:val="${escapeXml(options.style)}"/></w:pPr>` : '');
  return `<w:p>${paragraphPropertiesXml}<w:r>${runPropertiesXml}${runs || '<w:t></w:t>'}</w:r></w:p>`;
}

function originalTemplateContentXml(outline = [], options = {}) {
  const markdown = outlineToMarkdown(outline);
  return originalTemplateMarkdownXml(markdown, options);
}

function originalTemplateMarkdownXml(markdown, options = {}) {
  const blocks = markdownToPlainBlocks(markdown);
  if (!blocks.length) {
    return '';
  }
  return blocks.map((block) => {
    if (block.type === 'heading') {
      const level = Math.max(1, Math.min(6, Number(block.level) || 1));
      return wordParagraphXml(block.text, { style: `Heading${level}` });
    }
    if (block.type === 'code') {
      return block.text.split('\n').map((line) => wordParagraphXml(line || ' ', {
        paragraphPropertiesXml: '<w:pPr><w:jc w:val="left"/><w:ind w:left="260" w:right="260" w:firstLine="0"/><w:spacing w:before="0" w:after="0" w:line="300" w:lineRule="auto"/><w:shd w:val="clear" w:fill="F6F9FF"/></w:pPr>',
        runPropertiesXml: '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="18"/><w:color w:val="243048"/></w:rPr>',
      })).join('');
    }
    return wordParagraphXml(block.text, {
      paragraphPropertiesXml: options.paragraphPropertiesXml,
      runPropertiesXml: options.runPropertiesXml,
    });
  }).join('');
}

function normalizeTemplateHeadingText(value) {
  return stripLeadingNumbering(stripInlineMarkdown(value))
    .replace(/^[第\s]*[一二三四五六七八九十百千万\d]+[章节部分篇项条、.．\s]+/, '')
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '')
    .toLowerCase()
    .trim();
}

function isTemplateHeadingMatch(paragraphText, title) {
  const paragraph = normalizeTemplateHeadingText(paragraphText);
  const target = normalizeTemplateHeadingText(title);
  if (!paragraph || !target) return false;
  return templateHeadingMatchScore(paragraph, target) >= 0.66;
}

function titleBigramSet(value) {
  const text = String(value || '');
  if (text.length <= 1) return new Set(text ? [text] : []);
  const grams = [];
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.push(text.slice(index, index + 2));
  }
  return new Set(grams);
}

function diceCoefficient(leftValue, rightValue) {
  const left = titleBigramSet(leftValue);
  const right = titleBigramSet(rightValue);
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const item of left) {
    if (right.has(item)) intersection += 1;
  }
  return (2 * intersection) / (left.size + right.size);
}

function templateHeadingMatchScore(paragraph, target) {
  if (!paragraph || !target) return 0;
  if (paragraph === target) return 1;
  if (paragraph.endsWith(target) || target.endsWith(paragraph)) return 0.92;
  if (paragraph.includes(target) || target.includes(paragraph)) return 0.84;
  return diceCoefficient(paragraph, target);
}

function findBestTemplateHeadingMatch($, paragraphElements, title, usedIndexes) {
  const target = normalizeTemplateHeadingText(title);
  if (!target) return null;

  let best = null;
  for (let index = 0; index < paragraphElements.length; index += 1) {
    if (usedIndexes.has(index)) continue;
    const text = wordParagraphVisibleText($, paragraphElements[index]);
    if (!text || text.length > 80) continue;
    const paragraph = normalizeTemplateHeadingText(text);
    const score = templateHeadingMatchScore(paragraph, target);
    if (score >= 0.66 && (!best || score > best.score)) {
      best = { paragraph: paragraphElements[index], index, score, text };
    }
  }
  return best;
}

function wordParagraphVisibleText($, paragraphElement) {
  return $(paragraphElement).find('w\\:t').toArray().map((node) => $(node).text()).join('').replace(/\s+/g, ' ').trim();
}

function sanitizeParagraphPropertiesXml(value) {
  return String(value || '')
    .replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/g, '')
    .replace(/<w:pageBreakBefore\/>/g, '')
    .replace(/<w:keepNext\/>/g, '')
    .trim();
}

function paragraphPropertiesXml($, paragraphElement) {
  const properties = $(paragraphElement).children('w\\:pPr').first();
  if (!properties.length) return '';
  return sanitizeParagraphPropertiesXml($.xml(properties));
}

function sanitizeRunPropertiesXml(value) {
  return String(value || '')
    .replace(/<w:br\/>/g, '')
    .replace(/<w:t[\s\S]*?<\/w:t>/g, '')
    .replace(/<w:drawing[\s\S]*?<\/w:drawing>/g, '')
    .trim();
}

function runPropertiesXml($, paragraphElement) {
  const properties = $(paragraphElement).find('w\\:rPr').first();
  if (!properties.length) return '';
  return sanitizeRunPropertiesXml($.xml(properties));
}

function isLikelyHeadingParagraph($, paragraphElement) {
  const style = $(paragraphElement).children('w\\:pPr').find('w\\:pStyle').attr('w:val') || '';
  if (/heading|title|标题/i.test(style)) return true;
  const text = wordParagraphVisibleText($, paragraphElement);
  return text.length > 0 && text.length <= 40 && /^(?:第?[一二三四五六七八九十百千万\d]+[章节部分篇项条、.．\s]|[一二三四五六七八九十]+[、.．\s]|\d+(?:\.\d+)*[、.．\s])/.test(text);
}

function findSectionBodyStyle($, paragraphElements, startIndex, endIndex) {
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const paragraph = paragraphElements[index];
    if (!paragraph) continue;
    const text = wordParagraphVisibleText($, paragraph);
    if (!text || isLikelyHeadingParagraph($, paragraph)) continue;
    const propertiesXml = paragraphPropertiesXml($, paragraph);
    const textRunPropertiesXml = runPropertiesXml($, paragraph);
    if (propertiesXml || textRunPropertiesXml) {
      return { paragraphPropertiesXml: propertiesXml, runPropertiesXml: textRunPropertiesXml };
    }
  }
  return { paragraphPropertiesXml: '', runPropertiesXml: '' };
}

function findDefaultBodyStyle($, paragraphElements) {
  for (const paragraph of paragraphElements) {
    const text = wordParagraphVisibleText($, paragraph);
    if (!text || isLikelyHeadingParagraph($, paragraph)) continue;
    const propertiesXml = paragraphPropertiesXml($, paragraph);
    const textRunPropertiesXml = runPropertiesXml($, paragraph);
    if (propertiesXml || textRunPropertiesXml) {
      return { paragraphPropertiesXml: propertiesXml, runPropertiesXml: textRunPropertiesXml };
    }
  }
  return { paragraphPropertiesXml: '', runPropertiesXml: '' };
}

function injectOriginalTemplateContent(documentXml, outline = []) {
  const $ = cheerio.load(documentXml, { xmlMode: true, decodeEntities: false });
  const body = $('w\\:body').first();
  if (!body.length) {
    return { xml: documentXml, matchedCount: 0, unmatchedCount: outline.length };
  }

  const paragraphElements = body.children('w\\:p').toArray();
  const matchedParagraphIndexes = new Set();
  const matches = [];
  const unmatched = [];

  for (const item of outline || []) {
    const title = String(item?.title || '').trim();
    const match = title ? findBestTemplateHeadingMatch($, paragraphElements, title, matchedParagraphIndexes) : null;
    if (match) {
      matches.push({ item, ...match });
      matchedParagraphIndexes.add(match.index);
    } else {
      unmatched.push(item);
    }
  }

  const sortedMatches = matches.sort((a, b) => a.index - b.index);
  const defaultBodyStyle = findDefaultBodyStyle($, paragraphElements);
  for (let index = sortedMatches.length - 1; index >= 0; index -= 1) {
    const match = sortedMatches[index];
    const nextMatch = sortedMatches[index + 1];
    const markdown = outlineItemToMarkdown(match.item, 2, false);
    const sectionBodyStyle = findSectionBodyStyle(
      $,
      paragraphElements,
      match.index,
      nextMatch?.index ?? paragraphElements.length,
    );
    const xml = originalTemplateMarkdownXml(markdown, {
      paragraphPropertiesXml: sectionBodyStyle.paragraphPropertiesXml || defaultBodyStyle.paragraphPropertiesXml,
      runPropertiesXml: sectionBodyStyle.runPropertiesXml || defaultBodyStyle.runPropertiesXml,
    });
    if (!xml) continue;
    if (nextMatch?.paragraph) {
      $(nextMatch.paragraph).before(xml);
    } else {
      const sectPr = body.children('w\\:sectPr').last();
      if (sectPr.length) {
        sectPr.before(xml);
      } else {
        body.append(xml);
      }
    }
  }

  if (unmatched.length) {
    const xml = originalTemplateContentXml(unmatched, defaultBodyStyle);
    if (xml) {
      const sectPr = body.children('w\\:sectPr').last();
      if (sectPr.length) {
        sectPr.before(xml);
      } else {
        body.append(xml);
      }
    }
  }

  return { xml: $.xml(), matchedCount: sortedMatches.length, unmatchedCount: unmatched.length };
}

function resolveTemplatePath(templatePath) {
  const value = String(templatePath || '').trim();
  if (!value) return '';
  if (path.isAbsolute(value)) return value;
  const workspaceDir = app?.getPath ? path.join(app.getPath('userData'), 'workspace') : process.cwd();
  return path.join(workspaceDir, value);
}

function isWordOptimizationEnabled(config) {
  return Boolean(config?.skill_settings?.skills?.['word-optimization']?.enabled);
}

function colorWithoutHash(value, fallback = '000000') {
  return String(value || fallback).replace(/^#/, '').toUpperCase();
}

function pointsToHalfPoints(value, fallback = 12) {
  const points = Number.isFinite(Number(value)) ? Number(value) : fallback;
  return Math.max(13, Math.round(points * 2));
}

function pointsToTwips(value, fallback = 0) {
  const points = Number.isFinite(Number(value)) ? Number(value) : fallback;
  return Math.max(0, Math.round(points * 20));
}

function centimetersToTwips(value, fallback = 2.54) {
  const centimeters = Number.isFinite(Number(value)) ? Number(value) : fallback;
  return Math.max(0, Math.round(centimeters * 1440 / 2.54));
}

function lineSpacingToTwips(value, fallback = 1.5) {
  const multiple = Number.isFinite(Number(value)) ? Number(value) : fallback;
  return Math.max(1, Math.round(multiple * 240));
}

function measurementToPoints(value, unit = 'pt', fontSizePoints = 12) {
  const amount = Number.isFinite(Number(value)) ? Number(value) : 0;
  if (unit === 'in') return amount * 72;
  if (unit === 'cm') return amount * 28.3465;
  if (unit === 'mm') return amount * 2.83465;
  if (unit === 'line') return amount * fontSizePoints;
  if (unit === 'auto') return 0;
  return amount;
}

function paragraphSpacingToTwips(value, unit, fontSizePoints = 12) {
  return pointsToTwips(measurementToPoints(value, unit, fontSizePoints));
}

function applyTemplateCharacterIndents(zip, exportFormat) {
  // docx only writes w:firstLine (twips). Word needs w:firstLineChars to retain
  // the template's character unit instead of displaying its fallback as cm.
  const characterIndents = new Map([[0, 0]]);
  for (const style of [exportFormat.body_text, ...exportFormat.headings]) {
    const characters = Number(style.first_line_indent_chars);
    if (characters > 0) {
      characterIndents.set(Math.round(characters * 240), Math.round(characters * 100));
    }
  }
  const listCharacters = Number(exportFormat.body_text.list_indent_chars);
  const listTwips = Math.round(listCharacters * 240);
  for (const name of ['word/styles.xml', 'word/document.xml', 'word/numbering.xml']) {
    const entry = zip.getEntry(name);
    if (!entry) continue;
    const xml = entry.getData().toString('utf8');
    const updated = xml.replace(/<w:ind\b[^>]*\/>/g, (indent) => {
      let result = indent;
      const twips = Number(/\bw:firstLine="(\d+)"/.exec(indent)?.[1]);
      const characters = characterIndents.get(twips);
      if (characters !== undefined && !/\bw:firstLineChars=/.test(result)) {
        result = result.replace(/\s*\/>$/, ` w:firstLineChars="${characters}"/>`);
      }
      const left = Number(/\bw:left="(\d+)"/.exec(indent)?.[1]);
      if (listCharacters > 0 && left === listTwips && /\bw:hanging="\d+"/.test(indent) && !/\bw:leftChars=/.test(result)) {
        const hanging = Number(/\bw:hanging="(\d+)"/.exec(indent)?.[1]);
        result = result.replace(/\s*\/>$/, ` w:leftChars="${Math.round(listCharacters * 100)}" w:hangingChars="${Math.round(hanging / 240 * 100)}"/>`);
      }
      return result;
    });
    if (updated !== xml) zip.updateFile(name, Buffer.from(updated, 'utf8'));
  }
}

function applyBidFormatting(buffer, context) {
  if (!context.bidLayout || (!context.customTemplateEnabled && !context.hasSignatureFields)) return buffer;
  const zip = new AdmZip(buffer);
  if (context.customTemplateEnabled) applyTemplateCharacterIndents(zip, context.exportFormat);
  if (context.hasSignatureFields) {
    const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
    const doc = new DOMParser().parseFromString(zip.readAsText('word/document.xml', 'utf8'), 'application/xml');
    if (keepBidSignatures(doc)) {
      zip.updateFile('word/document.xml', Buffer.from(new XMLSerializer().serializeToString(doc), 'utf8'));
    } else if (!context.customTemplateEnabled) return buffer;
  }
  return zip.toBuffer();
}

function templateSpacing(style) {
  const size = chineseSizeToPoints(style.size);
  return {
    before: paragraphSpacingToTwips(style.spacing_before_pt, style.spacing_before_unit, size),
    after: paragraphSpacingToTwips(style.spacing_after_pt, style.spacing_after_unit, size),
    beforeAutoSpacing: style.spacing_before_unit === 'auto' || undefined,
    afterAutoSpacing: style.spacing_after_unit === 'auto' || undefined,
    ...customLineSpacing(style.line_spacing_multiple ?? style.line_spacing, style.line_spacing_mode, style.line_spacing_unit),
  };
}

function customLineSpacing(value, mode = 'multiple', unit = 'multiple') {
  if (mode === 'single') return { line: 240, lineRule: LineRuleType.AUTO };
  if (mode === 'one-and-half') return { line: 360, lineRule: LineRuleType.AUTO };
  if (mode === 'double') return { line: 480, lineRule: LineRuleType.AUTO };
  if (mode === 'at-least') return { line: pointsToTwips(measurementToPoints(value, unit)), lineRule: LineRuleType.AT_LEAST };
  if (mode === 'exact') return { line: pointsToTwips(measurementToPoints(value, unit)), lineRule: LineRuleType.EXACT };
  return { line: lineSpacingToTwips(value, 1), lineRule: LineRuleType.AUTO };
}

function docxAlignment(value, fallback = AlignmentType.JUSTIFIED) {
  return {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.JUSTIFIED,
    '左对齐': AlignmentType.LEFT,
    '居中对齐': AlignmentType.CENTER,
    '右对齐': AlignmentType.RIGHT,
    '两端对齐': AlignmentType.JUSTIFIED,
  }[value] || fallback;
}

function chineseSizeToPoints(value, fallback = 12) {
  return SIZE_TO_PT[value] || fallback;
}

function customBodyRunOptions(context, overrides = {}) {
  const body = context?.exportFormat?.body_text;
  if (!context?.customTemplateEnabled || !body) return overrides;
  return {
    font: body.font,
    size: pointsToHalfPoints(chineseSizeToPoints(body.size)),
    color: '000000',
    optimized: true,
    ...overrides,
  };
}

function customBodyParagraphOptions(context, overrides = {}) {
  const body = context?.exportFormat?.body_text;
  if (!context?.customTemplateEnabled || !body) return overrides;
  return {
    optimized: true,
    alignment: docxAlignment(body.alignment),
    spacing: templateSpacing(body),
    indent: { left: 0, right: 0, firstLine: Math.round(body.first_line_indent_chars * 240) },
    ...overrides,
  };
}

function customHeadingStyle(context, level) {
  if (!context?.customTemplateEnabled) return null;
  const headings = context.exportFormat?.headings || [];
  return headings[Math.max(0, Math.min(headings.length - 1, Number(level || 1) - 1))] || null;
}

function suppressHeadingNumber(context, level) {
  const frame = context.customTemplateEnabled && context.exportFormat.heading_border;
  return frame?.enabled && frame.min_heading_left_enabled && level >= 6;
}

function useHeadingNumber(context, level) {
  if (context.customTemplateEnabled) return context.exportFormat.auto_numbering_enabled && !suppressHeadingNumber(context, level);
  return context.wordOptimizationEnabled || context.projectManagementDocumentEnabled || context.presalesProposalDocumentEnabled;
}

function customHeadingDecoration(context, level) {
  const frame = context?.customTemplateEnabled ? context.exportFormat?.heading_border : null;
  if (!frame?.enabled) return {};
  const border = { style: BorderStyle.SINGLE, size: 6, color: colorWithoutHash(frame.border_color, 'CFD8EE') };
  const edgeBorder = frame.structure === '上下结构'
    ? { top: { ...border, space: frame.heading_top_border_space_pt || 0 }, ...(frame.heading_bottom_border_enabled !== false ? { bottom: { ...border, space: frame.heading_bottom_border_space_pt || 0 } } : {}) }
    : { left: border, right: border };
  return {
    border: edgeBorder,
    shading: { type: ShadingType.CLEAR, fill: colorWithoutHash(frame.level_cell_colors?.[Math.min(8, Math.max(0, level - 1))], 'FFFFFF') },
  };
}

function headingNumberingFormat(headingStyle) {
  if (headingStyle?.numbering_format !== 'custom') return LevelFormat.DECIMAL;
  const template = String(headingStyle.numbering_template || '');
  if (template.includes('{zh}')) return LevelFormat.CHINESE_COUNTING;
  if (template.includes('{circled}')) return LevelFormat.DECIMAL_ENCLOSED_CIRCLE;
  if (template.includes('{ALPHA}')) return LevelFormat.UPPER_LETTER;
  if (template.includes('{alpha}')) return LevelFormat.LOWER_LETTER;
  if (template.includes('{ROMAN}')) return LevelFormat.UPPER_ROMAN;
  if (template.includes('{roman}')) return LevelFormat.LOWER_ROMAN;
  return LevelFormat.DECIMAL;
}

function headingNumberingText(headingStyle, level) {
  const currentLevel = Math.max(1, Math.min(9, Number(level || 1)));
  const full = Array.from({ length: currentLevel }, (_item, index) => `%${index + 1}`).join('.');
  if (headingStyle?.numbering_format !== 'custom') return full;

  const template = String(headingStyle.numbering_template || '');
  if (!template) return '';
  const current = `%${currentLevel}`;
  const tailStart = currentLevel >= 3 ? 3 : currentLevel;
  const tail = Array.from({ length: currentLevel - tailStart + 1 }, (_item, index) => `%${tailStart + index}`).join('.');
  return template
    .replace(/\{tail(\d+)\}/g, (_match, startLevelText) => {
      const startLevel = Number(startLevelText);
      if (!Number.isFinite(startLevel) || startLevel < 1 || startLevel > currentLevel) return '';
      return Array.from({ length: currentLevel - startLevel + 1 }, (_item, index) => `%${startLevel + index}`).join('.');
    })
    .replace(/\{(?:zh|num|circled|alpha|ALPHA|roman|ROMAN)\}/g, current)
    .replace(/\{tail\}/g, tail)
    .replace(/\{full\}/g, full);
}

function headingNumberingDefinition(headingStyle, level) {
  const format = headingNumberingFormat(headingStyle);
  const text = headingNumberingText(headingStyle, level);
  // Word 默认把 %1 展开成父级自己的编号（如“一.1”）。多级数字编号、
  // {full} 和 {tailN} 在模板预览中都使用十进制路径。显式 %N 及中文等
  // 自定义格式仍沿用各级的格式，避免改写用户有意设置的混合编号。
  const template = headingStyle?.numbering_template || '';
  const decimalPath = headingStyle?.numbering_format === 'outline-decimal'
    || (/\{(?:full|tail\d*)\}/.test(template) && !/%[1-9]/.test(template));
  const isLegalNumberingStyle = decimalPath && format === LevelFormat.DECIMAL
    && Array.from(text.matchAll(/%([1-9])/g)).some(([, digit]) => Number(digit) < level);
  return { format, text, isLegalNumberingStyle };
}

function staticHeadingNumberParts(value) {
  return String(value || '')
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .filter((part) => Number.isFinite(part) && part > 0);
}

function staticHeadingNumber(outlineId, headingStyle) {
  const parts = staticHeadingNumberParts(outlineId);
  if (!parts.length) return '';
  if (headingStyle?.numbering_format !== 'custom') return parts.join('.');
  const current = parts[parts.length - 1];
  const tail = (parts.length >= 3 ? parts.slice(2) : [current]).join('.');
  return String(headingStyle.numbering_template || '')
    .replace(/\{tail(\d+)\}/g, (_match, startLevelText) => {
      const startLevel = Number(startLevelText);
      if (!Number.isFinite(startLevel) || startLevel < 1 || startLevel > 9 || startLevel > parts.length) return '';
      return parts.slice(startLevel - 1).join('.');
    })
    .replace(/\{zh\}/g, formatHeadingNumber(current, LevelFormat.CHINESE_COUNTING))
    .replace(/\{num\}/g, String(current))
    .replace(/\{tail\}/g, tail)
    .replace(/\{full\}/g, parts.join('.'))
    .replace(/\{circled\}/g, formatHeadingNumber(current, LevelFormat.DECIMAL_ENCLOSED_CIRCLE))
    .replace(/\{alpha\}/g, formatHeadingNumber(current, LevelFormat.LOWER_LETTER))
    .replace(/\{ALPHA\}/g, formatHeadingNumber(current, LevelFormat.UPPER_LETTER))
    .replace(/\{roman\}/g, formatHeadingNumber(current, LevelFormat.LOWER_ROMAN))
    .replace(/\{ROMAN\}/g, formatHeadingNumber(current, LevelFormat.UPPER_ROMAN))
    .trim();
}

function staticHeadingTitle(outlineId, title, headingStyle) {
  const prefix = staticHeadingNumber(outlineId, headingStyle);
  if (!prefix) return String(title || '');
  const separator = /[、，。；：）)】\]》〉]$/.test(prefix) ? '' : ' ';
  return `${prefix}${separator}${title || ''}`;
}

function textRun(text, options = {}) {
  const sourceText = options.cleanMarkdown ? stripInlineMarkdownMarkers(text) : text;
  const normalizedText = options.normalizeNumbering ? normalizeLeadingNumbering(sourceText) : sourceText;
  const config = {
    text: cleanText(normalizedText),
    font: options.font || '宋体',
    size: options.size || 24,
    bold: options.bold,
    italics: options.italics,
    strike: options.strike,
    color: options.color || (options.optimized ? '000000' : undefined),
    underline: options.underline ? { type: UnderlineType.SINGLE } : undefined,
  };
  return options.references ? new ReferenceRun(config, options.references, options.refBookmark) : new TextRun(config);
}

function normalizeLeadingNumbering(value) {
  return String(value || '')
    .replace(/^(\s*)([一二三四五六七八九十百千万]+)[、.．)]/, '$1（$2）')
    .replace(/^(\s*)(\d+)(?:[、)]|[.．](?!\d))/, '$1（$2）')
    .replace(/^(\s*)([a-z])[、.．)]/i, '$1$2）');
}

function stripInlineMarkdownMarkers(value) {
  return String(value || '')
    .replace(/!\[([^\]]*)]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\*{2,}/g, '')
    .replace(/_{2,}/g, '');
}

class ExplicitLineBreak extends TextRun {
  constructor() {
    super({ break: 1 });
  }
}

// 标书优化排版使用两端对齐，显式换行需另起一段，避免短行被拉伸。
// 在行内样式解析后再分段，保留断点两侧的加粗等格式。列表和表格仍使用原段内的换行。
function bodyParagraphs(runs, options, context) {
  if (!context.bidLayout || !context.wordOptimizationEnabled || !runs.some(run => run instanceof ExplicitLineBreak)) {
    return [paragraph(runs, options)];
  }
  const blocks = [];
  let line = [];
  for (const run of runs) {
    if (run instanceof ExplicitLineBreak) {
      if (line.length) blocks.push(paragraph(line, options));
      line = [];
    } else {
      line.push(run);
    }
  }
  if (line.length) blocks.push(paragraph(line, options));
  return blocks;
}

function pageBreakParagraph() {
  return paragraph([new PageBreak()], { indent: { left: 0, right: 0, firstLine: 0 }, before: 0, after: 0 });
}

function textRunsWithBreaks(value, options = {}) {
  // Markdown 普通文本里的软换行等同空格；不要把原始换行塞进 Word run，
  // 否则本地预览器可能按一行测量、按多行绘制，造成上下段落重叠。
  const source = String(value || '').replace(/\r\n?|\n/g, ' ');
  if (options.optimized && !options.bidLayout) {
    return source.replace(/<br\s*\/?\s*>/gi, '')
      ? [textRun(source.replace(/<br\s*\/?\s*>/gi, ''), options)]
      : [];
  }
  const parts = source.split(/<br\s*\/?\s*>/gi);
  const runs = [];

  parts.forEach((part, index) => {
    if (index > 0) {
      runs.push(new ExplicitLineBreak());
    }
    if (part) {
      runs.push(textRun(part, options));
    }
  });

  return runs;
}

function paragraph(children, options = {}) {
  collectReferenceRuns(children);
  const optimized = Boolean(options.optimized);
  const officialDocument = Boolean(options.officialDocument);
  const projectManagementDocument = Boolean(options.projectManagementDocument);
  const presalesProposalDocument = Boolean(options.presalesProposalDocument);
  const formalDocument = officialDocument || projectManagementDocument || presalesProposalDocument;
  const defaultSpacing = optimized
    ? { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT }
    : presalesProposalDocument
      ? { before: options.before || 0, after: options.after ?? 0, line: 360, lineRule: LineRuleType.AUTO }
    : formalDocument
      ? { before: options.before || 0, after: options.after ?? 0, line: 560, lineRule: LineRuleType.EXACT }
    : { before: options.before || 0, after: options.after ?? 160, line: 360 };
  const spacing = options.spacing || defaultSpacing;
  const indent = (optimized || formalDocument) && options.indent === undefined
    ? { left: 0, right: 0, firstLine: WORD_TWO_CHARS_TWIPS }
    : options.indent;

  return new Paragraph({
    children: children?.length ? children : [textRun('')],
    alignment: options.alignment || (optimized || formalDocument ? AlignmentType.JUSTIFIED : undefined),
    bullet: options.bullet,
    numbering: options.numbering,
    spacing,
    indent,
    border: options.border,
    shading: options.shading,
    keepNext: options.keepNext,
    keepLines: options.keepLines,
    pageBreakBefore: options.pageBreakBefore,
    outlineLevel: options.outlineLevel,
    style: options.style,
    tabStops: options.tabStops,
    run: options.run,
  });
}

function optimizedBodyIndent() {
  return { left: 0, right: 0, firstLine: WORD_TWO_CHARS_TWIPS };
}

function optimizedNumberedBodyIndent() {
  return { left: WORD_TWO_CHARS_TWIPS, right: 0, hanging: WORD_TWO_CHARS_TWIPS };
}

function optimizedTableCellIndent() {
  return { left: 0, right: 0, firstLine: 0, hanging: 0 };
}

function optimizedTableCellParagraphOptions(optimized, templateStyle) {
  const spacing = templateStyle ? { before: 0, after: 0, beforeAutoSpacing: false, afterAutoSpacing: false, line: 240, lineRule: LineRuleType.AUTO } : undefined;
  return optimized
    ? {
        optimized: true,
        alignment: AlignmentType.CENTER,
        indent: templateStyle ? { left: 0, right: 0, firstLine: 0 } : optimizedTableCellIndent(),
        spacing,
        tabStops: [],
      }
    : {};
}

function projectManagementParagraphOptions(overrides = {}) {
  return {
    projectManagementDocument: true,
    indent: { left: 0, right: 0, firstLine: 0 },
    tabStops: [],
    ...overrides,
  };
}

function createProjectManagementCover(payload = {}) {
  const profile = payload.project_profile || payload.projectProfile || {};
  const documentTitle = payload.document_title || payload.documentTitle || payload.project_name || '项目管理文档';
  const projectName = profile.projectName || payload.project_name || '待确认';
  const clientName = profile.clientName || '待确认';
  const vendorName = profile.vendorName || '待确认';
  const projectType = profile.projectType || '待确认';
  const projectGroup = profile.projectGroup || '未分组';
  const currentStage = profile.currentStage || '待确认';
  const exportDate = new Date().toLocaleDateString('zh-CN');
  const metaRows = [
    ['项目名称', projectName],
    ['文档类型', documentTitle],
    ['甲方/客户', clientName],
    ['乙方/交付方', vendorName],
    ['项目类型', projectType],
    ['项目分组', projectGroup],
    ['当前阶段', currentStage],
    ['导出日期', exportDate],
  ];
  const coverTableColumnWidths = [2200, 5400];

  return [
    paragraph([textRun('项目管理文档', { font: '楷体_GB2312', bold: true, size: 48, color: '000000', cleanMarkdown: true })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      before: 560,
      after: 220,
    }),
    paragraph([textRun(documentTitle, { font: '楷体_GB2312', bold: true, size: 38, color: '000000', cleanMarkdown: true })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      after: 420,
    }),
    new Table({
      width: { size: coverTableColumnWidths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
      columnWidths: coverTableColumnWidths,
      layout: TableLayoutType.FIXED,
      alignment: AlignmentType.CENTER,
      borders: {
        top: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        bottom: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        left: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        right: { style: BorderStyle.SINGLE, size: 8, color: '000000' },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
        insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      },
      rows: metaRows.map(([label, value]) => new TableRow({
        children: [
          new TableCell({
            width: { size: coverTableColumnWidths[0], type: WidthType.DXA },
            margins: { top: 110, bottom: 110, left: 180, right: 180 },
            verticalAlign: VerticalAlign.CENTER,
            children: [paragraph([textRun(label, { font: '楷体_GB2312', bold: true, size: 26, color: '000000', cleanMarkdown: true })], projectManagementParagraphOptions({ alignment: AlignmentType.CENTER }))],
          }),
          new TableCell({
            width: { size: coverTableColumnWidths[1], type: WidthType.DXA },
            margins: { top: 110, bottom: 110, left: 220, right: 220 },
            verticalAlign: VerticalAlign.CENTER,
            children: [paragraph([textRun(value, { font: '仿宋_GB2312', size: 26, color: '000000', cleanMarkdown: true })], projectManagementParagraphOptions())],
          }),
        ],
      })),
    }),
    paragraph([textRun('请在 Word/WPS 中更新目录域后定稿归档', { font: '仿宋_GB2312', size: 22, color: '666666', cleanMarkdown: true })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      before: 360,
      after: 0,
    }),
  ];
}

function createPresalesProposalCover(payload = {}) {
  const profile = payload.project_profile || payload.projectProfile || {};
  const documentTitle = payload.document_title || payload.documentTitle || payload.project_name || '售前方案';
  const projectName = profile.projectName || payload.project_name || '待确认';
  const customerName = profile.customerName || profile.clientName || '待确认';
  const industry = profile.industry || '待确认';
  const currentStage = profile.currentStage || '待确认';
  const owner = profile.owner || '待确认';
  const exportDate = new Date().toLocaleDateString('zh-CN');
  const metaRows = [
    ['项目名称', projectName],
    ['客户名称', customerName],
    ['行业领域', industry],
    ['当前阶段', currentStage],
    ['负责人', owner],
    ['编制单位', '禹都AI解决方案助手'],
    ['保密级别', '内部资料'],
    ['导出日期', exportDate],
  ];
  const coverTableColumnWidths = [2200, 5400];

  return [
    paragraph([textRun('售前方案', { font: '黑体', bold: true, size: 52, color: '000000', cleanMarkdown: true })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      before: 620,
      after: 260,
    }),
    paragraph([textRun(documentTitle, { font: '宋体', bold: true, size: 34, color: '000000', cleanMarkdown: true })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      after: 460,
    }),
    new Table({
      width: { size: coverTableColumnWidths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
      columnWidths: coverTableColumnWidths,
      layout: TableLayoutType.FIXED,
      alignment: AlignmentType.CENTER,
      borders: {
        top: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
        bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
        left: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
        right: { style: BorderStyle.SINGLE, size: 6, color: '000000' },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
        insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      },
      rows: metaRows.map(([label, value]) => new TableRow({
        children: [
          new TableCell({
            width: { size: coverTableColumnWidths[0], type: WidthType.DXA },
            margins: { top: 110, bottom: 110, left: 180, right: 180 },
            verticalAlign: VerticalAlign.CENTER,
            children: [paragraph([textRun(label, { font: '宋体', bold: true, size: 24, color: '000000', cleanMarkdown: true })], projectManagementParagraphOptions({ alignment: AlignmentType.CENTER }))],
          }),
          new TableCell({
            width: { size: coverTableColumnWidths[1], type: WidthType.DXA },
            margins: { top: 110, bottom: 110, left: 220, right: 220 },
            verticalAlign: VerticalAlign.CENTER,
            children: [paragraph([textRun(value, { font: '宋体', size: 24, color: '000000', cleanMarkdown: true })], projectManagementParagraphOptions())],
          }),
        ],
      })),
    }),
  ];
}

// 目录缓存随正文实际写入顺序建立。Word 更新目录时会替换这些书签，
// 不能与暗标章节或评分应答表的定位书签共用。
function recordBidHeading(context, level, title, numbered, runs) {
  if (!context.toc || level > 4) return;
  const { counters, entries } = context.toc;
  let label = title;
  if (numbered) {
    counters.length = level;
    counters[level - 1] = (counters[level - 1] || 0) + 1;
    const { text: pattern, isLegalNumberingStyle } = headingNumberingDefinition(customHeadingStyle(context, level), level);
    const prefix = pattern.replace(/%([1-9])/g, (_, digit) => {
      const count = counters[Number(digit) - 1] || 1;
      const format = isLegalNumberingStyle ? LevelFormat.DECIMAL : headingNumberingFormat(customHeadingStyle(context, Number(digit)));
      return formatHeadingNumber(count, format);
    });
    label = (prefix + ' ' + title).trim();
  }
  const target = '_YdToc_' + (entries.length + 1);
  const key = 10000000 + entries.length;
  runs.unshift(new BookmarkStart(target, key));
  runs.push(new BookmarkEnd(key));
  entries.push({ label, target, level });
}

function createProjectManagementTocPage(bidContext) {
  const page = bidContext?.exportFormat?.page;
  let position = 9025;
  if (page) {
    const paper = PAPER_DIMENSIONS_MM[page.paper_size] || PAPER_DIMENSIONS_MM.a4;
    const width = page.orientation === 'landscape' ? paper.height : paper.width;
    const available = centimetersToTwips(width / 10 - page.margin_left_cm - page.margin_right_cm);
    position = Math.max(240, page.two_column ? Math.floor((available - 480) / 2) : available);
  }
  const contentChildren = (bidContext?.toc.entries || []).map(({ label, level, target }) => new Paragraph({
    style: 'TOC' + level,
    tabStops: [{ type: 'right', position, leader: 'dot' }],
    children: [new TextRun({ children: [label, new Tab()] }), new PageReference(target, { hyperlink: true })],
  }));
  return [
    paragraph([textRun('目录', { font: '宋体', bold: true, size: 36, color: '000000' })], {
      alignment: AlignmentType.CENTER,
      indent: { left: 0, right: 0, firstLine: 0 },
      after: 280,
    }),
    new TableOfContents('目录', {
      contentChildren,
      hyperlink: true,
      headingStyleRange: '1-4',
      useAppliedParagraphOutlineLevel: true,
      // docx 会把 stylesWithLevels 同时用于缓存段落。缓存套用 Heading 会让目录把自身收录为正文。
      stylesWithLevels: contentChildren.length ? undefined : [1, 2, 3, 4].map((level) => ({ styleName: `Heading${level}`, level })),
    }),
  ];
}

function projectManagementPageMargin() {
  return { top: 2098, right: 1475, bottom: 1890, left: 1587 };
}

function centeredPageNumberFooter(options = {}) {
  return new Footer({
    children: [
      paragraph([new TextRun({
        children: [PageNumber.CURRENT],
        font: options.font || 'Times New Roman',
        size: options.size || 18,
        color: '000000',
      })], {
        alignment: AlignmentType.CENTER,
        indent: { left: 0, right: 0 },
        tabStops: [],
        before: 0,
        after: 0,
      }),
    ],
  });
}

function emptyFooter() {
  return new Footer({
    children: [paragraph([textRun('')], {
      indent: { left: 0, right: 0 },
      tabStops: [],
      before: 0,
      after: 0,
    })],
  });
}

function customTemplateHeader(page) {
  if (!page?.header_enabled) return undefined;
  const chrome = page.header_footer_style;
  const accent = colorWithoutHash(page.chrome_accent_color, '536176');
  const bar = colorWithoutHash(page.chrome_bar_color, 'E8EEF5');
  return new Header({
    children: [paragraph([textRun(page.header_text || '', { font: page.header_font, size: pointsToHalfPoints(chineseSizeToPoints(page.header_size, 9)), color: colorWithoutHash(page.header_color, '536176') })], {
      alignment: docxAlignment(page.header_alignment, AlignmentType.CENTER),
      indent: { left: 0, right: 0, firstLine: 0 },
      before: 0,
      after: 0,
      ...(chrome === 'band' ? { shading: { type: ShadingType.CLEAR, fill: bar } } : {}),
      ...(chrome === 'frame' ? { border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: accent } } } : {}),
    })],
  });
}

function customTemplateFooter(page) {
  if (!page?.footer_enabled && !page?.page_number_enabled) return undefined;
  const chrome = page.footer_enabled ? page.header_footer_style : 'plain';
  const accent = colorWithoutHash(page.chrome_accent_color, '536176');
  const footerColor = colorWithoutHash(page.footer_color, '536176');
  const children = [];
  if (page.footer_enabled && page.footer_text) children.push(textRun(page.footer_text, { font: page.footer_font, size: pointsToHalfPoints(chineseSizeToPoints(page.footer_size, 9)), color: footerColor }));
  if (page.footer_enabled && page.footer_text && page.page_number_enabled) children.push(textRun('  ·  ', { size: 18, color: '666666' }));
  if (page.page_number_enabled) {
    const format = page.page_number_format || '{page}';
    const [prefix, suffix] = format.split('{page}');
    if (prefix) children.push(textRun(prefix, { font: page.footer_font, size: pointsToHalfPoints(chineseSizeToPoints(page.footer_size, 9)), color: footerColor }));
    children.push(new TextRun({ children: [PageNumber.CURRENT], font: page.footer_font || 'Times New Roman', size: pointsToHalfPoints(chineseSizeToPoints(page.footer_size, 9)), color: footerColor }));
    if (suffix) children.push(textRun(suffix, { font: page.footer_font, size: pointsToHalfPoints(chineseSizeToPoints(page.footer_size, 9)), color: footerColor }));
  }
  return new Footer({
    children: [paragraph(children, {
      alignment: docxAlignment(page.footer_alignment, AlignmentType.CENTER),
      indent: { left: 0, right: 0, firstLine: 0 },
      before: 0,
      after: 0,
      ...(chrome === 'band' ? { shading: { type: ShadingType.CLEAR, fill: accent } } : {}),
      ...(chrome === 'frame' ? { border: { top: { style: BorderStyle.SINGLE, size: 8, color: accent } } } : {}),
    })],
  });
}

function resolveCustomCoverText(value, payload) {
  return String(value || '')
    .replaceAll('{project_name}', String(payload.project_name || payload.projectName || '投标项目'))
    .replaceAll('{date}', new Date().toLocaleDateString('zh-CN'));
}

async function createCustomBidCover(payload, context) {
  const cover = context.exportFormat.cover;
  const alignment = docxAlignment(cover.alignment, AlignmentType.CENTER);
  const color = colorWithoutHash(cover.text_color, '000000');
  const children = [];

  if (cover.logo_path) {
    try {
      const loadedSource = await loadImage(cover.logo_path, context);
      const loaded = await normalizeImageForDocx(loadedSource);
      if (loaded?.buffer && loaded.type) {
        const dimensions = getSafeImageDimensions(loaded.buffer);
        const width = Math.max(38, Math.round(cover.logo_width_cm * 37.795));
        const height = Math.max(20, Math.round(width * (dimensions.height || width) / (dimensions.width || width)));
        children.push(paragraph([new ImageRun({ type: loaded.type, data: loaded.buffer, transformation: { width, height } })], {
          alignment,
          after: 720,
          indent: { left: 0, right: 0 },
        }));
      }
    } catch (error) {
      addWarning(context, `封面 Logo 未能导出：${error.message || '图片读取失败'}`);
    }
  }

  children.push(
    paragraph([textRun(resolveCustomCoverText(cover.project_name, payload), { font: cover.font, size: pointsToHalfPoints(chineseSizeToPoints(cover.project_name_size, 22)), color, bold: cover.bold })], { alignment, before: cover.logo_path ? 0 : 1600, after: 420, indent: { left: 0, right: 0 } }),
    paragraph([textRun(resolveCustomCoverText(cover.document_title, payload), { font: cover.font, size: pointsToHalfPoints(chineseSizeToPoints(cover.document_title_size, 42)), color, bold: cover.bold })], { alignment, after: 1800, indent: { left: 0, right: 0 } }),
  );

  for (const value of [cover.tenderer, cover.bidder, cover.compilation_date]) {
    const resolved = resolveCustomCoverText(value, payload);
    if (resolved) children.push(paragraph([textRun(resolved, { font: cover.font, size: pointsToHalfPoints(chineseSizeToPoints(cover.info_size, 14)), color, bold: cover.bold })], { alignment, after: 180, indent: { left: 0, right: 0 } }));
  }
  return children;
}

function createProjectManagementTocStyles() {
  return [1, 2, 3, 4].map((level) => ({
    id: `TOC${level}`,
    name: `TOC ${level}`,
    basedOn: 'Normal',
    next: 'Normal',
    semiHidden: true,
    unhideWhenUsed: true,
    paragraph: {
      spacing: { before: 0, after: 0, line: 420, lineRule: LineRuleType.EXACT },
      indent: { left: 0, right: 0, firstLine: 0, hanging: 0 },
      rightTabStop: 9350,
    },
    run: {
      font: '仿宋_GB2312',
      size: level === 1 ? 28 : 26,
      color: '000000',
    },
  }));
}

function createPresalesProposalTocStyles() {
  return [1, 2, 3, 4].map((level) => ({
    id: `TOC${level}`,
    name: `TOC ${level}`,
    basedOn: 'Normal',
    next: 'Normal',
    semiHidden: true,
    unhideWhenUsed: true,
    paragraph: {
      spacing: { before: 0, after: 0, line: 360, lineRule: LineRuleType.AUTO },
      indent: { left: 0, right: 0, firstLine: 0, hanging: 0 },
      tabStops: [],
    },
    run: {
      font: { ascii: '宋体', eastAsia: '宋体', hAnsi: '宋体' },
      size: 24,
      color: '000000',
    },
  }));
}

function tableBorders(optimized = false, projectManagementDocument = false, templateStyle = null) {
  if (projectManagementDocument) {
    return {
      top: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      left: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      right: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
    };
  }

  if (optimized) {
    const border = width => ({
      style: width ? BorderStyle.SINGLE : BorderStyle.NONE,
      size: Math.round(width * 8),
      color: templateStyle ? colorWithoutHash(templateStyle.border_color) : '000000',
    });
    const outer = border(templateStyle?.border_width ?? 1.5);
    const inner = border(templateStyle?.inner_border_width ?? 0.5);
    return { top: outer, bottom: outer, left: outer, right: outer, insideHorizontal: inner, insideVertical: inner };
  }

  return {
    top: { style: BorderStyle.SINGLE, size: 1, color: 'DCDFF6' },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: 'DCDFF6' },
    left: { style: BorderStyle.SINGLE, size: 1, color: 'DCDFF6' },
    right: { style: BorderStyle.SINGLE, size: 1, color: 'DCDFF6' },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E8EDF6' },
    insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E8EDF6' },
  };
}

function tableColumnWidths(columnCount) {
  const safeCount = Math.max(1, columnCount || 1);
  const base = Math.floor(DOCX_TABLE_WIDTH_TWIPS / safeCount);
  const widths = Array.from({ length: safeCount }, () => base);
  widths[widths.length - 1] += DOCX_TABLE_WIDTH_TWIPS - (base * safeCount);
  return widths;
}

function tableCellWidth(columnSpan, totalColumns) {
  const safeTotal = Math.max(1, totalColumns || 1);
  const safeSpan = Math.max(1, columnSpan || 1);
  return Math.round((DOCX_TABLE_WIDTH_TWIPS * safeSpan) / safeTotal);
}

function templateGrid(context, count) {
  if (!context.customTemplateEnabled) return null;
  const { page, table } = context.exportFormat;
  return tableGeometry(table, contentArea(page, PAPER_DIMENSIONS_MM[page.paper_size]), count);
}

function createTableCell({ children, grid, columnIndex, rowSpan, isHeader = false, columnSpan = 1, totalColumns = 1, optimized = false, projectManagementDocument = false, templateStyle = null, templateCellStyle = null }) {
  const safeSpan = Math.max(1, columnSpan || 1);
  return new TableCell({
    children,
    shading: isHeader && templateStyle?.header_fill === false ? undefined : templateCellStyle
      ? { type: ShadingType.CLEAR, fill: colorWithoutHash(templateCellStyle.background_color, 'FFFFFF') }
      : isHeader && !optimized && !projectManagementDocument ? { type: ShadingType.CLEAR, fill: 'F1F6FF' } : undefined,
    margins: projectManagementDocument
      ? { top: 80, bottom: 80, left: 100, right: 100 }
      : templateStyle
        ? { top: pointsToTwips(templateStyle.cell_vertical_padding_pt), bottom: pointsToTwips(templateStyle.cell_vertical_padding_pt), left: pointsToTwips(templateStyle.cell_padding_pt), right: pointsToTwips(templateStyle.cell_padding_pt) }
        : { top: 120, bottom: 120, left: 140, right: 140 },
    rowSpan: rowSpan > 1 ? rowSpan : undefined,
    columnSpan: safeSpan > 1 ? safeSpan : undefined,
    width: grid ? (grid.width ? {
      size: grid.columns.slice(columnIndex, columnIndex + safeSpan).reduce((sum, w) => sum + w, 0),
      type: WidthType.DXA,
    } : undefined) : { size: tableCellWidth(safeSpan, totalColumns), type: WidthType.DXA },
    verticalAlign: templateStyle ? templateStyle.vertical_alignment : optimized || projectManagementDocument ? VerticalAlign.CENTER : undefined,
  });
}

function createContentRow(cells, grid, style, header, keepShortRow, rowCount) {
  // 模板允许断行时，长表仍优先整行换页，超长内容可拆分。明确禁止断行的模板维持原设置。
  const keepTogether = style ? !style.allow_row_split || (rowCount >= 8 && keepShortRow) : keepShortRow;
  return new TableRow({
    children: cells,
    height: grid?.row ? { value: grid.row, rule: style.row_rule } : undefined,
    tableHeader: header && style?.repeat_header !== false || undefined,
    cantSplit: keepTogether || undefined,
  });
}

function createDocxTable(rows, columnCount, options = {}) {
  const optimized = Boolean(options.optimized);
  const projectManagementDocument = Boolean(options.projectManagementDocument);
  const { grid, templateStyle } = options;
  return new Table({
    rows,
    // 兼容只接受五十分之一百分比整数的阅读器。docx 对数字参数会额外写入 %。
    width: grid ? { size: grid.width, type: grid.width ? WidthType.DXA : WidthType.AUTO } : { size: '5000', type: WidthType.PERCENTAGE },
    // 自动表宽时省略列宽，避免 docx 默认给每列写入 100 twips。
    columnWidths: grid ? (grid.width ? grid.columns : Array(columnCount).fill(undefined)) : tableColumnWidths(columnCount),
    layout: (grid ? !grid.width : optimized || projectManagementDocument) ? TableLayoutType.AUTOFIT : TableLayoutType.FIXED,
    indent: templateStyle ? { size: 0, type: WidthType.DXA } : undefined,
    alignment: templateStyle ? docxAlignment(templateStyle.alignment) : projectManagementDocument ? AlignmentType.CENTER : undefined,
    borders: tableBorders(optimized, projectManagementDocument, options.templateStyle),
  });
}

function isMarkdownTableRowLine(line) {
  return /^\s*\|.*\|\s*$/.test(String(line || ''));
}

function isMarkdownTableDelimiterLine(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(String(line || ''));
}

function splitMarkdownTableCells(line) {
  let source = String(line || '').trim();
  if (!source.includes('|')) {
    return [];
  }
  if (source.startsWith('|')) {
    source = source.slice(1);
  }
  if (source.endsWith('|')) {
    source = source.slice(0, -1);
  }

  const cells = [];
  let current = '';
  let escaped = false;
  for (const char of source) {
    if (char === '|' && !escaped) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
    escaped = char === '\\' && !escaped;
  }
  cells.push(current.trim());
  return cells;
}

function isMarkdownTableDelimiterCell(cell) {
  return /^:?-{3,}:?$/.test(String(cell || '').trim());
}

function markdownTableRowIndent(line) {
  const match = /^(\s*)\|/.exec(String(line || ''));
  return match ? match[1] : '';
}

function formatMarkdownTableRow(cells, indent = '') {
  return `${indent}| ${cells.map((cell) => String(cell || '').trim()).join(' | ')} |`;
}

function expandCompressedMarkdownTableRows(headerLine, nextLine) {
  if (!isMarkdownTableRowLine(headerLine) || !isMarkdownTableRowLine(nextLine)) {
    return null;
  }

  const headerCells = splitMarkdownTableCells(headerLine);
  const nextCells = splitMarkdownTableCells(nextLine);
  const columnCount = headerCells.length;
  if (columnCount < 2 || nextCells.length <= columnCount) {
    return null;
  }

  const delimiterCells = nextCells.slice(0, columnCount);
  if (!delimiterCells.every(isMarkdownTableDelimiterCell)) {
    return null;
  }

  // 模型有时会把分隔行和后续数据行压成同一行，这里按表头列数拆回 GFM 表格。
  const indent = markdownTableRowIndent(headerLine);
  const lines = [formatMarkdownTableRow(headerCells, indent), formatMarkdownTableRow(delimiterCells, indent)];
  const remainingCells = nextCells.slice(columnCount);
  while (remainingCells.length) {
    if (remainingCells.length > columnCount && !remainingCells[0] && remainingCells.length % columnCount !== 0) {
      remainingCells.shift();
      continue;
    }
    const rowCells = remainingCells.splice(0, columnCount);
    if (rowCells.some((cell) => String(cell || '').trim())) {
      lines.push(formatMarkdownTableRow(rowCells, indent));
    }
  }

  return lines;
}

function expandInlineMarkdownTableRows(line) {
  const source = String(line || '');
  if (!/\|\s*:?-{3,}:?\s*\|/.test(source)) {
    return [source];
  }

  const firstPipeIndex = source.indexOf('|');
  if (firstPipeIndex < 0) {
    return [source];
  }

  const prefix = source.slice(0, firstPipeIndex);
  const isIndentedTableLine = /^\s*$/.test(prefix);
  const tableText = source.slice(firstPipeIndex).trim();
  const tableRows = tableText
    .replace(/\|\s+\|/g, '|\n|')
    .split('\n')
    .map((row) => row.trim())
    .filter(Boolean);

  if (isIndentedTableLine) {
    return tableRows.map((row) => `${prefix}${row}`);
  }

  return [prefix.trimEnd(), ...tableRows];
}

function normalizeMarkdownTablesForDocx(content) {
  // 代码围栏中的竖线、缩进和换行属于原文，不能作为压缩表格进行展开。
  let fence = null;
  const expandedLines = String(content || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .flatMap((line) => {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (marker) {
        if (!fence) fence = { character: marker[1][0], length: marker[1].length };
        else if (marker[1][0] === fence.character && marker[1].length >= fence.length) fence = null;
        return [line];
      }
      return fence ? [line] : expandInlineMarkdownTableRows(line);
    });
  const lines = [];
  fence = null;

  for (let index = 0; index < expandedLines.length; index += 1) {
    const line = expandedLines[index];
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (marker) {
      if (!fence) fence = { character: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.character && marker[1].length >= fence.length) fence = null;
      lines.push(line);
      continue;
    }
    if (fence) {
      lines.push(line);
      continue;
    }
    const nextLine = expandedLines[index + 1] || '';
    const compressedTableRows = expandCompressedMarkdownTableRows(line, nextLine);
    const startsCompressedTable = Boolean(compressedTableRows);
    const startsTable = isMarkdownTableRowLine(line) && isMarkdownTableDelimiterLine(nextLine);
    const previousLine = lines[lines.length - 1] || '';

    if ((startsTable || startsCompressedTable) && previousLine.trim() && !isMarkdownTableRowLine(previousLine)) {
      lines.push('');
    }
    if (compressedTableRows) {
      lines.push(...compressedTableRows);
      index += 1;
      continue;
    }
    lines.push(line);
  }

  return lines.join('\n');
}

function createListReference(context, ordered) {
  if (!context.numberingReferences) {
    context.numberingReferences = [];
  }
  context.numberingIndex = (context.numberingIndex || 0) + 1;
  const reference = `${NUMBERING_REFERENCE_PREFIX}-${context.numberingIndex}`;
  context.numberingReferences.push({
    reference,
    ordered,
    style: ordered
      ? context.customTemplateEnabled ? context.exportFormat.body_text.ordered_list_style : 'decimal-dot'
      : context.customTemplateEnabled ? context.exportFormat.body_text.list_style : 'disc',
  });
  return reference;
}

function createOrderedListReference(context) {
  return createListReference(context, true);
}

function createUnorderedListReference(context) {
  return createListReference(context, false);
}

function customListIndent(context) {
  const indentChars = Number(context?.exportFormat?.body_text?.list_indent_chars);
  const left = Math.max(0, Math.round((Number.isFinite(indentChars) ? indentChars : 2) * 240));
  return { left, hanging: Math.min(240, left), right: 0 };
}

function orderedListNumbering(style, level) {
  const placeholder = `%${level + 1}`;
  const definitions = {
    'decimal-dot': { format: LevelFormat.DECIMAL, text: `${placeholder}.` },
    'decimal-paren': { format: LevelFormat.DECIMAL, text: `${placeholder})` },
    'decimal-full-paren': { format: LevelFormat.DECIMAL, text: `（${placeholder}）` },
    'chinese-dot': { format: LevelFormat.CHINESE_COUNTING, text: `${placeholder}、` },
    'chinese-paren': { format: LevelFormat.CHINESE_COUNTING, text: `（${placeholder}）` },
    'lower-alpha': { format: LevelFormat.LOWER_LETTER, text: `${placeholder}.` },
    'upper-alpha': { format: LevelFormat.UPPER_LETTER, text: `${placeholder}.` },
    'lower-roman': { format: LevelFormat.LOWER_ROMAN, text: `${placeholder}.` },
    'upper-roman': { format: LevelFormat.UPPER_ROMAN, text: `${placeholder}.` },
  };
  return definitions[style] || definitions['decimal-dot'];
}

function unorderedListNumbering(style, level) {
  const symbols = {
    disc: '•',
    circle: '○',
    square: '■',
    diamond: '◆',
    dash: '—',
    check: '✓',
    arrow: '➢',
    sparkle: '✧',
  };
  return { format: LevelFormat.BULLET, text: symbols[style] || symbols.disc, level };
}

function headingStyleId(level) {
  return `Heading${Math.max(1, Math.min(9, Number(level) || 1))}`;
}

function headingNumberingLevel(level) {
  return Math.max(0, Math.min(8, (Number(level) || 1) - 1));
}

// 只去除明确的编号前缀，保留“一体化”“2026年度”等标题的首字。
const HEADING_PREFIX = /^(?!\d{4}\s*年)(?:(?:\d+(?:[.．]\d+)*|[一二三四五六七八九十]+)(?:[、)）]|[.．](?!\d)|\s+)|[（(](?:\d+|[一二三四五六七八九十]+)[）)]|第[一二三四五六七八九十百\d]+[章节篇卷])\s*/;

function unnumberedHeading(value) {
  return value.trim().replace(HEADING_PREFIX, '') || value;
}

// 编号和分隔空格可能被加粗、链接等拆开。按可见文字计算前缀长度，
// 仅裁掉前缀所在的行内节点，让 Word 正文和目录使用同一份标题。
function unnumberedHeadingChildren(node) {
  const text = nodeText(node);
  const prefix = text.match(HEADING_PREFIX)?.[0];
  if (!prefix || prefix.length === text.length) return node.children;
  let remaining = prefix.length;
  function trim(nodes) {
    return nodes.flatMap(child => {
      if (!remaining) return [child];
      if (child.type === 'text' || child.type === 'inlineCode') {
        const value = child.value.slice(remaining);
        remaining -= child.value.length - value.length;
        return value ? [{ ...child, value }] : [];
      }
      if (!child.children) return [child];
      const children = trim(child.children);
      return children.length ? [{ ...child, children }] : [];
    });
  }
  return trim(node.children);
}

function stripLeadingNumbering(value) {
  return String(value || '')
    .replace(/^\s*(?:\d+(?:\.\d+)*|[（(]?\d+[）)]|[一二三四五六七八九十]+)[、.)．]?\s*/, '')
    .trim();
}

function isNumberedBodyParagraph(value) {
  return /^\s*(?:\d+[、.)．]|[（(]\d+[）)]|[一二三四五六七八九十]+[、.)．]|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]|[-–—•·●◆◇■□])\s*/.test(String(value || ''));
}

function isInlineNumberedHeading(node) {
  const firstChild = node?.children?.[0];
  return firstChild?.type === 'strong'
    && node.children.length > 1
    && isNumberedBodyParagraph(nodeText(firstChild));
}

function isMarkdownBreakNode(node) {
  return node?.type === 'break'
    || (node?.type === 'html' && /^<br\s*\/?\s*>$/i.test(String(node.value || '').trim()));
}

function trimMarkdownBreakNodes(nodes = []) {
  const source = Array.isArray(nodes) ? nodes : [];
  let start = 0;
  let end = source.length;
  while (start < end && isMarkdownBreakNode(source[start])) start += 1;
  while (end > start && isMarkdownBreakNode(source[end - 1])) end -= 1;
  return source.slice(start, end);
}

function splitInlineNumberedHeading(node) {
  const children = trimMarkdownBreakNodes(node?.children || []);
  if (!children.length) return null;
  const breakIndex = children.findIndex(isMarkdownBreakNode);
  if (breakIndex > 0) {
    const headingChildren = children.slice(0, breakIndex);
    const headingText = nodeText({ children: headingChildren }).trim();
    if (isNumberedBodyParagraph(headingText) && headingText.length <= 120) {
      return { headingChildren, bodyChildren: trimMarkdownBreakNodes(children.slice(breakIndex + 1)) };
    }
  }
  if (isInlineNumberedHeading({ ...node, children })) {
    return { headingChildren: [children[0]], bodyChildren: trimMarkdownBreakNodes(children.slice(1)) };
  }
  return null;
}

function isManualFigureCaptionText(value) {
  return /^\s*图\s*(?:\d+\s*)?[：:、.．]\s*\S+/.test(String(value || '').trim())
    || /^\s*图\s+\d+\s+\S+/.test(String(value || '').trim());
}

function isManualTableCaptionText(value) {
  return /^\s*表\s*(?:\d+\s*)?[：:、.．]\s*\S+/.test(String(value || '').trim())
    || /^\s*表\s+\d+\s+\S+/.test(String(value || '').trim());
}

function captionStyle(context = {}, type = 'figure') {
  if (!context.customTemplateEnabled) return null;
  return type === 'table' ? context.exportFormat?.table : context.exportFormat?.image;
}

function captionTextRun(value, context = {}, type = 'figure') {
  const imageStyle = captionStyle(context, type);
  return textRun(value, {
    font: imageStyle?.caption_font || '黑体',
    size: imageStyle ? pointsToHalfPoints(chineseSizeToPoints(imageStyle.caption_size, 10.5)) : 21,
    bold: imageStyle?.caption_bold,
    italics: imageStyle?.caption_italic,
    color: '000000',
  });
}

function summarizeCaptionName(value, fallback = '') {
  const cleaned = stripLeadingNumbering(value)
    .replace(/^(?:图|表)\s*\d*\s*[：:、.．]?\s*/g, '')
    .replace(/\[[^\]]*]/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(/\s+/g, '')
    .replace(/[，,。；;：:、.．]+$/g, '')
    .trim();
  const source = cleaned || fallback;
  if (!source) return '';

  const sentence = source.split(/[，,。；;：:、.．]/).find((part) => part.trim()) || source;
  const compact = sentence
    .replace(/^(?:关于|针对|用于|展示|说明|体现|呈现)/, '')
    .replace(/(?:示意图|架构图|拓扑图|流程图|统计表|汇总表|清单表|明细表)$/, '')
    .trim() || sentence;
  const maxLength = 14;
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact;
}

function normalizeCaptionSource(value) {
  return stripLeadingNumbering(value)
    .replace(/^(?:图|表)\s*\d*\s*[：:、.．]?\s*/g, '')
    .replace(/\[[^\]]*]/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/（[^）]*）/g, '')
    .replace(/[“”"']/g, '')
    .replace(/\s+/g, '')
    .replace(/[，,。；;：:、.．]+$/g, '')
    .trim();
}

function simplifyTableCaptionCandidate(value) {
  let text = normalizeCaptionSource(value);
  if (!text) return '';

  text = text
    .replace(/^(?:以下|下面|本文|本节|本章|此处|通过|针对|关于|用于|展示|说明|体现|呈现|列出|梳理)/, '')
    .replace(/(?:如下表所示|如下表|见下表|如下|所示|如下：|见表.*)$/g, '')
    .replace(/(?:的)?(?:主要)?(?:内容|情况|信息|数据|列表|清单)$/g, '')
    .replace(/(?:进行|用于|采用|包括|包含|提供|如下)$/g, '')
    .replace(/^的+/, '')
    .trim();

  const phraseMatches = [
    /([\u4e00-\u9fa5A-Za-z0-9]{2,18}(?:网络区域|资源配置|区域参数|技术参数|功能参数|性能指标|服务清单|配置清单|参数配置|指标统计|明细汇总|对比分析))/,
    /([\u4e00-\u9fa5A-Za-z0-9]{2,18}(?:参数|指标|配置|清单|明细|统计|汇总|对比|列表))/,
  ];
  for (const matcher of phraseMatches) {
    const match = matcher.exec(text);
    if (match?.[1]) {
      text = match[1];
      break;
    }
  }

  text = text
    .replace(/(?:表格|表单|表)$/g, '')
    .replace(/(?:如下表|见下表).*$/g, '')
    .trim();

  if (!text) return '';
  const maxLength = 12;
  const compact = text.length > maxLength ? text.slice(0, maxLength) : text;
  return /(?:表|清单|列表)$/.test(compact) ? compact : `${compact}表`;
}

function rememberParagraphText(context, value) {
  const text = compactText(value || '', 90);
  if (!text) return;
  // 原稿重排或已填好的落款可能只有角色和姓名，不一定含“签字”“盖章”。
  if (context.bidLayout && !context.hasSignatureFields && hasBidSignatureLabel(text)) context.hasSignatureFields = true;
  context.lastParagraphText = text;
  const recent = Array.isArray(context.recentParagraphTexts) ? context.recentParagraphTexts : [];
  recent.push(text);
  context.recentParagraphTexts = recent.slice(-5);
}

function nextCaptionSequence(context, type) {
  if (type === 'table') {
    context.tableCaptionIndex = (context.tableCaptionIndex || 0) + 1;
    return {
      label: '表',
      identifier: WORD_OPTIMIZATION_TABLE_SEQ_ID,
      cachedValue: String(context.tableCaptionIndex),
    };
  }

  context.figureCaptionIndex = (context.figureCaptionIndex || 0) + 1;
  return {
    label: '图',
    identifier: WORD_OPTIMIZATION_FIGURE_SEQ_ID,
    cachedValue: String(context.figureCaptionIndex),
  };
}

function createCaptionParagraph(context, type, name, fallback = '', originalTitle, numbering, previous) {
  const chapter=type==='figure' && numbering==='chapter' ? context.figureChapter||1 : 0;
  const sequence=chapter?{label:'图',identifier:WORD_OPTIMIZATION_FIGURE_SEQ_ID+'C'+chapter,
    cachedValue:String(context.chapterFigureCount=(context.chapterFigureCount||0)+1)}:nextCaptionSequence(context,type);
  const prefix=chapter?chapter+'-':'';
  context.references?.caption(sequence.label, prefix + sequence.cachedValue, previous);
  const captionName = originalTitle ?? summarizeCaptionName(name, fallback);
  if (type === 'figure') context.figureEntries?.push(`${sequence.label} ${prefix}${sequence.cachedValue}  ${captionName}`);
  const style = captionStyle(context, type);
  const sequenceField = new SimpleField(`SEQ ${sequence.identifier} \\* ARABIC \\* MERGEFORMAT`);
  sequenceField.addChildElement(captionTextRun(sequence.cachedValue, context, type));
  return paragraph([
    captionTextRun(`${sequence.label} ${prefix}`, context, type),
    sequenceField,
    ...(captionName ? [captionTextRun(` ${captionName}`, context, type)] : []),
  ], {
    optimized: true,
    keepNext: context.bidLayout && type === 'table' ? true : undefined,
    keepLines: context.bidLayout || undefined,
    alignment: style ? docxAlignment(style.caption_alignment, AlignmentType.CENTER) : AlignmentType.CENTER,
    indent: { left: 0, right: 0 },
    tabStops: [],
    run: {
      font: style?.caption_font || '黑体',
      size: style ? pointsToHalfPoints(chineseSizeToPoints(style.caption_size, 10.5)) : 21,
      color: '000000',
    },
  });
}

function inferTableCaptionName(context) {
  const recentTexts = [
    ...(Array.isArray(context.recentParagraphTexts) ? context.recentParagraphTexts : []),
    context.lastParagraphText || '',
  ].filter(Boolean);
  for (const text of recentTexts.slice(-5).reverse()) {
    if (/表|清单|列表|汇总|参数|指标|配置|明细|统计|对比|区域|网络/.test(text)) {
      const captionName = simplifyTableCaptionCandidate(text);
      if (captionName) {
        return captionName;
      }
    }
  }
  return '数据表';
}

function inferMarkdownTableCaptionName(node, context) {
  const contextualName = inferTableCaptionName(context);
  if (contextualName !== '数据表') {
    return contextualName;
  }

  const firstRow = node.children?.[0];
  const headerText = (firstRow?.children || [])
    .map((cell) => nodeText(cell))
    .filter(Boolean)
    .join(' ');
  return simplifyTableCaptionCandidate(headerText) || summarizeCaptionName(headerText, '数据表') || '数据表';
}

function imageTypeFromMime(mime) {
  if (!mime) return null;
  if (mime.includes('png')) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('bmp')) return 'bmp';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('svg')) return 'svg';
  return null;
}

function imageTypeFromPath(filePath) {
  const ext = path.extname(filePath || '').toLowerCase().replace('.', '');
  if (ext === 'jpeg') return 'jpg';
  return ['png', 'jpg', 'gif', 'bmp', 'webp', 'svg'].includes(ext) ? ext : null;
}

function registerCanvasCjkFonts() {
  if (canvasCjkFontsRegistered) return;
  canvasCjkFontsRegistered = true;

  const fontCandidates = process.platform === 'darwin'
    ? [
        '/System/Library/Fonts/STHeiti Medium.ttc',
        '/System/Library/Fonts/Hiragino Sans GB.ttc',
        '/System/Library/Fonts/Supplemental/Songti.ttc',
        '/System/Library/Fonts/STHeiti Light.ttc',
      ]
    : process.platform === 'win32'
      ? [
          'C:\\Windows\\Fonts\\msyh.ttc',
          'C:\\Windows\\Fonts\\simhei.ttf',
          'C:\\Windows\\Fonts\\simsun.ttc',
        ]
      : [
          '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
          '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
          '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
        ];

  for (const fontPath of fontCandidates) {
    try {
      if (fs.existsSync(fontPath) && GlobalFonts.registerFromPath(fontPath, CANVAS_CJK_FONT_ALIAS)) {
        return;
      }
    } catch (error) {
      console.warn('[export-word] register CJK font failed', fontPath, error);
    }
  }
}

function parseSvgDeclarations(value) {
  const declarations = {};
  for (const declaration of String(value || '').split(';')) {
    const [rawKey, ...rawValue] = declaration.split(':');
    const key = String(rawKey || '').trim();
    const styleValue = rawValue.join(':').trim().replace(/\s*!important\s*$/i, '');
    if (key && styleValue) declarations[key] = styleValue;
  }
  return declarations;
}

function parseSvgClassStyles(svg) {
  const styles = {};
  const styleBlocks = String(svg || '').match(/<style[\s\S]*?<\/style>/gi) || [];
  for (const block of styleBlocks) {
    const css = block.replace(/<\/?style[^>]*>/gi, '');
    const classRules = css.matchAll(/\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}/g);
    for (const match of classRules) {
      const style = parseSvgDeclarations(match[2]);
      styles[match[1]] = { ...(styles[match[1]] || {}), ...style };
    }
  }
  return styles;
}

const SVG_PRESENTATION_PROPERTIES = new Set([
  'color',
  'fill',
  'fill-opacity',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'opacity',
  'stop-color',
  'stop-opacity',
  'stroke',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'text-anchor',
  'visibility',
]);

function inlineSvgClassStyles(svg) {
  const source = String(svg || '');
  const $ = cheerio.load(source, { xmlMode: true, decodeEntities: false });
  const originalInlineStyles = new Map();
  const stylesheetStyles = new Map();

  $('*').each((_index, element) => {
    originalInlineStyles.set(element, parseSvgDeclarations($(element).attr('style')));
  });

  $('style').each((_index, styleElement) => {
    const css = $(styleElement).html()?.replace(/\/\*[\s\S]*?\*\//g, '') || '';
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const declarations = parseSvgDeclarations(match[2]);
      if (!Object.keys(declarations).length) continue;
      for (const rawSelector of match[1].split(',')) {
        const selector = rawSelector.trim();
        if (!selector || selector.startsWith('@')) continue;
        try {
          $(selector).each((_elementIndex, element) => {
            stylesheetStyles.set(element, {
              ...(stylesheetStyles.get(element) || {}),
              ...declarations,
            });
          });
        } catch (error) {
          console.warn('[export-word] skip unsupported SVG CSS selector', selector, error?.message || String(error));
        }
      }
    }
  });

  $('*').each((_index, element) => {
    const merged = {
      ...(stylesheetStyles.get(element) || {}),
      ...(originalInlineStyles.get(element) || {}),
    };
    if (!Object.keys(merged).length) return;
    $(element).attr('style', Object.entries(merged).map(([key, value]) => `${key}:${value}`).join(';'));
    for (const [key, value] of Object.entries(merged)) {
      if (SVG_PRESENTATION_PROPERTIES.has(key) && !String(value).includes('var(')) {
        $(element).attr(key, value);
      }
    }
  });

  return $.xml();
}

function svgNumeric(value, fallback = 0) {
  const number = Number.parseFloat(String(value || ''));
  return Number.isFinite(number) ? number : fallback;
}

function svgElementStyle($, element, classStyles) {
  const fromClass = ($(element).attr('class') || '')
    .split(/\s+/)
    .filter(Boolean)
    .reduce((style, className) => ({ ...style, ...(classStyles[className] || {}) }), {});
  const inline = parseSvgDeclarations($(element).attr('style'));
  return { ...fromClass, ...inline };
}

function drawSvgTextOverlay(ctx, svg) {
  registerCanvasCjkFonts();
  const $ = cheerio.load(String(svg || ''), { xmlMode: true, decodeEntities: false });
  const classStyles = parseSvgClassStyles(svg);

  $('text').each((_index, element) => {
    const text = $(element).text();
    if (!text) return;

    const style = svgElementStyle($, element, classStyles);
    const size = svgNumeric($(element).attr('font-size') || style['font-size'], 14);
    const weight = String($(element).attr('font-weight') || style['font-weight'] || '500').trim();
    const fill = $(element).attr('fill') || style.fill || '#172a3a';
    const anchor = $(element).attr('text-anchor') || style['text-anchor'] || 'start';
    const x = svgNumeric($(element).attr('x'));
    const y = svgNumeric($(element).attr('y'));

    ctx.save();
    ctx.fillStyle = fill;
    ctx.font = `${weight} ${size}px "${CANVAS_CJK_FONT_ALIAS}", "Microsoft YaHei", "PingFang SC", Arial, sans-serif`;
    ctx.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
    ctx.restore();
  });
}

function pathPointPairs(d) {
  const numbers = String(d || '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
  const pairs = [];
  for (let index = 0; index < numbers.length - 1; index += 2) {
    pairs.push({ x: numbers[index], y: numbers[index + 1] });
  }
  return pairs;
}

function drawArrowhead(ctx, from, to, color) {
  if (!from || !to) return;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const size = 9;
  const spread = Math.PI / 7;
  const left = {
    x: to.x - size * Math.cos(angle - spread),
    y: to.y - size * Math.sin(angle - spread),
  };
  const right = {
    x: to.x - size * Math.cos(angle + spread),
    y: to.y - size * Math.sin(angle + spread),
  };
  ctx.save();
  ctx.fillStyle = color || '#2563eb';
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(left.x, left.y);
  ctx.lineTo(right.x, right.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSvgArrowheadOverlay(ctx, svg) {
  const $ = cheerio.load(String(svg || ''), { xmlMode: true, decodeEntities: false });
  $('[marker-end]').each((_index, element) => {
    const color = $(element).attr('stroke') || '#2563eb';
    if (element.name === 'line') {
      drawArrowhead(
        ctx,
        { x: svgNumeric($(element).attr('x1')), y: svgNumeric($(element).attr('y1')) },
        { x: svgNumeric($(element).attr('x2')), y: svgNumeric($(element).attr('y2')) },
        color,
      );
      return;
    }

    const pairs = pathPointPairs($(element).attr('d'));
    if (pairs.length >= 2) {
      drawArrowhead(ctx, pairs[pairs.length - 2], pairs[pairs.length - 1], color);
    }
  });
}

async function svgBufferToPngBuffer(buffer) {
  const svg = Buffer.isBuffer(buffer) ? buffer.toString('utf-8') : String(buffer || '');
  try {
    const preparedSvg = inlineSvgClassStyles(svg);
    const foreignObjectCount = (preparedSvg.match(/<foreignObject\b/gi) || []).length;
    if (foreignObjectCount) {
      console.warn('[export-word] SVG contains foreignObject labels; raster output may be incomplete', { foreignObjectCount });
    }
    // @napi-rs/canvas 在部分平台不会应用 SVG <style> 中的文字样式，
    // 先内联 class 样式并移除原文字节点，再由统一的 CJK 文字补绘逻辑绘制。
    const svgWithoutText = preparedSvg.replace(/<text\b[\s\S]*?<\/text>/gi, '');
    const image = await loadCanvasImage(Buffer.from(svgWithoutText, 'utf-8'));
    const width = Math.max(1, Math.round(image.width || 1));
    const height = Math.max(1, Math.round(image.height || 1));
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, width, height);
    drawSvgTextOverlay(context, preparedSvg);
    drawSvgArrowheadOverlay(context, preparedSvg);
    return canvas.toBuffer('image/png');
  } catch (error) {
    console.warn('[export-word] canvas SVG rasterization failed; falling back to Electron nativeImage', error?.message || String(error));
    // Electron 的 nativeImage 对部分包含复杂 CSS/marker 的 SVG 兼容性更好。
    // 只在 canvas 转换失败时兜底，避免影响现有 SVG 的文字和箭头增强逻辑。
    const image = nativeImage?.createFromBuffer ? nativeImage.createFromBuffer(Buffer.from(svg, 'utf-8')) : null;
    if (!image || image.isEmpty()) {
      throw error;
    }
    return image.toPNG();
  }
}

async function normalizeImageForDocx(loaded) {
  if (!loaded?.buffer || !loaded.type) {
    return loaded;
  }

  if (loaded.type === 'svg') {
    return { buffer: await svgBufferToPngBuffer(loaded.buffer), type: 'png' };
  }

  if (loaded.type !== 'webp' && loaded.type !== 'bmp') {
    return loaded;
  }

  const image = nativeImage?.createFromBuffer ? nativeImage.createFromBuffer(loaded.buffer) : null;
  if (!image || image.isEmpty()) {
    throw new Error(`${loaded.type.toUpperCase()} 图片转换失败`);
  }

  return { buffer: image.toPNG(), type: 'png' };
}

async function assertImageExportable(source) {
  const loaded = await loadImage(source);
  if (!loaded?.buffer || !loaded.type) {
    throw new Error('未找到可用图片数据');
  }
  const normalized = await normalizeImageForDocx(loaded);
  const dimensions = getSafeImageDimensions(normalized.buffer);
  if (normalized.type !== dimensions.type) {
    throw new Error(`图片格式与实际数据不一致（${normalized.type}/${dimensions.type}）`);
  }
  return dimensions;
}

function figureExportStyle(url){
  if (/^yibiao-asset:\/\/generated-images\/html-[\da-f-]{36}\.png$/.test(url)) {
    const file = resolveAssetImagePath(url)?.replace(/\.png$/,'.json');
    if (!file || !fs.existsSync(file)) return;
    try {
      const {numbering} = JSON.parse(fs.readFileSync(file,'utf8'));
      return {caption:'outside', numbering:numbering === 'chapter' ? 'chapter' : 'continuous'};
    } catch { return; }
  }
  if(!/^yibiao-asset:\/\/generated-images\/figure-[\da-f-]{36}\.png$/.test(url))return;
  const file=resolveAssetImagePath(url);
  return require('./bidFigure.cjs').metadata(file)?.draft?.style;
}

function resolveAssetImagePath(url) {
  if (!app?.getPath) return null;

  const assetUrl = new URL(url);
  const assetRoots = {
    'generated-images': getGeneratedImagesDir(app),
    'imported-images': getImportedImagesDir(app),
    'knowledge-images': getKnowledgeImageLibraryDir(app),
  };
  const rootDir = assetRoots[assetUrl.hostname];
  if (!rootDir) return null;

  const relativePath = decodeURIComponent(assetUrl.pathname.replace(/^\/+/, ''));
  if (!relativePath) return null;

  const baseDir = path.resolve(rootDir);
  const resolvedPath = path.resolve(baseDir, relativePath);
  if (resolvedPath !== baseDir && !resolvedPath.startsWith(`${baseDir}${path.sep}`)) {
    return null;
  }

  return assetUrl.hostname === 'imported-images' && !fs.existsSync(resolvedPath)
    ? findFeasibilityImportedImage(app, relativePath) || resolvedPath
    : resolvedPath;
}

async function loadImage(source, context = {}, options = {}) {
  const url = String(source || '').trim();
  if (!url) return null;

  const dataUrlMatch = /^data:([^;,]+);base64,(.+)$/i.exec(url);
  if (dataUrlMatch) {
    return {
      buffer: Buffer.from(dataUrlMatch[2], 'base64'),
      type: imageTypeFromMime(dataUrlMatch[1]),
    };
  }

  if (/^yibiao-asset:\/\//i.test(url)) {
    if (context.feasibilityProjectId && isReportVector(url)) assertProjectFigure(app, context.feasibilityProjectId, url);
    const assetPath = resolveAssetImagePath(url);
    if (!assetPath) return null;
    // 同一份投标文件中的重复插图共享原始字节。每次导出独立，避免复用上次的文件。
    const cache = context.assetCache;
    const cached = cache?.images.get(assetPath);
    if (cached) return cached;
    let buffer;
    try {
      buffer = await fs.promises.readFile(assetPath);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const loaded = {buffer, type: imageTypeFromPath(assetPath)};
    if (cache && buffer.length <= cache.remaining && cache.images.size < 256) {
      cache.images.set(assetPath, loaded);
      cache.remaining -= buffer.length;
    }
    return loaded;
  }

  if (/^https?:\/\//i.test(url)) {
    if (['example.com', 'example.org', 'example.net'].includes(new URL(url).hostname.toLowerCase())) {
      throw new Error('示例图片地址没有实际图片，请替换为本地图片');
    }
    const { response, arrayBuffer } = await fetchImageWithTimeout(url, options.timeoutMs || REMOTE_IMAGE_FETCH_TIMEOUT_MS);
    if (!response.ok) {
      throw new Error('图片下载失败，请检查图片来源');
    }
    const type = imageTypeFromMime(response.headers.get('content-type')) || imageTypeFromPath(new URL(url).pathname);
    return { buffer: Buffer.from(arrayBuffer), type };
  }

  const fileUrlPrefix = 'file://';
  const rawPath = url.startsWith(fileUrlPrefix) ? fileURLToPath(url) : url;
  const resolvedPath = path.isAbsolute(rawPath)
    ? rawPath
    : path.resolve(context.baseDir || process.cwd(), rawPath);

  if (!fs.existsSync(resolvedPath)) {
    return null;
  }

  return {
    buffer: fs.readFileSync(resolvedPath),
    type: imageTypeFromPath(resolvedPath),
  };
}

async function loadImageWithRetry(source, context = {}, options = {}) {
  const retryAttempts = Math.max(0, Number(options.retryAttempts) || 0);
  const retryDelayMs = Math.max(0, Number(options.retryDelayMs) || 0);
  let attempt = 0;

  while (attempt <= retryAttempts) {
    try {
      return await loadImage(source, context, options);
    } catch (error) {
      if (attempt >= retryAttempts) {
        throw error;
      }

      attempt += 1;
      if (typeof options.onRetry === 'function') {
        options.onRetry(attempt, error);
      }
      if (retryDelayMs > 0) {
        await delay(retryDelayMs * attempt);
      }
    }
  }

  return null;
}

function addMermaidExportWarning(context, index, detail) {
  const chapter = compactText(context.chapterTitle || '', 80);
  const location = chapter ? `「${chapter}」` : '';
  const message = `${location}第 ${index} 张 Mermaid 图未渲染：${compactText(detail || '未知错误', 120)}`;
  addWarning(context, message);
  return message;
}

async function imageRunFromNode(node, context, options = {}) {
  let loaded = null;
  const legacyMermaid = isLegacyMermaidImageUrl(node.url);
  const imageLabel = compactText(node.alt || (legacyMermaid ? 'Mermaid 图' : node.url) || '未知图片', 80);
  const mermaidIndex = legacyMermaid ? (context.convertedMermaidCount || 0) + 1 : 0;
  if (legacyMermaid) reportConversionProgress(context, `正在本地转换 Mermaid 图 ${mermaidIndex}/${context.stats?.mermaidCount || mermaidIndex}。`);
  const failedImage = (detail) => {
    if (options.throwOnFailure) throw new Error(detail);
    const message = legacyMermaid
      ? addMermaidExportWarning(context, mermaidIndex, detail)
      : `图片无法导出：${imageLabel}，${detail}`;
    if (!legacyMermaid) addWarning(context, message);
    return textRun(`[${message}]`, { color: 'C83220' });
  };
  try {
    if (legacyMermaid) {
      const code = decodeLegacyMermaidImageUrl(node.url);
      const dataUrl = await localImageRenderService.renderMermaidToDataUrl(code);
      loaded = await loadImage(dataUrl, context);
    } else {
      loaded = await loadImageWithRetry(node.url, context, options.loadRetry);
    }
  } catch (error) {
    return failedImage(compactText(error.message || '图片读取失败', 120));
  } finally {
    if (legacyMermaid) {
      context.convertedMermaidCount = mermaidIndex;
      reportConversionProgress(context, `Mermaid 图 ${mermaidIndex}/${context.stats?.mermaidCount || mermaidIndex} 已处理。`);
    }
  }
  if (!loaded?.buffer || !loaded.type) {
    return failedImage('未找到可用图片数据');
  }

  try {
    loaded = await normalizeImageForDocx(loaded);
  } catch (error) {
    return failedImage(error.message || '图片格式转换失败');
  }

  let size;
  try {
    size = getSafeImageDimensions(loaded.buffer);
  } catch (error) {
    return failedImage('图片尺寸识别失败');
  }
  const image = await fitWordImage(node, context, options, loaded, size, imageLabel);
  return new ImageRun({
    ...(image.svg ? { type: 'svg', data: image.svg, fallback: { type: 'png', data: image.buffer } }
      : { type: image.type, data: image.buffer }),
    transformation: { width:image.width, height:image.height },
    altText: { title: cleanText(node.alt || '图片'), description: cleanText(node.alt || '文档图片'), name:image.name },
  });
}

// 原稿中的行内图和追加段落共用字号补偿、重排及 Visio 登记逻辑。
async function fitWordImage(node, context, options, loaded, size, imageLabel) {
  const maxImageWidth = context.projectManagementDocumentEnabled
    ? PROJECT_MANAGEMENT_IMAGE_MAX_WIDTH
    : context.presalesProposalDocumentEnabled
      ? PRESALES_PROPOSAL_IMAGE_MAX_WIDTH
    : context.wordOptimizationEnabled
      ? Math.round(WORD_OPTIMIZATION_IMAGE_MAX_WIDTH * (context.customTemplateEnabled ? context.exportFormat.image.max_width_percent / 100 : 1))
      : MAX_IMAGE_WIDTH;
  const maxImageHeight = context.projectManagementDocumentEnabled
    ? PROJECT_MANAGEMENT_IMAGE_MAX_HEIGHT
    : context.presalesProposalDocumentEnabled
      ? PRESALES_PROPOSAL_IMAGE_MAX_HEIGHT
    : context.wordOptimizationEnabled
      ? WORD_OPTIMIZATION_IMAGE_MAX_HEIGHT
      : DEFAULT_IMAGE_MAX_HEIGHT;
  const sourceWidth = options.displaySize?.width || size.width || maxImageWidth;
  const sourceHeight = options.displaySize?.height || size.height || Math.round(maxImageWidth * 0.62);
  const isVisio = context.bidLayout && visioAsset.test(node.url);
  let widthLimit = isVisio ? Math.floor(VISIO_WIDTH_MM * 96 / 25.4) : maxImageWidth, heightLimit = isVisio ? Math.floor(222*96/25.4) : maxImageHeight;
  // 普通招投标文档采用 A4、四边 1 英寸页边距。原稿按分节版心，模板按纸张、分栏和图片上限。
  const a4 = PAPER_DIMENSIONS_MM.a4;
  const pixels = mm => Math.floor(mm * 96 / 25.4);
  let printWidth = context.fragmentWidth ?? pixels(a4.width - 50.8);
  let printHeight = context.fragmentHeight ?? pixels(a4.height - 50.8 - 25);
  if (context.bidLayout && context.customTemplateEnabled) {
    const page = context.exportFormat.page;
    const area = contentArea(page, PAPER_DIMENSIONS_MM[page.paper_size]);
    widthLimit = Math.max(1, Math.floor(area.width / 15 * context.exportFormat.image.max_width_percent / 100));
    printWidth = widthLimit;
    printHeight = Math.max(1, Math.floor((area.height - centimetersToTwips(2.5)) / 15));
    heightLimit = Math.min(heightLimit, printHeight);
  }
  const generated = context.bidLayout && /^yibiao-asset:\/\/generated-images\/figure-[\da-f-]{36}\.png$/.test(node.url);
  if (isVisio || generated) {
    if (context.fragmentWidth) widthLimit = Math.min(widthLimit, context.fragmentWidth);
    if (context.fragmentHeight) heightLimit = Math.min(heightLimit, context.fragmentHeight);
  }
  if (options.widthLimit) widthLimit = Math.min(widthLimit, options.widthLimit);
  function fit(w, h, limit = heightLimit) {
    const ratio = Math.min(1, widthLimit / w, limit / h);
    return { width:Math.round(w * ratio), height:Math.round(h * ratio) };
  }
  let { width, height } = fit(sourceWidth, sourceHeight);
  let svg;
  if (generated) {
    if (context.feasibilityProjectId) {
      // 只嵌入与生成记录和实际预览一致的本地图稿。旧版 Office 或丢失源文件时保留 PNG。
      try {
        svg = readReportSvg(app, context.feasibilityProjectId, node.url, loaded.buffer);
      } catch {
        addWarning(context, 'SVG 配图“' + imageLabel + '”的源文件缺失或已变更，已保留静态预览。');
      }
    }
    const { metadata, printCollaboration } = require('./bidFigure.cjs');
    const meta = metadata(resolveAssetImagePath(node.url));
    let metrics = meta?.metrics;
    if (metrics?.width && metrics.height && metrics.minText) {
      const points = () => metrics.minText * .75 * Math.min(width / metrics.width, height / metrics.height);
      if (points() < 8.95 && !options.displaySize && !options.widthLimit) {
        // 先按 9 磅所需的尺寸放大，仍不达标时才按消息顺序重排。
        const available = Math.min(printHeight, pixels(222));
        const requiredWidth = Math.ceil(9 * metrics.width / (.75 * metrics.minText));
        widthLimit = Math.min(printWidth, Math.max(widthLimit, requiredWidth));
        ({ width, height } = fit(sourceWidth, sourceHeight, available));
        if (points() < 8.95) {
          try {
            const print = await printCollaboration(meta.draft, widthLimit, available);
            if (print) {
              metrics = print.metrics;
              loaded = { type:'png', buffer:print.buffer };
              if (svg) svg = Buffer.from(print.svg, 'utf8');
              ({ width, height } = fit(metrics.width, metrics.height, available));
            }
          } catch (error) {
            console.warn('[bid:print] 配图重排失败，保留原图', error.message);
          }
        }
      }
      if (points() < 8.95) addWarning(context,'配图“'+imageLabel+'”按当前版式最小字号约 '+points().toFixed(1)+' 磅，请核对打印效果。');
    }
  }

  let name = cleanText(node.alt || 'image');
  if (isVisio) {
    try {
      const file = resolveAssetImagePath(node.url);
      const area = options.displaySize ? undefined : { width:widthLimit, height:heightLimit };
      const { layout, png, reflow } = await visioForWord(file, loaded.buffer, area);
      if (reflow) ({ width, height } = fit(png.readUInt32BE(16), png.readUInt32BE(20)));
      const drawing = registerVisio(context.visioObjects, file, png, width, height, layout);
      loaded = { type:'png', buffer:png };
      name = drawing.name;
      const points = drawing.pt * width * 25.4 / (96 * VISIO_WIDTH_MM);
      if (points < 8.95) addWarning(context, 'Visio 配图“' + imageLabel + '”在此版式下字号约为 ' + points.toFixed(1) + ' 磅，建议增大图片宽度或使用单栏。');
    } catch (error) {
      addWarning(context, '图片无法导出：' + imageLabel + '，' + error.message + '，已保留静态预览。');
    }
  }
  return { ...loaded, svg, name, width, height };
}

async function fitReplacementImage(url, alt, area, visioObjects, warnings) {
  const buffer = fs.readFileSync(resolveAssetImagePath(url));
  return fitWordImage({ url, alt }, {
    bidLayout:true, fragmentWidth:area?.width, fragmentHeight:area?.height, visioObjects, warnings,
  }, {}, { type:'png', buffer }, getSafeImageDimensions(buffer), cleanText(alt));

}

async function imageParagraphFromSource(source, alt, context, options = {}) {
  const alignment = context.customTemplateEnabled
    ? docxAlignment(context.exportFormat.image.alignment, AlignmentType.CENTER)
    : AlignmentType.CENTER;
  const keepNext = context.bidLayout && options.withCaption;
  return paragraph([await imageRunFromNode({ url: source, alt }, context, options)], {
    alignment, keepNext: keepNext || undefined,
    ...(context.bidLayout && { spacing: {before: 0, after: 80, line: 240, lineRule: LineRuleType.AUTO} }),
  });
}

function looksLikeTextDiagram(value) {
  const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim());
  if (lines.length < 4) return false;
  const boxGlyphs = (lines.join('').match(/[┌┐└┘├┤┬┴│─┼╭╮╰╯┏┓┗┛┣┫┳┻┃━]/g) || []).length;
  const structuralLines = lines.filter((line) => /(?:[-=_]{5,}|(?:\||│).*(?:\||│)|\bPhase\s*\d+)/i.test(line)).length;
  return boxGlyphs >= 4 || structuralLines >= 3;
}

function codeBlockParagraphs(value) {
  const codeLines = cleanText(value).replace(/\r\n?/g, '\n').split('\n');
  return codeLines.map((line, index) => paragraph([
    new TextRun({ text: line || ' ', font: 'Consolas', size: 18, color: '243048' }),
  ], {
    style: 'CodeBlock',
    alignment: AlignmentType.LEFT,
    spacing: { before: index === 0 ? 120 : 0, after: index === codeLines.length - 1 ? 120 : 0, line: 300, lineRule: LineRuleType.AUTO },
    shading: { type: ShadingType.CLEAR, fill: 'F6F9FF' },
    indent: { left: 260, right: 260, firstLine: 0 },
  }));
}

function renderTextDiagramToDataUrl(value) {
  registerCanvasCjkFonts();
  const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
  const fontSize = 18;
  const lineHeight = 28;
  const padding = 24;
  const measureCanvas = createCanvas(1, 1);
  const measureContext = measureCanvas.getContext('2d');
  measureContext.font = `${fontSize}px Consolas, "${CANVAS_CJK_FONT_ALIAS}", "Microsoft YaHei", monospace`;
  const contentWidth = Math.max(320, ...lines.map((line) => Math.ceil(measureContext.measureText(line || ' ').width)));
  const width = Math.min(8192, contentWidth + padding * 2);
  const height = Math.min(8192, Math.max(120, lines.length * lineHeight + padding * 2));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#f6f9ff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#243048';
  context.font = `${fontSize}px Consolas, "${CANVAS_CJK_FONT_ALIAS}", "Microsoft YaHei", monospace`;
  context.textBaseline = 'top';
  lines.forEach((line, index) => context.fillText(line, padding, padding + index * lineHeight));
  return `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`;
}

async function inlineRuns(nodes = [], context = {}, marks = {}) {
  const paragraphMarks = customBodyRunOptions(context, marks);
  const runs = [];

  for (const node of nodes) {
    // 加粗、斜体、链接会把同一行拆成多个节点，只有行首的编号需要归一化。
    marks = paragraphMarks.normalizeNumbering && runs.length && !(runs.at(-1) instanceof ExplicitLineBreak)
      ? { ...paragraphMarks, normalizeNumbering: false } : paragraphMarks;
    if (node.type === 'text') {
      const statusRuns = context.projectManagementDocumentEnabled
        ? (projectManagementLeadingStatusRuns(node.value, marks) || projectManagementInlineStatusRuns(node.value, marks))
        : null;
      runs.push(...(statusRuns || textRunsWithBreaks(node.value, { ...marks, bidLayout: context.bidLayout, references: context.references })));
    } else if (node.type === 'strong') {
      runs.push(...await inlineRuns(node.children, context, { ...marks, bold: true }));
    } else if (node.type === 'emphasis') {
      runs.push(...await inlineRuns(node.children, context, { ...marks, italics: true }));
    } else if (node.type === 'delete') {
      runs.push(...await inlineRuns(node.children, context, { ...marks, strike: true }));
    } else if (node.type === 'inlineCode') {
      runs.push(new TextRun({ text: cleanText(node.value), font: 'Consolas', size: 22, color: '155BD7' }));
    } else if (isMarkdownBreakNode(node)) {
      if (context.bidLayout || !marks.optimized) runs.push(new ExplicitLineBreak());
    } else if (node.type === 'html') {
      const $ = cheerio.load(String(node.value || ''), null, false);
      runs.push(...await htmlInlineRuns($, $.root().contents().toArray(), context, marks));
    } else if (node.type === 'link') {
      const children = await inlineRuns(node.children, context, { ...marks, color: '2174FD', underline: true });
      runs.push(new ExternalHyperlink({ link: node.url, children }));
    } else if (node.type === 'image') {
      runs.push(await imageRunFromNode(node, context));
    } else if (node.children) {
      runs.push(...await inlineRuns(node.children, context, marks));
    }
  }

  return runs;
}

function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text' || node.type === 'inlineCode') return String(node.value || '');
  return (node.children || []).map(nodeText).join('');
}

function isImageOnlyParagraph(node) {
  return (node.children || []).filter((child) => child.type !== 'text' || String(child.value || '').trim()).length === 1
    && (node.children || []).some((child) => child.type === 'image');
}

function isFigureCaptionParagraph(node) {
  return /^图[:：]/.test(nodeText(node).trim());
}

function htmlTagName(node) {
  return String(node?.name || '').toLowerCase();
}

function hasBlockHtmlChildren($, node) {
  return $(node).contents().toArray().some((child) => ['table', 'ul', 'ol', 'blockquote', 'pre', 'div', 'section', 'article', 'img'].includes(htmlTagName(child)));
}

async function htmlInlineRuns($, nodes = [], context = {}, marks = {}) {
  marks = customBodyRunOptions(context, marks);
  const runs = [];

  for (const node of nodes) {
    if (node.type === 'text') {
      runs.push(...textRunsWithBreaks(node.data || '', { ...marks, bidLayout: context.bidLayout, references: context.references }));
      continue;
    }

    if (node.type !== 'tag') {
      continue;
    }

    const tag = htmlTagName(node);
    if (tag === 'br') {
      if (context.bidLayout || !marks.optimized) runs.push(new ExplicitLineBreak());
    } else if (tag === 'strong' || tag === 'b') {
      runs.push(...await htmlInlineRuns($, $(node).contents().toArray(), context, { ...marks, bold: true }));
    } else if (tag === 'em' || tag === 'i') {
      runs.push(...await htmlInlineRuns($, $(node).contents().toArray(), context, { ...marks, italics: true }));
    } else if (tag === 'code') {
      runs.push(new TextRun({ text: cleanText($(node).text()), font: 'Consolas', size: 22, color: '155BD7' }));
    } else if (tag === 'a') {
      const href = $(node).attr('href') || '';
      const children = await htmlInlineRuns($, $(node).contents().toArray(), context, { ...marks, color: '2174FD', underline: true });
      if (href) {
        runs.push(new ExternalHyperlink({ link: href, children }));
      } else {
        runs.push(...children);
      }
    } else if (tag === 'img') {
      runs.push(await imageRunFromNode({ url: $(node).attr('src'), alt: $(node).attr('alt') || 'HTML 图片' }, context));
    } else {
      if (!['span', 'small', 'sub', 'sup', 'token'].includes(tag)) {
        addUnsupportedHtmlWarning(context, tag);
      }
      runs.push(...await htmlInlineRuns($, $(node).contents().toArray(), context, marks));
    }
  }

  return runs;
}

async function htmlTableCellParagraphs($, cellNode, context, marks, options) {
  const paragraphs = [];
  let inlineNodes = [];
  const flush = async () => {
    if (!inlineNodes.length) return;
    paragraphs.push(paragraph(await htmlInlineRuns($, inlineNodes, context, marks), options));
    inlineNodes = [];
  };
  const visit = async (nodes) => {
    for (const node of nodes) {
      if (['p', 'div'].includes(htmlTagName(node))) {
        await flush();
        const before = paragraphs.length;
        await visit($(node).contents().toArray());
        await flush();
        if (paragraphs.length === before) paragraphs.push(paragraph([], options));
      } else if (node.type !== 'text' || String(node.data || '').trim() || inlineNodes.length) inlineNodes.push(node);
    }
  };
  await visit($(cellNode).contents().toArray());
  await flush();
  return paragraphs.length ? paragraphs : [paragraph([], options)];
}

async function htmlTableToDocx($, tableNode, context) {
  const rows = [];
  const optimized = Boolean(context.wordOptimizationEnabled);
  const templateStyle = context.customTemplateEnabled ? context.exportFormat.table : null;
  const rowDescriptors = htmlTableRows($, tableNode);
  const maxColumns = Math.max(1, ...rowDescriptors.map((row) => row.columnCount));

  const grid = templateGrid(context, maxColumns);
  for (const row of rowDescriptors) {
    const cells = [];
    for (const cell of row.cells) {
      const { node: cellNode, columnIndex, rowSpan } = cell;
      const isHeader = templateStyle ? rows.length === 0 : htmlTagName(cellNode) === 'th' || (optimized && rows.length === 0);
      const templateCellStyle = templateStyle ? (isHeader ? templateStyle.header_row : columnIndex === 0 ? templateStyle.first_column : templateStyle.body_cell) : null;
      const remainingSpan = rowSpan === 1 && columnIndex + cell.columnSpan === row.columnCount ? maxColumns - row.columnCount : 0;
      cells.push(createTableCell({
        grid, columnIndex, rowSpan,
        children: await htmlTableCellParagraphs($, cellNode, context, {
          bold: isHeader,
          font: templateCellStyle?.font || (optimized && isHeader ? '黑体' : undefined),
          size: templateCellStyle ? pointsToHalfPoints(chineseSizeToPoints(templateCellStyle.size)) : undefined,
          color: templateCellStyle ? colorWithoutHash(templateCellStyle.text_color) : undefined,
          optimized,
        }, {
          after: optimized ? 0 : 80,
          ...optimizedTableCellParagraphOptions(optimized, templateStyle),
          keepNext: context.bidLayout && rows.length === 0 && isHeader ? true : undefined,
          alignment: templateCellStyle ? docxAlignment(templateCellStyle.alignment, AlignmentType.CENTER) : undefined,
        }),
        isHeader,
        columnSpan: cell.columnSpan + Math.max(0, remainingSpan),
        totalColumns: maxColumns,
        optimized,
        templateStyle,
        templateCellStyle,
      }));
    }
    const header = rows.length === 0 && (optimized || (context.bidLayout && row.cells.some(cell => htmlTagName(cell.node) === 'th')));
    const shortRow = row.cells.every(cell => $(cell.node).text().length <= 240 && $(cell.node).find('img,br,p').length < 5);
    rows.push(createContentRow(cells, grid, templateStyle, header, context.bidLayout && shortRow, rowDescriptors.length));
  }

  if (!rows.length) {
    return [];
  }

  const blocks = [];
  if (optimized) {
    if (!context.customTemplateEnabled || context.exportFormat.table.caption_enabled) {
      blocks.push(createCaptionParagraph(context, 'table', inferTableCaptionName(context), '数据表'));
    }
  }
  blocks.push(createDocxTable(rows, maxColumns, { grid, optimized, templateStyle }));
  return blocks;
}

async function htmlListToDocx($, listNode, context, options = {}) {
  const blocks = [];
  const ordered = htmlTagName(listNode) === 'ol';
  const customUnorderedDisabled = !ordered && context.customTemplateEnabled && context.exportFormat.body_text.list_style === 'none';
  const numberingReference = ordered
    ? createOrderedListReference(context)
    : context.customTemplateEnabled && !customUnorderedDisabled ? createUnorderedListReference(context) : null;

  for (const itemNode of $(listNode).children('li').toArray()) {
    const inlineNodes = $(itemNode).contents().toArray().filter((child) => !['ul', 'ol'].includes(htmlTagName(child)));
    const listOptions = numberingReference
      ? { numbering: { reference: numberingReference, level: Math.min(options.listLevel || 0, 2) } }
      : customUnorderedDisabled ? {} : { bullet: { level: Math.min(options.listLevel || 0, 2) } };
    blocks.push(paragraph(await htmlInlineRuns($, inlineNodes, context), {
      ...customBodyParagraphOptions(context),
      ...listOptions,
      indent: context.customTemplateEnabled ? customListIndent(context) : undefined,
    }));

    for (const childList of $(itemNode).children('ul,ol').toArray()) {
      blocks.push(...await htmlListToDocx($, childList, context, { ...options, listLevel: (options.listLevel || 0) + 1 }));
    }
  }

  return blocks;
}

async function htmlNodeToDocxBlocks($, node, context, options = {}) {
  if (node.type === 'text') {
    const text = String(node.data || '').trim();
    return text ? [paragraph([textRun(text)])] : [];
  }

  if (node.type !== 'tag') {
    return [];
  }

  const tag = htmlTagName(node);
  if (['p', 'div', 'section', 'article'].includes(tag)
    && !$(node).text().replace(/\u00a0/g, ' ').trim()
    && !$(node).find('img,table,ul,ol').length) {
    return [];
  }
  if (tag === 'table') {
    return htmlTableToDocx($, node, context);
  }
  if (tag === 'img') {
    const alt = $(node).attr('alt') || 'HTML 图片';
    const blocks = [await imageParagraphFromSource($(node).attr('src'), alt, context, {withCaption: context.autoFigureCaption})];
    if (context.wordOptimizationEnabled && (!context.customTemplateEnabled || context.exportFormat.image.caption_enabled)) {
      blocks.push(createCaptionParagraph(context, 'figure', alt, '图片'));
    }
    return blocks;
  }
  if (tag === 'ul' || tag === 'ol') {
    return htmlListToDocx($, node, context, options);
  }
  if (tag === 'blockquote') {
    return [paragraph(await htmlInlineRuns($, $(node).contents().toArray(), context, { color: '536176' }), {
      indent: { left: 360 },
      border: { left: { style: BorderStyle.SINGLE, size: 12, color: '2174FD' } },
      shading: { type: ShadingType.CLEAR, fill: 'F6F9FF' },
    })];
  }
  if (tag === 'pre') {
    return codeBlockParagraphs($(node).text());
  }
  if (tag === 'br') {
    return context.wordOptimizationEnabled ? [] : [paragraph([new ExplicitLineBreak()])];
  }
  if (['div', 'section', 'article'].includes(tag) && hasBlockHtmlChildren($, node)) {
    return htmlNodesToDocxBlocks($, $(node).contents().toArray(), context, options);
  }
  if (tag === 'p' && hasBlockHtmlChildren($, node)) {
    return htmlNodesToDocxBlocks($, $(node).contents().toArray(), context, options);
  }
  if (['p', 'div', 'section', 'article', 'span', 'small', 'sub', 'sup', 'token', 'strong', 'b', 'em', 'i', 'a', 'code'].includes(tag)) {
    const runs = await htmlInlineRuns($, $(node).contents().toArray(), context);
    const caption = /^图[:：]/.test($(node).text().trim());
    if (!caption && !options.inTable && !options.listLevel && ['p', 'div', 'section', 'article'].includes(tag)) {
      return bodyParagraphs(runs, {}, context);
    }
    return [paragraph(runs, { alignment: caption ? AlignmentType.CENTER : undefined })];
  }

  addUnsupportedHtmlWarning(context, tag);
  return htmlNodesToDocxBlocks($, $(node).contents().toArray(), context, options);
}

async function htmlNodesToDocxBlocks($, nodes = [], context = {}, options = {}) {
  const blocks = [];
  for (const node of nodes) {
    blocks.push(...await htmlNodeToDocxBlocks($, node, context, options));
  }
  return blocks;
}

async function htmlToDocxBlocks(html, context = {}, options = {}) {
  const source = String(html || '').trim();
  if (!source) {
    return [];
  }

  // 配图类型标记使用 HTML 注释保存于 Markdown 正文中，不应在 Word 中生成告警。
  // remark 会把单独的注释解析为 html 节点，此时没有可见块内容是正常情况。
  const visibleSource = source.replace(/<!--[\s\S]*?-->/g, '').trim();
  if (!visibleSource) {
    return [];
  }

  const $ = cheerio.load(visibleSource, null, false);
  const blocks = await htmlNodesToDocxBlocks($, $.root().contents().toArray(), context, options);
  if (!blocks.length) {
    addWarning(context, '部分 HTML 内容未能导出，请核对 Word 内容。');
  }
  return blocks;
}

function projectManagementStatusRuns(value, options = {}) {
  const text = String(value || '')
    .replace(/[\uFE0E\uFE0F]/g, '')
    .replace(/[●○🔴🟡🟢✅❌✖✔☑⚠⏳]/g, '')
    .replace(/\s+/g, '')
    .trim();
  const statusMap = {
    红: { label: '红', color: 'E60012' },
    红色: { label: '红', color: 'E60012' },
    红色预警: { label: '红色预警', color: 'E60012' },
    高: { label: '高', color: 'E60012' },
    高风险: { label: '高', color: 'E60012' },
    高等级: { label: '高', color: 'E60012' },
    高优先级: { label: '高', color: 'E60012' },
    严重: { label: '严重', color: 'E60012' },
    未达成: { label: '未达成', color: 'E60012' },
    黄: { label: '黄', color: 'F59E0B' },
    黄色: { label: '黄', color: 'F59E0B' },
    黄色预警: { label: '黄色预警', color: 'F59E0B' },
    中: { label: '中', color: 'F59E0B' },
    中风险: { label: '中', color: 'F59E0B' },
    中等级: { label: '中', color: 'F59E0B' },
    中优先级: { label: '中', color: 'F59E0B' },
    中等: { label: '中等', color: 'F59E0B' },
    一般: { label: '一般', color: 'F59E0B' },
    部分达成: { label: '部分达成', color: 'F59E0B' },
    待确认: { label: '待确认', color: 'F59E0B' },
    进行中: { label: '进行中', color: 'F59E0B' },
    绿: { label: '绿', color: '16A34A' },
    绿色: { label: '绿', color: '16A34A' },
    绿色正常: { label: '绿色正常', color: '16A34A' },
    低: { label: '低', color: '16A34A' },
    低风险: { label: '低', color: '16A34A' },
    低等级: { label: '低', color: '16A34A' },
    低优先级: { label: '低', color: '16A34A' },
    达成: { label: '达成', color: '16A34A' },
    正常: { label: '正常', color: '16A34A' },
    良好: { label: '良好', color: '16A34A' },
  };
  const status = statusMap[text];
  if (!status) return null;
  const size = options.size || 21;
  return [
    textRun('● ', { font: '仿宋_GB2312', size, color: status.color }),
    textRun(status.label, { font: '仿宋_GB2312', size, color: '000000', cleanMarkdown: true }),
  ];
}

function projectManagementStatusFromToken(value) {
  const raw = String(value || '').replace(/[\uFE0E\uFE0F]/g, '').trim();
  if (/^(?:🔴|❌|✖)\s*$/.test(raw)) {
    return { label: '红', color: 'E60012' };
  }
  if (/^(?:🟡|⚠|⏳)\s*$/.test(raw)) {
    return { label: '预警', color: 'F59E0B' };
  }
  if (/^(?:🟢|✅|✔|☑)\s*$/.test(raw)) {
    return { label: '达成', color: '16A34A' };
  }
  const text = raw
    .replace(/[\uFE0E\uFE0F]/g, '')
    .replace(/[●○]/g, '')
    .replace(/[🔴🟡🟢✅❌✖✔☑⚠⏳]/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!text) return null;
  if (/^(?:🔴|❌|✖|未达成|红色预警|高风险|高等级|高优先级|严重|红色|红|高)$/.test(text)) {
    return { label: text.replace(/^(?:🔴|❌|✖)/, '') || '红', color: 'E60012' };
  }
  if (/^(?:🟡|⚠|⏳|黄色预警|中风险|中等级|中优先级|中等|一般|部分达成|待确认|进行中|风险|预警|黄色|黄|中)$/.test(text)) {
    return { label: text.replace(/^(?:🟡|⚠|⏳)/, '') || '预警', color: 'F59E0B' };
  }
  if (/^(?:🟢|✅|✔|☑|绿色正常|低风险|低等级|低优先级|达成|正常|良好|绿色|绿|低)$/.test(text)) {
    return { label: text.replace(/^(?:🟢|✅|✔|☑)/, '') || '达成', color: '16A34A' };
  }
  return null;
}

function projectManagementStatusInlineRuns(token, marks = {}) {
  const status = projectManagementStatusFromToken(token);
  if (!status) return null;
  return [
    textRun('● ', { ...marks, font: marks.font || '仿宋_GB2312', size: marks.size || 21, color: status.color }),
    textRun(status.label, { ...marks, font: marks.font || '仿宋_GB2312', size: marks.size || 21, color: '000000', cleanMarkdown: true }),
  ];
}

function projectManagementLeadingStatusRuns(value, marks = {}) {
  const source = String(value || '');
  const emojiMatch = /^(\s*)(🔴|🟡|🟢|✅|❌|✔|✖|☑|⚠️?|⏳)\s*(高风险|中风险|低风险|红色预警|黄色预警|绿色正常|未达成|部分达成|达成|待确认|进行中|风险|预警|正常|良好)?([\s\S]*)$/u.exec(source);
  const numberedMatch = /^(\s*(?:\d+(?:\.\d+)*[.、)]|[（(]?\d+[）)])\s*)(高风险|中风险|低风险|高等级|中等级|低等级|高优先级|中优先级|低优先级|红色预警|黄色预警|绿色正常|红色|黄色|绿色|严重|中等|一般|未达成|部分达成|达成|待确认|进行中|正常|良好|高|中|低|红|黄|绿)(?=[:：、，,\s]|风险|$)([\s\S]*)$/u.exec(source);
  const match = emojiMatch
    ? [emojiMatch[0], emojiMatch[1], emojiMatch[3] || emojiMatch[2], emojiMatch[4] || '']
    : numberedMatch;
  if (!match) return null;
  const statusRuns = projectManagementStatusInlineRuns(match[2], marks) || projectManagementStatusRuns(match[2]);
  if (!statusRuns) return null;
  const rest = match[3] || '';
  return [
    ...(match[1] ? [textRun(match[1], marks)] : []),
    ...statusRuns,
    ...(rest ? [textRun(rest, marks)] : []),
  ];
}

function projectManagementInlineStatusRuns(value, marks = {}) {
  const source = String(value || '').replace(/[\uFE0E\uFE0F]/g, '');
  const tokenPattern = /(🔴|🟡|🟢|✅|❌|✔|✖|☑|⚠\s*(?:高风险|中风险|低风险|风险|预警)?|⏳)/gu;
  const runs = [];
  let lastIndex = 0;
  let hasStatus = false;
  for (const match of source.matchAll(tokenPattern)) {
    const token = match[0];
    const index = match.index || 0;
    const statusRuns = projectManagementStatusInlineRuns(token, marks);
    if (!statusRuns) {
      continue;
    }
    if (index > lastIndex) {
      runs.push(...textRunsWithBreaks(source.slice(lastIndex, index), marks));
    }
    runs.push(...statusRuns);
    lastIndex = index + token.length;
    hasStatus = true;
  }
  if (!hasStatus) return null;
  if (lastIndex < source.length) {
    runs.push(...textRunsWithBreaks(source.slice(lastIndex), marks));
  }
  return runs;
}

async function tableCellParagraphs(cell, context, isHeader = false, isFirstColumn = false) {
  const optimized = Boolean(context.wordOptimizationEnabled);
  const templateStyle = context.customTemplateEnabled ? context.exportFormat.table : null;
  const templateCellStyle = templateStyle ? (isHeader ? templateStyle.header_row : isFirstColumn ? templateStyle.first_column : templateStyle.body_cell) : null;
  const projectManagementDocument = Boolean(context.projectManagementDocumentEnabled);
  const projectTableParagraphOptions = projectManagementDocument
    ? {
        projectManagementDocument: true,
        alignment: AlignmentType.CENTER,
        indent: optimizedTableCellIndent(),
        tabStops: [],
        after: 0,
        spacing: { before: 0, after: 0, line: 300, lineRule: LineRuleType.EXACT },
      }
    : {};
  if (projectManagementDocument && !isHeader) {
    const statusRuns = projectManagementStatusRuns(nodeText(cell), { size: PROJECT_MANAGEMENT_TABLE_FONT_SIZE });
    if (statusRuns) {
      return [paragraph(statusRuns, projectTableParagraphOptions)];
    }
  }
  const phrasingNodes = (cell.children || []).filter((child) => child.type !== 'paragraph');
  if (phrasingNodes.length) {
    return [paragraph(await inlineRuns(phrasingNodes, context, {
      bold: isHeader,
      font: projectManagementDocument ? '仿宋_GB2312' : templateCellStyle?.font || (optimized && isHeader ? '黑体' : undefined),
      size: projectManagementDocument ? PROJECT_MANAGEMENT_TABLE_FONT_SIZE : templateCellStyle ? pointsToHalfPoints(chineseSizeToPoints(templateCellStyle.size)) : undefined,
      color: projectManagementDocument ? '000000' : templateCellStyle ? colorWithoutHash(templateCellStyle.text_color) : undefined,
      optimized,
      cleanMarkdown: projectManagementDocument,
    }), {
      after: optimized ? 0 : 80,
      ...optimizedTableCellParagraphOptions(optimized, templateStyle),
      ...projectTableParagraphOptions,
      keepNext: context.bidLayout && isHeader ? true : undefined,
      alignment: templateCellStyle ? docxAlignment(templateCellStyle.alignment, AlignmentType.CENTER) : undefined,
    })];
  }

  const paragraphNodes = (cell.children || []).filter((child) => child.type === 'paragraph');
  if (projectManagementDocument && paragraphNodes.length) {
    return Promise.all(paragraphNodes.map(async (node) => paragraph(await inlineRuns(node.children || [], context, {
      bold: isHeader,
      font: '仿宋_GB2312',
      size: PROJECT_MANAGEMENT_TABLE_FONT_SIZE,
      color: '000000',
      cleanMarkdown: true,
    }), projectTableParagraphOptions)));
  }

  if (optimized && paragraphNodes.length) {
    return Promise.all(paragraphNodes.map(async (node) => paragraph(await inlineRuns(node.children || [], context, {
      bold: isHeader,
      font: templateCellStyle?.font || (isHeader ? '黑体' : '宋体'),
      size: templateCellStyle ? pointsToHalfPoints(chineseSizeToPoints(templateCellStyle.size)) : undefined,
      color: templateCellStyle ? colorWithoutHash(templateCellStyle.text_color) : undefined,
      optimized,
    }), {
      ...optimizedTableCellParagraphOptions(true, templateStyle),
      alignment: templateCellStyle ? docxAlignment(templateCellStyle.alignment, AlignmentType.CENTER) : undefined,
    })));
  }

  const blocks = await markdownNodesToDocx(cell.children || [], context, { inTable: true });
  if (!blocks.length) {
    return [paragraph([textRun('', { optimized })], {
      after: optimized ? 0 : 80,
      ...optimizedTableCellParagraphOptions(optimized, templateStyle),
      ...projectTableParagraphOptions,
    })];
  }
  return blocks.filter((block) => block instanceof Paragraph);
}

// 基础格式重排时，原稿和新增内容共用图下表上的题注、编号与分页规则。
// 仅配对相邻的独立题注。先匹配常规位置，避免连续图片或表格误收相邻题注。
function basicExpansionCaptions(nodes) {
  const titles = new Map(), originals = new Map(), used = new Set();
  const media = nodes.map(node => {
    if (node.type === 'table') return '表';
    if (node.type === 'code' && node.lang?.toLowerCase() === 'mermaid') return '图';
    if (node.type !== 'paragraph') return;
    if (!node.parts) return isImageOnlyParagraph(node) ? '图' : undefined;
    const images = node.parts.filter(part => part.type === 'image');
    if (images.length === 1 && !node.parts.some(part => part.text?.trim())) return '图';
  });
  for (const side of [1, -1]) {
    media.forEach((label, i) => {
      if (!label || titles.has(i)) return;
      const j = i + (label === '图' ? side : -side);
      const node = nodes[j];
      if (node?.type !== 'paragraph' || used.has(j) || (node.parts || node.children).some(part => part.type === 'image')) return;
      const text = (node.parts ? node.parts.map(part => part.text).join('') : nodeText(node)).trim();
      const caption = readCaption(label, text, node.captionKind);
      if (!caption) return;
      titles.set(i, caption.title);
      originals.set(i, {
        number: caption.number || node.captionNumber,
        bookmarks: [...new Set([...(node.bookmarks || []), ...(nodes[i].bookmarks || [])])],
      });
      used.add(j);
    });
  }
  return { titles, originals, used };
}

async function markdownNodesToDocx(nodes = [], context = {}, options = {}) {
  const blocks = [];
  const optimized = Boolean(context.wordOptimizationEnabled);
  const officialDocument = Boolean(context.officialDocumentEnabled);
  const projectManagementDocument = Boolean(context.projectManagementDocumentEnabled);
  const presalesProposalDocument = Boolean(context.presalesProposalDocumentEnabled);
  const patentDisclosureDocument = Boolean(context.patentDisclosureEnabled);
  const structuredDocument = projectManagementDocument || presalesProposalDocument;
  const formalDocument = officialDocument || structuredDocument || patentDisclosureDocument;

  const captions = context.basicExpansion && !options.inTable ? basicExpansionCaptions(nodes) : null;
  let consumedCaption=-1;
  for (const [nodeIndex, node] of nodes.entries()) {
    if (nodeIndex === consumedCaption || captions?.used.has(nodeIndex)) continue;
    const pairedTitle = captions?.titles.get(nodeIndex);
    if (node.type === 'heading') {
      const headingDepth = headingNumberingLevel(node.depth);
      const customHeading = customHeadingStyle(context, node.depth);
      const numbered = useHeadingNumber(context, node.depth);
      const headingChildren = numbered ? unnumberedHeadingChildren(node) : node.children;
      const headingText = nodeText({ children: headingChildren });
      const officialHeadingFont = node.depth === 1 ? '小标宋体' : node.depth === 2 ? '黑体' : '楷体_GB2312';
      const headingRuns = structuredDocument
        ? [textRun(stripInlineMarkdownMarkers(headingText), {
            font: projectManagementDocument ? '楷体_GB2312' : '黑体',
            bold: true,
            color: '000000',
            size: projectManagementDocument
              ? node.depth === 1 ? 32 : node.depth === 2 ? 30 : 28
              : node.depth === 1 ? 30 : node.depth === 2 ? 28 : 26,
            cleanMarkdown: true,
          })]
        : await inlineRuns(
            headingChildren,
            context,
            optimized
              ? customHeading
                ? { font: customHeading.font, size: pointsToHalfPoints(chineseSizeToPoints(customHeading.size)), bold: customHeading.bold, color: colorWithoutHash(customHeading.text_color), optimized, normalizeNumbering: false }
                : { font: '黑体', color: '000000', optimized, normalizeNumbering: false }
              : officialDocument
                ? { font: officialHeadingFont, color: '000000', size: node.depth === 1 ? 44 : 32, normalizeNumbering: true }
                : {},
          );
      recordBidHeading(context, node.depth, headingText, numbered, headingRuns);
      blocks.push(paragraph(headingRuns, {
        ...customHeadingDecoration(context, node.depth),
        outlineLevel: headingNumberingLevel(node.depth),
        style: headingStyleId(node.depth),
        before: customHeading ? paragraphSpacingToTwips(customHeading.spacing_before_pt, customHeading.spacing_before_unit, chineseSizeToPoints(customHeading.size)) : optimized || formalDocument ? 0 : node.depth === 1 ? 280 : 180,
        after: customHeading ? paragraphSpacingToTwips(customHeading.spacing_after_pt, customHeading.spacing_after_unit, chineseSizeToPoints(customHeading.size)) : optimized || formalDocument ? 0 : 120,
        spacing: customHeading ? templateSpacing(customHeading) : undefined,
        optimized,
        officialDocument,
        projectManagementDocument,
        presalesProposalDocument,
        keepNext: optimized || formalDocument || context.bidLayout ? true : undefined,
        keepLines: context.bidLayout || undefined,
        numbering: numbered ? { reference: WORD_OPTIMIZATION_HEADING_REFERENCE, level: headingDepth } : undefined,
        indent: customHeading
          ? { left: 0, right: 0, firstLine: Math.round(customHeading.first_line_indent_chars * 240) }
          : optimized || formalDocument ? { left: 0, right: 0 } : undefined,
        tabStops: optimized || formalDocument ? [] : undefined,
        // 标题只有一行时不能使用两端对齐，否则中文字符会被拉开。
        // 保留正式公文一级标题居中，其余标题统一左对齐并保留编号缩进。
        alignment: customHeading ? docxAlignment(customHeading.alignment, AlignmentType.LEFT) : officialDocument && node.depth === 1 ? AlignmentType.CENTER : AlignmentType.LEFT,
      }));
      rememberParagraphText(context, nodeText(node));
    } else if (node.type === 'paragraph') {
      const text = nodeText(node).trim();
      if (!text && !(node.children || []).some((child) => child.type === 'image')) {
        // Markdown 空行、HTML 空段落不应在 Word 中变成大段垂直留白。
        continue;
      }
      const paragraphChildren = trimMarkdownBreakNodes(node.children);
      const inlineHeading = splitInlineNumberedHeading({ ...node, children: paragraphChildren });
      if (!options.inTable && !options.listLevel && inlineHeading) {
        const { headingChildren, bodyChildren } = inlineHeading;
        const bodyNodes = bodyChildren;
        const runMarks = optimized
          ? { optimized, normalizeNumbering: true }
          : projectManagementDocument
            ? { font: '仿宋_GB2312', size: 32, color: '000000', cleanMarkdown: true, normalizeNumbering: true }
            : presalesProposalDocument
              ? { font: '宋体', size: 24, color: '000000', cleanMarkdown: true, normalizeNumbering: true }
              : officialDocument
                ? { font: '仿宋_GB2312', size: 32, color: '000000', normalizeNumbering: true }
                : { normalizeNumbering: true };
        blocks.push(paragraph(await inlineRuns(headingChildren, context, { optimized, bold: true, normalizeNumbering: true }), {
          optimized,
          officialDocument,
          projectManagementDocument,
          presalesProposalDocument,
          alignment: AlignmentType.LEFT,
          indent: { left: 360, right: 0 },
          after: 80,
          keepNext: true,
        }));
        if (bodyNodes.length && nodeText({ children: bodyNodes }).trim()) {
          blocks.push(...bodyParagraphs(await inlineRuns(bodyNodes, context, runMarks), {
            ...customBodyParagraphOptions(context),
            optimized,
            officialDocument,
            projectManagementDocument,
            presalesProposalDocument,
            after: formalDocument ? 0 : 160,
          }, context));
        }
        rememberParagraphText(context, text);
        continue;
      }
      if (!options.inTable && (optimized || context.bidLayout) && isImageOnlyParagraph(node)) {
        const imageNode = (node.children || []).find((child) => child.type === 'image');
        const style=context.bidLayout && !context.fragmentOnly ? figureExportStyle(imageNode?.url):undefined;
        const auto=style ? style.caption!=='inside' && (!context.customTemplateEnabled||context.autoFigureCaption) : context.autoFigureCaption;
        const manual = captions ? pairedTitle !== undefined : isManualFigureCaptionText(nodeText(nodes[nodeIndex+1]||{}));
        if (!captions && style && manual && (auto || style.caption === 'inside')) consumedCaption = nodeIndex + 1;
        const withCaption = auto || (manual && style?.caption !== 'inside');
        blocks.push(await imageParagraphFromSource(imageNode?.url, imageNode?.alt || '图片', context, {withCaption}));
        if (auto || (captions && withCaption)) {
          // 已有矢量图题可能带有范围、前提或“示例”，不能按普通图片说明摘要截断。
          const authoredTitle = style || (context.bidLayout && visioAsset.test(imageNode?.url));
          const title = pairedTitle ?? (authoredTitle && imageNode?.alt ? imageNode.alt : undefined);
          blocks.push(createCaptionParagraph(context, 'figure', imageNode?.alt || '', '图片', title, style?.numbering, captions?.originals.get(nodeIndex)));
        }
        context.lastParagraphText = '';
      } else if (!options.inTable && optimized && (isManualFigureCaptionText(text) || isManualTableCaptionText(text))) {
        context.lastParagraphText = '';
      } else {
        const runs = await inlineRuns(paragraphChildren, context, optimized
          ? { optimized, normalizeNumbering: true }
          : projectManagementDocument
            ? { font: '仿宋_GB2312', size: 32, color: '000000', cleanMarkdown: true }
          : presalesProposalDocument
            ? { font: '宋体', size: 24, color: '000000', cleanMarkdown: true }
          : officialDocument
            ? { font: '仿宋_GB2312', size: 32, color: '000000' }
            : {});
        const paragraphOptions = {
          ...(!options.inTable ? customBodyParagraphOptions(context) : {}),
          after: formalDocument ? 0 : options.inTable ? 80 : 160,
          optimized,
          officialDocument,
          projectManagementDocument,
          presalesProposalDocument,
          alignment: !options.inTable && context.customTemplateEnabled
            ? docxAlignment(context.exportFormat.body_text.alignment)
            : options.inTable && (optimized || projectManagementDocument)
            ? AlignmentType.CENTER
            : isNumberedBodyParagraph(text)
              ? AlignmentType.LEFT
            : !options.inTable && (isImageOnlyParagraph(node) || isFigureCaptionParagraph(node)) ? AlignmentType.CENTER : undefined,
          indent: !options.inTable && context.customTemplateEnabled && !isNumberedBodyParagraph(text)
            ? { left: 0, right: 0, firstLine: Math.round(context.exportFormat.body_text.first_line_indent_chars * 240) }
            : projectManagementDocument && options.inTable
            ? optimizedTableCellIndent()
            : formalDocument
            ? { left: 0, right: 0, firstLine: WORD_TWO_CHARS_TWIPS }
            : optimized
            ? options.inTable
              ? optimizedTableCellIndent()
              : isNumberedBodyParagraph(text)
                ? { left: 720, right: 0, hanging: 360 }
                : { left: 0, right: 0, firstLine: WORD_TWO_CHARS_TWIPS }
            : { left: 0, right: 0, firstLine: WORD_TWO_CHARS_TWIPS },
          tabStops: optimized || formalDocument ? [] : undefined,
        };
        if (options.inTable || options.listLevel) blocks.push(paragraph(runs, paragraphOptions));
        else blocks.push(...bodyParagraphs(runs, paragraphOptions, context));
        if (!options.inTable && text) {
          rememberParagraphText(context, text);
        }
      }
    } else if (node.type === 'list') {
      const customUnorderedDisabled = !node.ordered && context.customTemplateEnabled && context.exportFormat.body_text.list_style === 'none';
      const numberingReference = node.ordered
        ? createOrderedListReference(context)
        : context.customTemplateEnabled && !customUnorderedDisabled ? createUnorderedListReference(context) : null;
      for (const item of node.children || []) {
        const firstParagraph = (item.children || []).find((child) => child.type === 'paragraph');
        const restChildren = (item.children || []).filter((child) => child !== firstParagraph);
        const listOptions = numberingReference
          ? { numbering: { reference: numberingReference, level: Math.min(options.listLevel || 0, 2) } }
          : customUnorderedDisabled ? {} : { bullet: { level: Math.min(options.listLevel || 0, 2) } };
        blocks.push(paragraph(await inlineRuns(firstParagraph?.children || [], context, optimized
          ? { optimized }
          : projectManagementDocument
            ? { font: '仿宋_GB2312', size: 32, color: '000000', cleanMarkdown: true }
            : {}), {
          ...customBodyParagraphOptions(context),
          ...listOptions,
          optimized,
          projectManagementDocument,
          alignment: AlignmentType.LEFT,
          indent: context.customTemplateEnabled ? customListIndent(context) : optimized ? optimizedNumberedBodyIndent() : projectManagementDocument ? optimizedNumberedBodyIndent() : undefined,
          tabStops: optimized || projectManagementDocument ? [] : undefined,
        }));
        blocks.push(...await markdownNodesToDocx(restChildren, context, { ...options, listLevel: (options.listLevel || 0) + 1 }));
      }
    } else if (node.type === 'table') {
      const rows = [];
      const templateStyle = context.customTemplateEnabled ? context.exportFormat.table : null;
      const maxColumns = Math.max(1, ...(node.children || []).map((row) => row.children?.length || 0));
      const grid = templateGrid(context, maxColumns);
      for (const [rowIndex, row] of (node.children || []).entries()) {
        const cells = [];
        const rowCells = row.children || [];
        for (const [cellIndex, cell] of rowCells.entries()) {
          const columnSpan = cellIndex === rowCells.length - 1
            ? Math.max(1, maxColumns - rowCells.length + 1)
            : 1;
          cells.push(createTableCell({
            grid, columnIndex: cellIndex,
            children: await tableCellParagraphs(cell, context, rowIndex === 0, cellIndex === 0),
            isHeader: rowIndex === 0,
            columnSpan,
            totalColumns: maxColumns,
            optimized,
            projectManagementDocument,
            templateStyle,
            templateCellStyle: templateStyle ? (rowIndex === 0 ? templateStyle.header_row : cellIndex === 0 ? templateStyle.first_column : templateStyle.body_cell) : null,
          }));
        }
        // 普通行完整换页，长行允许跨页，避免超出单页高度时正文被截断。
        const shortRow = rowCells.every(cell => nodeText(cell).length <= 240 && !cell.children?.some(child => child.type === 'image'));
        const header = (context.bidLayout || optimized || projectManagementDocument) && rowIndex === 0;
        rows.push(createContentRow(cells, grid, templateStyle, header, context.bidLayout && shortRow, node.children.length));
      }
      if (rows.length) {
        if (pairedTitle !== undefined || (optimized && (!context.customTemplateEnabled || context.exportFormat.table.caption_enabled))) {
          blocks.push(createCaptionParagraph(context, 'table', inferMarkdownTableCaptionName(node, context), '数据表', pairedTitle, undefined, captions?.originals.get(nodeIndex)));
        }
        blocks.push(createDocxTable(rows, maxColumns, { grid, optimized, projectManagementDocument, templateStyle }));
      }
    } else if (node.type === 'blockquote') {
      for (const child of node.children || []) {
        if (child.type === 'paragraph') {
          blocks.push(paragraph(await inlineRuns(child.children, context, { color: '536176' }), {
            indent: { left: 360 },
            border: { left: { style: BorderStyle.SINGLE, size: 12, color: '2174FD' } },
            shading: { type: ShadingType.CLEAR, fill: 'F6F9FF' },
          }));
        } else {
          blocks.push(...await markdownNodesToDocx([child], context, options));
        }
      }
    } else if (node.type === 'code') {
      if (String(node.lang || '').toLowerCase() === 'mermaid') {
        const nextIndex = (context.convertedMermaidCount || 0) + 1;
        const total = context.stats?.mermaidCount || nextIndex;
        reportConversionProgress(context, `正在本地转换 Mermaid 图 ${nextIndex}/${total}。`);
        const mermaidCode = context.projectManagementDocumentEnabled
          ? horizontalizeMermaidForProjectManagement(node.value)
          : node.value;
        try {
          const images = await localImageRenderService.renderMermaidToDocumentImages(mermaidCode);
          const style = context.bidLayout ? require('../../src/shared/utils/mermaidSource.mjs').mermaidStyle(mermaidCode) : undefined;
          const following = nodes[nodeIndex+1];
          const caption = context.bidLayout && following?.type === 'paragraph'
            ? readCaption('图',nodeText(following).trim()) : undefined;
          const title = pairedTitle ?? caption?.title;
          const auto = !context.fragmentOnly && (optimized || style) && (!context.customTemplateEnabled || context.exportFormat.image.caption_enabled);
          for (let part = 0; part < images.length; part++) {
            const label = title || 'Mermaid 图';
            blocks.push(await imageParagraphFromSource(images[part], images.length > 1 ? `${label}（${part + 1}/${images.length}）` : label, context, { throwOnFailure: true, withCaption: auto && part === images.length - 1 }));
          }
          if (auto || (captions && title)) {
            if (caption && !captions) consumedCaption = nodeIndex + 1;
            blocks.push(createCaptionParagraph(context, 'figure', `Mermaid 图 ${nextIndex}`, 'Mermaid 图', title, style?.numbering, captions?.originals.get(nodeIndex)));
          }
        } catch (error) {
          const message = addMermaidExportWarning(context, nextIndex, error?.message);
          blocks.push(paragraph([textRun(`[${message}。下方保留图表源码。]`, { color: 'C83220' })]));
          if (node.value) blocks.push(...codeBlockParagraphs(node.value));
        }
        context.convertedMermaidCount = nextIndex;
        reportConversionProgress(context, `Mermaid 图 ${nextIndex}/${total} 已处理。`);
      } else if (projectManagementDocument && looksLikeMarkdownTemplate(node.value)) {
        blocks.push(...await markdownToDocxBlocks(node.value, context));
      } else if (!context.textOnly && !options.inTable && looksLikeTextDiagram(node.value)) {
        blocks.push(await imageParagraphFromSource(renderTextDiagramToDataUrl(node.value), '文本流程图', context));
      } else {
        // 一个 TextRun 中的 \n 在 Word 中会被折叠成空格，且两端对齐会把代码撑散。
        // 每一行生成独立段落，保留前导空格，并让 Word 根据实际字高排版。
        blocks.push(...codeBlockParagraphs(node.value));
      }
    } else if (node.type === 'html') {
      blocks.push(...await htmlToDocxBlocks(node.value, context, options));
    } else if (node.type === 'thematicBreak') {
      blocks.push(paragraph([textRun('────────────────────────', { color: 'DCDFF6' })], { alignment: AlignmentType.CENTER }));
    } else if (node.children) {
      blocks.push(...await markdownNodesToDocx(node.children, context, options));
    }
  }

  return blocks;
}

function splitMalformedStrongTextNode(node) {
  const source = String(node?.value || '');
  // AI 正文偶尔会输出 `**内容。 **`。结束标记前的空白会让 CommonMark
  // 将整段视为普通文本，因此在 AST 的 text 节点中兼容修复；code/inlineCode
  // 节点不会进入这里，避免修改用户需要原样保留的代码内容。
  const malformedStrongPattern = /\*\*((?:(?!\*\*)[^\r\n])*?\S)([ \t\u3000]+)\*\*/g;
  const nodes = [];
  let cursor = 0;
  let match;

  while ((match = malformedStrongPattern.exec(source)) !== null) {
    if (match.index > cursor) {
      nodes.push({ type: 'text', value: source.slice(cursor, match.index) });
    }
    nodes.push({
      type: 'strong',
      children: [{ type: 'text', value: match[1] }],
    });
    nodes.push({ type: 'text', value: match[2] });
    cursor = match.index + match[0].length;
  }

  if (!nodes.length) return [node];
  if (cursor < source.length) {
    nodes.push({ type: 'text', value: source.slice(cursor) });
  }
  return nodes;
}

function repairMalformedStrongNodes(nodes = []) {
  return nodes.flatMap((node) => {
    if (node.type === 'text') {
      return splitMalformedStrongTextNode(node);
    }
    if (Array.isArray(node.children)) {
      return [{ ...node, children: repairMalformedStrongNodes(node.children) }];
    }
    return [node];
  });
}

function textOnlyMarkdownNodes(nodes) {
  return nodes.flatMap((node) => {
    if (node.type === 'image' || node.type === 'imageReference') return [{ type: 'text', value: node.alt || '' }];
    if (node.type === 'html') return [];
    if (node.type === 'code') return [{ ...node, lang: 'text' }];
    return [node.children ? { ...node, children: textOnlyMarkdownNodes(node.children) } : node];
  });
}

async function markdownToDocxBlocks(content, context = {}) {
  const text = normalizeMarkdownTablesForDocx(content);
  const nodes = repairMalformedStrongNodes(await parseWordMarkdown(text, context.patentDisclosureEnabled));
  return markdownNodesToDocx(context.textOnly ? textOnlyMarkdownNodes(nodes) : nodes, context);
}

async function addMarkdownContent(children, content, context) {
  if (context.bidLayout && !context.hasSignatureFields && /签\s*[字名章]|盖\s*章|公\s*章|日\s*期\s*[:：]|年[\s\d_＿]*月[\s\d_＿]*日/.test(content)) {
    context.hasSignatureFields = true;
  }
  children.push(...await markdownToDocxBlocks(content, context));
}

// 仅在校验过原稿标记和章节顺序后提供读取器。原稿文字不经过 Markdown 解析。
async function sourceParagraph(block, context, cell) {
  const template = context.customTemplateEnabled && context.exportFormat.table;
  const style = cell && template && (cell.header ? template.header_row : cell.first ? template.first_column : template.body_cell);
  const runs = [];
  const hasImage = block.parts.some(part => part.type === 'image');
  const basicBody = context.basicExpansion && !cell && !hasImage;
  const marks = style ? {
    font: style.font, size: pointsToHalfPoints(chineseSizeToPoints(style.size)), color: colorWithoutHash(style.text_color),
  } : cell ? {} : customBodyRunOptions(context);
  for (const part of block.parts) {
    if (part.type === 'image') {
      runs.push(await imageRunFromNode({ url:part.src, alt:part.alt }, context, { widthLimit:cell?.widthLimit, displaySize:part.displaySize }));
    } else {
      // 旧稿可能用全角空格、制表符代替首行缩进。只清理正文开头，保留文中的空白和强调。
      const value = basicBody && !runs.length ? part.text.replace(/^[ \u3000\t\u00a0]+/u, '') : part.text;
      if (value || !basicBody) runs.push(...textRunsWithBreaks(value, { ...marks, bold: cell?.header || part.bold, italics: part.italic,
        references: context.references, refBookmark: part.refBookmark }));
    }
  }
  const options = cell ? {
    ...optimizedTableCellParagraphOptions(context.wordOptimizationEnabled, template),
    alignment: style ? docxAlignment(style.alignment) : context.basicExpansion && !hasImage ? undefined : AlignmentType.CENTER,
    after: context.basicExpansion ? 80 : undefined,
    keepNext: cell.header || undefined,
  } : basicBody ? { indent: optimizedBodyIndent(), after: 160 }
    : { optimized:context.wordOptimizationEnabled, ...customBodyParagraphOptions(context) };
  // 固定行距会裁掉内嵌图片。
  if (hasImage) options.spacing = { before:0, after:0, line:240, lineRule:LineRuleType.AUTO };
  return paragraph(runs, options);
}

async function sourceTable(block, context) {
  const count = Math.max(1, ...block.rows.map(row => row.columnCount));
  const grid = templateGrid(context, count);
  const templateStyle = context.customTemplateEnabled ? context.exportFormat.table : null;
  const optimized = context.wordOptimizationEnabled;
  const rows = [];
  for (const [index, row] of block.rows.entries()) {
    const isHeader = index === 0;
    const cells = [];
    for (const cell of row.cells) {
      const first = cell.column === 0;
      const children = [];
      const widthLimit = grid?.width
        ? Math.max(1, Math.floor((grid.columns.slice(cell.column, cell.column + cell.colSpan).reduce((a,b)=>a+b,0) - pointsToTwips(templateStyle.cell_padding_pt)*2) / 15))
        : context.basicExpansion ? Math.max(1, Math.floor((tableCellWidth(cell.colSpan, count) - 280) / 15)) : undefined;
      for (const nested of cell.blocks) {
        if (nested.type === 'table') children.push(await sourceTable(nested, context));
        else children.push(await sourceParagraph(nested, context, { header:isHeader, first, widthLimit }));
      }
      cells.push(createTableCell({
        children, grid, columnIndex:cell.column, columnSpan:cell.colSpan, rowSpan:cell.rowSpan,
        totalColumns:count, isHeader, optimized, templateStyle,
        templateCellStyle:templateStyle && (isHeader ? templateStyle.header_row : first ? templateStyle.first_column : templateStyle.body_cell),
      }));
    }
    const shortRow = context.bidLayout && row.cells.every(cell => cell.blocks.length < 5 &&
      cell.blocks.every(block => block.type === 'paragraph' && block.parts.every(part => part.type === 'text')) &&
      cell.blocks.flatMap(block => block.parts).map(part => part.text).join('').length <= 240);
    rows.push(createContentRow(cells, grid, templateStyle, isHeader, shortRow, block.rows.length));
  }
  return createDocxTable(rows, count, { grid, optimized, templateStyle });
}

async function addSourceBlocks(children, blocks, context) {
  const text = block => block?.parts?.map(part => part.text || '').join('').trim() || '';
  const caption = (block, label) => {
    if (block?.parts?.some(part => part.type === 'image')) return null;
    return text(block).match(label === '图' ? /^图\s*\d+(?:[.\-]\d+)*[\s：:、]*(.*)$/ : /^表\s*\d+(?:[.\-]\d+)*[\s：:、]*(.*)$/);
  };
  const tableCaptions = context.wordOptimizationEnabled && (!context.customTemplateEnabled || context.exportFormat.table.caption_enabled);
  // Word 可以在同一段内用换行分隔图片和图题。只拆出能识别的题注，保留其余图文混排。
  const visible = blocks.flatMap(block => {
    if (block.type === 'table') return [block];
    const images = block.parts.filter(part => part.type === 'image');
    const value = text(block);
    if (context.basicExpansion && images.length === 1 && value &&
      readCaption('图', value, block.captionKind) !== undefined) {
      return [
        { type:'paragraph', parts:images },
        { ...block, parts:block.parts.filter(part => part.type === 'text') },
      ];
    }
    return value || images.length ? [block] : [];
  });
  const captions = context.basicExpansion ? basicExpansionCaptions(visible) : null;
  if (captions && process.env.YIBIAO_PROFILE_EXPANSION === '1') {
    console.debug('[方案扩写] 基础格式重排', { blocks: visible.length, captions: captions.titles.size, firstLine: WORD_TWO_CHARS_TWIPS });
  }
  for (let i = 0; i < visible.length; i++) {
    if (captions?.used.has(i)) continue;
    const block = visible[i];
    const pairedTitle = captions?.titles.get(i);
    if (block.type === 'table') {
      if (pairedTitle !== undefined) {
        children.push(createCaptionParagraph(context, 'table', '', '', pairedTitle, undefined, captions.originals.get(i)));
      } else if (tableCaptions) {
        const title = caption(visible[i-1], '表');
        children.push(createCaptionParagraph(context, 'table', inferTableCaptionName(context), '数据表', title?.[1]));
      }
      children.push(await sourceTable(block, context));
      continue;
    }
    if (tableCaptions && visible[i+1]?.type === 'table' && caption(block, '表')) continue;
    if (!text(block) && block.parts.filter(part => part.type === 'image').length === 1) {
      const image = block.parts.find(part => part.type === 'image');
      children.push(await imageParagraphFromSource(image.src, image.alt, context, {
        withCaption: context.autoFigureCaption || pairedTitle !== undefined,
        displaySize: context.basicExpansion ? undefined : image.displaySize,
      }));
      if (pairedTitle !== undefined) {
        children.push(createCaptionParagraph(context, 'figure', '', '', pairedTitle, undefined, captions.originals.get(i)));
      } else if (context.autoFigureCaption) {
        const title = caption(visible[i+1], '图');
        if (title) i++;
        children.push(createCaptionParagraph(context, 'figure', context.chapterTitle, '示意图', title?.[1]));
      }
    } else {
      children.push(await sourceParagraph(block, context));
      rememberParagraphText(context, text(block));
    }
  }
}

async function addOutlineItems(children, items, context, depth = 1) {
  const optimized = Boolean(context.wordOptimizationEnabled);
  const officialDocument = Boolean(context.officialDocumentEnabled);
  const projectManagementDocument = Boolean(context.projectManagementDocumentEnabled);
  const presalesProposalDocument = Boolean(context.presalesProposalDocumentEnabled);
  const patentDisclosureDocument = Boolean(context.patentDisclosureEnabled);
  const structuredDocument = projectManagementDocument || presalesProposalDocument;
  const formalDocument = officialDocument || structuredDocument || patentDisclosureDocument;
  for (const item of items || []) {
    context.currentChapter = item;
    const level = context.reformattedExpansion ? item.sourceLevel : depth;
    if(level===1 || !context.figureChapter){
      context.figureChapter=(context.figureChapter||0)+1;
      context.chapterFigureCount=0;
    }
    const customHeading = customHeadingStyle(context, level);
    const rawTitle = item.title || '未命名章节';
    const cleanTitle = context.reformattedExpansion ? rawTitle : unnumberedHeading(rawTitle);
    const suppressSmallestNumber = suppressHeadingNumber(context, level);
    const title = context.customTemplateEnabled
      ? context.exportFormat.auto_numbering_enabled
        ? cleanTitle
        : staticHeadingTitle(item.id, cleanTitle, customHeading)
      : optimized || structuredDocument
      ? cleanTitle
      : context.reformattedExpansion ? rawTitle : `${item.id || ''} ${context.bidLayout && item.id ? cleanTitle : rawTitle}`.trim();
    const shouldRenderTitle = !context.fragmentOnly && !((officialDocument || patentDisclosureDocument || context.reformattedExpansion) && item.hideTitle);
    if (shouldRenderTitle) {
      const titleRun = textRun(title, {
        bold: customHeading ? customHeading.bold : true,
        font: customHeading?.font || (projectManagementDocument ? '楷体_GB2312' : optimized || officialDocument || presalesProposalDocument || patentDisclosureDocument ? '黑体' : undefined),
        color: customHeading ? colorWithoutHash(customHeading.text_color) : optimized || formalDocument || context.reformattedExpansion ? '000000' : undefined,
        size: customHeading ? pointsToHalfPoints(chineseSizeToPoints(customHeading.size)) : projectManagementDocument ? (level === 1 ? 32 : 30) : presalesProposalDocument ? (level === 1 ? 30 : 28) : officialDocument ? 32 : undefined,
        cleanMarkdown: structuredDocument,
      });
      const reference = context.scoringReferences?.get(item.id);
      if (reference) reference.title = title;
      const index = context.chapterIndex = (context.chapterIndex || 0) + 1;
      const key = 100000 + index * 3;
      const runs = reference ? [new BookmarkStart(reference.bookmark,key),titleRun,new BookmarkEnd(key)] : [titleRun];
      if (context.chapterIssues) {
        runs.unshift(new BookmarkStart(require('./bidOutput.cjs').bookmark(item),key+1));
        runs.push(new BookmarkEnd(key+1));
      }
      const numbered = useHeadingNumber(context, level);
      recordBidHeading(context, level, title, numbered, runs);
      children.push(paragraph(runs, {
        ...customHeadingDecoration(context, level),
        outlineLevel: headingNumberingLevel(level),
        style: headingStyleId(level),
        before: customHeading ? paragraphSpacingToTwips(customHeading.spacing_before_pt, customHeading.spacing_before_unit, chineseSizeToPoints(customHeading.size)) : optimized || formalDocument ? 0 : level === 1 ? 320 : 200,
        after: customHeading ? paragraphSpacingToTwips(customHeading.spacing_after_pt, customHeading.spacing_after_unit, chineseSizeToPoints(customHeading.size)) : optimized || formalDocument ? 0 : 120,
        spacing: customHeading ? templateSpacing(customHeading) : undefined,
        optimized,
        officialDocument,
        projectManagementDocument,
        presalesProposalDocument,
        keepNext: optimized || formalDocument || context.bidLayout ? true : undefined,
        keepLines: context.bidLayout || undefined,
        numbering: numbered ? { reference: WORD_OPTIMIZATION_HEADING_REFERENCE, level: headingNumberingLevel(level) } : undefined,
        indent: customHeading ? { left: 0, right: 0, firstLine: Math.round(customHeading.first_line_indent_chars * 240) } : optimized || formalDocument ? { left: 0, right: 0 } : undefined,
        tabStops: optimized || formalDocument ? [] : undefined,
        alignment: suppressSmallestNumber ? AlignmentType.LEFT : customHeading ? docxAlignment(customHeading.alignment, AlignmentType.LEFT) : context.bidLayout ? AlignmentType.LEFT : undefined,
        pageBreakBefore: context.customTemplateEnabled && level === 1 && context.exportFormat.heading_level1_page_break_before
          && (index > 1 || (!context.toc && !context.exportFormat.cover.enabled)) ? true : undefined,
      }));
      rememberParagraphText(context, title);
    }

    if (!item.children?.length || (context.bidLayout && item.content?.trim())) {
      if (context.reformattedExpansion && item.readSourceBlocks && !context.textOnly) {
        context.chapterTitle = rawTitle;
        const blocks = item.readSourceBlocks(message => addWarning(context, message));
        if (process.env.YIBIAO_PROFILE_EXPANSION === '1') {
          console.debug('[方案扩写] 原稿重排', { level, blocks:blocks.length, tables:blocks.filter(block => block.type === 'table').length });
        }
        context.references?.begin(item.id, context.figureChapter, true);
        await addSourceBlocks(children, blocks, context);
      }
      if (String(item.content || '').trim()) {
        context.chapterTitle = rawTitle;
        context.references?.begin(item.id, context.figureChapter, false);
        try { await addMarkdownContent(children, item.content, context); }
        catch (error) {
          if (!context.chapterIssues) throw error;
          const { issue } = require('./bidOutput.cjs');
          context.chapterIssues.push(error instanceof HtmlTableLayoutError
            ? issue(item, '表格', error.message)
            : issue(item, '正文转换', '无法转换本节内容，请检查表格、图片和 Markdown 结构。'));
        }
      }
      context.convertedLeafCount = (context.convertedLeafCount || 0) + 1;
      reportConversionProgress(context, `已处理 ${context.convertedLeafCount}/${context.stats?.leafCount || context.convertedLeafCount} 个正文小节。`);
    }
    if (item.children?.length) await addOutlineItems(children, item.children, context, depth + 1);
  }
}

function createNumberingConfig(context) {
  const references = context.numberingReferences || [];
  const optimized = Boolean(context.wordOptimizationEnabled);
  const projectManagementDocument = Boolean(context.projectManagementDocumentEnabled);
  const presalesProposalDocument = Boolean(context.presalesProposalDocumentEnabled);
  const customHeadingNumberingEnabled = Boolean(context.customTemplateEnabled && context.exportFormat?.auto_numbering_enabled);
  const headingNumberingEnabled = optimized || projectManagementDocument || presalesProposalDocument || customHeadingNumberingEnabled;
  if (!references.length && !headingNumberingEnabled) {
    return undefined;
  }

  return {
    config: [
      ...(headingNumberingEnabled ? [{
        reference: WORD_OPTIMIZATION_HEADING_REFERENCE,
        levels: Array.from({ length: 9 }, (_item, level) => {
          const customHeading = customHeadingNumberingEnabled ? customHeadingStyle(context, level + 1) : null;
          return {
          level,
          ...headingNumberingDefinition(customHeading, level + 1),
          alignment: AlignmentType.START,
          suffix: LevelSuffix.SPACE,
          style: {
            paragraph: {
              indent: customHeadingNumberingEnabled ? { left: 0, hanging: 0 } : { left: 360 + level * 180, hanging: 0 },
              spacing: customHeadingNumberingEnabled
                ? { before: 0, after: 0, ...customLineSpacing(customHeading.line_spacing, customHeading.line_spacing_mode, customHeading.line_spacing_unit) }
                : { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
            },
            run: customHeadingNumberingEnabled
              ? { font: customHeading.font, size: pointsToHalfPoints(chineseSizeToPoints(customHeading.size)), bold: customHeading.bold, color: colorWithoutHash(customHeading.text_color) }
              : { font: projectManagementDocument ? '楷体_GB2312' : '黑体', size: projectManagementDocument ? 28 : 24, bold: true, color: '000000' },
          },
        };}),
      }] : []),
      ...references.map((definition) => ({
        reference: definition.reference,
        levels: [0, 1, 2].map((level) => ({
          level,
          ...(definition.ordered
            ? orderedListNumbering(definition.style, level)
            : unorderedListNumbering(definition.style, level)),
          alignment: AlignmentType.START,
          style: {
            paragraph: {
              indent: context.customTemplateEnabled ? customListIndent(context) : optimized || projectManagementDocument ? optimizedNumberedBodyIndent() : { left: 720 + level * 420, hanging: 260 },
            },
          },
        })),
      })),
    ],
  };
}

async function buildDocxResult(payload, options = {}) {
  const stats = countOutlineStats(payload.outline || [], (payload.documentScope || payload.document_scope) === 'bid');
  const officialDocumentEnabled = payload.document_profile === 'official-document' || payload.documentProfile === 'official-document';
  const projectManagementDocumentEnabled = payload.document_profile === 'project-management' || payload.documentProfile === 'project-management';
  const presalesProposalDocumentEnabled = payload.document_profile === 'presales-proposal' || payload.documentProfile === 'presales-proposal';
  const feasibilityReportEnabled = payload.document_profile === 'feasibility-report' || payload.documentProfile === 'feasibility-report';
  const feasibilityOptions = feasibilityReportEnabled && payload.feasibility_options && typeof payload.feasibility_options === 'object' ? payload.feasibility_options : null;
  const patentDisclosureEnabled = payload.document_profile === 'patent-disclosure' || payload.documentProfile === 'patent-disclosure';
  const structuredDocumentEnabled = projectManagementDocumentEnabled || presalesProposalDocumentEnabled;
  const formalDocumentEnabled = officialDocumentEnabled || structuredDocumentEnabled || patentDisclosureEnabled;
  const documentScope = payload.documentScope || payload.document_scope;
  const exportMode = payload.exportMode || payload.export_mode;
  const customTemplateEnabled = !formalDocumentEnabled && documentScope === 'bid' && exportMode === 'custom-template';
  const exportFormat = customTemplateEnabled ? normalizeBidExportTemplate(payload.exportFormat || payload.export_format) : null;
  // 在导出副本上解析首列，Markdown 与 HTML 表格共用同一套正文样式。
  if (exportFormat && !exportFormat.table.first_column_enabled) {
    exportFormat.table.first_column = exportFormat.table.body_cell;
  }
  const customCoverEnabled = Boolean(customTemplateEnabled && exportFormat.cover?.enabled);
  const wordOptimizationEnabled = !formalDocumentEnabled && (
    customTemplateEnabled
    || (documentScope === 'bid' && exportMode === 'basic' ? false : isWordOptimizationEnabled(options.config))
  );
  const context = {
    bidLayout: documentScope === 'bid',
    assetCache: documentScope === 'bid' ? { images: new Map(), remaining: 24 * 1024 * 1024 } : undefined,
    chapterIssues: documentScope==='bid' && payload.workflowKind==='technical-plan' && !options.fragmentOnly ? [] : undefined,
    visioObjects: options.pendingVisio || new Map(),
    fragmentWidth: options.fragmentWidth,
    fragmentHeight: options.fragmentHeight,
    autoFigureCaption: wordOptimizationEnabled && (!customTemplateEnabled || exportFormat.image.caption_enabled),
    fragmentOnly: options.fragmentOnly === true,
    reformattedExpansion: options.reformattedExpansion === true,
    basicExpansion: options.reformattedExpansion === true && exportMode === 'basic' && !options.textOnly,
    baseDir: payload.base_dir || payload.baseDir,
    textOnly: options.textOnly === true,
    onProgress: options.onProgress,
    warnings: options.warnings || [],
    stats,
    officialDocumentEnabled,
    projectManagementDocumentEnabled,
    presalesProposalDocumentEnabled,
    feasibilityReportEnabled,
    feasibilityProjectId: feasibilityOptions?.project_id,
    patentDisclosureEnabled,
    wordOptimizationEnabled,
    customTemplateEnabled,
    exportFormat,
    convertedLeafCount: 0,
    convertedMermaidCount: 0,
    numberingReferences: [],
    numberingIndex: 0,
    unsupportedHtmlTags: new Set(),
    figureCaptionIndex: 0,
    figureEntries: payload.figureIndex && documentScope === 'bid' && wordOptimizationEnabled && !options.fragmentOnly ? [] : null,
    tableCaptionIndex: 0,
    lastParagraphText: '',
    recentParagraphTexts: [],
  };
  const scoringRows = documentScope === 'bid' && Array.isArray(payload.scoringResponse) ? payload.scoringResponse.map((row,index)=>{
    const result = payload.scoringCoverageReport?.status === 'current' && payload.scoringCoverageReport.rows?.[index];
    if (!result || result.title !== row.title) return row;
    const ids = result.evidence.map(entry => entry.id);
    return {...row, title: row.title + '（' + result.label + '）', chapterIds: [...new Set(ids.length ? ids : row.chapterIds)]};
  }) : [];
  if (scoringRows.length) {
    context.scoringReferences = new Map();
    for (const row of scoringRows) {
      for (const id of Array.isArray(row?.chapterIds) ? row.chapterIds : []) {
        if (!context.scoringReferences.has(id)) {
          context.scoringReferences.set(id, { bookmark: `ScoringChapter_${context.scoringReferences.size + 1}` });
        }
      }
    }
  }
  if (options.responseTable) context.scoringReferences = responseReferences(options.responseTable);
  const structuredCoverChildren = projectManagementDocumentEnabled
    ? createProjectManagementCover(payload)
    : presalesProposalDocumentEnabled
    ? createPresalesProposalCover(payload)
    : [];
  const tocChildren = structuredDocumentEnabled ? createProjectManagementTocPage() : [];
  const children = options.fragmentOnly || customCoverEnabled || ((options.responseTable || options.schedules || options.qualityReport) && !payload.outline.length) ? [] : structuredDocumentEnabled
    ? []
    : feasibilityReportEnabled && !customCoverEnabled
    ? [
        paragraph([textRun(payload.project_name || '建设项目', { bold: true, size: 34, font: '黑体', color: '000000' })], { alignment: AlignmentType.CENTER, before: 1600, after: 420, indent: { left: 0, right: 0 } }),
        paragraph([textRun(payload.document_title || '可行性研究报告', { bold: true, size: 44, font: '黑体', color: '000000' })], { alignment: AlignmentType.CENTER, after: 1600, indent: { left: 0, right: 0 } }),
        paragraph([textRun(payload.construction_unit || '', { size: 24, font: '宋体', color: '000000' })], { alignment: AlignmentType.CENTER, after: 180, indent: { left: 0, right: 0 } }),
        paragraph([textRun(payload.report_date || new Date().toLocaleDateString('zh-CN'), { size: 22, font: '宋体', color: '000000' })], { alignment: AlignmentType.CENTER, after: 300, indent: { left: 0, right: 0 } }),
        pageBreakParagraph(),
      ]
    : patentDisclosureEnabled
    ? [
        paragraph([textRun(payload.project_name || '专利技术交底书', { bold: true, size: 38, font: '黑体', color: '000000' })], { alignment: AlignmentType.CENTER, before: 1500, after: 360, indent: { left: 0, right: 0 } }),
        paragraph([textRun(payload.document_title || '专利技术交底书', { bold: true, size: 30, font: '黑体', color: '000000' })], { alignment: AlignmentType.CENTER, after: 1200, indent: { left: 0, right: 0 } }),
        paragraph([textRun(new Date().toLocaleDateString('zh-CN'), { size: 22, font: '宋体', color: '000000' })], { alignment: AlignmentType.CENTER, after: 300, indent: { left: 0, right: 0 } }),
      ]
    : officialDocumentEnabled
    ? []
    : wordOptimizationEnabled && !customCoverEnabled
    ? [
        paragraph([textRun(payload.project_name || '投标技术文件', { bold: true, size: 34, font: '黑体', color: '000000' })], {
          alignment: AlignmentType.CENTER,
          after: 300,
          indent: { left: 0, right: 0 },
          tabStops: [],
        }),
      ]
    : [
        paragraph([textRun('内容由 AI 生成', { italics: true, size: 18 })], { alignment: AlignmentType.CENTER, after: 120 }),
        paragraph([textRun(payload.project_name || '投标技术文件', { bold: true, size: 34 })], { alignment: AlignmentType.CENTER, after: 300 }),
      ];

  const customCoverChildren = customCoverEnabled ? await createCustomBidCover(payload, context) : [];

  if (feasibilityOptions?.includePreparationNotes) {
    const info = feasibilityOptions.project_info || {};
    children.push(
      paragraph([textRun('可行性研究报告编制信息', { bold: true, size: 28, font: '黑体' })], { after: 260 }),
      paragraph([textRun(`项目名称：${String(info.projectName || payload.project_name || '—')}`, { size: 22 })], { after: 140 }),
      paragraph([textRun(`建设单位：${String(info.constructionUnit || '—')}`, { size: 22 })], { after: 140 }),
      paragraph([textRun('编制单位：________________', { size: 22 })], { after: 140 }),
      paragraph([textRun('编制人：________    校核人：________    审定人：________', { size: 22 })], { after: 140 }),
      paragraph([textRun('编制依据及资料来源请在正式提交前由编制单位核实并补充。', { size: 20, color: '666666' })], { after: 260 }),
      pageBreakParagraph(),
    );
  }

  reportProgress(context, 10, stats.mermaidCount
    ? `准备导出正文，并转换 ${stats.mermaidCount} 张 Mermaid 图。`
    : '准备导出正文。');
  const tocPosition = children.length;
  if (context.bidLayout && !options.fragmentOnly && payload.includeToc) context.toc = { counters: [], entries: [] };
  if (context.basicExpansion) context.references = createExpansionReferences(message => addWarning(context, message));
  await addOutlineItems(children, payload.outline || [], context);
  if (context.toc) children.splice(tocPosition, 0, ...createProjectManagementTocPage(context), pageBreakParagraph());
  context.references?.finish();
  if (context.chapterIssues?.length) throw Object.assign(Error('有 '+context.chapterIssues.length+' 处内容无法转换，Word 未导出。'),{issues:context.chapterIssues});
  context.currentChapter=undefined;
  if (options.qualityReport) children.push(...qualityBlocks(options.qualityReport));
  if (options.schedules) children.push(...scheduleBlocks(options.schedules, !!payload.outline.length));
  if (options.responseTable) children.push(...responseBlocks(options.responseTable, context.scoringReferences, !!payload.outline.length));
  if (scoringRows.length) {
    const cell = (paragraphs) => new TableCell({ children: paragraphs });
    const headings = ['评分项', '评分依据', '候选应答章节及起始页'];
    const rows = [new TableRow({
      tableHeader: true,
      children: headings.map((heading) => cell([paragraph([textRun(heading, { bold: true })])])),
    })];
    for (const row of scoringRows) {
      const references = (Array.isArray(row?.chapterIds) ? row.chapterIds : [])
        .map((id) => context.scoringReferences.get(id)).filter((reference) => reference?.title);
      const details = String(row?.details || '').split(/\r?\n/).filter((line) => line.trim());
      rows.push(new TableRow({ children: [
        cell([paragraph([textRun(String(row?.title || '未命名评分项'))])]),
        cell((details.length ? details : ['—']).map((line) => paragraph([textRun(line)]))),
        cell(references.length ? references.map(({ title, bookmark }) => paragraph([
          textRun(`${title}（第 `), new PageReference(bookmark, { hyperlink: true }), textRun(' 页）'),
        ])) : [paragraph([textRun('待人工核对')])]),
      ] }));
    }
    children.push(
      paragraph([new BookmarkStart('YdSupplement',99999),textRun('技术评分应答表', { bold: true, size: 30 }),new BookmarkEnd(99999)], { pageBreakBefore: true, keepNext: true }),
      paragraph([textRun('请核对候选章节与评分规则，并在 Word 中更新域以取得排版后的页码。')]),
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }),
    );
  }
  if (scoringRows.length) {
    const report = payload.scoringCoverageReport;
    children.push(paragraph([textRun('评分正文证据与复核提示', { bold: true, size: 28 })], { pageBreakBefore: true, keepNext: true }));
    if (report?.status === 'current' && typeof report.content === 'string' && report.content.trim()) {
      children.push(...await markdownToDocxBlocks(report.content, context));
    } else {
      children.push(paragraph([textRun(report?.status === 'partial' ? '评分检查尚未完成，未纳入部分结果。' : report?.status === 'stale'
        ? '正文或评分要求已变化，历史语义检查结果未纳入本次导出。请重新运行评分覆盖检查后再导出。'
        : '尚无针对当前正文的成功语义检查结果，请在评分应答清单中运行检查。')]));
    }
  }
  if (feasibilityOptions?.includeAppendixTables) {
    const info = feasibilityOptions.project_info || {};
    const rows = [
      ['项目要素', '当前资料'],
      ['项目名称', info.projectName || payload.project_name],
      ['建设单位', info.constructionUnit],
      ['建设地点', info.location],
      ['建设内容与规模', info.constructionContent],
      ['建设周期', info.constructionPeriodYears ? `${info.constructionPeriodYears} 年` : ''],
      ['运营周期', info.operationPeriodYears ? `${info.operationPeriodYears} 年` : ''],
      ['总投资', info.totalInvestment],
      ['资金来源', info.fundingSource],
    ];
    const appendixRows = rows.map(([label, value], index) => {
      const header = index === 0;
      const values = [label, String(value || '').trim() || '待补充'];
      const cells = values.map(cell => new TableCell({
        children: [paragraph([textRun(cell, { size: 20, bold: header })], { after: 40 })],
        shading: header ? { type: ShadingType.CLEAR, fill: 'E9F1F5' } : undefined,
      }));
      const shortRow = values.every(cell => cell.length <= 240);
      return createContentRow(cells, undefined, undefined, header, shortRow, rows.length);
    });
    children.push(
      pageBreakParagraph(),
      paragraph([textRun('附表：项目基本情况', { bold: true, size: 28, font: '黑体' })], { after: 260 }),
      new Table({ rows: appendixRows, width: { size: 9000, type: WidthType.DXA } }),
    );
  }
  reportProgress(context, 90, '正在生成 Word 文件。');

  const numbering = createNumberingConfig(context);
  const defaultParagraphStyle = patentDisclosureEnabled
    ? {
        spacing: { before: 0, after: 120, line: 420, lineRule: LineRuleType.AUTO },
        alignment: AlignmentType.JUSTIFIED,
        indent: { firstLine: WORD_TWO_CHARS_TWIPS },
      }
    : officialDocumentEnabled || projectManagementDocumentEnabled
    ? {
        spacing: { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
        alignment: AlignmentType.JUSTIFIED,
        indent: { firstLine: WORD_TWO_CHARS_TWIPS },
      }
    : presalesProposalDocumentEnabled
    ? {
        spacing: { before: 0, after: 0, line: 360, lineRule: LineRuleType.AUTO },
        alignment: AlignmentType.JUSTIFIED,
        indent: optimizedBodyIndent(),
      }
    : customTemplateEnabled
    ? {
        spacing: templateSpacing(exportFormat.body_text),
        alignment: docxAlignment(exportFormat.body_text.alignment),
        indent: { firstLine: Math.round(exportFormat.body_text.first_line_indent_chars * 240) },
      }
    : wordOptimizationEnabled
    ? {
        spacing: { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
        alignment: AlignmentType.JUSTIFIED,
        indent: optimizedBodyIndent(),
      }
    : { spacing: { line: 360, after: 160 } };
  const optimizedHeadingStyle = wordOptimizationEnabled || structuredDocumentEnabled || patentDisclosureEnabled || customTemplateEnabled
    ? {
        basedOn: 'Normal',
        next: 'Normal',
        quickFormat: true,
        run: {
          font: customTemplateEnabled ? exportFormat.headings[0].font : projectManagementDocumentEnabled ? '楷体_GB2312' : '黑体',
          size: customTemplateEnabled ? pointsToHalfPoints(chineseSizeToPoints(exportFormat.headings[0].size)) : projectManagementDocumentEnabled ? 30 : patentDisclosureEnabled ? 32 : presalesProposalDocumentEnabled ? 28 : 24,
          bold: true,
          color: '000000',
        },
        paragraph: {
          spacing: presalesProposalDocumentEnabled
            ? { before: 0, after: 0, line: 360, lineRule: LineRuleType.AUTO }
            : { before: 0, after: 0, line: 560, lineRule: LineRuleType.EXACT },
          alignment: context.bidLayout ? AlignmentType.LEFT : AlignmentType.JUSTIFIED,
          indent: { left: 0, right: 0 },
          tabStops: [],
        },
      }
    : undefined;
  const configuredHeadingStyle = (level) => ({
    ...optimizedHeadingStyle,
    run: customTemplateEnabled
      ? (() => {
          const heading = exportFormat.headings[Math.min(level - 1, exportFormat.headings.length - 1)];
          return { font: heading.font, size: pointsToHalfPoints(chineseSizeToPoints(heading.size)), bold: heading.bold, color: colorWithoutHash(heading.text_color) };
        })()
      : projectManagementDocumentEnabled
      ? { font: '楷体_GB2312', size: level === 1 ? 32 : level === 2 ? 30 : 28, bold: true, color: '000000' }
      : patentDisclosureEnabled
      ? { font: '黑体', size: level === 1 ? 32 : level === 2 ? 28 : level === 3 ? 26 : 24, bold: true, color: '000000' }
      : presalesProposalDocumentEnabled
      ? { font: '黑体', size: level === 1 ? 30 : level === 2 ? 28 : 26, bold: true, color: '000000' }
      : optimizedHeadingStyle.run,
    paragraph: customTemplateEnabled
      ? (() => {
          const heading = exportFormat.headings[Math.min(level - 1, exportFormat.headings.length - 1)];
          return {
            spacing: templateSpacing(heading),
            alignment: docxAlignment(heading.alignment, AlignmentType.LEFT),
            indent: { left: 0, right: 0, firstLine: Math.round(heading.first_line_indent_chars * 240) },
            tabStops: [],
            numbering: useHeadingNumber(context, level)
              ? { reference: WORD_OPTIMIZATION_HEADING_REFERENCE, level: headingNumberingLevel(level), custom: true }
              : undefined,
          };
        })()
      : optimizedHeadingStyle.paragraph,
  });
  if (context.figureEntries?.length) {
    children.push(new Paragraph({ pageBreakBefore: true, keepNext: true, children: [new TextRun({ text: '插图清单', bold: true, size: 32 })] }));
    for (const text of context.figureEntries) children.push(new Paragraph({ text }));
  }
  const sections = structuredDocumentEnabled
    ? [
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              margin: projectManagementPageMargin(),
            },
          },
          children: structuredCoverChildren,
        },
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              margin: projectManagementPageMargin(),
              pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN },
            },
          },
          footers: {
            default: centeredPageNumberFooter(),
          },
          children: tocChildren,
        },
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              margin: projectManagementPageMargin(),
              pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL },
            },
          },
          footers: {
            default: centeredPageNumberFooter(),
          },
          children,
        },
      ]
    : patentDisclosureEnabled
    ? [
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              margin: { top: 1440, right: 1700, bottom: 1440, left: 1700 },
            },
          },
          // 显式绑定空白页脚，避免 Word/WPS 将后一节的页码页脚反向继承到封面。
          footers: { default: emptyFooter() },
          children: children.slice(0, 3),
        },
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              margin: { top: 1440, right: 1700, bottom: 1440, left: 1700 },
              pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL },
            },
          },
          footers: { default: centeredPageNumberFooter() },
          children: children.slice(3),
        },
      ]
    : customCoverEnabled
    ? [
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            page: {
              size: (() => { const dimensions = PAPER_DIMENSIONS_MM[exportFormat.page.paper_size] || PAPER_DIMENSIONS_MM.a4; return { width: centimetersToTwips(dimensions.width / 10), height: centimetersToTwips(dimensions.height / 10), orientation: exportFormat.page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }; })(),
              margin: {
                top: centimetersToTwips(exportFormat.page.margin_top_cm),
                right: centimetersToTwips(exportFormat.page.margin_right_cm),
                bottom: centimetersToTwips(exportFormat.page.margin_bottom_cm),
                left: centimetersToTwips(exportFormat.page.margin_left_cm),
                footer: centimetersToTwips(exportFormat.page.footer_distance_cm),
              },
            },
          },
          headers: !exportFormat.cover.hide_header_footer && customTemplateHeader(exportFormat.page) ? { default: customTemplateHeader(exportFormat.page) } : undefined,
          footers: !exportFormat.cover.hide_header_footer && customTemplateFooter(exportFormat.page) ? { default: customTemplateFooter(exportFormat.page) } : undefined,
          children: customCoverChildren,
        },
        {
          properties: {
            type: SectionType.NEXT_PAGE,
            ...(exportFormat.page.two_column ? { column: { count: 2, space: 480 } } : {}),
            page: {
              size: (() => { const dimensions = PAPER_DIMENSIONS_MM[exportFormat.page.paper_size] || PAPER_DIMENSIONS_MM.a4; return { width: centimetersToTwips(dimensions.width / 10), height: centimetersToTwips(dimensions.height / 10), orientation: exportFormat.page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }; })(),
              margin: {
                top: centimetersToTwips(exportFormat.page.margin_top_cm),
                right: centimetersToTwips(exportFormat.page.margin_right_cm),
                bottom: centimetersToTwips(exportFormat.page.margin_bottom_cm),
                left: centimetersToTwips(exportFormat.page.margin_left_cm),
                footer: centimetersToTwips(exportFormat.page.footer_distance_cm),
              },
              pageNumbers: exportFormat.page.page_number_enabled ? { start: exportFormat.page.page_number_start } : undefined,
            },
          },
          headers: customTemplateHeader(exportFormat.page) ? { default: customTemplateHeader(exportFormat.page) } : undefined,
          footers: customTemplateFooter(exportFormat.page) ? { default: customTemplateFooter(exportFormat.page) } : undefined,
          children,
        },
      ]
    : [{
        properties: {
          ...(customTemplateEnabled && exportFormat.page.two_column ? { column: { count: 2, space: 480 } } : {}),
          page: {
            size: customTemplateEnabled ? (() => { const dimensions = PAPER_DIMENSIONS_MM[exportFormat.page.paper_size] || PAPER_DIMENSIONS_MM.a4; return { width: centimetersToTwips(dimensions.width / 10), height: centimetersToTwips(dimensions.height / 10), orientation: exportFormat.page.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }; })() : undefined,
            margin: customTemplateEnabled
              ? {
                  top: centimetersToTwips(exportFormat.page.margin_top_cm),
                  right: centimetersToTwips(exportFormat.page.margin_right_cm),
                  bottom: centimetersToTwips(exportFormat.page.margin_bottom_cm),
                  left: centimetersToTwips(exportFormat.page.margin_left_cm),
                  footer: centimetersToTwips(exportFormat.page.footer_distance_cm),
                }
              : patentDisclosureEnabled
              ? { top: 1440, right: 1700, bottom: 1440, left: 1700 }
              : officialDocumentEnabled
              ? { top: 2098, right: 1475, bottom: 1890, left: 1587 }
              : { top: 1440, right: 1440, bottom: 1440, left: 1440 },
            pageNumbers: customTemplateEnabled && exportFormat.page.page_number_enabled ? { start: exportFormat.page.page_number_start } : undefined,
          },
          ...(customTemplateEnabled && exportFormat.page.first_page_different ? { titlePage: true } : {}),
        },
        headers: customTemplateEnabled && customTemplateHeader(exportFormat.page) ? { default: customTemplateHeader(exportFormat.page) } : undefined,
        footers: customTemplateEnabled
          ? customTemplateFooter(exportFormat.page) ? { default: customTemplateFooter(exportFormat.page) } : undefined
          : wordOptimizationEnabled || patentDisclosureEnabled ? { default: centeredPageNumberFooter() } : undefined,
        children,
      }];

  const doc = new Document({
    ...(numbering ? { numbering } : {}),
    // 全局更新域会让 Word 打开时逐个激活 Visio。保留目录自身的 dirty 标志和题注缓存。
    ...(!context.visioObjects.size && (documentScope === 'bid' || wordOptimizationEnabled || structuredDocumentEnabled || patentDisclosureEnabled)
      ? { features: { updateFields: true } } : {}),
    ...(wordOptimizationEnabled || structuredDocumentEnabled || patentDisclosureEnabled ? { defaultTabStop: 0 } : {}),
    styles: {
      default: {
        document: {
          run: projectManagementDocumentEnabled
            ? { font: '仿宋_GB2312', size: 32, color: '000000' }
            : presalesProposalDocumentEnabled
            ? { font: '宋体', size: 24, color: '000000' }
            : patentDisclosureEnabled
            ? { font: '宋体', size: 24, color: '000000' }
            : officialDocumentEnabled
            ? { font: '仿宋_GB2312', size: 32, color: '000000' }
            : customTemplateEnabled
            ? { font: exportFormat.body_text.font, size: pointsToHalfPoints(chineseSizeToPoints(exportFormat.body_text.size)), color: '000000' }
            : { font: '宋体', size: 24, color: wordOptimizationEnabled ? '000000' : undefined },
          paragraph: defaultParagraphStyle,
        },
        ...(optimizedHeadingStyle ? {
          heading1: configuredHeadingStyle(1),
          heading2: configuredHeadingStyle(2),
          heading3: configuredHeadingStyle(3),
          heading4: configuredHeadingStyle(4),
          heading5: configuredHeadingStyle(5),
          heading6: configuredHeadingStyle(6),
        } : {}),
      },
      paragraphStyles: [
        {
          id: 'CodeBlock',
          name: 'CodeBlock',
          basedOn: 'Normal',
          next: 'CodeBlock',
          run: { font: 'Consolas', size: 18, color: '243048' },
          paragraph: { alignment: AlignmentType.LEFT, spacing: { before: 0, after: 0, line: 300, lineRule: LineRuleType.AUTO }, indent: { left: 260, right: 260, firstLine: 0 } },
        },
        ...(wordOptimizationEnabled || structuredDocumentEnabled || patentDisclosureEnabled || customTemplateEnabled ? [
          ...[7, 8, 9].map((level) => ({
            id: `Heading${level}`,
            name: `Heading ${level}`,
            ...configuredHeadingStyle(level),
          })),
        ] : [
          ...[7, 8, 9].map((level) => ({
            id: `Heading${level}`,
            name: `Heading ${level}`,
            basedOn: 'Heading6',
            next: 'Normal',
            quickFormat: true,
          })),
        ]),
        ...(context.toc ? [1, 2, 3, 4].map(level => ({
          id: 'TOC' + level, name: 'TOC ' + level, basedOn: 'Normal', next: 'Normal',
          paragraph: { alignment: AlignmentType.LEFT, indent: { left: (level - 1) * 240, firstLine: 0 } },
        })) : []),
        ...(projectManagementDocumentEnabled ? createProjectManagementTocStyles() : []),
        ...(presalesProposalDocumentEnabled ? createPresalesProposalTocStyles() : []),
      ],
    },
    sections,
  });

  // 保留原稿版式时先让片段以图片参与排版和题注匹配，再在完整文档中统一嵌入。
  const packed = await Packer.toBuffer(doc);
  const buffer = options.pendingVisio ? packed : embedVisio(packed, context.visioObjects);
  return {
    buffer: applyBidFormatting(buffer, context),
    warnings: context.warnings,
    stats,
  };
}

async function buildDocxBuffer(payload, options = {}) {
  const result = await buildDocxResult(payload, options);
  return result.buffer;
}

function prepareReformattedExpansion(payload, sourcePath, keepSourceNumbering, textOnly) {
  const { readOriginalBlocks } = require('./planExpansionPreview.cjs');
  const { inspectOriginalDocx, planExpansionLayout } = require('./planExpansion.cjs');
  const source = inspectOriginalDocx(sourcePath, { indexCaptions: keepSourceNumbering && !textOnly });
  const layout = planExpansionLayout(source, { project_overview: payload.originalSourceMarker, outline: payload.outline });
  // Strip visible list prefixes before applying a new numbering scheme, while keeping names such as 5G.
  const headingNumbers = [];
  // Keep the flat source order. A parent heading can have its own prose before its first child.
  const outline = layout.map(({ item, level, anchor, added, numberedTitle }) => {
    const {originalFigures,mapOriginalImages}=require('../../src/shared/utils/figureDocument.mjs');
    const {content,replacements}=originalFigures(item.content || '');
    const summary = !added && item.summarySourceWords && content.trim();
    const hasHeading = added || Boolean(anchor.headingXml);
    if (hasHeading) {
      const current = headingNumbers[level - 1] || 0;
      headingNumbers.length = level;
      headingNumbers[level - 1] = current + 1;
    }
    return {
      id: Array.from(headingNumbers, (value) => value || 1).join('.'),
      title: keepSourceNumbering ? numberedTitle : unnumberedHeading(item.title),
      sourceLevel: level,
      hideTitle: !hasHeading,
      readSourceBlocks: added || textOnly || item.summaryOnly || item.sourceReplaced ? undefined : warn => mapOriginalImages(readOriginalBlocks(source, anchor, warn).filter(block => !summary || !block.sourceProse),replacements),
      content: textOnly && !added && !item.summaryOnly && !item.sourceReplaced ? [summary ? anchor.retainedText : anchor.description, content].filter(Boolean).join('\n\n') : content,
    };
  });

  return { ...payload, outline };
}

function assertExpansionExportTarget(filePath, sourcePath) {
  const targetPath = fs.existsSync(filePath) ? fs.realpathSync(filePath) : path.resolve(filePath);
  const existing = fs.statSync(targetPath, { throwIfNoEntry: false });
  const source = fs.statSync(sourcePath);
  if (targetPath === fs.realpathSync(sourcePath) || (existing && source.ino && existing.ino === source.ino && existing.dev === source.dev)) {
    throw new Error('请另存为新文件，不能覆盖已保存的 DOCX 原稿。');
  }
}

function bidLayoutWarnings(buffer) {
  if (buffer.length > 100 * 1024 * 1024) return ['文档超过 100 MB，请在 Word 中复核分页。'];
  try {
    const audit = require('./wordLayoutAudit.cjs').inspectDocxStructure(buffer);
    return audit.issues.map(issue => '版式检查：' + issue.message);
  } catch (error) {
    console.warn('[bid-layout] 结构检查未完成', error.message);
    return ['未能完成结构检查，请在 Word 中复核分页。'];
  }
}

async function exportPreservedPlanWord(payload, templatePath, onProgress) {
  const { buildPreservedDocx, inspectOriginalDocx } = require('./planExpansion.cjs');
  const warnings = [];
  const progressContext = { onProgress, warnings };
  const result = await dialog.showSaveDialog({
    title: '按原稿格式导出方案扩写',
    defaultPath: path.join(app.getPath('documents'), `${sanitizeFilename(payload.project_name || '方案扩写')}-扩写.docx`),
    filters: [{ name: 'Word 文档', extensions: ['docx'] }],
  });
  if (result.canceled || !result.filePath) {
    reportProgress(progressContext, 0, '已取消导出。', { phase: 'canceled' });
    return { success: false, canceled: true, message: '已取消导出' };
  }
  assertExpansionExportTarget(result.filePath, templatePath);

  reportProgress(progressContext, 5, '正在检查原稿并定位新增章节。');
  const data = { project_overview: payload.originalSourceMarker, outline: payload.outline };
  const hasRich = payload.outline.some(item => /^\s*\||```|!\[/m.test(item.content || ''));
  const buffer = hasRich
    ? await require('./planExpansionRichExport.cjs').buildRichPreservedDocx(templatePath, data, { onProgress, warnings })
    : buildPreservedDocx(templatePath, data);

  reportProgress(progressContext, 95, '正在写入 Word 文件。');
  if (inspectOriginalDocx(templatePath).marker !== payload.originalSourceMarker) throw new Error('原稿已变化，未写入导出文件，请重新检查。');
  warnings.push(...bidLayoutWarnings(buffer));
  await fs.promises.writeFile(result.filePath, buffer);
  const message = warnings.length ? '已保留原稿格式导出方案，请核对 ' + warnings.length + ' 条导出提示。' : '已保留原稿格式导出方案。';
  reportProgress(progressContext, 100, message, { phase: 'success' });
  return { success: true, path: result.filePath, filePath: result.filePath, message, warnings };
}

async function exportOriginalTemplateWord(payload = {}, onProgress, bidOutput) {
  if (!Array.isArray(payload.outline) || !payload.outline.length) {
    throw new Error('没有可导出的目录内容');
  }

  const templatePath = resolveTemplatePath(payload.originalTemplatePath || payload.templatePath);
  if (!templatePath || !fs.existsSync(templatePath)) {
    throw new Error('未找到原方案 DOCX 模板，请重新导入原方案后再试');
  }
  if (path.extname(templatePath).toLowerCase() !== '.docx') {
    throw new Error('原格式导出当前仅支持 DOCX 原方案，请使用 DOCX 原方案重新导入，或改用优化格式导出');
  }

  if (payload.preserveOriginalFormat === true) return exportPreservedPlanWord(payload, templatePath, onProgress);
  const progressContext = { onProgress, warnings: [], stats: countOutlineStats(payload.outline || [], (payload.documentScope || payload.document_scope) === 'bid') };
  const recheck = bidOutput?.recheck;
  const defaultFilename = `${sanitizeFilename(payload.project_name || '已有方案扩写')}-原格式${recheck?.replay ? '-复验' : ''}.docx`;
  const defaultDir = app?.getPath ? app.getPath('documents') : process.env.USERPROFILE || process.cwd();
  const result = await dialog.showSaveDialog({
    title: recheck?.replay ? '另存原格式复验副本' : '原格式导出 Word 文档',
    defaultPath: path.join(defaultDir, defaultFilename),
    filters: [{ name: 'Word 文档', extensions: ['docx'] }],
  });

  if (result.canceled || !result.filePath) {
    reportProgress(progressContext, 0, '已取消导出。', { phase: 'canceled' });
    return { success: false, canceled: true, message: '已取消导出' };
  }

  assertExpansionExportTarget(result.filePath, templatePath);
  reportProgress(progressContext, 5, '正在读取原方案 DOCX 模板。');

  const zip = new AdmZip(templatePath);
  const documentEntry = zip.getEntry('word/document.xml');
  if (!documentEntry) {
    throw new Error('原方案 DOCX 结构异常，未找到 word/document.xml');
  }

  reportProgress(progressContext, 45, '正在将扩写正文写入原方案结构。');
  const documentXml = documentEntry.getData().toString('utf-8');
  const injection = injectOriginalTemplateContent(documentXml, payload.outline || []);
  if (!injection.matchedCount && injection.unmatchedCount) {
    addWarning(progressContext, '未匹配到原方案章节标题，扩写内容已追加到文档末尾。');
  } else if (injection.unmatchedCount) {
    addWarning(progressContext, `${injection.unmatchedCount} 个章节未匹配到原方案标题，已追加到文档末尾。`);
  }

  zip.updateFile('word/document.xml', Buffer.from(injection.xml, 'utf-8'));
  reportProgress(progressContext, 88, '正在写入原格式 Word 文件。');
  neutralizeWordPackage(zip);
  const output = zip.toBuffer();
  progressContext.warnings.push(...bidLayoutWarnings(output));
  bidOutput?.beforeWrite();
  assertExpansionExportTarget(result.filePath, templatePath);
  await require('./bidWordRecheck.cjs').writeExport(result.filePath, output, recheck?.replay);

  const message = injection.matchedCount
    ? `Word 已按原方案格式导出，已匹配 ${injection.matchedCount} 个原方案章节，请打开文档核对扩写内容位置和分页。`
    : 'Word 已按原方案格式导出，请打开文档核对扩写内容位置和分页。';
  const exported = { success: true, path: result.filePath, filePath: result.filePath, message, warnings: progressContext.warnings };
  const response = recheck ? await recheck.finish(payload, exported, onProgress) : exported;
  reportProgress(progressContext, 100, message, { phase: 'success' });
  return response;
}

function resolveBidTemplatePayload(payload = {}, templateStore) {
  const documentScope = payload.documentScope || payload.document_scope;
  const exportMode = payload.exportMode || payload.export_mode;
  if (exportMode !== 'custom-template') return payload;
  if (documentScope !== 'bid') {
    throw new Error('自定义招投标模板不能用于其他业务模块');
  }

  const templateId = String(payload.templateId || payload.template_id || '').trim();
  if (!templateId) {
    if (payload.templatePreview === true || payload.template_preview === true) {
      if (!(payload.exportFormat || payload.export_format)) {
        throw new Error('未找到当前模板的测试导出配置');
      }
      return payload;
    }
    throw new Error('请选择一个已保存的招投标模板');
  }

  if (!templateStore || typeof templateStore.get !== 'function') {
    throw new Error('招投标模板服务尚未就绪，请重启客户端后重试');
  }
  const template = templateStore.get(templateId);
  if (!template) {
    throw new Error('所选招投标模板已不存在，请重新选择');
  }
  return {
    ...payload,
    templateId: template.templateId,
    exportFormat: payload.singleColumn === true
      ? { ...template.config, page:{ ...template.config.page, two_column:false } } : template.config,
  };
}

function sanitizeWordPreviewHtml(html) {
  const $ = cheerio.load(String(html || ''), { decodeEntities: false }, false);
  $('script, style, iframe, object, embed, form, svg, math').remove();
  $('*').each((_index, node) => {
    for (const attribute of Object.keys(node.attribs || {})) {
      const value = node.attribs[attribute];
      const allowedImage = node.name === 'img' && attribute === 'src'
        && /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value);
      const allowedAlt = node.name === 'img' && attribute === 'alt';
      const allowedLink = node.name === 'a' && attribute === 'href' && /^https?:\/\//i.test(value);
      const allowedSpan = (node.name === 'td' || node.name === 'th')
        && (attribute === 'colspan' || attribute === 'rowspan') && /^\d{1,2}$/.test(value);
      if (!allowedImage && !allowedAlt && !allowedLink && !allowedSpan) $(node).removeAttr(attribute);
    }
  });
  return $.html();
}

function createExportService({ configStore, getTemplateStore } = {}) {
  return {
    async previewWord(payload = {}) {
      if (!Array.isArray(payload.outline) || payload.outline.length !== 1 || payload.outline[0]?.children?.length) {
        throw new Error('请选择一个有正文的小节进行 Word 预览');
      }
      const content = String(payload.outline[0]?.content || '').trim();
      if (!content) throw new Error('当前小节尚无正文');
      const result = await buildDocxResult({
        documentScope: 'bid',
        exportMode: 'basic',
        documentProfile: payload.documentProfile === 'feasibility-report' ? 'feasibility-report' : undefined,
        feasibility_options: payload.documentProfile === 'feasibility-report' ? { project_id: payload.projectId } : undefined,
        project_name: String(payload.project_name || '技术方案'),
        outline: [{ id: String(payload.outline[0].id || 'preview'), title: String(payload.outline[0].title || '当前小节'), description: '', content }],
      }, { config: configStore?.load?.() || null });
      const imageWarnings = result.warnings.filter((warning) => String(warning).startsWith('图片无法导出：'));
      if (imageWarnings.length) throw new Error(`有 ${imageWarnings.length} 张图片无法用于 Word 预览：${imageWarnings[0]}`);
      // DOCX 页面渲染器在混合中英文、列表和长代码块时会发生行高测量错误。
      // 从同一份已生成的 DOCX 提取只读 HTML，避免预览文字互相覆盖。
      const preview = await mammoth.convertToHtml({ buffer: result.buffer }, {
        styleMap: ["p[style-name='CodeBlock'] => pre:fresh"],
      });
      return sanitizeWordPreviewHtml(preview.value);
    },
    showExportFile(filePath) {
      const target = String(filePath || '').trim();
      if (!target || !path.isAbsolute(target) || !fs.existsSync(target)) {
        throw new Error('导出的 Word 文件不存在或路径无效');
      }
      shell.showItemInFolder(target);
      return { success: true, path: target };
    },
    async exportWord(payload = {}, onProgress, preparedBusinessBuffer, options = {}) {
      const recheck = options.bidOutput?.recheck;
      if (payload.recheckId && !recheck?.replay) throw Error('无法确定上次导出的项目，请重新选择排版。');
      if (recheck) payload = recheck.prepare(payload);
      if (payload.exportMode === 'original-template') {
        return exportOriginalTemplateWord(payload, onProgress, options.bidOutput);
      }

      if (!Array.isArray(payload.outline) || (!payload.outline.length && !options.responseTable && !options.schedules?.length && !options.qualityReport)) {
        throw new Error('没有可导出的目录内容');
      }

      const config = configStore ? configStore.load() : null;
      const documentScope = payload.documentScope || payload.document_scope;
      const exportMode = payload.exportMode || payload.export_mode;
      if (exportMode === 'custom-template' && !recheck?.replay) {
        const templateStore = typeof getTemplateStore === 'function' ? getTemplateStore() : null;
        payload = resolveBidTemplatePayload(payload, templateStore);
      }
      if (documentScope === 'bid' && exportMode === 'custom-template' && !(payload.exportFormat || payload.export_format)) {
        throw new Error('未找到本次导出的自定义模板配置');
      }
      if (documentScope === 'bid' && exportMode === 'word-optimization' && !isWordOptimizationEnabled(config)) {
        throw new Error('请先到 设置 > 技能管理 启用 word-optimization');
      }

      const reformattedExpansion = documentScope === 'bid' && payload.workflowKind === 'existing-plan-expansion'
        && Boolean(payload.originalSourceMarker);
      const expansionSourcePath = reformattedExpansion ? resolveTemplatePath(payload.originalTemplatePath) : undefined;
      const combineBusiness = documentScope === 'bid' && payload.includeBusinessWord === true;
      let businessFile;
      let businessBuffer = combineBusiness ? preparedBusinessBuffer : undefined;
      if (combineBusiness && !businessBuffer) {
        const selection = await dialog.showOpenDialog({
          title: '选择已填写的商务标 Word',
          properties: ['openFile'],
          filters: [{ name: 'Word 文档', extensions: ['docx'] }],
        });
        if (selection.canceled || !selection.filePaths[0]) {
          return { success: false, canceled: true, message: '已取消选择商务标' };
        }
        businessFile = fs.realpathSync(selection.filePaths[0]);
        businessBuffer = fs.readFileSync(businessFile);
        openBusinessWord(businessBuffer);
      }

      const stats = countOutlineStats(payload.outline || [], (payload.documentScope || payload.document_scope) === 'bid');
      const progressContext = { onProgress, warnings: [], stats };
      const feasibilityReport = payload.document_profile === 'feasibility-report' || payload.documentProfile === 'feasibility-report';
      const patentDisclosure = payload.document_profile === 'patent-disclosure' || payload.documentProfile === 'patent-disclosure';
      const documentProfile = payload.document_profile || payload.documentProfile;
      const defaultFilename = options.qualityReport
        ? sanitizeFilename(payload.project_name || '投标文件') + '-综合质量报告.docx'
        : options.schedules
        ? sanitizeFilename(payload.project_name || '投标文件') + '-专项附表' + (payload.outline.length ? '-含正文' : '') + '.docx'
        : options.responseTable
        ? sanitizeFilename(payload.project_name || '投标文件') + '-' + options.responseTable.kind + (payload.outline.length ? '-含正文' : '') + '.docx'
        : feasibilityReport
        ? `${sanitizeFilename(payload.project_name || '建设项目')}-可行性研究报告.docx`
        : patentDisclosure
        ? `${sanitizeFilename(payload.project_name || '专利')}-技术交底书.docx`
        : documentProfile === 'official-document'
        ? `${sanitizeFilename(payload.project_name || '公文文稿')}.docx`
        : documentProfile === 'grant-application'
        ? `${sanitizeFilename(payload.project_name || '课题申报书')}.docx`
        : `${sanitizeFilename(payload.project_name || '标书文档')}-技术方案.docx`;
      const defaultDir = app?.getPath ? app.getPath('documents') : process.env.USERPROFILE || process.cwd();
      const result = await dialog.showSaveDialog({
        title: recheck?.replay ? '另存整本复验副本' : '导出 Word 文档',
        defaultPath: path.join(defaultDir, recheck?.replay ? defaultFilename.replace(/\.docx$/, '-复验.docx')
          : combineBusiness ? `${sanitizeFilename(payload.project_name || '标书文档')}-技术标与商务标.docx` : defaultFilename),
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });

      if (result.canceled || !result.filePath) {
        reportProgress(progressContext, 0, '已取消导出。', { phase: 'canceled' });
        return { success: false, canceled: true, message: '已取消导出' };
      }

      reportProgress(progressContext, 2, stats.mermaidCount
        ? `检测到 ${stats.mermaidCount} 张 Mermaid 图，导出时会转换为 Word 图片。`
        : '正在准备 Word 导出。');

      if (reformattedExpansion) {
        if (expansionSourcePath) assertExpansionExportTarget(result.filePath, expansionSourcePath);
        payload = prepareReformattedExpansion(payload, expansionSourcePath, exportMode === 'basic', options.textOnly);
      }

      const warnings = [];
      const buildResult = await buildDocxResult(payload, { onProgress, warnings, config, textOnly: options.textOnly, reformattedExpansion, responseTable: options.responseTable, schedules: options.schedules, qualityReport: options.qualityReport });
      const imageWarnings = buildResult.warnings.filter((warning) => String(warning).startsWith('图片无法导出：'));
      if (imageWarnings.length) {
        const message = `有 ${imageWarnings.length} 处图片无法插入，Word 未导出。请回到正文生成阶段修复或替换图片后重试。`;
        reportProgress({ onProgress, warnings: imageWarnings, stats: buildResult.stats }, 96, message, { phase: 'error' });
        throw new Error(`${message}\n${imageWarnings.slice(0, 5).join('\n')}`);
      }
      reportProgress({ onProgress, warnings: buildResult.warnings, stats: buildResult.stats }, 96, '正在写入 Word 文件。');
      const checked = await require('./bidWordChapters.cjs').enforce(buildResult.buffer,payload.outline,options.bidOutput);
      const technicalBuffer = neutralizeWordBuffer(checked);
      const output = businessBuffer ? combineBidWord(technicalBuffer, neutralizeWordBuffer(businessBuffer)) : technicalBuffer;
      if (businessFile && fs.existsSync(result.filePath)) {
        const source = fs.statSync(businessFile);
        const target = fs.statSync(result.filePath);
        if (source.dev === target.dev && source.ino === target.ino) {
          throw new Error('请选择其他位置，避免覆盖商务标原件');
        }
      }

      if (documentScope === 'bid') {
        buildResult.warnings.push(...bidLayoutWarnings(output));
      }
      const pendingWriteCheck = options.beforeWrite?.(result.filePath);
      if (pendingWriteCheck) await pendingWriteCheck;
      options.bidOutput?.beforeWrite();
      await require('./bidWordRecheck.cjs').writeExport(result.filePath, output, recheck?.replay);
      const message = combineBusiness
        ? '合并文档已导出，请用 Microsoft Word 打开并另存，再复核商务标和页码。'
        : buildResult.warnings.length
        ? `Word 已导出，但有 ${buildResult.warnings.length} 条导出提示，请打开文档核对。`
        : 'Word 已导出，请打开文档核对图片、表格和版式。';
      const exported = { success: true, path: result.filePath, filePath: result.filePath, message, warnings: buildResult.warnings };
      const response = recheck ? await recheck.finish(payload, exported, onProgress) : exported;
      reportProgress({ onProgress, warnings: response.warnings, stats: buildResult.stats }, 100, message, { phase: 'success' });
      return response;
    },
  };
}

module.exports = {
  countMermaidBlocks,
  assertImageExportable,
  fitReplacementImage,
  resolveAssetImagePath,figureExportStyle,
  buildDocxBuffer,
  buildDocxResult,
  createExportService,
  inlineSvgClassStyles,
  normalizeMermaidForExport,
  resolveBidTemplatePayload,
  svgBufferToPngBuffer,
};
