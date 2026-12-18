const { TextRun } = require('docx');

// 同一处编号可能被 Word 拆成不同字体的 run。仅在导出副本中暂存文字，
// 待全部 SEQ 题注排定后修改数字，保留其余行内格式和图片位置。
class ReferenceRun extends TextRun {
  constructor(options, references, bookmark) {
    super(options);
    this.options = options;
    this.references = references;
    this.bookmark = bookmark;
  }
  prepForXml(context) {
    return this.updated === undefined
      ? super.prepForXml(context)
      : new TextRun({ ...this.options, text: this.updated }).prepForXml(context);
  }
}

const number = /[0-9０-９]+(?:[ \t]*[.．\-－—–‑][ \t]*[0-9０-９]+)*/u;
const reference = new RegExp('([图表])\\s*(' + number.source + ')', 'gu');
const continuation = new RegExp('^\\s*(、|，|,|和|及|以及|与|或|至|~|～)\\s*(' + number.source + ')', 'u');
// “施工图7张”与“见图7、8人参加”中的数量不能因为存在同号题注而变成引用。
const quantity = /^\s*(?:(?:,\d{3})+(?:\.\d+)?\s*(?=[张份幅套件个人元万亿])|[%％‰年月日天周张幅份套件个项页人台批处册部组次条座箱辆块类种级倍]|名(?!称)|本(?!身)|号|小时|分钟|秒钟|万?元|亿元|千克|公斤|千米|公里|平方米|立方米|米|吨|[:：]\s*\d|(?:[kmgt]i?b|[kmgt]hz|[mgk]bps|[cmun]?m|kg|kw|v|w)(?![a-z]))/iu;
// 逗号也可引出独立句子。只有整组后续编号有明确结束位置时才把它们合并到本次引用。
const referenceEnd = /^\s*(?:$|[，,、。；;！!？?）)】\]]|所示|所列|所述|对照|分别|可见|显示|中|为|的|及图|及表)/u;
const captionPrefix = new RegExp('^([图表])\\s*(?:[：:、]\\s*|(' + number.source + ')[\\s:：、.．-]*)(.*)$', 'u');
const normalize = value => String(value).normalize('NFKC').replace(/\s/g, '').replace(/[.—–‑]/gu, '-').replace(/(^|-)0+(?=\d)/g, '$1');

function readCaption(label, text, hint) {
  if (hint && hint !== 'caption' && hint !== label) return;
  const match = text.match(captionPrefix);
  if (match && match[1] !== label) return;
  if (!hint && (!match || text.length > 140 || /[。！？\r\n]/u.test(text) ||
    /^(?:所示|显示|展示了|列出|所列|中(?:的|所|可见)|给出|可见|表明|与[图表])/u.test(match[3]))) return;
  if (match) return { title: match[3].trim(), number: match[2] };
  // 题注域尚无数字缓存时保留标题，原序号另由 SEQ 域或列表规则提供。
  return { title: text.startsWith(label + ' ') ? text.slice(1).trim() : text };
}

const add = (map, key, entry) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(entry);
};

function collectReferenceRuns(children) {
  if (!Array.isArray(children) || !children.some(run => run instanceof ReferenceRun)) return;
  let group = [];
  function flush() {
    if (!group.length) return;
    group[0].references.collect(group);
    group = [];
  }
  for (const run of children) {
    if (run instanceof ReferenceRun) group.push(run);
    else flush();
  }
  flush();
}

