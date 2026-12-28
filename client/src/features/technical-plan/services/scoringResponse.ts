import { scoringPoints, scoringRules } from '../../../shared/utils/scoringRules.mjs';
import type { OutlineItem } from '../../../shared/types';

export function buildScoringResponse(markdown: string, outline: OutlineItem[]) {
  const chapters: OutlineItem[] = [];
  function collect(items: OutlineItem[]) {
    for (const item of items) {
      chapters.push(item);
      if (item.children?.length) collect(item.children);
    }
  }
  collect(outline);

  const normalize = (value: string) => value.normalize('NFKC').replace(/[*_\s]/g, '').toLowerCase();
  const rules = scoringRules(markdown);
  const points = new Map(scoringPoints(rules).map(point => [point.id, point.title]));
  const linked = new Map<OutlineItem, Set<string>>();
  for (const chapter of chapters) {
    const ids = chapter.source_requirement_id?.split(',');
    if (!ids?.length || !ids.every(id => points.has(id))) continue;
    if (ids.map(id => points.get(id)).join('、') !== chapter.source_requirement_title) continue;
    linked.set(chapter, new Set(ids.map(id => id.split('.')[0])));
  }
  return rules.map(({ title, details }, index) => {
    const normalized = normalize(title);
    const candidates = normalized ? chapters.filter((chapter) =>
      linked.get(chapter)?.has(`S${index + 1}`) ||
      normalize(chapter.title) === normalized || normalize(chapter.source_requirement_title || '') === normalized ||
      // 从文档识别的同一节可同时关联多个评分项和技术条款。编号与名称均需对应。
      (chapter.source_requirement_id?.split(',').includes(`R${index + 1}`) &&
        normalize('、' + chapter.source_requirement_title + '、').includes('、' + normalized + '、'))) : [];
    return { title, details, candidates };
  });
}
