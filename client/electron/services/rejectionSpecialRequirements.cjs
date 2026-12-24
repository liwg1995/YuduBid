const { tenderHeadings } = require('./rejectionTechnicalRequirements.cjs');
const { isStarRequirement, isEmptyExtractionNote } = require('../../src/shared/utils/rejectionRisk.mjs');

// 专项只处理已解析的明确条款、补充项和单独成行的 ★ 项。摘要用于定位，提交给模型的依据必须来自原文。
const unformatted = text => text.normalize('NFKC').replace(/<br\s*\/?>|&nbsp;|[\s\u200b\ufeff]|\*\*/gi, '');
const compact = text => unformatted(text).replace(/\||(?<!\d)\*|\*(?!\d)/g, '');
const marker = /★|废标|否决|无效|不予受理|不予接受|投标将?被拒|拒绝(?:其)?投标|取消.{0,16}资格|不通过.{0,10}审查|作废|淘汰|不进入|终止评审|采购失败|重新招标/;
const bullet = /^(?:[-+*•]\s+|[（(]?\d+[)）、．]\s*|\d+\.(?!\d)\s*)/;

function parsedItems(markdown) {
  const items = [];
  let supplementary = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim().replace(/\*\*/g, '');
    const text = line.replace(/^#+\s*/, '').replace(bullet, '').trim();
    if (/^原文中明确提到的/.test(text)) supplementary = false;
    if (/^(?:此类标书还可能涉及的|经验补充|潜在风险)/.test(text)) supplementary = true;
    if (supplementary || !text || isEmptyExtractionNote(text) || /^#|^```/.test(line) ||
        /^(?:原文中明确提到的|无效投标|废标项?|原文未提及|暂无|无|未提及|未发现)[。：:！\s]*$|^重点补充[：:]|^暂未发现必须补充/.test(text)) continue;
    // 一条摘要常并列多个独立的否决条件。保留冒号后的完整条件，避免将标题当作要求。
    const body = text.replace(/^[^。；:：\d]{1,16}[：:]\s*(?=.{4})/u, '');
    const parts = body.split(/[；;]/).map(s => s.trim()).filter(Boolean);
    if (parts.length > 1 && parts.every(part => marker.test(part))) items.push(...parts);
    else items.push(body);
  }
  return items;
}

