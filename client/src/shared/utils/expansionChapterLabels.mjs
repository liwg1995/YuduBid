import { isOverviewTitle, overviewWords } from './planChapters.mjs';
import { figureSource } from './figureDocument.mjs';
import { expansionWords } from './expansionText.mjs';

export { isOverviewTitle, overviewWords };

// Original IDs remain stable while the added chapters receive visible hierarchy numbers.
export function expansionChapterLabels(chapters, sections) {
  const metadata = new Map(sections.map(section => [section.id, section]));
  const counters = [];
  const numberOf = title => title.match(/^\s*(\d+(?:[.．-]\d+)*)(?=\s|[、.)．）]|[^\dA-Za-z.．])/)?.[1].replace(/．/g,'.');
  // 手填编号不会随 Word 的列表更新。保留原号，在两个连续原号之间使用附号。
  const reserved = new Set(sections.filter(section=>!section.autoNumbered).map(section=>numberOf(section.title)));
  const suffixes = new Map();
  const labels = [];
  return chapters.map(chapter => {
    const source = metadata.get(chapter.id);
    const level = chapter.expansionLevel ?? source?.level ?? 1;
    if (source?.synthetic) return source;
    const title = source?.title || chapter.title;
    const prefix = !chapter.expansionLevel && numberOf(title);
    if (prefix && prefix.split('.').length === level) {
      counters.splice(0, counters.length, ...prefix.split('.').map(value=>parseInt(value,10)));
      labels.splice(0, labels.length, ...prefix.split('.'));
    } else {
      counters[level - 1] = (counters[level - 1] || 0) + 1;
      counters.length = level;
      labels[level - 1] = String(counters[level - 1]);
      labels.length = level;
    }
    const label = () => Array.from({ length: level }, (_, index) => labels[index] || '1').join('.');
    if (chapter.expansionLevel && reserved.has(label())) {
      const preceding = --counters[level-1];
      labels[level-1] = String(preceding);
      const key = label();
      let suffix = suffixes.get(key) || 0;
      do { labels[level-1] = preceding + '-' + (++suffix); } while (reserved.has(label()));
      suffixes.set(key, suffix);
    }
    const number = label();
    return { id: chapter.id, level, title: chapter.expansionLevel ? number + ' ' + title : title };
  });
}

// 图形、图源和随图生成的逐线表本身不代表已写正文。
export function hasExpansionText(content = '') {
  return expansionWords(content) > 0 && !!figureSource(content);
}

// 新增目录的 description 是生成提示词，不能作为已有正文或计入篇幅。
export function expansionScope(chapters, sections, selected, parentMode, parentOverrides, existingMode) {
  const checked = new Set(selected);
  const overviews = new Set();
  const included = [];
  const targets = [];
  let originalWords = 0, addedWords = 0, replacedOverviewWords = 0, parentCount = 0;
  chapters.forEach((item, i) => {
    const parent = sections[i+1]?.level > sections[i].level;
    if (!checked.has(item.id)) return;
    const original = item.expansionLevel || item.summaryOnly || item.sourceReplaced ? 0 : Math.max(0, expansionWords(item.description) - (item.summarySourceWords || 0));
    const added = expansionWords(item.content);
    if (parent) {
      parentCount++;
      const override = parentOverrides?.[item.id];
      if (override ? override === 'skip' : parentMode === 'leaves') return;
    }
    if (!sections[i].synthetic && (parent || isOverviewTitle(item.title))) {
      overviews.add(item.id);
      if (existingMode === 'auto') replacedOverviewWords += original + added;
      if (existingMode === 'replace') replacedOverviewWords += original;
    }
    included.push(item.id);
    originalWords += original;
    addedWords += added;
    if (existingMode !== 'skip' || !hasExpansionText(item.content)) targets.push(item.id);
  });
  return { overviews, included, targets, originalWords, addedWords, replacedOverviewWords, parentCount };
}

// 仅替换仍挂在原父节下的自动末级目录。移动、改名或手工增加下级后不再接管。
export function automaticChildren(chapters, sections, owners = {}) {
  const groups = new Map();
  const stack = [];
  chapters.forEach((item,i)=>{
    const level = sections[i]?.level;
    if (!level) return;
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1);
    if (parent && level === parent.level+1 && owners[item.id] === parent.id &&
        /^expansion-new-[a-f0-9-]{36}$/.test(item.id) && !(sections[i+1]?.level > level)) {
      if (!groups.has(parent.id)) groups.set(parent.id,[]);
      groups.get(parent.id).push(item);
    }
    stack.push({id:item.id,level});
  });
  return groups;
}
