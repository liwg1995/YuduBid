const { hash } = require('./tenderRequirements.cjs');

function confirmedBasis(report, review, version, selected) {
  const decisions = new Map(review.decisions.map((row) => [row.id, row]));
  const files = new Map(report.files.map((file) => [file.id, file]));
  const entries = [];
  for (const group of report.groups) {
    const decision = decisions.get(group.id);
    const choice = decision?.choice || group.recommended || (group.status === 'single' ? group.options[0].id : '');
    if (!choice) throw Error('请先处理未确认的条款。');
    if (choice === 'none') continue;
    for (const option of group.options) {
      if (choice !== 'all' && choice !== option.id) continue;
      const citations = option.sources.map((source) => {
        const file = files.get(source.fileId);
        return file.fileName + ' v' + file.version + ' · ' + source.location;
      });
      entries.push({
        title: group.title,
        text: option.text,
        category: decision?.category || group.category,
        sources: option.sources,
        citations,
      });
    }
  }
  if (!entries.length) throw Error('所选标段没有保留任何要求，请先调整选择。');
  const { lot } = report;
  const title = report.lots.find((item) => item.id === lot).title;
  // 核对界面优先列冲突，写作时按文件和原文位置组织。
  const order = new Map(report.files.map((file, i) => [file.id, i]));
  const line = (source) => source.line ?? source.excel?.row ?? 0;
  entries.sort((a, b) => {
    const left = a.sources[0],
      right = b.sources[0];
    const byFile = order.get(left.fileId) - order.get(right.fileId);
    if (byFile) return byFile;
    return (left.excel?.sheet || '').localeCompare(right.excel?.sheet || '') || line(left) - line(right);
  });
  const basis = { version, selected: selected || '', lot, title, review: review.revision, entries };
  return { ...basis, id: hash(basis) };
}

function formatEntry(row) {
  const heading = row.sources[0]?.heading;
  const context = heading && !/[≥≤<>：:]|由.+改|调整为/.test(heading) ? heading + ' · ' : '';
  return '【' + row.category + '】' + row.text + '　〔' + context + row.citations.join('；') + '〕';
}
function writingMarkdown(basis) {
  return ['# ' + basis.title + '（已核对的招标要求）', ...basis.entries.map(formatEntry)].join('\n');
}
function tokens(text) {
  const units =
    String(text || '')
      .toLowerCase()
      .match(/[a-z0-9]+|[\u3400-\u9fff]+/g) || [];
  const terms = new Set();
  for (const unit of units) {
    if (/^[a-z0-9]/.test(unit)) {
      if (unit.length > 1) terms.add(unit);
      continue;
    }
    for (let i = 1; i < unit.length; i++) terms.add(unit.slice(i - 1, i + 1));
  }
  return terms;
}

// 按标题、父级路径和提示词检索；有预算时保留通用条款，超长条款不切掉限定条件。
function chapterMatcher(basis) {
  if (!basis) return () => [];
  const index = new Map();
  for (const [i, row] of basis.entries.entries()) {
    const terms = tokens((row.title + ' ' + row.text + ' ' + row.sources[0].heading).slice(0, 800));
    for (const term of terms) {
      if (!index.has(term)) index.set(term, []);
      index.get(term).push(i);
    }
  }
  return (item, path = '', budget = 7200) => {
    const scores = new Map();
    function add(text, weight) {
      for (const term of tokens(text))
        for (const id of index.get(term) || []) scores.set(id, (scores.get(id) || 0) + weight);
    }
    add(item.title, 6);
    add(path, 2);
    add((item.description || '').slice(0, 512), 1);
    const ids = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || a - b);
    const ordered = new Set(ids);
    for (const [i, row] of basis.entries.entries())
      if (['强制参数', '交付验收', '编制格式', '技术评分'].includes(row.category)) ordered.add(i);
    // 标题完全不相关时，仍为概述类章节提供必要背景。已有明确命中时不混入其他章节的普通条款。
    if (!ids.length) for (let i = 0; i < basis.entries.length; i++) ordered.add(i);
    const result = [];
    for (const i of ordered) {
      const row = basis.entries[i];
      const text = formatEntry(row);
      if (text.length > budget) {
        if (!result.length && scores.has(i))
          throw Error('章节「' + item.title + '」关联的单条要求过长，请拆分后再生成。');
        continue;
      }
      result.push(text);
      budget -= text.length + 1;
      if (budget < 32) break;
    }
    return result;
  };
}

