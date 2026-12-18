// 只看标题主干。正文提及“概述”或写有“概述编写要求”时不改变章节用途。
export function isOverviewTitle(title = '') {
  const name = title.trim().replace(/[（(][^（）()]*[）)]\s*$/, '').trim();
  return /(?:概述|概况|简述|综述|总述|概览|简介|概说)$/.test(name);
}

export const overviewWords = 500;

export function isOverviewChapter(item) {
  return !!item.children?.length || isOverviewTitle(item.title);
}

// 正文按标题顺序处理，上级的概述与各下级正文分别保存、计数及导出。
export function contentChapters(items = []) {
  return items.flatMap(item => item.children?.length ? [item, ...contentChapters(item.children)] : [item]);
}
