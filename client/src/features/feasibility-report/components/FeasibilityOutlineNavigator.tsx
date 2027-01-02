import { ChevronDownIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import { Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useMemo } from 'react';
import type { OutlineItem } from '../../../shared/types/outline';
import EnterpriseUiProvider from '../../../shared/ui/EnterpriseUiProvider';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';

export interface OutlineEntry { item: OutlineItem; number: string; level: number }
export function outlineEntries(items: OutlineItem[], prefix = '', level = 1): OutlineEntry[] {
  return items.flatMap((item, index) => {
    const number = prefix ? `${prefix}.${index + 1}` : String(index + 1);
    return [{ item, number, level }, ...outlineEntries(item.children || [], number, level + 1)];
  });
}
export default function FeasibilityOutlineNavigator({ items, selectedId, expanded, query, onSelect, onExpand, statusForItem, leafOnly = false }: {
  items: OutlineItem[]; selectedId: string; expanded: string[]; query: string;
  onSelect: (id: string) => void; onExpand: (ids: string[]) => void;
  statusForItem?: (item: OutlineItem) => { label: string; tone: string }; leafOnly?: boolean;
}) {
  const keyword = query.trim().toLocaleLowerCase('zh-CN');
  const numbers = useMemo(() => new Map(outlineEntries(items).map(entry => [entry.item.id, entry.number])), [items]);
  const visible = useMemo(() => {
    if (!keyword) return items;
    // 父章节命中时保留其子树。不能把筛选后失去子节点的父章节当成可编写的正文小节。
    const filter = (nodes: OutlineItem[]): OutlineItem[] => nodes.flatMap(item => {
      if (`${numbers.get(item.id)} ${item.title}`.toLocaleLowerCase('zh-CN').includes(keyword)) return [item];
      const children = filter(item.children || []);
      return children.length ? [{ ...item, children }] : [];
    });
    return filter(items);
  }, [items, keyword, numbers]);
  const activeExpanded = useMemo(() => keyword
    ? outlineEntries(visible).filter(entry => entry.item.children?.length).map(entry => entry.item.id)
    : expanded, [keyword, visible, expanded]);
  const openIds = new Set(activeExpanded);
  const renderTitle = (item: OutlineItem) => {
    const status = !item.children?.length && statusForItem?.(item);
    return <span className="feasibility-outline-node-title" data-current-section={item.id === selectedId || undefined}>
      <span className="feasibility-outline-node-number">{numbers.get(item.id)}</span>
      <span className="feasibility-outline-node-name">{item.title || '未填写标题'}</span>
      {status && <small className="yb-figure" data-tone={status.tone}>{status.label}</small>}
    </span>;
  };
  const treeData = (nodes: OutlineItem[]): DataNode[] => nodes.map(item => ({
    key: item.id, title: renderTitle(item), selectable: !leafOnly || !item.children?.length,
    children: item.children?.length ? treeData(item.children) : undefined,
  }));
  const classicNodes = (nodes: OutlineItem[], level = 1) => nodes.map(item => {
    const open = openIds.has(item.id);
    return <li key={item.id}>
      <div className={item.id === selectedId ? 'is-selected' : ''} style={{ paddingLeft: (level - 1) * 12 }}>
        {item.children?.length ? <button type="button" aria-label={`${open ? '折叠' : '展开'} ${item.title}`}
          aria-expanded={open} disabled={Boolean(keyword)}
          onClick={() => onExpand(open ? activeExpanded.filter(id => id !== item.id) : [...activeExpanded, item.id])}>
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </button> : <span className="feasibility-outline-leaf" />}
        <button type="button" disabled={leafOnly && Boolean(item.children?.length)}
          aria-current={item.id === selectedId ? 'true' : undefined} onClick={() => onSelect(item.id)}>{renderTitle(item)}</button>
      </div>
      {item.children?.length && open ? <ul>{classicNodes(item.children, level + 1)}</ul> : null}
    </li>;
  });
  if (!visible.length) return <p className="feasibility-outline-empty">没有匹配的目录，请调整或清空搜索。</p>;
  return getStoredUiAppearance() === 'modern' ? (
    <EnterpriseUiProvider>
      <Tree aria-label="报告章节目录" blockNode virtual={false} selectedKeys={[selectedId]} expandedKeys={activeExpanded}
        autoExpandParent={Boolean(keyword)} onExpand={keys => { if (!keyword) onExpand(keys.map(String)); }}
        onSelect={(_, info) => { if (info.node.selectable !== false) onSelect(String(info.node.key)); }} treeData={treeData(visible)} />
    </EnterpriseUiProvider>
  ) : <ul className="feasibility-outline-native-tree" aria-label="报告章节目录">{classicNodes(visible)}</ul>;
}
