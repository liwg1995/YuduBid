const { removalReviewMessages } = require('../../src/shared/prompts/tenderRemovalReview.cjs');
const { hash } = require('./tenderRequirements.cjs');

const { batchEnds, reviewScope } = require('../../src/shared/utils/tenderReviewScope.mjs');

function packets(items, ends) {
  return ends.map((end, i) => items.slice(ends[i - 1] || 0, end));
}

function prepareReview(preview, parts) {
  const changes = [];
  let skipped = 0;
  preview.changes.forEach(({ title, before, after, uncertain, multiple }, change) => {
    const entry = { id: change + 1, title, before: before.map(row => row.text), after: after.map(row => row.text),
      needsReview: !!(preview.scopeChanged || uncertain || multiple) };
    // 不截去长条款的例外条件。未送审的条款仍在本地结果中提示核对。
    if (JSON.stringify(entry).length > 3600) skipped++;
    else changes.push(entry);
  });
  const passages = [];
  for (const part of parts) {
    let offset = 0;
    while (offset < part.text.length) {
      let end = Math.min(part.text.length, offset + 2000);
      if (end < part.text.length) {
        const stop = part.text.lastIndexOf('。', end - 1);
        if (stop >= offset + 800) end = stop + 1;
        if (/[\uD800-\uDBFF]/.test(part.text[end - 1])) end--;
      }
      passages.push({ ...part, title: part.title?.slice(0, 150), start: part.start + offset, text: part.text.slice(offset, end) });
      offset = end;
    }
  }
  const rules = packets(changes, batchEnds(changes.map(row => JSON.stringify(row).length), 3600, 24));
  // 按正文顺序列出可送审章节，包含本地没有命中的章节。预览仅返回标题、标识和分批所需长度。
  const chapters = new Map(preview.chapters.map(row => [row.id, row]));
  const suggested = new Set(preview.edits.map(edit => edit.id));
  const byId = new Map();
  for (const part of passages) {
    const id = part.nodeId;
    if (!byId.has(id)) {
      const row = chapters.get(id);
      byId.set(id, { id, title: row.title, related: !!row.count || suggested.has(id), includesOriginal: false, sizes: [] });
    }
    const option = byId.get(id);
    option.includesOriginal ||= !!part.readOnly;
    option.sizes.push(JSON.stringify(part).length);
  }
  const options = [...byId.values()];
  const plan = { options, ruleBatches: rules.length, skipped, changes: changes.length };
  const { batches, chapters: total, includesOriginal, ends } = reviewScope(plan, { mode: 'all' });
  preview.aiPlan = { ...plan, batches, chapters: total, includesOriginal };
  return { rules, groups: packets(passages, ends) };
}

function scopedInput(plan, input, scope) {
  // 仅使用主进程重建的清单和原文，不接受界面提供的片段或批次。
  const { ids, ends, chapters } = reviewScope(plan, scope);
  if (!chapters) throw Error('请选择要复核的章节。');
  const selected = new Set(ids);
  const groups = chapters === plan.chapters ? input.groups :
    packets(input.groups.flat().filter(part => selected.has(part.nodeId)), ends);
  return { rules: input.rules, groups, scopeKey: JSON.stringify([scope.mode, ids]),
    scope: { mode: scope.mode, chapters, total: plan.chapters } };
}

const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max &&
  !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(value);

