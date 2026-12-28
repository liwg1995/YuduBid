const { headingReader } = require('./originalPlanMapping.cjs');

const prefix = '\n\n原技术方案（仅供技术章节组织参考，保留相关内容并补齐缺项。招标规定目录、表单和评分项优先。不要把原方案内容当作招标要求或纳入商务、资信、报价章节）：\n';
const key = text => text.toLowerCase().replace(/[\s\p{P}]/gu, '');
const limit = 12000;

// 优先保留首尾和上级标题。同级超出预算时，从整个范围等距取样，按原顺序输出完整行。
function selectLines(entries, budget) {
  const picked = new Set();
  function take(entry) {
    if (picked.has(entry) || entry.line.length > budget) return;
    picked.add(entry);
    budget -= entry.line.length + 1;
  }
  take(entries[0]);
  take(entries.at(-1));
  for (let level = 1; level <= 6 && budget > 0; level++) {
    const group = entries.filter(entry => entry.level === level && !picked.has(entry));
    if (!group.length) continue;
    const size = group.reduce((n, entry) => n + entry.line.length + 1, 0);
    const count = Math.min(group.length, Math.ceil(group.length * budget / size));
    for (let i = 0; i < count; i++) take(group[Math.floor((i + 0.5) * group.length / count)]);
    for (const entry of group) take(entry);
  }
  return entries.filter(entry => picked.has(entry)).map(entry => entry.line);
}

function originalOutlineContext(markdown, log) {
  if (!markdown) return { overview: '', branch: () => '' };
  const readHeading = headingReader();
  const entries = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = readHeading(line);
    if (heading) entries.push({ level: heading.level, name: key(heading.title), line: line.trim() });
  }
  if (!entries.length) {
    const excerpt = markdown.length <= limit ? markdown :
      markdown.slice(0, 5996).replace(/[\uD800-\uDBFF]$/, '') + '\n…\n' + markdown.slice(-5996).replace(/^[\uDC00-\uDFFF]/, '');
    if (markdown.length > limit) log('原方案未识别到标题，目录生成仅参考首尾摘录。');
    return { overview: prefix + excerpt, branch: () => prefix + excerpt };
  }
  const lines = selectLines(entries, limit);
  if (lines.length < entries.length) {
    log(`原方案共 ${entries.length} 个标题，目录概览选取 ${lines.length} 个完整标题，细化章节时从全部标题中匹配。`);
  }
  const overview = lines.length ? prefix + lines.join('\n') : '';
  const fallback = selectLines(entries, 1200).join('\n');
  // 仅在本轮任务中缓存。改名、指定分支修订时按本次标题重新匹配。
  const cache = new Map();
  function branch(root) {
    const title = key(root.title);
    if (cache.has(title)) return cache.get(title);
    const related = [];
    let activeLevel = 0;
    for (const entry of entries) {
      if (entry.level <= activeLevel) activeLevel = 0;
      if (!activeLevel && title.length >= 2 && (entry.name.includes(title) ||
          (entry.name.length >= 2 && title.includes(entry.name)))) activeLevel = entry.level;
      if (activeLevel) related.push(entry);
    }
    const text = related.length ? selectLines(related, 6000).join('\n') : fallback;
    const context = text ? prefix + text : '';
    cache.set(title, context);
    return context;
  }
  return { overview, branch };
}

module.exports = { originalOutlineContext };
