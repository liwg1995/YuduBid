const { metricText } = require('../../src/shared/utils/bidText.mjs');

// Whitespace-only normalization: numbers, punctuation and actual wording must match.
function compactWithPositions(text) {
  let compact = '';
  const positions = [];
  for (let index = 0; index < text.length; index += 1) {
    if (/[\s\u200b\ufeff]/u.test(text[index])) continue;
    compact += text[index];
    positions.push(index);
  }
  return { compact, positions };
}
function createQuoteVerifier(source) {
  let indexed;
  return quote => {
    if (source.includes(quote)) return quote;
    const target = compactWithPositions(quote).compact;
    if (!target) return null;
    indexed ||= compactWithPositions(source);
    const { compact, positions } = indexed;
    const start = compact.indexOf(target);
    return start < 0 ? null : source.slice(positions[start], positions[start + target.length - 1] + 1);
  };
}
function verifyQuote(source, quote) { return createQuoteVerifier(source)(quote); }
// 只移除由当前证据实际位置生成的前缀。不得通过截取最后一个冒号绕过错行或错文件。
function matchesEvidence(record, citation, numeric = false) {
  if (typeof citation !== 'string' || !citation.trim()) return false;
  const location = (record.location || '').trim();
  const line = location.match(/^正文第\d+行/)?.[0];
  const file = location.match(/(?:^| · )#?\s*文件[：:](.+)$/)?.[1]?.trim();
  const prefixes = [location, line];
  if (file) {
    for (const label of [file, '文件：' + file, '# 文件：' + file]) {
      prefixes.push(label);
      if (line) prefixes.push(line + ' · ' + label, label + ' · ' + line);
    }
  }
  const clean = s => s.replace(/[\s\u200b\ufeff]/gu,'');
  const text = clean(citation);
  const excerpts = [text];
  for (const prefix of prefixes.filter(Boolean)) {
    const tag = clean(prefix);
    if (!text.startsWith(tag)) continue;
    const rest = text.slice(tag.length);
    if (/^[：:；;]/.test(rest)) excerpts.push(rest.slice(1));
  }
  return excerpts.some(excerpt => {
    if (/^(?:“.*”|「.*」|".*")$/u.test(excerpt)) excerpt = excerpt.slice(1,-1);
    if (!excerpt) return false;
    return record.quotes.some(quote => {
      // 指标值必须与原文完整数字及单位相同，防止把 19 秒中的 9 秒当作引用。
      const source = clean(quote);
      const at = source.indexOf(excerpt);
      if (at < 0 || (/^\d/.test(excerpt) && /[\d.]/.test(source[at-1] || ''))) return false;
      if (!numeric) return !(/\d$/.test(excerpt) && /[\d.]/.test(source[at+excerpt.length] || ''));
      const value = source.match(/\d+(?:\.\d+)?(?:毫秒|秒|分钟|小时|天|年|个|台|次|%|[a-zA-Z]+)[。;；]*$/);
      return !!value && at <= value.index && at + excerpt.length >= source.replace(/[。;；]+$/, '').length;
    });
  });
}

// 长正文只加定位编号，不删减原文；段落、表格单元及句末优先作为边界。
function indexEvidence(source, allowShort = false) {
  if (source.length < 4000 && !allowShort) return null;
  const blocks = [];
  let start = 0;
  for (const match of source.matchAll(/\n+|<\/(?:p|tr|td)>|[。；！？]/gi)) {
    const end = match.index + match[0].length;
    if (end - start < 80) continue;
    if (end - start > 600) return null;
    blocks.push(source.slice(start, end));
    start = end;
  }
  if (source.length - start > 600) return null;
  if (start < source.length) blocks.push(source.slice(start));
  return { blocks, text: blocks.map((text, index) => `\n【${index + 1}】${text}`).join('') };
}

// 仅接受当前段实际存在的编号。越界、空引用及混用两种结构触发原文重取。
function resolveEvidenceRefs(payload, index) {
  if (!index || !Array.isArray(payload?.evidence)) return payload;
  const evidence = payload.evidence.map(row => {
    if (row?.refs === undefined) return row;
    if (!Array.isArray(row.refs) || !row.refs.length || row.quotes !== undefined ||
        row.refs.some(ref => !Number.isInteger(ref) || !index.blocks[ref - 1]?.trim())) {
      return { id: row.id, quotes: null };
    }
    const refs = [...new Set(row.refs)].sort((a, b) => a - b);
    const location = typeof row.location === 'string' ? row.location.trim() : '';
    return { id: row.id, location: [location, `片段 ${refs.join('、')}`].filter(Boolean).join(' · '),
      quotes: refs.map(ref => index.blocks[ref - 1]) };
  });
  return { ...payload, evidence };
}

function verifyEntries(payload, batch, source, allowUnresolved = false, verifier = createQuoteVerifier(source)) {
  if (payload?.evidence === undefined && Array.isArray(payload?.emptyIds)) {
    payload = { ...payload, evidence: [] };
  }
  if (!Array.isArray(payload?.evidence)) {
    if (allowUnresolved) return batch.map((req) => ({ id: req.id, quotes: [], invalid: 1 }));
    throw new Error('投标证据返回格式无效');
  }
  // 空段也必须逐项明确报出编号。重复、漏报或与证据冲突均走原有重取流程。
  const rows = Array.isArray(payload.emptyIds)
    ? payload.evidence.concat(payload.emptyIds.map(id => ({ id, quotes: [] })))
    : payload.evidence;
  return batch.map((req) => {
    const entries = rows.filter((row) => row?.id === req.id);
    if (entries.length !== 1 || entries[0].refs !== undefined || !Array.isArray(entries[0].quotes)) {
      if (allowUnresolved) return { id: req.id, quotes: [], invalid: 1 };
      throw new Error('证据检索未覆盖全部要求，请重新检查');
    }
    const entry = entries[0];
    const quotes = [];
    let invalid = 0;
    for (const value of entry.quotes) {
      if (typeof value !== 'string' || !value.trim()) { invalid += 1; continue; }
      const verified = verifier(value.trim());
      if (verified) quotes.push(verified);
      else invalid += 1;
    }
    const commitmentQuotes = [];
    if (entry.commitmentQuotes !== undefined && !Array.isArray(entry.commitmentQuotes)) invalid += 1;
    for (const quote of Array.isArray(entry.commitmentQuotes) ? entry.commitmentQuotes : []) {
      const verified = typeof quote === 'string' && quote.trim() ? verifier(quote) : null;
      if (verified && quotes.some(text => verifyQuote(text, verified))) commitmentQuotes.push(verified);
      else invalid += 1;
    }
    return { ...entry, quotes, commitmentQuotes, invalid };
  });
}
// 只对原文和实际应答中同名、同单位、单一数值的明确上下限做本地复核。
// 复合指标、范围值、单位换算与多处证据仍交给逐项定稿。
function starLimitGap(quote, records, plainMandatory = false) {
  const evidence = [...new Set(records.flatMap(record => record.quotes))];
  if (evidence.length !== 1) return;
  const clean = text => metricText(text.replace(/<br\s*\/?>/gi, '')).replace(/[。;]$/, '');
  if (!quote.includes('★') && !plainMandatory) return;
  const match = clean(quote.slice(quote.indexOf('★') + 1)).match(/^([\u4e00-\u9fa5a-zA-Z]{2,20}?)(?:应|须)?(不低于|不少于|不小于|至少|不超过|不得超过|不高于|不大于|至多|大于|小于|≥|≤|>=|<=|>|<)(\d+(?:\.\d+)?)([%a-zA-Z\u4e00-\u9fa5/]+)$/u);
  if (!match) return;
  const [, metric, operator, threshold, unit] = match;
  if (/^(?:如果|如需|当|仅当|若|如有)/.test(metric)) return;
  // 非星标只接受独立的同名工期、报价或人数，不推断例外条件和复合指标。
  if (!quote.includes('★') && !/^(?:(?:承诺|所报)?工期|投标报价|人员数量)$/.test(metric)) return;
  const response = clean(evidence[0]).replace(/^(?:我方|本系统|本产品|实际响应[：:]?|实际|应答[：:]?)/, '');
  if (!response.startsWith(metric)) return;
  const value = response.slice(metric.length).match(/^(?:为|是|达到|[：:=])?(\d+(?:\.\d+)?)([%a-zA-Z\u4e00-\u9fa5/]+)$/u);
  if (!value || value[2] !== unit) return;
  const limit = Number(threshold), actual = Number(value[1]);
  const fails = /^(不低于|不少于|不小于|至少|≥|>=)$/.test(operator) ? actual < limit
    : /^(不超过|不得超过|不高于|不大于|至多|≤|<=)$/.test(operator) ? actual > limit
    : /^(大于|>)$/.test(operator) ? actual <= limit : actual >= limit;
  if (fails) return `${metric}要求${operator}${threshold}${unit}，实际响应为${value[1]}${unit}，未达标。`;
}

module.exports = { matchesEvidence, starLimitGap, indexEvidence, resolveEvidenceRefs, verifyQuote, verifyEntries, createQuoteVerifier };
