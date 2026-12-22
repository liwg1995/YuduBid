// 在核对工作线程中计算。提交时从当前文件和正文重算，界面只能选择建议编号，不能传入替换后的全文。
const { impact, originalText } = require('./tenderWritingBasis.cjs');
const { prepareReview, mergeReview } = require('./tenderRemovalReview.cjs');
const { checkConsistencyClaims } = require('./bidConsistency.cjs');
const { markdownParser, textParts, patchChapter } = require('./contentRevision.cjs');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');

function numericChange(change) {
  const { title, before, after } = change;
  if (change.multiple || !before.length || !after.length || title.length < 2 || title.length > 48) return;
  const parse = text => text.startsWith(title) && text.slice(title.length).trim()
    .match(/^(?:为|是|[：:])?\s*(\d+(?:\.\d+)?)(个日历天|日历天|自然日|工作日|日|天|个月|月|年|小时|分钟|秒|毫秒|人|个用户|台|套|GB|TB|%|％)[。；;]?$/);
  const a = parse(before[0].text), b = parse(after[0].text);
  if (!a || !b || a[2] !== b[2] || a[1] === b[1]) return;
  return { title, old: a[1] + a[2], value: b[1] + b[2] };
}

// 附件移除后，主文件中的单一地点或方式可以原值对照。限定、否定、并列条件仅供人工查看。
function simpleTermChange({ title, before, after, multiple }) {
  if (multiple || before.length !== 1 || after.length !== 1 ||
      !/^(?:交付地点|交货地点|实施地点|服务地点|部署地点|安装地点|验收地点|交付方式|部署方式|验收方式)$/.test(title)) return;
  const valueOf = row => row.text.startsWith(title) &&
    row.text.slice(title.length).trim().match(/^(?:为|是|[：:])\s*([\u3400-\u9fffA-Za-z]{2,24})[。；;]?$/u)?.[1];
  const old = valueOf(before[0]), value = valueOf(after[0]);
  if (!old || !value || value === old || /不|或|和|及|与|并|除|按需|另行|暂定|待定|视情况|以.*为准|若|如需|根据|取决于/.test(old + value)) return;
  return { title, old, value };
}

