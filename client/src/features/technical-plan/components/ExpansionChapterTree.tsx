import { memo, useMemo } from 'react';
import ExpandChapterPicker from './ExpandChapterPicker';
import type { OutlineItem } from '../../../shared/types/outline';
import type { PlanExpansionPreview } from '../../../shared/types/contracts/technicalPlan';
interface Props { branchControl?:(id:string)=>React.ReactNode; onMatches?:(ids?:string[])=>void; chapters:OutlineItem[]; sections:PlanExpansionPreview['sections']; activeId?:string; workingIds?:ReadonlySet<string>; selected:string[]; disabled:boolean; selecting:boolean; showPreview?:boolean; onActive:(id:string)=>void; onSelect:(ids:string[])=>void; }
export default memo(function ExpansionChapterTree({ branchControl, onMatches, chapters, sections, activeId, workingIds, selected, disabled, selecting, showPreview, onActive, onSelect }: Props) {
  const roots = useMemo(() => {
    const metadata = new Map(sections.map(item => [item.id, item]));
    const tree: OutlineItem[] = [];
    const stack: Array<{item: OutlineItem; level: number}> = [];
    for (const chapter of chapters) {
      const entry = metadata.get(chapter.id);
      const level = chapter.expansionLevel ?? entry?.level ?? 1;
      const item = { id: chapter.id, title: entry?.title || chapter.title, description: '', expansionLevel: chapter.expansionLevel, content: chapter.content, children: [] as OutlineItem[] };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.item.children!.push(item);
      else tree.push(item);
      stack.push({ item, level });
    }
    return tree;
  }, [chapters, sections]);
  const generatedIds = useMemo(() => new Set(chapters.map(item => item.id)), [chapters]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  return <ExpandChapterPicker items={roots} generatedIds={generatedIds} selectedIds={selectedIds} disabled={disabled}
    onMatches={onMatches} branchControl={branchControl} includeBranches compact showIds={false} showPreview={showPreview} selecting={selecting} activeId={activeId} workingIds={workingIds}
    onChange={ids => onSelect([...ids])} onPreview={onActive} onOpenContent={()=>{}} virtualize={chapters.length > 100} />;
});
