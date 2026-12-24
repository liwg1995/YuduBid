import type { OutlineItem } from '../../../shared/types';

// 通过树结构定位上级，不依赖章节编号格式。
export function chapterAncestors(items: OutlineItem[], selectedId: string): string[] {
  const path: string[] = [];
  function visit(nodes: OutlineItem[]): boolean {
    for (const item of nodes) {
      if (item.id === selectedId) return true;
      if (!item.children?.length) continue;
      path.push(item.id);
      if (visit(item.children)) return true;
      path.pop();
    }
    return false;
  }
  visit(items);
  return path;
}

// 与正文生成共用同一口径：每个标题计一节，搜索、折叠不改变原目录的统计。
export function outlineCounts(items: OutlineItem[]) {
  const descendants = new Map<string, number>();
  function count(nodes: OutlineItem[]): number {
    let total = 0;
    for (const item of nodes) {
      const nested = item.children?.length ? count(item.children) : 0;
      if (nested) descendants.set(item.id, nested);
      total += 1 + nested;
    }
    return total;
  }
  return { total: count(items), descendants };
}

// 顺序来自数组；保存时统一适配当前目录编号格式，子树随父节点一起移动。
export function renumberOutlineItems(items: OutlineItem[], prefix = ''): OutlineItem[] {
  return items.map((item, index) => {
    const id = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
    return { ...item, id, children: item.children?.length ? renumberOutlineItems(item.children, id) : undefined };
  });
}

export function moveOutlineSibling(items: OutlineItem[], itemId: string, offset: -1 | 1): OutlineItem[] {
  const index = items.findIndex(item => item.id === itemId);
  if (index >= 0) {
    const target = index + offset;
    if (target < 0 || target >= items.length) return items;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  }
  return items.map(item => item.children ? { ...item, children: moveOutlineSibling(item.children, itemId, offset) } : item);
}

export function outlineOrderKey(items: OutlineItem[]): string {
  const visit = (nodes: OutlineItem[]): unknown[] => nodes.map(item => [item.id, visit(item.children || [])]);
  return JSON.stringify(visit(items));
}