// 断点只活在同一份核对预览中。只计入已完整返回并核验的批次，未完成的结果不进入候选修改。
async function reviewRemoval(input, aiService, signal, progress, checkpoint = {}) {
  if (checkpoint.done && checkpoint.scopeKey !== input.scopeKey)
    throw Error('复核范围已变化，请返回编辑后重新核对。');
  checkpoint.scopeKey = input.scopeKey;
  const findings = checkpoint.findings ||= [];
  const seen = checkpoint.seen ||= new Set();
  let rejected = checkpoint.rejected || 0, batch = 0;
  for (const changes of input.rules) {
    for (const group of input.groups) {
      if (++batch <= (checkpoint.done || 0)) continue;
      signal.throwIfAborted();
      progress(batch);
      const passages = group.map(({ title, text, readOnly }, i) =>
        ({ id: i + 1, title, text, readOnly: !!readOnly }));
      const result = await aiService.collectJsonResponse({
        messages: removalReviewMessages(changes, passages),
        signal, logTitle: '移除附件正文复核', progressLabel: '正文复核', temperature: 0.1,
        fail_on_truncated_output: true, repair_syntax_only: true, max_retries: 0,
      });
      signal.throwIfAborted();
      if (!Array.isArray(result?.findings) || result.findings.length > 120)
        throw Error('模型未返回有效的复核清单，请重试。');
      for (const item of result.findings) {
        const { passage, change, quote, reason, advice } = item || {};
        const part = Number.isInteger(passage) && group[passage - 1];
        if (!part || !changes.some(row => row.id === change) ||
            !validText(quote, 400) || quote.trim().length < 4 || !validText(reason, 200) || !validText(advice, 200)) {
          rejected++;
          continue;
        }
        const offset = part.text.indexOf(quote);
        if (offset < 0 || part.text.lastIndexOf(quote) !== offset) {
          rejected++;
          continue;
        }
        const start = part.start + offset;
        const key = JSON.stringify([part.nodeId, !!part.readOnly, start, change]);
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ id: part.nodeId, readOnly: !!part.readOnly, start, change: change - 1, quote, reason, advice });
      }
      checkpoint.done = batch;
      checkpoint.rejected = rejected;
    }
  }
  return { findings, rejected, scope: input.scope };
}

// 模型只能指出关联原句。仅允许将原句中唯一的旧值替换为主文件明确给出的值，不能写入模型自由文本。
function candidateEdit(item, finding, pair) {
  if (!pair || finding.readOnly || !/^\d/.test(pair.old)) return;
  const { start, quote, change } = finding;
  const { old, value } = pair;
  const offset = quote.indexOf(old);
  if (offset < 0 || offset !== quote.lastIndexOf(old)) return;
  const suffix = quote.slice(offset + old.length);
  if ((old.endsWith('日') && suffix.startsWith('历天')) || (old.endsWith('月') && suffix.startsWith('份'))) return;
  const content = item.content;
  const end = start + quote.length;
  if (start && !/[。！？\r\n]/u.test(content[start - 1])) return;
  if (end < content.length && !/[。！？]$/u.test(quote) && !/[。！？\r\n]/u.test(content[end])) return;
  const context = quote.replace(old, '');
  if (/[。！？].|原定|曾经|原计划|历史|暂定|除外|不含|另行|不少于|不得|不低于|不小于|至少|超出|以上|[或？?~～至±<>≤≥]/u.test(quote)) return;
  if (/[\d０-９]/u.test(context) || /[.正负+\-]/.test(quote[offset - 1] || '')) return;
  return { kind: 'chapter', id: item.id, title: item.title, change, start: start + offset,
    before: old, after: value, original: quote, proposed: quote.replace(old, value), ai: true };
}

function mergeReview(preview, review, chapters, candidates) {
  if (review.base !== preview.stamp) throw Error('文件或正文已变化，请重新核对。');
  const targets = new Map(preview.chapters.map(row => [row.id, row]));
  const items = new Map(chapters.map(item => [item.id, item]));
  const pairs = new Map(candidates.map(pair => [pair.change, pair]));
  const proposals = [];
  for (const finding of review.findings) {
    const { id, change, start, quote, readOnly, reason, advice } = finding;
    const item = items.get(id), target = targets.get(id);
    if (!target?.hasText || !preview.changes[change] ||
        !(readOnly ? item.description : item.content)?.startsWith(quote, start))
      throw Error('复核原文已变化，请重新核对。');
    const note = { change, quote, readOnly, reason, advice };
    (target.aiNotes ||= []).push(note);
    const edit = candidateEdit(item, finding, pairs.get(change));
    if (edit) proposals.push(edit);
  }
  // 已有本地建议优先。模型把同一处原文关联到不同条款时只展示复核提示。
  const overlaps = (a, b) => a.id === b.id && a.start < b.start + b.before.length && b.start < a.start + a.before.length;
  const extra = proposals.filter(edit => !preview.edits.some(local => overlaps(edit, local)) &&
    !proposals.some(other => other !== edit && overlaps(edit, other)));
  preview.edits.push(...extra);
  preview.aiResult = { scope: review.scope, matched: review.findings.length, rejected: review.rejected, editable: extra.length,
    ...(review.skipped && { skipped: review.skipped }) };
  preview.stamp = hash([preview.stamp, review]);
}

module.exports = { prepareReview, scopedInput, reviewRemoval, mergeReview };
