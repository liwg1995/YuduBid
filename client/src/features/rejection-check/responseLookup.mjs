// 只定位解析文本，不渲染 HTML，不将命中情况写入 AI 核验结果。
import { compact, plain, responseRows } from '../../shared/utils/bidText.mjs';
function lines(text) {
  return plain(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function requirements(tender, custom) {
  const items = [];
  const seen = new Set();
  function add(line, source) {
    const text = line.replace(/^#+\s*|^[-+*]\s+/g, '').trim();
    const needle = compact(text.replace(/^\s*(?:[（(]?\d+[)）、]|第[一二三四五六七八九十\d]+条)\s*/, '')
      .replace(/[★*]/g, '').replace(/[；。;]$/, ''));
    if (!needle || seen.has(needle)) return;
    seen.add(needle);
    items.push({ text, source, needle });
  }
  for (const line of lines(tender)) {
    if (/★|废标|无效(?:投标|响应)|(?:投标|响应)(?:文件)?(?:为|按|视为)?无效|否决(?:其)?投标|不予受理|实质性要求/.test(line)) {
      add(line, line.includes('★') ? '★ 条款' : '无效与废标条款');
    }
  }
  for (const line of lines(custom)) add(line, '补充项');
  return items;
}

export function lookupResponses(tender, bid, custom = '') {
  const items = requirements(tender, custom);
  if (!items.length) return [];
  const table = responseRows(bid);
  const body = bid.split('\n').map((raw, index) => ({ content: plain(raw), line: index + 1 }));
  const searchable = body.map(row => compact(row.content));
  return items.map(({ source, text, needle }) => {
    const base = { source, text };
    const matches = table.filter(row => row.required.includes(needle));
    const found = matches.find(row => compact(row.answer).includes(needle));
    if (found) {
      const excerpt = lines(found.answer).find(s => compact(s).includes(needle)) || found.answer;
      return { ...base, status: 'matched', line: found.line, location: found.location, deviation: found.deviation, excerpt };
    }
    if (matches.length) {
      const row = matches[0];
      return { ...base, status: 'review', line: row.line, location: row.location, deviation: row.deviation,
        excerpt: row.answer || '对应应答栏为空，请核对其他章节或附件。' };
    }
    const index = searchable.findIndex(s => s.includes(needle));
    if (index < 0) return { ...base, status: 'unlocated', excerpt: '未找到相同文字，请核对改写内容、图片和附件。' };
    const content = body[index].content;
    const excerpt = lines(content).find(s => compact(s).includes(needle)) || content;
    return { ...base, status: 'mention', line: body[index].line, excerpt };
  });
}
