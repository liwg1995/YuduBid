const SECTION_HEADING = /^\s*(?:#{1,6}\s*)?(?:第\s*)?([一二三四五六七八九十百千零〇两\d]+)\s*(标段|标包|分包|采购包|包件|包)(?:\s*(?:[：:、.．\-—]\s*|\s+).{1,80})?\s*$/;
const NOTICE = /补遗|澄清|答疑|变更公告|更正公告/;
const LOT_NUMBER = /(?:第\s*)?([一二三四五六七八九十百千零〇两\d]+(?:\s*[、和及与]\s*第?\s*[一二三四五六七八九十百千零〇两\d]+)*)\s*(?:标段|标包|分包|采购包|包件|包)/g;

function lotNumber(text) {
  const number = text.replace(/两/g, '二');
  if (/^\d+$/.test(number)) return String(Number(number));
  const digit = value => '零一二三四五六七八九'.indexOf(value);
  const parts = number.split('十');
  if (parts.length === 2 && parts.every(value => value.length <= 1)) {
    return String((parts[0] ? digit(parts[0]) : 1) * 10 + (parts[1] ? digit(parts[1]) : 0));
  }
  return number.length === 1 && digit(number) >= 0 ? String(digit(number)) : number;
}

function lotNumbers(text) {
  const numbers = [];
  for (const match of text.matchAll(LOT_NUMBER)) {
    numbers.push(...match[1].split(/\s*[、和及与]\s*第?\s*/).map(lotNumber));
  }
  return [...new Set(numbers)];
}

function noticeHeading(line) {
  const text = line.trim().replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '');
  if (text.length > 150 || !NOTICE.test(text) || /[？?]/.test(text)) return false;
  if (SECTION_HEADING.test(text) && !/(?:补遗|澄清|答疑)(?:通知|公告|文件|书)?(?:[（(]?\d+[）)]?)?$/.test(text)) return false;
  return /^#/.test(line.trim()) || /^(?:第?[一二三四五六七八九十\d]+号?|通用|公共|全部标段|各标段|第?[一二三四五六七八九十\d]+标段)?\s*(?:补遗|澄清|答疑|变更公告|更正公告)/.test(text);
}

