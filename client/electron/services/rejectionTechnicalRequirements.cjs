// 只接管有技术表头、编号和完整指标内容的 Markdown 行。无法可靠分列、跨页或需结合
// 评分/固定承诺模板的内容仍交给模型，引用始终取自未经改写的原文。
const clean = text => text.replace(/<br\s*\/?>|&nbsp;|[\s*]/gi, '');
const separator = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/;
function columns(line) {
  const text = line.trim();
  if (!text.startsWith('|') || !text.endsWith('|') || text.includes('\\|')) return [];
  return text.slice(1, -1).split('|').map(clean);
}
function technicalHeader(cells) {
  const number = cells.findIndex(cell => /^(?:序号|编号|项号)$/.test(cell));
  const value = cells.findIndex(cell => /^(?:指标要求|技术指标要求|技术要求|技术参数(?:要求)?|技术规格(?:要求)?|技术性能要求)$/.test(cell));
  if (number < 0 || value < 0 || cells.some(cell => /得分|分值|评分|偏离|响应情况|投标响应|应答/.test(cell))) return;
  const title = cells.findIndex(cell => /^(?:指标项|指标名称|参数名称)$/.test(cell));
  return { number, value, title, width: cells.length, label: cells.join(' / ') };
}

// 有些 PDF 转 Markdown 时会把指标名额外放在上一行任意一列。
function repeatedTitle(cells, next, header) {
  const nonempty = cells.filter(Boolean);
  return nonempty.length === 1 && header.title >= 0 && /^\d+$/.test(next[header.number]) &&
    nonempty[0] === next[header.title];
}

const headingPattern = /^(?:#{1,6}\s+|\d+[、．])[^|<。；]{2,60}$/;
// 同一设备类型下可有多个同名小节，提取指标表与补查星标使用同一条目录路径。
function tenderHeadings() {
  const path = [];
  return line => {
    if (!headingPattern.test(line)) return;
    const depth = line.match(/^#+/)?.[0].length;
    if (depth) {
      path.length = depth - 1;
      path.push(line.replace(/^#+\s*/, '').trim());
    } else {
      // 编号设备并列于当前 Markdown 章节之下，保留上级技术或商务范围。
      return [...path.filter(Boolean), line].join(' · ');
    }
    return path.filter(Boolean).join(' · ');
  };
}

const extractedMarker = '【指标行已在本地提取】';

function splitTechnicalTender(standard) {
  const lines = standard.split(/(?<=\n)/);
  const rows = [];
  const headings = tenderHeadings();
  let current, heading = '', offset = 0;
  const remainder = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], quote = line.trim(), cells = columns(line);
    const start = offset + line.indexOf(quote);
    offset += line.length;
    if (!cells.length && !quote.includes('★')) heading = headings(quote) ?? heading;
    if (cells.length && separator.test(lines[i + 1] || '') && !cells.some(cell => /^\d+$/.test(cell))) {
      const header = technicalHeader(cells);
      if (header) current = {...header, heading};
      else if (!current || cells.length !== current.width || cells.some(cell => /序号|分值|投标响应/.test(cell)) ||
          (cells[0] && !repeatedTitle(cells, columns(lines[i + 2] || ''), current))) current = undefined;
    }
    if (current && quote && !cells.length && !/^(?:第\s*\d+\s*页|采购需求|技术要求)$/.test(quote)) current = undefined;
    if (current && cells.length === current.width && /^\d+$/.test(cells[current.number]) &&
        cells[current.value]?.length >= 3 && !/承诺|声明|保证书|保证函|评分|得分|加分|扣分|资格审查|投标报价|企业业绩/.test(quote)) {
      // 下一行是无序号的续行（页眉、页码不算正文）时不能仅保存前半行。
      let next = i + 1;
      while (next < lines.length && (/^(?:第\s*\d+\s*页|采购需求|技术要求)?$/.test(lines[next].trim()) ||
        headingPattern.test(lines[next].trim()) || separator.test(lines[next]))) next++;
      const following = columns(lines[next] || '');
      const after = separator.test(lines[next + 1] || '') ? next + 2 : next + 1;
      const continuation = lines[next]?.trim().startsWith('|') && !/^\d+$/.test(following[current.number]) &&
        !technicalHeader(following) && !repeatedTitle(following, columns(lines[after] || ''), current);

      if (!continuation) {
        rows.push({
          kind: 'mandatory', scope: 'technical', quote, requirement: quote, offset: start,
          source: [current.heading, current.label].filter(Boolean).join(' · '),
        });
        if (repeatedTitle(columns(remainder.at(-1) || ''), cells, current)) remainder.pop();
        if (remainder.at(-1) !== extractedMarker + '\n') remainder.push(extractedMarker + '\n');
        continue;
      }
    }
    remainder.push(line);
  }
  const onlyTables = rows.length && remainder.every(line => !line.trim() || line.trim() === extractedMarker ||
    separator.test(line) || technicalHeader(columns(line)));
  return { rows, remaining: onlyTables ? '' : remainder.join('') };
}

// 模型有时将行号写成字符串、带 L 的编号或闭区间。只接受明确的正整数，不猜测错位编号。
function lineNumbers(value) {
  if (typeof value === 'number') return [value];
  if (typeof value === 'string') {
    value = value.trim().split(/\s*[-–—~至]\s*/);
  }
  if (!Array.isArray(value) || value.length > 2) return [];
  return value.map(id => {
    if (typeof id !== 'string') return id;
    const match = id.trim().match(/^(?:L?(\d+)|\[L?(\d+)\])$/i);
    return match ? Number(match[1] || match[2]) : NaN;
  });
}

// 长文只要求模型返回连续行号，不重复生成原文。行号只能指向本次请求的分段。
function numberedCatalog(text) {
  const lines = text.split(/(?<=\n)/);
  if (text.length < 6000 || lines.length < 10 || lines.some(line => line.length > 2400)) return;
  return {
    text: lines.map((line, i) => line.trim() ? `[L${i + 1}]${line}` : line).join(''),
    restore(row) {
      if (!row || !['mandatory', 'scoring'].includes(row.kind)) return;
      if (typeof row.quote === 'string' && row.quote.trim() && !row.quote.includes(extractedMarker) && text.includes(row.quote.trim())) {
        return { ...row, scope: row.scope || 'technical' };
      }
      const [start, end = start] = lineNumbers(row.lines);
      if (!Number.isInteger(start) || !Number.isInteger(end) ||
          start < 1 || end < start || end > lines.length || !lines[start - 1].trim() || !lines[end - 1].trim()) return;
      const quote = lines.slice(start - 1, end).join('').trim();
      if (!quote || quote.includes(extractedMarker)) return;
      return { ...row, quote, scope: row.scope || 'technical' };
    },
  };
}

module.exports = { splitTechnicalTender, numberedCatalog, tenderHeadings };
