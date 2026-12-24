export const compact = text => text.replace(/[\s\u200b\ufeff]/gu, '');
export function plain(text) {
  return text.replace(/<\/?(?:p|br|li|div)\b[^>]*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '').replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi,
      key => ({ '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[key.toLowerCase()])
    .replace(/\n+/g, '\n').trim();
}

export function responseRows(bid) {
  const rows = [];
  let header;
  function consume(cells, line) {
    const names = cells.map(compact);
    const answer = names.findIndex(s => /^(?:实际响应|(?:投标人?|供应商|实际)?(?:响应|应答)(?:内容|情况|说明|参数)?|投标参数)$/.test(s));
    const requirement = names.findIndex((s, i) => i !== answer && /要求|招标参数|采购参数|招标内容|采购内容/.test(s));
    if (answer >= 0 && requirement >= 0) {
      header = { answer, requirement, width: cells.length,
        compliance: names.findIndex(s => /^(?:符合性|符合情况|响应结论|是否满足)$/.test(s)),
        deviation: names.findIndex(s => /^(?:偏离情况|偏离说明|偏差情况|偏离)$/.test(s)),
        location: names.findIndex(s => /页码|对应章节/.test(s)), names };
      return;
    }
    if (!header || cells.length !== header.width || names.every(s => /^:?-+:?$/.test(s))) return;
    const objects = [], models = [], notes = [];
    for (const [i, value] of cells.entries()) {
      const name = header.names[i];
      if (!value.trim() || [header.answer, header.requirement, header.compliance, header.deviation].includes(i) ||
          /^(?:序号|项号|编号|页码|对应章节|响应页码)$/.test(name)) continue;
      if (/^(?:产品|设备|系统|服务|模块|子系统|项目|物料|货物|标的|设备或服务|设备及服务|设备名称及型号)(?:名称|名|类别|类型)?$/.test(name)) objects.push(value);
      else if (/型号|规格编码|产品编码/.test(name)) models.push(value);
      else notes.push((name || '附加列') + '：' + value);
    }
    rows.push({ line, objects, models, notes, compliance: cells[header.compliance] || '', required: compact(cells[header.requirement]), answer: cells[header.answer],
      location: cells[header.location] || '', deviation: cells[header.deviation] || '' });
  }
  // 仅在表头明确、列数一致的行识别“实际响应”，避免把左侧招标原文当成应答。
  let line = 1, cursor = 0;
  for (const match of bid.matchAll(/<table\b[^>]*>|<\/table>|<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    line += bid.slice(cursor, match.index).split('\n').length - 1;
    cursor = match.index;
    if (match[1] === undefined) { header = undefined; continue; }
    const cells = [...match[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(cell => plain(cell[1]));
    consume(cells, line);
  }
  header = undefined;
  for (const [index, raw] of bid.split('\n').entries()) {
    if (!raw.includes('|') || /<table\b/i.test(raw)) { header = undefined; continue; }
    consume(raw.trim().replace(/^\||\|$/g, '').split('|').map(plain), index + 1);
  }
  // 只为识别到的响应行记录所属标题，避免把整份标书附到每条证据。
  if (rows.length) {
    const ordered = [...rows].sort((a,b) => a.line - b.line);
    const headings = [];
    let next = 0, file = '';
    for (const [i, raw] of bid.split('\n').entries()) {
      const heading = raw.trim().match(/^(#{1,6}\s+|\d+[、．]\s*|<h[1-6]\b[^>]*>)([^|。；]{1,100})$/i);
      if (heading) {
        const level = heading[1].match(/^#+/)?.[0].length || Number(heading[1].match(/^<h(\d)/i)?.[1]) || 1;
        headings.length = level - 1;
        headings.push(plain(heading[2]).replace(/\*/g,'').trim());
      }
      if (heading && /^文件[:：]/.test(headings.at(-1))) file = headings.at(-1);
      while (ordered[next]?.line === i+1) {
        ordered[next].file = file;
        ordered[next++].sections = headings.filter(s => s && !/^文件[:：]/.test(s));
      }
      if (next === ordered.length) break;
    }
  }
  return rows;
}

// 逐行记录标题、正文和普通表格。排除目录、偏离表和评分索引，防止把要求列当成独立佐证。
export function bodyBlocks(text) {
  const blocks = [];
  let section = '', skipTable = false, markdownTable = false;
  const isIndex = line => /实际响应|实际应答|投标响应|响应内容|应答内容|偏离情况|评分标准|招标要求|采购要求/.test(line);
  const table = /<table\b[^>]*>[\s\S]*?<\/table>/gi;
  const source = text.replace(table, raw => {
    const header = plain(raw.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/i)?.[0] || '');
    if (!isIndex(header)) return raw;
    return raw.replace(/[^\n]/g, '');
  });
  for (const [i, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line.includes('|') && !line.includes('<tr')) {
      if (!markdownTable) skipTable = isIndex(line);
      markdownTable = true;
      if (skipTable) continue;
    } else {
      skipTable = false;
      markdownTable = false;
    }
    if (!line || /^\s*\|?[-:\s|]+\|?$/.test(line) || /(?:\.{3,}|…{2,})\s*\d+\s*$/.test(line)) continue;
    if (/^(?:\d+(?:\.\d+)+|第.{1,6}章)\s+.{2,70}\s+\d{1,4}$/.test(line)) continue;
    const heading = line.match(/^(?:#{1,6}\s+|第[一二三四五六七八九十\d]+[章节]\s*|[一二三四五六七八九十]+、|\d+(?:\.\d+)+[、.\s]+)([^。；！|]{2,75})$/);
    if (heading) {
      section = plain(heading[1]).replace(/\*/g, '');
      blocks.push({ line:i+1, section, text:section, heading:true, level: line.match(/^#+/)?.[0].length || line.match(/^\d+(?:\.\d+)+/)?.[0].split('.').length || 1 });
      continue;
    }
    for (const part of line.split(/(?=<tr\b)/i)) {
      const content = plain(part.replace(/<\/t[dh]>/gi,' | ')).replace(/\s+/g,' ').trim();
      if (content.length > 1) blocks.push({ line:i+1, section, text:content, heading:false });
    }
  }
  return blocks;
}

// 去掉 Markdown 强调符，但不能把 2*10Gbps 变成 210Gbps。
export const metricText = value => compact(value.normalize('NFKC')).replace(/★|\*\*|(?<!\d)\*|\*(?!\d)/g,'');
export const normalizeClause = value => metricText(value)
  .replace(/^(?:\(?\d+(?:\.\d+)*[)、]|[-•])/, '').replace(/[。;]+$/, '').toLowerCase();

export function phrases(text, width) {
  const result = new Set();
  for (const [word] of text.matchAll(/[\p{L}\d]+/gu)) {
    for (let i = 0; i <= word.length - width; i++) result.add(word.slice(i,i+width));
  }
  return result;
}