// 只调整有明确归属的补遗，不把「另见补遗」等正文提及当成分界。
function applyNoticeScopes(sections, lines) {
  if (sections.length < 2) return sections;
  const lotIds = new Map();
  for (const section of sections) {
    const numbers = lotNumbers(section.title);
    if (numbers.length === 1) lotIds.set(numbers[0], section.id);
  }
  for (let i = 0; i < lines.length; i++) {
    if (!noticeHeading(lines[i])) continue;
    const heading = lines[i].trim();
    const depth = heading.match(/^#+/)?.[0].length || 0;
    let end = i + 1;
    while (end < lines.length) {
      const next = lines[end].trim();
      const nextDepth = next.match(/^#+/)?.[0].length;
      if (noticeHeading(next) || SECTION_HEADING.test(next) || (nextDepth && (!depth || nextDepth <= depth))) break;
      end++;
    }
    const first = lines.slice(i + 1, end).find(line => line.trim())?.trim() || '';
    const declaration = first.match(/^(?:本[^，。；]{0,12})?(?:仅适用于|适用于|针对|适用范围[：:])[^，。；]*/)?.[0] || '';
    const scope = (declaration || heading).split(/[，。；]/)[0].replace(/\s+/g, '');
    if (/不适用|除|以外|之外|其余|其他|[至~～—-]第?[一二三四五六七八九十\d]+标段/.test(scope)) continue;
    const common = /(?:全部|所有|各|全体)(?:标段|标包|分包|采购包|包件)|(?:通用|公共)(?:补遗|澄清|答疑)/.test(scope);
    const targets = lotNumbers(scope).map(number => lotIds.get(number));
    if (common && targets.length) continue;
    if (!common && (!targets.length || targets.includes(undefined) || lotIds.size !== sections.length)) continue;
    const startLine = i + 1;
    for (const section of sections) {
      const ranges = [];
      for (const range of section.includeRanges) {
        if (range.endLine < startLine || range.startLine > end) ranges.push(range);
        else {
          if (range.startLine < startLine) ranges.push({ ...range, endLine: startLine - 1 });
          if (range.endLine > end) ranges.push({ ...range, startLine: end + 1 });
        }
      }
      if (common || targets.includes(section.id)) {
        ranges.push({ startLine, endLine: end, reason: common ? '各标段共同补遗' : '指定标段补遗' });
      }
      if (!ranges.length) continue;
      section.includeRanges = normalizeRanges(ranges, lines.length);
      section.startLine = section.includeRanges[0].startLine;
      section.endLine = section.includeRanges.at(-1).endLine;
    }
    i = end - 1;
  }
  return sections;
}

function normalizeRanges(ranges, totalLines) {
  const sorted = (Array.isArray(ranges) ? ranges : [])
    .map((range) => ({
      startLine: Math.floor(Number(range?.startLine ?? range?.start_line)),
      endLine: Math.floor(Number(range?.endLine ?? range?.end_line)),
      reason: String(range?.reason || '').trim(),
    }))
    .filter((range) => Number.isInteger(range.startLine) && Number.isInteger(range.endLine)
      && range.startLine >= 1 && range.endLine >= range.startLine && range.endLine <= totalLines)
    .sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  const merged = [];
  for (const range of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && range.startLine <= previous.endLine + 1) {
      previous.endLine = Math.max(previous.endLine, range.endLine);
      if (range.reason && !previous.reason.includes(range.reason)) previous.reason = [previous.reason, range.reason].filter(Boolean).join('；');
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function normalizeBidSections(sections, markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const totalLines = lines.length;
  const normalized = (Array.isArray(sections) ? sections : []).map((section, index) => {
    const includeRanges = normalizeRanges(section?.includeRanges, totalLines);
    const title = String(section?.title || '').trim();
    if (!title || !includeRanges.length) return null;
    return {
      id: String(section.id || `section-${index + 1}`).trim(),
      title,
      startLine: includeRanges[0].startLine,
      endLine: includeRanges[includeRanges.length - 1].endLine,
      includeRanges,
      evidence: (Array.isArray(section.evidence) ? section.evidence : []).map((item) => String(item || '').trim()).filter(Boolean).slice(0, 8),
    };
  }).filter(Boolean);
  return applyNoticeScopes(normalized, lines);
}

function detectBidSections(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const headings = [];
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index].trim();
    if (text && text.length <= 100 && SECTION_HEADING.test(text) && !noticeHeading(text)) headings.push({ line: index + 1, title: text.replace(/^#+\s*/, '') });
  }
  if (headings.length < 2) return [];
  return applyNoticeScopes(headings.map((heading, index) => {
    const endLine = index + 1 < headings.length ? headings[index + 1].line - 1 : lines.length;
    return {
      id: `section-${heading.line}`,
      title: heading.title,
      startLine: heading.line,
      endLine,
      includeRanges: [{ startLine: heading.line, endLine, reason: '标题之间的连续范围，建议核对通用条款' }],
      evidence: [heading.title],
    };
  }), lines);
}

function selectBidSectionMarkdown(markdown, sectionId, candidates, keepLineNumbers = false) {
  const source = String(markdown || '');
  if (!sectionId) return source;
  const sections = normalizeBidSections(candidates?.length ? candidates : detectBidSections(source), source);
  const selected = sections.find((section) => section.id === sectionId);
  if (!selected) throw new Error('所选标段已与当前招标文件不匹配，请重新选择');
  const lines = source.split(/\r?\n/);
  const selectedLines = new Set();
  for (const range of selected.includeRanges) {
    for (let line = range.startLine; line <= range.endLine; line += 1) selectedLines.add(line);
  }
  const otherLines = new Set();
  for (const section of sections) {
    if (section.id === selected.id) continue;
    for (const range of section.includeRanges) {
      for (let line = range.startLine; line <= range.endLine; line += 1) {
        if (!selectedLines.has(line)) otherLines.add(line);
      }
    }
  }
  if (keepLineNumbers) return lines.map((line,i)=>otherLines.has(i+1) ? '' : line).join('\n');
  return lines.filter((_, index) => !otherLines.has(index + 1)).join('\n');
}

module.exports = { detectBidSections, normalizeBidSections, selectBidSectionMarkdown, lotNumbers };