function chapterEvidence(basis) {
  if (!basis) return () => '';
  const match = chapterMatcher(basis);
  const { writingReference } = require('../../src/shared/prompts/tenderWriting.cjs');
  return (item, path) => writingReference(basis.title, match(item, path));
}
// 按要求内容而非出处比较。同名多值不推断新旧一一对应，避免把并列条件误算成替换。
function compareEntries(previous, next, removal) {
  const groups = new Map();
  const normalize = text => text.normalize('NFKC').replace(/\s+/g, '').replace(/[。;]+$/, '');
  for (const [side, entries] of [['before', previous], ['after', next]]) {
    for (const entry of entries) {
      const topic = normalize(entry.title);
      if (!groups.has(topic)) groups.set(topic, { before: new Map(), after: new Map() });
      const key = JSON.stringify([entry.category, normalize(entry.text)]);
      const group = groups.get(topic);
      group[side].set(key, entry);
      if (removal && entry.sources?.some(source => source.scope === '范围待核对')) group.uncertain = true;
    }
  }
  const changes = [];
  const describe = row => ({ text: row.text, category: row.category, citations: row.citations });
  for (const { before, after, uncertain } of groups.values()) {
    const removed = [...before].filter(([key]) => !after.has(key)).map(([, value]) => value);
    const added = [...after].filter(([key]) => !before.has(key)).map(([, value]) => value);
    if (!removed.length && !added.length) continue;
    changes.push({
      title: (added[0] || removed[0]).title,
      kind: !before.size ? 'added' : !after.size ? 'removed' : 'changed',
      before: removed.map(describe),
      after: added.map(describe),
      multiple: before.size > 1 || after.size > 1,
      ...(uncertain && { uncertain }),
    });
  }
  return changes;
}

function impactStamp(plan, before, after) {
  return hash([before?.id, after?.id, plan.resetStamp, plan.workflowKind, plan.selectedBidSectionId, plan.outlineData,
    plan.bidAnalysisTasks, plan.globalFacts, plan.globalFactsTask, plan.contentGenerationRuntime,
    plan.contentGenerationTask, plan.revisionTask, plan.consistencyTask, plan.scheduleTask]);
}

function originalText(plan, item) {
  if (plan.workflowKind !== 'existing-plan-expansion' || !item.id.startsWith('docx_')) return;
  return item.content?.trim() && (item.summaryOnly || item.sourceReplaced) ? '' : item.description || '';
}