function createExpansionReferences(warn) {
  const byNumber = new Map(), byBookmark = new Map(), implicit = new Map();
  const pending = [], counts = new Map();
  let scope;
  const begin = (section, chapter, original) => { scope = { section, chapter, original }; };

  function caption(label, assigned, previous = {}) {
    if (!scope) return;
    const entry = { ...scope, assigned, label };
    for (const name of previous.bookmarks || []) add(byBookmark, name, entry);
    const key = [scope.section, scope.original, label].join('/');
    const ordinal = (counts.get(key) || 0) + 1;
    counts.set(key, ordinal);
    if (previous.number) add(byNumber, label + normalize(previous.number), entry);
    else add(implicit, label + ordinal, entry);
  }

  function collect(runs) {
    if (!scope) return;
    const text = runs.map(run => run.options.text).join('');
    if (!/[图表]/.test(text) && !runs.some(run => run.bookmark)) return;
    const spans = [];
    let offset = 0;
    for (const run of runs) {
      const start = offset;
      offset += run.options.text.length;
      spans.push({ start, end: offset, run });
    }
    const matches = [];
    for (const hit of text.matchAll(reference)) {
      const [all, label, first] = hit;
      if (/(?:列表|报表|制表|图表|附表|附图|截图|地图)$/u.test(text.slice(Math.max(0, hit.index - 1), hit.index + 1))) continue;
      if (/(?:https?:\/\/|www\.)\S*$/i.test(text.slice(0, hit.index))) continue;
      let digits = first, end = hit.index + all.length;
      let afterComma;
      while (digits) {
        const suffix = text.slice(end);
        const start = end - digits.length;
        const bookmark = spans.find(part => part.end > start && part.start < end && part.run.bookmark)?.run.bookmark;
        const next = suffix.match(continuation);
        if (!bookmark && (quantity.test(suffix) || (afterComma !== undefined && !next && !referenceEnd.test(suffix)))) {
          if (afterComma !== undefined) matches.length = afterComma;
          break;
        }
        matches.push({ start, end, label, digits, bookmark });
        if (!next) break;
        if (next[1] === '，' || next[1] === ',') afterComma ??= matches.length;
        end += next[0].length;
        digits = next[2];
      }
    }
    // REF 有时仅缓存数字且分成多个 run。按同一书签的连续结果合并，避免重复替换。
    for (let i = 0; i < spans.length; i++) {
      const { start, run } = spans[i];
      if (!run.bookmark) continue;
      while (spans[i + 1]?.run.bookmark === run.bookmark) i++;
      const value = text.slice(start, spans[i].end);
      const digits = value.trim();
      if (!digits || number.exec(digits)?.[0] !== digits) continue;
      const at = start + value.indexOf(digits);
      if (!matches.some(m => m.start <= at && m.end > at)) {
        matches.push({ start: at, end: at + digits.length, bookmark: run.bookmark, digits });
      }
    }
    if (matches.length) pending.push({ ...scope, spans, matches });
  }

  function target(row, hit) {
    if (hit.bookmark) {
      const anchors = byBookmark.get(hit.bookmark);
      if (anchors?.length === 1 && (!hit.label || anchors[0].label === hit.label)) return anchors[0];
      // 书签已随整节重写被移除时，不能把引用转给另一张同号的图表。
      return;
    }
    const key = hit.label + normalize(hit.digits);
    const sameOrigin = entry => entry.original === row.original;
    const local = entry => entry.section === row.section;
    // 原稿写成时新增图表尚不存在。旧题注被移除后，不能将原稿引用转给新增的同号图表。
    // 新增内容仍可回引原稿。
    const exact = (byNumber.get(key) || []).filter(entry => !row.original || entry.original);
    const inferred = implicit.get(key) || [];
    // 先按来源与章节消歧，避免新增章从“图 1”起写时抢走原稿的同号引用。
    for (const group of [
      exact.filter(entry => local(entry) && sameOrigin(entry)),
      inferred.filter(entry => local(entry) && sameOrigin(entry)),
      exact.filter(entry => sameOrigin(entry) && entry.chapter === row.chapter),
      exact.filter(sameOrigin), exact.filter(local), exact,
    ]) {
      if (group.length) return group.length === 1 ? group[0] : undefined;
    }
  }

  function finish() {
    const unresolved = new Set();
    let changed = 0;
    for (const row of pending) {
      // 从右向左处理，长度不同和新旧编号互换都不会影响其他匹配位置。
      for (const hit of row.matches.sort((a, b) => b.start - a.start)) {
        const entry = target(row, hit);
        if (!entry) {
          if (hit.label) unresolved.add('第 ' + row.section + ' 节的' + hit.label + ' ' + hit.digits);
          continue;
        }
        if (hit.digits === entry.assigned) continue;
        for (const { start, end, run } of row.spans) {
          if (end <= hit.start || start >= hit.end) continue;
          const value = run.updated ?? run.options.text;
          run.updated = value.slice(0, Math.max(0, hit.start - start)) +
            (start <= hit.start ? entry.assigned : '') + value.slice(hit.end - start);
        }
        changed++;
      }
    }
    const issues = [...unresolved];
    for (let i = 0; i < issues.length; i += 8) {
      warn('以下引用未找到唯一题注，已保留原编号。请核对' + issues.slice(i, i + 8).join('、') + '。');
    }
    if (process.env.YIBIAO_PROFILE_EXPANSION === '1') {
      console.debug('[方案扩写] 图表引用更新', { changed, unresolved: unresolved.size, bookmarks: byBookmark.size });
    }
    pending.length = 0;
    scope = undefined;
  }
  return { begin, caption, collect, finish };
}
module.exports = { ReferenceRun, collectReferenceRuns, createExpansionReferences, readCaption };
