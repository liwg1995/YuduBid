import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import type { FactoryOperation } from './factoryOperations';
import './factoryOperations.css';

const pageSize = 8;

interface Props {
  items: FactoryOperation[];
  renderItem: (item: FactoryOperation) => ReactNode;
  children?: ReactNode;
}

export default function FactoryOperationList({ items, renderItem, children }: Props) {
  const [search, setSearch] = useState('');
  const [latestFirst, setLatestFirst] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const matches = query ? items.filter(({ note, event, command }) => [
    note, event?.path, event?.command, event?.script, event?.skillName, event?.tool, event?.server,
    event?.error, event?.content, command?.command, command?.script, ...(event?.fileChanges?.map(change => change.file) || []),
  ].some(text => text?.toLowerCase().includes(query))) : items;
  const page = useCollectionPage(latestFirst ? [...matches].reverse() : matches, {
    pageSize, compact: true, label: '操作记录', resetKey: JSON.stringify([query, latestFirst]),
  });
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [page.page, query, latestFirst]);

  return <>
    <div className="factory-operation-tools">
      <label><MagnifyingGlassIcon aria-hidden="true" />
        <input type="search" aria-label="搜索操作记录" placeholder="搜索文件、命令或说明" value={search}
          onChange={event => setSearch(event.target.value)} />
      </label>
      <select aria-label="操作排序" value={latestFirst ? 'latest' : 'first'} onChange={event => setLatestFirst(event.target.value === 'latest')}>
        <option value="latest">最新在前</option>
        <option value="first">最早在前</option>
      </select>
      {matches.length > pageSize ? page.pagination : <span role="status">共 {matches.length} 项</span>}
    </div>
    <div className="factory-operation-scroll" ref={list}>
      {children}
      <div className="factory-execution-body">
        {page.items.length ? <ol>{page.items.map(renderItem)}</ol>
          : <p className="factory-field-hint">{query ? <>没有匹配的操作。<button type="button" onClick={() => setSearch('')}>清除搜索</button></> : '暂无操作记录。'}</p>}
      </div>
    </div>
  </>;
}
