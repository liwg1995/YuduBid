import { bookModeLabels, isBookProtected } from '../../../shared/utils/planChapters.mjs';
import { Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chapterAncestors } from '../services/outlineOrdering';
import type { OutlineItem } from '../../../shared/types';

interface Props {
  outline: OutlineItem[];
  selectedId: string;
  statusForItem: (id: string) => string;
  statusLabels: Record<string, string>;
  onSelect: (id: string) => void;
  running: boolean;
  progressLabel: string;
}

export default function ContentChapterNavigator({ outline, selectedId, statusForItem, statusLabels, onSelect, running, progressLabel }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [filteredCollapsed, setFilteredCollapsed] = useState<string[]>([]);
  const revealedSelection = useRef<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height > 0) setHeight(Math.floor(entry.contentRect.height));
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const filtered = Boolean(query.trim()) || filter !== 'all';
  const ancestorIds = useMemo(() => chapterAncestors(outline, selectedId), [outline, selectedId]);
  useEffect(() => {
    if (revealedSelection.current === selectedId) return;
    revealedSelection.current = selectedId;
    setFilteredCollapsed(current => current.filter(id => !ancestorIds.includes(id)));
    setExpanded(current => ancestorIds.every(id => current.includes(id))
      ? current : [...new Set([...current, ...ancestorIds])]);
  }, [selectedId, ancestorIds]);

  const { data, matchedGroups } = useMemo(() => {
    const matchedGroups: string[] = [];
    const build = (items: OutlineItem[], parentMatches = false): DataNode[] => items.flatMap((item): DataNode[] => {
      const matches = parentMatches || !query.trim() || `${item.id} ${item.title}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
      const children = item.children?.length ? build(item.children, matches) : undefined;
      const status = statusForItem(item.id);
      const manual = item.book && isBookProtected(item);
      const pending = manual ? item.book?.mode!=='group' && !item.content?.trim() : status !== 'success' && status !== 'skipped';
      const label = item.book && manual ? bookModeLabels[item.book.mode] + (pending ? ' · 待填' : '') : statusLabels[status] || status;
      const statusMatches = filter === 'all' || (filter === 'error' ? status === 'error' : pending);
      if (!children?.length && (!matches || !statusMatches)) return [];
      if (children?.length) matchedGroups.push(item.id);
      return [{ key: item.id, children, title: <span className={`chapter-tree-label is-${status}`} title={`${item.id} ${item.title} · ${label}${children?.length ? ' · 双击展开或收起' : ''}`}>
        <span className="chapter-tree-number">{item.id}</span><span className="chapter-tree-title">{item.title}</span>
        <span className="chapter-tree-status" aria-label={label} />
      </span> }];
    });
    return { data: build(outline), matchedGroups };
  }, [outline, query, filter, statusForItem, statusLabels]);
  const selectedKeys = useMemo(() => [selectedId], [selectedId]);
  return <nav className="modern-content-navigator" aria-label="正文目录">
    <div className="chapter-navigation-heading"><strong>章节目录</strong><select aria-label="筛选章节状态" value={filter} onChange={(event) => { setFilter(event.target.value); setFilteredCollapsed([]); }}><option value="all">全部章节</option><option value="error">生成失败</option><option value="pending">尚未完成</option></select></div>
    <div className="chapter-navigation-search"><input type="search" aria-label="搜索章节" placeholder="搜索名称或编号" value={query} onChange={(event) => { setQuery(event.target.value); setFilteredCollapsed([]); }} /></div>
    <div className="chapter-navigation-tree" ref={viewport}>
      {data.length ? <Tree blockNode virtual height={height || 360} showIcon={false} treeData={data} selectedKeys={selectedKeys}
        expandAction="doubleClick"
        expandedKeys={filtered ? matchedGroups.filter(id => !filteredCollapsed.includes(id)) : expanded} autoExpandParent={false}
        onExpand={(keys, { node, expanded: open }) => {
          if (!filtered) setExpanded(keys.map(String));
          else setFilteredCollapsed(current => open ? current.filter(id => id !== node.key) : [...current, String(node.key)]);
        }}
        onSelect={(keys) => { if (keys.length) onSelect(String(keys[0])); }} />
        : <div className="chapter-navigation-empty" role="status"><p>没有匹配的章节</p><button type="button" onClick={() => { setQuery(''); setFilter('all'); }}>清除筛选</button></div>}
    </div>
    {running && <div className="chapter-navigation-activity" role="status">{progressLabel}</div>}
  </nav>;
}
