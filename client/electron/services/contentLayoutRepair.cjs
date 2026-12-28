const path = require('node:path');

async function readWordLayout(file, options) {
  const { BrowserWindow } = require('electron');
  const window = new BrowserWindow({ show: false, webPreferences: {
    preload: path.join(__dirname, 'wordLayoutPreload.cjs'), sandbox: false,
    nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
  } });
  let timeout;
  try {
    await window.loadURL('data:text/html;charset=utf-8,<html><body></body></html>');
    return await Promise.race([
      window.webContents.executeJavaScript(`window.wordLayout.read(${JSON.stringify(file)},${JSON.stringify(options)})`),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Word 格式自检超时，请检查文档大小')), 120000); }),
    ]);
  } finally {
    clearTimeout(timeout);
    if (!window.isDestroyed()) window.destroy();
  }
}

function layoutParagraphs(blocks) {
  return (blocks || []).flatMap((block) => block.kind === 'paragraph' ? [block]
    : (block.rows || []).flatMap((row) => (row.cells || []).flatMap((cell) => layoutParagraphs(cell.blocks))));
}

function paragraphText(paragraph) {
  return (paragraph.lines || []).flatMap((line) => (line.spans || []).map((span) => span.text || '')).join('');
}

function inspectWordLayout(layout) {
  const pages = Array.isArray(layout?.pages) ? layout.pages : [];
  const pageTexts = pages.map((page) => layoutParagraphs(page.fragments).map(paragraphText).join(''));
  const issues = [];
  pages.forEach((page, index) => {
    if (index === 0 || index === pages.length - 1) return;
    const blocks = page.fragments || [];
    const paragraphs = layoutParagraphs(blocks);
    const readable = paragraphs.map(paragraphText).join('').trim();
    const bottom = Math.max(0, ...blocks.map((block) => (block.box?.y || 0) + (block.box?.height || 0)));
    const height = page.contentBox?.height || 0;
    const end = blocks.at(-1);
    const nextParagraph = pages[index + 1]?.fragments?.[0];
    const manualBreak = block => block?.props?.some(prop => ['pageBreakBefore', 'sectPr'].includes(prop.localName))
      || block?.lines?.some(line => line.pageBreak || line.columnBreak || line.spans?.some(span => span.breakType === 'page' || span.breakType === 'column'));
    // 表内段落和分栏末尾无法可靠推断下一张图的位置，只保留页码提示。
    const precedingText = end?.kind === 'paragraph' ? paragraphText(end).trim().slice(-160) : '';
    const nextStartsWithImage = precedingText.length >= 12 && nextParagraph?.kind === 'paragraph'
      && !manualBreak(end) && !manualBreak(nextParagraph)
      && (!page.contentBox?.width || end.box?.width >= page.contentBox.width * 0.8)
      && Boolean(nextParagraph.lines?.some(line => line.drawings?.length))
      && (nextParagraph.box?.height || 0) > height - bottom;
    if (readable.length > 120 && height > 0 && height - bottom > Math.max(100, height * 0.3)
      && !nextParagraph?.props?.some((prop) => prop.localName === 'pageBreakBefore')) {
      issues.push({ page: index + 1, code: 'bottom-space', repairable: nextStartsWithImage, precedingText,
        message: nextStartsWithImage ? '图片被挤到下一页，当前页有较大留白。' : '正文止于页面上半部，请核对分页留白。' });
    }
  });
  return { pageCount: pages.length, checkedPages: pages.length, pageTexts, issues };
}

function normalizeLayoutText(value) {
  return String(value || '').replace(/[\s\u00a0\u3000]+/g, '').toLocaleLowerCase();
}

// 只修补有正文且可定位到小节的页尾留白；空白页和越界文字需要人工检查模板。
function selectLayoutRepairTargets(audit, contexts) {
  const pages = Array.isArray(audit?.pageTexts) ? audit.pageTexts : [];
  const sections = (contexts || []).filter((context) => context?.item?.title && context?.content);
  if (!pages.length || !sections.length) return [];
  const issues = (audit.issues || []).filter(issue => issue.code === 'bottom-space' && issue.repairable === true);
  if (!issues.length) return [];
  const anchors = [];
  for (const context of sections) {
    const parts = context.content.split(/\r?\n(?:[ \t]*\r?\n)+/).map(s => s.trim());
    for (let index = 1; index < parts.length; index++) {
      if (!/^(?:!\[.*?\]\(|<img\b|```mermaid\b)/i.test(parts[index])) continue;
      const paragraph = parts[index - 1];
      if (!paragraph || /^(?:[#|>]|```|~~~|<|!\[)|\|.*\|/m.test(paragraph)) continue;
      anchors.push({ context, paragraph, normalized: normalizeLayoutText(paragraph.replace(/\*\*/g, '')) });
    }
  }
  const seen = new Set();
  const targets = [];
  for (const issue of issues) {
    const tail = normalizeLayoutText(issue.precedingText || pages[issue.page - 1]).slice(-80);
    if (tail.length < 12) continue;
    const matches = anchors.filter(anchor => anchor.normalized.endsWith(tail));
    if (matches.length !== 1) continue;
    const { context, paragraph } = matches[0];
    if (seen.has(context.item.id)) continue;
    seen.add(context.item.id);
    targets.push({ ...context, layoutPage:issue.page, precedingText:paragraph.slice(-160), layoutAnchor:paragraph });
  }
  return targets;
}

module.exports = { readWordLayout, inspectWordLayout, selectLayoutRepairTargets };
