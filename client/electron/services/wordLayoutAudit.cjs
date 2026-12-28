const fs = require('node:fs/promises');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { readWordLayout } = require('./contentLayoutRepair.cjs');

const MAX_ISSUES = 24;
const updateHint = '请用 Word 或 WPS 更新整个目录和页码域，再检查最终分页。';

function xmlAttribute(tag, name) {
  return tag.match(new RegExp(`\\b${name.replace(':', '\\:')}="([^"]*)"`))?.[1];
}

function inspectDocxStructure(buffer) {
  const zip = new AdmZip(buffer);
  const documentXml = zip.getEntry('word/document.xml')?.getData().toString('utf8');
  if (!documentXml) throw new Error('DOCX 缺少正文文件 word/document.xml');
  const issues = [];
  let issueCount = 0;
  const add = (code, message) => {
    issueCount++;
    if (issues.length < MAX_ISSUES) issues.push({ page: null, severity: 'review', code, message });
  };
  const pageBreak = /<w:br\b(?=[^>]*\bw:type="page")[^>]*\/?\s*>/g;
  const parts = documentXml.split(pageBreak);
  const hasContent = (part) => /<w:t\b[^>]*>\s*[^<\s][^<]*<\/w:t>|<w:(?:drawing|pict|object)\b/.test(part);
  for (let index = 1; index < parts.length - 1; index += 1) {
    if (!hasContent(parts[index])) {
      add('consecutive-page-breaks', '发现连续手动分页符之间没有正文或图片，可能产生空白页。');
    }
  }
  if (parts.length > 1 && !hasContent(parts.at(-1))) add('trailing-page-break', '文档末尾有手动分页符，可能产生空白页。');

  const section = [...documentXml.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].at(-1)?.[0] || '';
  const pageSize = section.match(/<w:pgSz\b[^>]*\/?\s*>/)?.[0] || '';
  const margins = section.match(/<w:pgMar\b[^>]*\/?\s*>/)?.[0] || '';
  const pageWidth = Number(xmlAttribute(pageSize, 'w:w'));
  const leftMargin = Number(xmlAttribute(margins, 'w:left'));
  const rightMargin = Number(xmlAttribute(margins, 'w:right'));
  const usableWidth = pageWidth - leftMargin - rightMargin;
  if (pageWidth > 0 && usableWidth <= 0) add('invalid-page-margins', '左右页边距不小于纸张宽度，正文区域可能无法显示。');
  if (usableWidth > 0) {
    for (const [tag] of documentXml.matchAll(/<wp:extent\b[^>]*\/?\s*>/g)) {
      if (Number(xmlAttribute(tag, 'cx')) > usableWidth * 635 * 1.05)
        add('wide-image', '图片的显示宽度超过页面可用宽度，请检查是否越过页边距。');
    }
    for (const [tag] of documentXml.matchAll(/<w:tblW\b[^>]*\/?\s*>/g)) {
      if (xmlAttribute(tag, 'w:type') === 'dxa' && Number(xmlAttribute(tag, 'w:w')) > usableWidth * 1.05)
        add('wide-table', '表格的指定宽度超过页面可用宽度，请检查是否越过页边距。');
    }
  }

  // 只识别明确的 Word 标题与本应用的 SEQ 域，不把普通正文里的“图 1”判作题注。
  const seq = { YDBFigure: 0, YDBTable: 0 };
  let previous = '', outlined = 0;
  const enabled = (xml, tag) => new RegExp('<w:' + tag + '\\b(?![^>]*w:val="(?:0|false|off)")').test(xml);
  for (const [part] of documentXml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)) {
    const text = [...part.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('').trim();
    if (/<w:outlineLvl\b/.test(part)) {
      outlined++;
      if (!enabled(part,'keepNext')) add('orphan-heading', '标题可能单独留在页尾：' + text.slice(0,45));
    }
    const field = part.match(/<w:fldSimple\b[^>]*w:instr="SEQ (YDBFigure|YDBTable)\b[^>]*>([\s\S]*?)<\/w:fldSimple>/);
    if (field) {
      const type = field[1];
      const number = Number(field[2].match(/<w:t\b[^>]*>(\d+)<\/w:t>/)?.[1]);
      if (++seq[type] !== number) add('caption-sequence', '图表编号不连续，请更新域：' + text.slice(0,45));
      const hasFigure = /<w:drawing\b|<o:OLEObject\b[^>]*\bProgID="Visio\.Drawing(?:\.\d+)?"/.test(previous);
      if (type==='YDBFigure' && (!hasFigure || !enabled(previous,'keepNext'))) {
        add('detached-figure', '图片与图题可能分居两页：' + text.slice(0,45));
      }
      if (type==='YDBTable' && !enabled(part,'keepNext')) add('detached-table', '表题可能与表格分离：' + text.slice(0,45));
    }
    previous = part;
  }
  if (/\bTOC\s+[^<]*\\o\b/.test(documentXml) && !outlined && !/<w:pStyle\b[^>]*w:val="Heading\d"/i.test(documentXml)) add('empty-toc','目录没有可识别的正文大纲标题。');
  for (const [table] of documentXml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)) {
    const rows = table.match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g) || [];
    if (rows.length<8) continue;
    const label = rows[0].match(/<w:t\b[^>]*>([^<]+)/)?.[1]?.slice(0,30) || '未命名表格';
    if (!enabled(rows[0],'tblHeader')) add('table-header','长表格未设置跨页重复表头：' + label);
    if (!rows.some(row=>enabled(row,'cantSplit'))) add('table-split','长表格的普通行可能跨页断开：' + label);
  }

  const relationshipsXml = zip.getEntry('word/_rels/document.xml.rels')?.getData().toString('utf8') || '';
  const targets = new Map();
  for (const [tag] of relationshipsXml.matchAll(/<Relationship\b[^>]*\/?\s*>/g)) {
    targets.set(xmlAttribute(tag, 'Id'), xmlAttribute(tag, 'Target'));
  }
  const imageRefs = new Set();
  for (const [, id] of documentXml.matchAll(/\br:embed="([^"]+)"/g)) {
    if (imageRefs.has(id)) continue;
    imageRefs.add(id);
    const target = targets.get(id);
    const imagePath = target && path.posix.normalize(target.startsWith('/') ? target.slice(1) : path.posix.join('word', target));
    if (!imagePath || !zip.getEntry(imagePath)) {
      add('missing-image', '发现图片引用缺失或图片文件未写入 DOCX，导出后可能显示为空白。');
    }
  }
  return { renderer: '内置结构检查', pageCount: null, checkedPages: 0, issues, issueCount, truncated: issueCount > issues.length };
}

