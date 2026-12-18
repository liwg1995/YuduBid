import { scoringRules } from '../../../shared/utils/scoringRules.mjs';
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
  return scoringRules(markdown).map(({ title, details }, index) => {
    const normalized = normalize(title);
    const candidates = normalized ? chapters.filter((chapter) =>
      normalize(chapter.title) === normalized || normalize(chapter.source_requirement_title || '') === normalized ||
      // 从文档识别的同一节可同时关联多个评分项和技术条款。编号与名称均需对应。
      (chapter.source_requirement_id?.split(',').includes(`R${index + 1}`) &&
        normalize('、' + chapter.source_requirement_title + '、').includes('、' + normalized + '、'))) : [];
    return { title, details, candidates };
  });
}
