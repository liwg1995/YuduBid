import { Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { DoubleArrowDownIcon, DoubleArrowUpIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import EnterpriseUiProvider from '../../../shared/ui/EnterpriseUiProvider';
import { EmptyState } from '../../../shared/ui';
import type { OutlineItem } from '../../../shared/types';

interface Props {
  items: OutlineItem[];
  generatedIds: Set<string>;
  selectedIds: Set<string>;
  disabled: boolean;
  onChange: (ids: Set<string>) => void;
  onPreview: (id: string) => void;
  onOpenContent: () => void;
  onMatches?: (ids?: string[]) => void;
  includeBranches?: boolean;
  branchControl?: (id:string) => React.ReactNode;
  showIds?: boolean;
  showPreview?: boolean;
  selecting?: boolean;
  activeId?: string;
  workingIds?: ReadonlySet<string>;
  virtualize?: boolean;
  compact?: boolean;
}

/** 独立扩写允许父节有自己的正文，勾选父节时同步整棵子树。 */
export default function ExpandChapterPicker({ items, generatedIds, selectedIds, disabled, onChange, onPreview, onOpenContent, onMatches, branchControl, includeBranches=false, showIds=true, showPreview=true, selecting=true, activeId, workingIds, virtualize = false, compact = false }: Props) {
  const [query, setQuery] = useState('');
  const treeId = useId();
  const treeViewport = useRef<HTMLDivElement>(null);
  const [treeHeight, setTreeHeight] = useState(320);
  useEffect(() => {
    const viewport = treeViewport.current;
    if (!virtualize || !viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      const height = Math.floor(entry.contentRect.height);
      if (height > 0) setTreeHeight(height);
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [virtualize]);
  const [expanded, setExpanded] = useState<string[]>(() => items.filter((item) => item.children?.length).map((item) => item.id));
  const knownBranches=useRef(new Set<string>());
  useEffect(()=>{
    if(!includeBranches)return;
    const branches:string[]=[];
    const visit=(nodes:OutlineItem[])=>nodes.forEach(item=>{if(item.children?.length){branches.push(item.id);visit(item.children);}});
    visit(items);
    const fresh=branches.filter(id=>!knownBranches.current.has(id));
    knownBranches.current=new Set(branches);
    if(fresh.length)setExpanded(previous=>[...new Set([...previous,...fresh])]);
  },[items,includeBranches]);
  const toggleDescendants = (item: OutlineItem) => {
    const descendants = new Set<string>([item.id]);
    const visit = (nodes: OutlineItem[]) => nodes.forEach(child => { descendants.add(child.id); visit(child.children || []); });
    visit(item.children || []);
    setExpanded(previous => {
      if (previous.includes(item.id)) return previous.filter(id => !descendants.has(id));
      const branches: string[] = [];
      const collect = (node: OutlineItem) => {
        if (node.children?.length) { branches.push(node.id); node.children.forEach(collect); }
      };
      collect(item);
      return [...new Set([...previous, ...branches])];
    });
  };
  const keyword = query.trim().toLocaleLowerCase();
  const documentNodes = useMemo(() => {
    const nodesById = new Map<string, OutlineItem>();
    const visit = (nodes: OutlineItem[]) => nodes.forEach(node => {
      nodesById.set(node.id, node);
      if (node.children) visit(node.children);
    });
    visit(items);
    return nodesById;
  }, [items]);
  const { data, visibleIds, branchIds, checkedKeys, matchingIds } = useMemo(() => {
    const visibleIds = new Set<string>();
    const matchingIds: string[] = [];
    const branchIds: string[] = [];
    const checked: string[] = [], halfChecked: string[] = [];
    const counts = new Map<string, { total: number; selected: number }>();
    const build = (nodes: OutlineItem[], parentMatches = false): DataNode[] => nodes.flatMap((item): DataNode[] => {
      const hit = !keyword || (includeBranches ? item.title : `${item.id} ${item.title}`).toLocaleLowerCase().includes(keyword);
      const matches = parentMatches || hit;
      if (keyword && (includeBranches ? hit : matches) && generatedIds.has(item.id)) matchingIds.push(item.id);
      const children = item.children?.length ? build(item.children, matches) : undefined;
      if (!matches && !children?.length) return [];
      const isLeaf = !item.children?.length;
      const available = generatedIds.has(item.id) && (matches || includeBranches);
      if (available) visibleIds.add(item.id);
      if (children?.length) branchIds.push(item.id);
      // 方案生成的上级概述也可能有正文，不能让树的自动联动把它当作所有子节已选。
      let total = Number(available), selected = Number(available && selectedIds.has(item.id));
      for (const child of children || []) {
        const count = counts.get(String(child.key))!;
        total += count.total;
        selected += count.selected;
      }
      counts.set(item.id, { total, selected });
      if (includeBranches ? selectedIds.has(item.id) : total && selected === total) checked.push(item.id);
      else if (!includeBranches && selected) halfChecked.push(item.id);
      return [{ key: item.id, children, disabled: disabled || !total, title: <span className="expand-chapter-label">
        {showIds && <span className="expand-chapter-number">{item.id}</span>}<span className="expand-chapter-title" title={item.title || '未命名小节'}
          onDoubleClick={item.children?.length ? event => { event.stopPropagation(); toggleDescendants(item); } : undefined}>{item.title || '未命名小节'}</span>
        {selecting && !isLeaf && selectedIds.has(item.id) && branchControl?.(item.id)}
        {includeBranches && selecting && !isLeaf && <button type="button" className="expansion-descendants" disabled={disabled}
          aria-label={`选择全部下级：${item.title}`} onClick={event => {
            event.stopPropagation();
            const ids = new Set(selectedIds);
            const add = (node: OutlineItem) => { ids.add(node.id); node.children?.forEach(add); };
            item.children?.forEach(add);
            onChange(ids);
          }}>选下级</button>}
        {workingIds?.has(item.id) && <span className="expand-chapter-working">{item.expansionLevel ? '生成中' : '扩写中'}<span aria-hidden="true"><i /><i /><i /></span></span>}
        {item.expansionLevel && !workingIds?.has(item.id) ? <span className="expansion-chapter-origin">{item.content ? '新增' : '待生成'}</span> : null}
        {/* 聚焦独立的预览按钮时，避免目录树重新定位键盘活动项。 */}
        {showPreview && generatedIds.has(item.id) ? (
          <button type="button" className="expand-chapter-preview" aria-label={`预览：${item.title || item.id}`}
            onFocus={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); onPreview(item.id); }}>预览</button>
        ) : isLeaf && !generatedIds.has(item.id) ? <span className="expand-chapter-unavailable">未生成</span> : null}
      </span> }];
    });
    return { data: build(items), visibleIds, branchIds, matchingIds, checkedKeys: { checked, halfChecked } };
  }, [items, keyword, generatedIds, disabled, includeBranches, showIds, showPreview, workingIds, onPreview, selectedIds, onChange, selecting, branchControl]);
  const previousMatches = useRef<string[] | undefined>(undefined);
  useEffect(() => {
    if (!onMatches) return;
    const previous = previousMatches.current;
    if (keyword && previous?.length === matchingIds.length && previous.every((id, index) => id === matchingIds[index])) return;
    previousMatches.current = keyword ? matchingIds : undefined;
    onMatches(previousMatches.current);
  }, [keyword, matchingIds, onMatches]);
  const ToggleIcon = expanded.length ? DoubleArrowUpIcon : DoubleArrowDownIcon;
  return <EnterpriseUiProvider><div className={`expand-chapter-picker${compact ? ' is-compact' : ''}`}>
    <div className="expand-chapter-tools">
      <div className="expand-chapter-search">
        <MagnifyingGlassIcon aria-hidden="true" />
        <input type="search" aria-label="搜索扩写小节" placeholder="搜索章节" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <button type="button" className="expand-chapter-toggle" aria-controls={treeId}
        disabled={Boolean(keyword) || !branchIds.length} onClick={() => setExpanded(expanded.length ? [] : branchIds)}>
        <ToggleIcon aria-hidden="true" />{expanded.length ? '收起全部' : '展开全部'}
      </button>
    </div>
    <div className="expand-chapter-tree" id={treeId} ref={treeViewport} data-virtual={virtualize || undefined}>
      {!items.length ? <EmptyState title="暂无目录" hint="请先完成目录和正文生成。"><button className="primary-action" type="button" onClick={onOpenContent}>返回正文生成</button></EmptyState> : !generatedIds.size ? <EmptyState title="暂无可扩写正文" hint="生成正文后，即可在这里选择小节。"><button className="primary-action" type="button" onClick={onOpenContent}>返回正文生成</button></EmptyState> : !data.length ? <EmptyState title="没有匹配的小节"><button className="secondary-action" type="button" onClick={() => setQuery('')}>清空搜索</button></EmptyState> : <Tree checkStrictly checkable={selecting} blockNode selectable={!selecting} selectedKeys={activeId?[activeId]:[]} onSelect={keys=>{if(keys[0])onPreview(String(keys[0]));}} virtual={virtualize} height={virtualize ? treeHeight : undefined} showIcon={false} treeData={data} checkedKeys={checkedKeys} expandedKeys={keyword ? branchIds : expanded} autoExpandParent={false} onExpand={(keys) => { if (!keyword) setExpanded(keys.map(String)); }} onCheck={(_, info) => {
        const root = documentNodes.get(String(info.node.key));
        if (!root) return;
        const next = new Set(selectedIds);
        const update = (node: OutlineItem) => {
          if ((includeBranches ? generatedIds : visibleIds).has(node.id)) {
            if (info.checked) next.add(node.id);
            else next.delete(node.id);
          }
          node.children?.forEach(update);
        };
        update(root);
        onChange(next);
      }} />}
    </div>
  </div></EnterpriseUiProvider>;
}
