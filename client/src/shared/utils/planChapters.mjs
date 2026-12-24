// 只看标题主干。正文提及“概述”或写有“概述编写要求”时不改变章节用途。
export function isOverviewTitle(title = '') {
  const name = title.trim().replace(/[（(][^（）()]*[）)]\s*$/, '').trim();
  return /(?:概述|概况|简述|综述|总述|概览|简介|概说)$/.test(name);
}

export const overviewWords = 500;

export function isOverviewChapter(item) {
  return !!item.children?.length || isOverviewTitle(item.title);
}

export function skipsOverview(item, overrides) {
  return isOverviewChapter(item) && overrides?.[item.chapterKey || item.id]?.skip === true;
}

// 正文按标题顺序处理，上级的概述与各下级正文分别保存、计数及导出。
export function contentChapters(items = []) {
  return items.flatMap(item => item.children?.length ? [item, ...contentChapters(item.children)] : [item]);
}

// 兼容历史失败前缀。已有图片的导出问题应修复原图，不能再次插图或重写正文。
const figureErrors = [
  ['Visio 配图失败', 'visio'], ['SVG 配图失败', 'svg'], ['HTML 配图失败', 'html'], ['AI 配图失败', 'ai'],
  ['Mermaid 配图失败', 'mermaid'], ['技术图谱失败', 'diagram'], ['技术图谱服务不可用', 'diagram'],
  ['配图校验失败', 'validation'], ['图片无法导出', 'validation'],
];

export function contentFailureKind(section, content = section?.content) {
  if (section?.status !== 'error') return;
  if (!content?.trim()) return 'text';
  const kind = figureErrors.find(([prefix]) => section.error?.startsWith(prefix))?.[1];
  if (kind && /!\[[^\]]*\]\(|<img\b|```\s*mermaid\b/i.test(content)) return 'validation';
  return kind || 'text';
}