// 保留表格整行和 PDF 中折行的句子。超长段落不整体发给模型。
function sourceBlocks(standard) {
  const blocks = [];
  let buffer = '';
  function flush() {
    const quote = buffer.trim();
    if (quote && quote.length <= 1800) blocks.push({ quote, key: compact(quote) });
    buffer = '';
  }
  const lines = standard.split(/(?<=\n)/);
  for (const line of lines) {
    const text = line.trim();
    const table = /^(\||<tr\b)/i.test(text);
    if (table || !text || /^(?:#|★|注[:：]|[-+*]\s|\d+(?:\.\d+)*[、.．）)\s]|[（(]\d+[）)])/.test(text)) flush();
    for (const part of table ? [line] : line.split(/(?<=[。！？])/)) {
      buffer += part;
      if (/[。！？；;]$/.test(part.trim())) flush();
    }
    if (table || !text || /^#/.test(text)) flush();
  }
  flush();
  // “有下列情形之一”与紧随其后的编号条件必须一起核对，保留连续原文。
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('下列情形之一')) continue;
    let end = i;
    if (!/[:：]\s*$/.test(lines[end])) end++;
    if (!/[:：]\s*$/.test(lines[end] || '')) continue;
    const start = end + 1;
    while (/^\s*[（(]\d+[）)]/.test(lines[end + 1] || '')) {
      end++;
      if (!/[。；;]\s*$/.test(lines[end]) && lines[end + 1] && !/^\s*[（(]/.test(lines[end + 1])) end++;
    }
    if (end < start) continue;
    const quote = lines.slice(i, end + 1).join('').trim();
    if (quote.length <= 1800 && marker.test(quote)) blocks.push({ quote, key: compact(quote) });
  }
  return blocks;
}

// 忽略通用的否决措辞，按具体条件的连续四字片段定位改写过的摘要。
// 仅使用有明确后果的原文段落，歧义或数字不符的条目留待人工查验。
function locate(item, blocks, custom) {
  const needle = compact(custom ? item.replace(/^(?:请)?(?:核对|检查|核实|关注)\s*/, '') : item).replace(/[。；;]$/, '');
  if (needle.length < 3) return null;
  const exact = blocks.filter(block => (custom || marker.test(block.key)) && block.key.includes(needle));
  if (exact.length) {
    const unique = new Set(exact.map(block => block.key));
    if (unique.size !== 1) return null;
    const { quote, key } = exact[0];
    // 避免在 120 天中命中 20 天，或把普通条款当作明确的否决依据。
    if (/^\d/.test(needle) && /\d/.test(key[key.indexOf(needle) - 1] || '')) return null;
    return quote;
  }
  if (custom || needle.length > 1800) return null;
  const fragments = needle.replace(/(?:其|该)?投标(?:将被拒绝|被拒绝|无效)|无效投标|废标/g, ' ').match(/[\p{L}\d]{4,}/gu) || [];
  const grams = new Set(fragments.flatMap(word => Array.from({ length: word.length - 3 }, (_, i) => word.slice(i, i + 4))));
  const numbers = needle.match(/\d+(?:\.\d+)?%?/g) || [];
  let best, score = 0, second = 0;
  for (const block of blocks) {
    if (!marker.test(block.key) || numbers.some(n => !block.key.match(/\d+(?:\.\d+)?%?/g)?.includes(n))) continue;
    let count = 0;
    for (const gram of grams) if (block.key.includes(gram)) count++;
    if (count > score) {
      second = score;
      score = count;
      best = block;
    } else if (block.key !== best?.key) second = Math.max(second, count);
  }
  return score >= 4 && score >= grams.size * 0.35 && score > second + 1 && second < score * 0.75 ? best.quote : null;
}

function specialRequirements(standard, extraction, customItems) {
  const blocks = sourceBlocks(standard);
  const requirements = [];
  function add(item, source, custom = false) {
    if (!item) return;
    const quote = locate(item, blocks, custom);
    // 参与家数取决于开标、评审结果，不能从单家投标文件判断缺项。
    const procedural = !custom && /(?:投标人|供应商|投标单位).{0,22}不足\s*[三3]\s*家/.test(item);
    requirements.push({ kind: 'mandatory', source, requirement: item, quote, procedural });
  }
  for (const item of new Set(parsedItems(extraction))) add(item, '已解析废标项');
  for (const item of customItems) add(item, '用户补充项', true);
  supplementStars(standard, requirements);
  return requirements;
}

function supplementStars(standard, requirements) {
  // 同时支持普通段落、Markdown 表格中的独立标记列、HTML 表格（包括跨行单元格）。
  const located = new Map();
  for (const row of requirements) {
    if (row.quote && !located.has(row.quote)) located.set(row.quote, row);
  }
  const stars = new Set();
  const headings = tenderHeadings();
  let heading = '';
  for (const match of standard.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>|(?:(?!<tr\b)[^\r\n])+/gi)) {
    const quote = match[0].trim();
    if (!quote.includes('★')) {
      heading = headings(quote) ?? heading;
      continue;
    }
    const plain = quote.replace(/<\/t[dh]>/gi, '|').replace(/<\/?[a-z][^>]*>|\*\*/gi, '').replace(/&nbsp;/gi, ' ').trim();
    if (!isStarRequirement({ requirement: plain })) continue;
    if (!/(?:^|\|)\s*(?:[-*#]+\s*)?(?:[（(]?\d+(?:\.\d+)*[)）、.．]?\s*)?★/.test(plain)) continue;
    const key = heading + '\0' + unformatted(plain);
    if (compact(plain).length < 3 || stars.has(key)) continue;
    stars.add(key);
    // 同一指标可能分属不同设备，不能按相同的表格文字把后一台设备合并掉。
    const original = located.get(quote);
    located.delete(quote);
    const row = original || { kind: 'mandatory', requirement: quote, quote };
    row.offset = match.index + match[0].indexOf(quote);
    row.source = heading ? `★ 条款 · ${heading}` : '★ 条款';
    if (!original) requirements.push(row);
  }
  return requirements;
}

// 只忽略排版和条目前缀，保留数值、单位、比较符及具体条件。
function starKey(text) {
  return unformatted(text).replace(/^[-*#]+(?=★)/, '').replace(/^[（(]?\d+(?:\.\d+)*[)）、]|^\d+\.(?!\d)/, '')
    .replace(/^★/, '').replace(/[。；;]$/, '');
}

function indexStars(standard, mode) {
  const stars = new Map();
  if (mode === 'special' || !standard.includes('★')) return stars;
  for (const row of supplementStars(standard, [])) {
    if (mode === 'technical') {
      const scope = row.source.split(' · ').reverse().find(name => /资格|商务|技术|性能|功能|参数|指标|规格/.test(name));
      if (!scope || /资格|商务/.test(scope)) continue;
    }
    if (/(?:投标人|供应商|投标单位).{0,22}不足\s*[三3]\s*家/.test(row.quote)) continue;
    const key = starKey(row.quote);
    if (!stars.has(key)) stars.set(key, []);
    stars.get(key).push(row);
  }
  return stars;
}

module.exports = { specialRequirements, indexStars, starKey };