function impact(plan, before, after, primary = [], removal = false) {
  const changes = compareEntries(before?.entries || primary, after?.entries || primary, removal);
  // 条款检索可宽松召回，但影响提示不能因为共用“方案”“验收”等单个词就命中整章。
  const topicIndex = new Map();
  changes.forEach(({ title }, i) => {
    if (/\d/.test(title)) return;
    for (const term of tokens(title.slice(0, 80))) {
      if (!topicIndex.has(term)) topicIndex.set(term, []);
      topicIndex.get(term).push(i);
    }
  });
  // 正文可能远长于标题。按条款名首个双字建索引，避免对每条要求都扫描一遍全文。
  const index = new Map();
  changes.forEach(({ title, before }, id) => {
    const terms = new Set([title]);
    // 正文常只引用条款值，省略表头或名称。较长的连续原文可供复核，不因此放宽改写条件。
    if (removal) {
      for (const { text } of before) {
        const value = (text.startsWith(title) ? text.slice(title.length) : text)
          .replace(/^[：:为是]\s*/, '').replace(/[。；;]$/, '').trim();
        if (/[\u3400-\u9fff]{6}/u.test(value)) terms.add(value);
      }
    }
    for (const term of terms) {
      if (term.length < 2 || term.length > 80) continue;
      const key = term.slice(0, 2);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push({ id, term });
    }
  });
  const covered = new Set();
  function locate(item, path, chapter) {
    const original = removal && chapter ? originalText(plan, item) : undefined;
    const description = original ?? item.description;
    const ids = new Set();
    const hits = new Map();
    for (const word of tokens([path, item.title, description].join(' '))) {
      for (const id of topicIndex.get(word) || []) {
        hits.set(id, (hits.get(id) || 0) + 1);
        if (hits.get(id) >= 2) ids.add(id);
      }
    }
    const content = item.content || '';
    const text = [path, item.title, description, content].join('\n');
    const body = new Map(), source = new Map();
    // “指标1”不能命中“指标10”。
    function match(value, title) {
      let pos = value.indexOf(title);
      if (/\d$/.test(title)) {
        while (pos >= 0 && /\d/.test(value[pos + title.length] || '')) pos = value.indexOf(title, pos + 1);
      }
      return pos;
    }
    const seen = new Set();
    for (let i = 1; i < text.length; i++) {
      const prefix = text.slice(i - 1, i + 1);
      if (seen.has(prefix) || !index.has(prefix)) continue;
      seen.add(prefix);
      for (const { id, term } of index.get(prefix)) {
        if (match(text, term) < 0) continue;
        ids.add(id);
        if (removal && chapter) {
          if (match(content, term) >= 0) body.set(id, term);
          if (original && description && match(description, term) >= 0) source.set(id, term);
        }
        if (chapter) covered.add(id);
      }
    }
    const title = [path, item.title].filter(Boolean).join(' / ');
    const target = { id: item.id, title, count: ids.size, topics: [...ids].slice(0, 6), hasText: !!content.trim() };
    if (removal && chapter) {
      // 原稿正文仅作提示，所有可勾选修改始终定位在 item.content 中。
      target.hasText ||= !!(original && description?.trim());
      target.topics = [...new Set([...body.keys(), ...source.keys(), ...ids])].slice(0, 6);
      const excerpt = (value, matches) => {
        const topic = matches.values().next().value;
        const pos = match(value, topic);
        const start = Math.max(0, pos - 44, value.lastIndexOf('\n', pos) + 1);
        const lineEnd = value.indexOf('\n', pos);
        const end = Math.min(pos + topic.length + 76, lineEnd < 0 ? value.length : lineEnd);
        return (start ? '…' : '') + value.slice(start, end) + (end < value.length ? '…' : '');
      };
      if (body.size) target.excerpt = excerpt(content, body);
      if (source.size) target.sourceExcerpt = excerpt(description, source);
    }
    return target;
  }
  const chapters = [];
  function visit(items, path = '') {
    for (const item of items || []) {
      const row = locate(item, path, true);
      chapters.push(row);
      visit(item.children, row.title);
    }
  }
  visit(plan.outlineData?.outline);
  if (!removal) chapters.sort((a, b) => b.count - a.count);
  const facts = (plan.globalFacts || []).map(fact => locate(fact, '', false));
  changes.forEach((change, i) => {
    change.suggestSection = change.kind === 'added' && !covered.has(i) &&
      change.after.some(row => ['技术评分', '技术要求', '强制参数', '交付验收'].includes(row.category));
  });
  return {
    chapters, facts, changes,
    from: before?.title || '仅主文件',
    to: after?.title || '仅主文件',
    count: after?.entries.length || 0,
    stamp: impactStamp(plan, before, after),
  };
}
function citationsFor(basis, quote) {
  const normalized = (text) => String(text || '').replace(/\s+/g, '');
  const needle = normalized(quote);
  if (!needle || !basis) return [];
  return [
    ...new Set(
      basis.entries.filter((entry) => normalized(entry.text).includes(needle)).flatMap((entry) => entry.citations),
    ),
  ];
}
module.exports = { confirmedBasis, writingMarkdown, chapterEvidence, impact, impactStamp, citationsFor, originalText };
