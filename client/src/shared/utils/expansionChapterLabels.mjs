// Original IDs remain stable while the added chapters receive visible hierarchy numbers.
export function expansionChapterLabels(chapters, sections) {
  const metadata = new Map(sections.map(section => [section.id, section]));
  const counters = [];
  return chapters.map(chapter => {
    const source = metadata.get(chapter.id);
    const level = chapter.expansionLevel ?? source?.level ?? 1;
    if (source?.synthetic) return source;
    const title = source?.title || chapter.title;
    const prefix = !chapter.expansionLevel && title.match(/^\s*(\d+(?:[.．]\d+)*)(?=\s|[、.)．）]|[^\dA-Za-z.．])/);
    if (prefix && prefix[1].split(/[.．]/).length === level) {
      counters.splice(0, counters.length, ...prefix[1].split(/[.．]/).map(Number));
    } else {
      counters[level - 1] = (counters[level - 1] || 0) + 1;
      counters.length = level;
    }
    const number = Array.from({ length: level }, (_, index) => counters[index] || 1).join('.');
    return { id: chapter.id, level, title: chapter.expansionLevel ? number + ' ' + title : title };
  });
}
