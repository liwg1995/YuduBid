import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownIcon, ArrowRightIcon, ArrowUpIcon, CaretSortIcon, CheckCircledIcon, ExclamationTriangleIcon,
  FileTextIcon, MagnifyingGlassIcon, PlayIcon, PlusIcon, ReloadIcon, UpdateIcon,
} from '@radix-ui/react-icons';
import type { FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import { matchesTaskSearch, taskState } from './factoryTaskState';
import { factoryDisplayName } from './factoryDisplayName';
import { factoryWorkflowStatus } from './factoryWorkflowStatus';

export const labels: Record<string, string> = { ...factoryWorkflowStatus, passed: '执行成功', 'child-completed': '已完成', unknown: '未取得记录' };
const tones: Record<string, string> = {
  completed: 'success', passed: 'success', 'child-completed': 'success',
  'needs-input': 'warning', waiting: 'warning', paused: 'warning', pausing: 'warning', stopping: 'warning',
  failed: 'danger', interrupted: 'danger', running: 'accent',
};

export function Status({ value }: { value: string }) {
  return <span className="factory-req-status yb-indicator" data-tone={tones[value] || 'neutral'} data-status={value}>{labels[value] || value}</span>;
}

const groups = [
  ['all', '全部', null], ['attention', '需要处理', ExclamationTriangleIcon], ['ready', '待启动', PlayIcon],
  ['running', '执行中', UpdateIcon], ['completed', '已完成', CheckCircledIcon],
] as const;
type SortKey = 'title' | 'updatedAt';
const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function StepProgress({ item, stage, tone }: { item: FactoryRequirementSummary; stage?: string; tone: string }) {
  const { nodeCount, cursor } = item;
  // 仅表示当前位置。并行、条件跳过及返工都沿用任务时间线的节点顺序。
  const total = nodeCount && nodeCount > 0 ? nodeCount : 0;
  const position = item.status === 'ready' ? 0 : item.status === 'completed' ? total
    : typeof cursor === 'number' && cursor >= 0 ? Math.min(cursor + 1, total) : undefined;
  return <span className="factory-step-progress" data-tone={tone}>
    <span title={stage}>{stage || '—'}</span>
    {total > 0 && position !== undefined && <>
      <span className="factory-step-number" aria-label={position ? `第 ${position} 步，共 ${total} 步` : `待启动，共 ${total} 步`}>{position} / {total}</span>
      <span className="factory-step-track" aria-hidden="true">
        <span style={{ width: (position / total * 100) + '%' }} />
      </span>
    </>}
  </span>;
}

const timestamp = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export function time(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : timestamp.format(date);
}

export default function FactoryRequirementList({ items, onOpen, onRefresh, onCreate, busy }: {
  items: FactoryRequirementSummary[];
  onOpen: (id: string) => void;
  onRefresh: () => void;
  onCreate: () => void;
  busy: boolean;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: 'updatedAt', ascending: false });
  const query = useDeferredValue(search.trim().toLowerCase());
  const { counts, rows } = useMemo(() => {
    const counts = new Map<string, number>();
    const count = (key: string) => counts.set(key, (counts.get(key) || 0) + 1);
    const rows = [];
    for (const item of items) {
      const state = taskState(item);
      if (!matchesTaskSearch(item, query, state)) continue;
      count('all');
      count(state.group);
      // 交付异常只计入「需要处理」，不和正常完成的任务混在一起。
      const detail = item.status !== 'completed' && item.status !== state.group;
      if (detail) count(item.status);
      if (filter === 'all' || filter === state.group || (detail && filter === item.status)) rows.push({ item, state });
    }
    rows.sort(({ item: a }, { item: b }) => {
      const order = sort.key === 'title' ? byName.compare(a.title, b.title) : a.updatedAt.localeCompare(b.updatedAt);
      return sort.ascending ? order : -order;
    });
    return { rows, counts };
  }, [items, query, filter, sort]);
  const page = useCollectionPage(rows, { label: '流程任务', pageSize: 8, resetKey: JSON.stringify([query, filter, sort]) });
  const filtered = filter !== 'all' || Boolean(search.trim());
  const toolbar = useRef<HTMLDivElement>(null);
  const lastPage = useRef(page.page);
  useLayoutEffect(() => {
    if (lastPage.current !== page.page) toolbar.current?.scrollIntoView({ block: 'nearest' });
    lastPage.current = page.page;
  }, [page.page]);

  function sortButton(key: SortKey, title: string) {
    const selected = key === sort.key;
    const ascending = selected ? !sort.ascending : key === 'title';
    const Icon = selected ? sort.ascending ? ArrowUpIcon : ArrowDownIcon : CaretSortIcon;
    const hint = `按${title}${ascending ? '升序' : '降序'}排列`;
    return <button type="button" className="factory-task-sort" data-active={selected} aria-label={hint} title={hint}
      onClick={() => setSort({ key, ascending })}>{title}<Icon aria-hidden="true" /></button>;
  }

  return <>
    <div className="factory-req-list-toolbar" ref={toolbar}>
      <nav className="factory-task-groups" aria-label="按进度筛选">
        {groups.map(([key, label, Icon]) => <button key={key} type="button" data-filter={key} aria-pressed={filter === key}
          onClick={() => setFilter(key)}>{Icon && <Icon aria-hidden="true" />}{label}<span>{counts.get(key) || 0}</span>
        </button>)}
      </nav>
      <h2 className="factory-standard-flow-heading factory-list-announcement" aria-live="polite">标准流程任务 <span className="yb-figure">{rows.length}</span></h2>
      <div className="factory-req-filter">
        <label><select aria-label="需求状态" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">全部状态 · {counts.get('all') || 0}</option>
          <option value="attention">需要处理 · {counts.get('attention') || 0}</option>
          {Object.keys(factoryWorkflowStatus).map(value =>
            <option key={value} value={value}>{value === 'failed' ? '执行失败' : value === 'completed' ? '已完成' : labels[value]} · {counts.get(value) || 0}</option>)}
        </select></label>
      </div>
      <label className="factory-req-search"><MagnifyingGlassIcon />
        <input aria-label="搜索需求" type="search" placeholder="搜索需求、编号、流程或步骤" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <button aria-label="刷新需求" title="刷新需求" disabled={busy} onClick={onRefresh}><ReloadIcon /></button>
    </div>
    {rows.length ? <>
      <div className="factory-req-list-columns">
        {sortButton('title', '需求名称')}<span>任务状态</span><span>流程进度</span>{sortButton('updatedAt', '最近更新')}<span>下一步</span>
      </div>
      {page.items.map(({ item, state }) => (
        <button type="button" className="factory-requirement-row" key={item.id} onClick={() => onOpen(item.id)}>
          <span className="factory-row-title"><strong title={item.title}>{item.title}</strong><small>{factoryDisplayName(item.workflowName)}</small></span>
          <span className="factory-req-status yb-indicator" data-tone={state.tone} data-status={item.status}>{state.label}</span>
          <StepProgress item={item} stage={state.stage} tone={state.tone} />
          <time dateTime={item.updatedAt} title={new Date(item.updatedAt).toLocaleString('zh-CN')}>{time(item.updatedAt)}</time>
          <span className="factory-row-next">{state.action}<ArrowRightIcon aria-hidden="true" /></span>
        </button>
      ))}
      {page.pagination}
    </> : <div className="factory-req-empty">
      <span className="factory-req-empty-mark"><FileTextIcon /></span>
      <h2>{filtered ? '没有匹配的需求' : '从一个需求开始'}</h2>
      {filtered ? <button onClick={() => { setSearch(''); setFilter('all'); }}>清除筛选</button> :
        <p>描述开发目标，选择流程。确认后再启动执行。</p>}
      {!filtered && <button className="factory-primary" onClick={onCreate}><PlusIcon />创建第一个需求</button>}
    </div>}
  </>;
}