// 只需要判断空白和 90 字阈值。跨 span 的空格计入长度，两端空格忽略，等价于拼接后 trim。
function pageSummary(blocks) {
  let length = 0, spaces = 0;
  function scan(parts) {
    for (const block of parts) {
      if (block.kind !== 'paragraph') {
        for (const row of block.rows || []) {
          for (const cell of row.cells || []) if (scan(cell.blocks || [])) return true;
        }
        continue;
      }
      for (const line of block.lines || []) {
        if (line.drawings?.length) return true;
        for (const span of line.spans || []) {
          if (length >= 90) break;
          const text = length ? span.text || '' : (span.text || '').trimStart();
          const used = text.trimEnd().length;
          if (!used) spaces += text.length;
          else {
            length += spaces + used;
            spaces = text.length - used;
          }
        }
      }
    }
    return false;
  }
  const hasDrawing = scan(blocks);
  return { length, hasDrawing };
}

function inspectRenderedLayout(layout) {
  const pages = Array.isArray(layout?.pages) ? layout.pages : [];
  if (pages.length === 0) throw new Error('内置布局引擎没有返回页面');
  const issues = [];
  let issueCount = 0;
  const checkedPages = pages.length;
  const add = (page, code, message, severity = 'review') => {
    issueCount++;
    if (issues.length < MAX_ISSUES) issues.push({ page, severity, code, message });
  };
  for (let index = 0; index < checkedPages; index += 1) {
    const page = pages[index];
    const blocks = page.fragments || [];
    const { length, hasDrawing } = pageSummary(blocks);
    const hasTable = blocks.some((block) => block.kind === 'table');
    const pageNumber = index + 1;
    if (!length && !hasDrawing && !hasTable) {
      add(pageNumber, 'blank-page', '页面正文区域没有可读取的文字、图片或表格，请核对是否为空白页。', 'warning');
      continue;
    }
    if (index <= 1 || index >= pages.length - 1 || !length || hasDrawing) continue;
    if (length < 90 && !hasTable) {
      add(pageNumber, 'sparse-page', `正文仅约 ${length} 字，请核对是否存在大块留白。`);
      continue;
    }
    const contentHeight = Number(page.contentBox?.height) || 0;
    let bottom = 0;
    for (const block of blocks) bottom = Math.max(bottom, (Number(block.box?.y) || 0) + (Number(block.box?.height) || 0));
    if (contentHeight > 0 && length >= 90 && bottom < contentHeight * 0.53) {
      add(pageNumber, 'bottom-space', '正文止于页面上半部，请核对是否存在不必要的分页。');
    }
  }
  return {
    renderer: '内置分页预检',
    pageCount: pages.length,
    checkedPages,
    issues,
    issueCount,
    truncated: issueCount > issues.length,
    note: '使用内置布局引擎预检分页；Word/WPS 的实际分页和表格跨页可能有差异。',
  };
}

