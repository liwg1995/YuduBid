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
function verifyEntries(payload, batch, source, allowUnresolved = false, verifier = createQuoteVerifier(source)) {
  if (!Array.isArray(payload?.evidence)) {
    if (allowUnresolved) return batch.map((req) => ({ id: req.id, quotes: [], invalid: 1 }));
    throw new Error('投标证据返回格式无效');
  }
  return batch.map((req) => {
    const entries = payload.evidence.filter((row) => row?.id === req.id);
    if (entries.length !== 1 || !Array.isArray(entries[0].quotes)) {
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
module.exports = { verifyQuote, verifyEntries, createQuoteVerifier };