// Markdown 可能把“原”或“以上”切到相邻节点。只允许独立句子、列表标记和包住整句的强调符号。
function standalone(content, start, end) {
  if (start && !/[。；;！？]/u.test(content[start - 1])) {
    const line = content.lastIndexOf('\n', start - 1) + 1;
    const prefix = content.slice(line, start).match(/^[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(\*\*?|__?)?$/u);
    if (!prefix) return false;
    if (line && /[，,、：:][ \t]*\r?$/u.test(content.slice(content.lastIndexOf('\n', line - 2) + 1, line - 1))) return false;
    if (prefix[1] && content.startsWith(prefix[1], end)) end += prefix[1].length;
  }
  return end === content.length || /[。；;\r\n]/u.test(content[end]);
}

function suggest(parts, item, kind, changes, edits) {
  const candidates = changes.filter(c => item.content.includes(c.old) &&
    (item.title === c.title || item.content.includes(c.title)));
  for (const part of parts) {
    // 仅接受独立、明确的陈述。范围值、历史说明、不同计量单位和无主语的数字都留给人工核对。
    for (const fragment of part.text.matchAll(/[^。；;！？]+/gu)) {
      const from = part.start + fragment.index;
      const text = fragment[0].trim();
      for (const { title, old, value, change } of candidates) {
        if (!text.endsWith(old)) continue;
        const singleFact = kind === 'fact' && item.title === title && item.content.trim() === text;
        const prefix = text.slice(0, -old.length).trim().replace(/(?:为|是|[：:])$/, '').trim();
        if (!(singleFact && text === old) && ![title, '本项目' + title, '项目' + title, '合同' + title].includes(prefix)) continue;
        if (!standalone(item.content, from, from + fragment[0].length)) continue;
        const start = from + fragment[0].lastIndexOf(old);
        edits.push({ kind, id: item.id, title: item.title, change, start, before: old, after: value,
          original: text, proposed: text.slice(0, -old.length) + value });
      }
    }
  }
}

// 删句只对原写作依据中来源已全部移除、与原条款逐字相同的独立句开放。
// 不删整段，不处理列表、引文、表格或带条件的半句话。文件原件和原方案均不参与写入。
function removableSentences(changes, before, retainedIds, primaryText) {
  const candidates = new Map();
  const normalize = text => text.normalize('NFKC').replace(/\s/g, '');
  const primary = normalize(primaryText);
  const sources = new Map();
  for (const entry of before.entries) {
    const sentence = entry.text.trim().replace(/。$/, '') + '。';
    if (!sources.has(sentence)) sources.set(sentence, []);
    sources.get(sentence).push(...(entry.sources || []));
  }
  changes.forEach((change, index) => {
    if (change.kind !== 'removed' || change.uncertain || change.multiple || change.before.length !== 1) return;
    const sentence = change.before[0].text.trim().replace(/。$/, '') + '。';
    const origin = sources.get(sentence);
    if (!origin?.length || origin.some(s => !s.fileId || retainedIds.includes(s.fileId) || s.scope === '范围待核对')) return;
    if (!/^[\u3400-\u9fff][\u3400-\u9fffA-Za-z0-9：:，、]{7,119}。$/u.test(sentence)) return;
    if (primary.includes(normalize(sentence.slice(0, -1)))) return;
    candidates.set(sentence, candidates.has(sentence) ? null : index);
  });
  return candidates;
}

function suggestRemovals(parts, item, candidates, edits) {
  for (const { start, text } of parts) {
    if ((start && item.content[start - 1] !== '\n') || !/^[\u3400-\u9fff][^。]*。.+。$/u.test(text)) continue;
    if (start + text.length < item.content.length && !/[\r\n]/.test(item.content[start + text.length])) continue;
    const sentences = [...text.matchAll(/[^。]+。/gu)];
    if (!sentences.some(([value]) => !candidates.has(value) && /[\u3400-\u9fff]{2}/u.test(value))) continue;
    for (const match of sentences) {
      const change = candidates.get(match[0]);
      if (change == null) continue;
      edits.push({ kind: 'chapter', id: item.id, title: item.title, change, start: start + match.index,
        before: match[0], after: '', original: match[0], proposed: '删除整句', removeSentence: true });
    }
  }
}

async function planUpdates({ plan, before, after, primary, selection, sameScope, removal = false, retainedIds, primaryText, prepareAi, aiReview }) {
  const preview = impact(plan, before, after, primary, removal);
  preview.scopeChanged = !sameScope;
  const candidates = !sameScope ? [] : preview.changes.flatMap((row, change) => {
    if (row.uncertain) return [];
    const pair = numericChange(row) || (removal && simpleTermChange(row));
    return pair ? [{ change, ...pair }] : [];
  });
  const chapters = contentChapters(plan.outlineData?.outline || []);
  const facts = removal ? [] : plan.globalFacts || [];
  const edits = [];
  const deletions = removal && sameScope && retainedIds
    ? removableSentences(preview.changes, before, retainedIds, primaryText) : new Map();
  const collect = removal && !selection && !aiReview && preview.changes.length > 0;
  const passages = [];
  const parser = (collect || candidates.length || deletions.size) && await markdownParser();
  if (parser) {
    for (const [kind, items] of [['fact', facts], ['chapter', chapters]]) {
      for (const item of items) {
        if (collect) {
          const original = originalText(plan, item);
          if (original?.trim()) {
            for (const part of textParts(parser, { ...item, content: original }).parts)
              passages.push({ ...part, readOnly: true });
          }
        }
        if (!item.content || (!collect && !deletions.size && !candidates.some(c => item.content.includes(c.old)))) continue;
        const { parts } = textParts(parser, item);
        if (collect) for (const part of parts) passages.push(part);
        suggest(parts, item, kind, candidates, edits);
        if (deletions.size) suggestRemovals(parts, item, deletions, edits);
      }
    }
  }
  // 同一个位置命中多种解释时，不提供一键修改。
  const position = edit => JSON.stringify([edit.kind, edit.id, edit.start]);
  const seen = new Set(), ambiguous = new Set();
  for (const edit of edits) {
    if (seen.has(position(edit))) ambiguous.add(position(edit));
    seen.add(position(edit));
  }
  preview.edits = edits.filter(edit => !ambiguous.has(position(edit)));
  const aiInput = collect && prepareReview(preview, passages);
  if (removal) {
    if (aiReview) mergeReview(preview, aiReview, chapters, candidates);
    const suggested = new Set(preview.edits.map(edit => edit.id));
    preview.scanned = preview.chapters.filter(row => row.hasText).length;
    preview.chapters = preview.chapters.filter(row => row.hasText && (row.count || row.aiNotes || suggested.has(row.id)));
    const priority = item => item.aiNotes ? 3 : suggested.has(item.id) ? 2 : item.excerpt ? 1 : 0;
    preview.chapters.sort((a, b) => priority(b) - priority(a));
  }
  if (!selection) return prepareAi ? { preview, aiInput } : { preview };

  const { keepFacts, indices } = selection;
  if (selection.stamp !== preview.stamp) throw Error('目录、正文或写作依据已变化，请重新查看影响范围。');
  if (typeof keepFacts !== 'boolean' || !Array.isArray(indices) || new Set(indices).size !== indices.length ||
      indices.some(i => !Number.isInteger(i) || !preview.edits[i] || (!keepFacts && preview.edits[i].kind === 'fact')))
    throw Error('所选修改无效，请重新查看影响范围。');

  const selected = indices.map(i => preview.edits[i]);
  const rows = [];
  for (const [kind, items] of [['fact', facts], ['chapter', chapters]]) {
    for (const item of items) {
      const changes = selected.filter(edit => edit.kind === kind && edit.id === item.id);
      if (!changes.length) continue;
      const content = patchChapter(parser, item, changes);
      rows.push({ kind, id: item.id, content });
      item.content = content;
    }
  }
  // 核查本次事务将写入的完整版本，未勾选的章节也参加比对。扩写原稿只读，不合并到新增正文。
  const checks = [];
  checkConsistencyClaims({ globalFacts: keepFacts ? facts : [] }, new Map(chapters.map(c => [c.id, c])),
    (_group, _level, title, advice, places = [], _unused, _step, references = []) => {
      checks.push({ title, advice, evidence: [...references, ...places].map(row =>
        [row.id, row.title, row.value].filter(Boolean).join(' · ')) });
    }, { entries: after?.entries || primary });
  return { rows, keepFacts, checks };
}

module.exports = { planUpdates };