function inspectWordDocument(buffer, layout, chapters) {
  const rendered = inspectRenderedLayout(layout);
  const structure = inspectDocxStructure(buffer);
  if (chapters?.length) {
    try {
      rendered.ranges = require('./bidWordChapters.cjs').pageRanges(buffer, layout, chapters);
    } catch {
      // 章节书签异常时仍保留整本分页检查，不能推测章节所在页。
      rendered.ranges = [];
    }
    rendered.note += ' ' + (rendered.ranges.length < chapters.length ? '未定位的章节不显示页码。' : '') + updateHint;
  }
  const issues = [...rendered.issues, ...structure.issues.slice(0, MAX_ISSUES - rendered.issues.length)];
  const issueCount = rendered.issueCount + structure.issueCount;
  return { ...rendered, issues, issueCount, truncated: issueCount > issues.length };
}

function inspectStructureOnly(buffer, error) {
  const structure = inspectDocxStructure(buffer);
  const reason = String(error?.message || error).slice(0, 300);
  return { ...structure, note: '内置分页预检未完成，已检查 DOCX 结构：' + reason + '。' + updateHint };
}

async function checkWordLayout(filePath, chapters) {
  const target = String(filePath || '').trim();
  if (!path.isAbsolute(target) || path.extname(target).toLowerCase() !== '.docx') throw new Error('请选择有效的 DOCX 导出文件');
  const stat = await fs.stat(target, { bigint: true });
  if (!stat.isFile()) throw new Error('DOCX 文件不存在');
  if (stat.size > 100n * 1024n * 1024n) throw new Error('DOCX 超过 100 MB，请先缩小文档后再进行版式自检');
  const ensureUnchanged = async () => {
    const current = await fs.stat(target, { bigint: true }).catch(() => null);
    const changed = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].filter(key => stat[key] !== current?.[key]);
    if (changed.length) {
      console.warn('[word-layout] 检查期间文件属性变化', changed);
      throw new Error('文件已变化，请重新检查。');
    }
  };

  // 仅传章节定位字段，保留正文生成修复调用需要的完整布局接口。
  const refs = Array.isArray(chapters) ? chapters.map(({ id, title, chapterKey }) => ({ id, title, chapterKey })) : [];
  let result;
  try {
    result = await readWordLayout(target, { audit: true, chapters: refs });
  } catch (error) {
    // 分页进程不可用时仍可降级，检查中的文件变化不能降级为一次有效的结构检查。
    await ensureUnchanged();
    result = inspectStructureOnly(await fs.readFile(target), error);
  }
  await ensureUnchanged();
  return result;
}

module.exports = { checkWordLayout, inspectDocxStructure, inspectRenderedLayout, inspectWordDocument, inspectStructureOnly };
