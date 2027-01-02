import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Dropdown, Table, type InputRef, type TableProps } from 'antd';
import {
  ArrowDownIcon, ArrowRightIcon, ArrowUpIcon, CheckIcon, ChevronDownIcon, DashboardIcon,
  ListBulletIcon, MixerHorizontalIcon, CounterClockwiseClockIcon,
} from '@radix-ui/react-icons';
import type { FeatureModuleId } from '../types';
import CollectionPagination from './CollectionPagination';
import EmptyState from './EmptyState';
import EnterpriseSearchInput from './EnterpriseSearchInput';
import EnterpriseUiProvider from './EnterpriseUiProvider';
import { ProjectCreateButton } from './ProjectCreateDialog';
import WorkspaceArtwork from './WorkspaceArtwork';
import {
  formatProjectListTime, ProjectActions, ProjectDate, ProjectFolder, ProjectIdentity, ProjectProgress, ProjectStage,
  type ProjectEntry,
} from './ProjectListItem';
import './projectList.css';

export { formatProjectListTime, type ProjectEntry };
export { default as ProjectListTheme } from './ProjectListTheme';

type SortField = 'name' | 'updatedAt' | 'createdAt' | 'versions';
type Layout = 'list' | 'cards';
type Filter = 'type' | 'stage';
interface ListProps {
  moduleId: FeatureModuleId;
  title: string;
  description: string;
  entries: ProjectEntry[];
  placeholder: string;
  onCreate?: () => void;
  createDisabled?: boolean;
  actions?: ReactNode;
  notice?: ReactNode;
  loading?: boolean;
  busy?: boolean;
  locked?: boolean;
  emptyTitle?: string;
  stageLabel?: string;
  progressLabel?: string;
  showCreated?: boolean;
  archive?: boolean;
  filters?: Record<Filter, { label: string; options: string[] }>;
  bodyClass?: string;
  nameClass?: string;
  headerClass?: string;
  selection?: { selected: Set<string>; onChange: (ids: Set<string>) => void };
  scrollPosition?: RefObject<number>;
  visible?: boolean;
}

const layoutPreference = 'yudubid-project-layout';
const sortLabels = { updatedAt: '最近更新', createdAt: '创建时间', name: '项目名称', versions: '版本数' };
const collator = new Intl.Collator('zh-CN', { numeric: true });
const pageSize = 20;

function searchable(entry: ProjectEntry) {
  return [entry.name, entry.meta, entry.stage, entry.type, entry.detail, ...(entry.keywords || []),
    entry.createdAt?.slice(0, 10), entry.updatedAt?.slice(0, 10),
    formatProjectListTime(entry.createdAt), formatProjectListTime(entry.updatedAt),
  ].filter(Boolean).join(' ').toLowerCase();
}

function sortValue(entry: ProjectEntry, field: Exclude<SortField, 'name'>) {
  return field === 'versions' ? entry.versions || 0 : Date.parse(entry[field]) || 0;
}

function ProjectList({
  moduleId, title, description, entries, placeholder, onCreate, createDisabled, actions, notice, loading, busy, locked,
  emptyTitle, stageLabel = '当前阶段', progressLabel, showCreated, archive, filters,
  bodyClass, nameClass, headerClass, selection, scrollPosition, visible = true,
}: ListProps) {
  const [layout, setLayout] = useState<Layout>(() => localStorage.getItem(layoutPreference) === 'cards' ? 'cards' : 'list');
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState(false);
  const [archived, setArchived] = useState(false);
  const [criteria, setCriteria] = useState<Partial<Record<Filter, string[]>>>({});
  const [sort, setSort] = useState<SortField>('updatedAt');
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(1000);
  const search = useRef<InputRef>(null);
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef(entries);
  const active = entries.find(item => item.active && !item.archived);
  const disabled = !!(busy || loading || locked);
  const keyword = query.trim().toLowerCase();
  const inCards = layout === 'cards';
  const isHistory = entries.some(entry => entry.expanded !== undefined);
  const index = useMemo(() => entries.map(entry => ({ entry, text: searchable(entry) })), [entries]);
  const available = useMemo(() => index.filter(({ entry }) => archived || !entry.archived), [index, archived]);
  const lastWeek = useMemo(() => {
    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - 6);
    return available.filter(({ entry }) => Date.parse(entry.updatedAt) >= cutoff.getTime());
  }, [available]);
  const results = useMemo(() => (recent ? lastWeek : available)
    .filter(({ text, entry }) => (!keyword || text.includes(keyword))
      && (!criteria.type?.length || criteria.type.includes(entry.type || ''))
      && (!criteria.stage?.length || criteria.stage.includes(entry.stage)))
    .map(({ entry }) => entry)
    .sort((a, b) => (ascending ? 1 : -1) * (sort === 'name' ? collator.compare(a.name, b.name) : sortValue(a, sort) - sortValue(b, sort))),
    [available, lastWeek, recent, keyword, criteria, sort, ascending]);
  const current = Math.min(page, Math.max(1, Math.ceil(results.length / pageSize)));
  const rows = results.slice((current - 1) * pageSize, current * pageSize);
  const filtered = !!(keyword || recent || criteria.type?.length || criteria.stage?.length);
  const all = Boolean(selection && results.length && results.every(item => selection.selected.has(item.id)));
  const sortDescription = `排序方式，${sortLabels[sort]}，${ascending ? '升序' : '降序'}`;
  const compact = width < (filters ? 850 : 730);
  const narrow = width < 555;

  function resetPage() {
    setPage(1);
    if (selection?.selected.size) selection.onChange(new Set());
  }
  function switchRange(week: boolean) {
    if (week === recent) return;
    setRecent(week);
    resetPage();
  }
  function clearFilters() {
    setQuery(''); setRecent(false); setCriteria({}); resetPage();
  }
  function switchSort(field: SortField, asc = field === 'name') {
    setSort(field); setAscending(asc); setPage(1);
  }

  // 仅创建和复制后显示新项目。刷新、重命名和从编辑页返回时保留原视图。
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = entries;
    if (entries.length > before.length && active && !before.some(entry => entry.id === active.id)) {
      clearFilters();
      switchSort('updatedAt', false);
      if (body.current) body.current.scrollTop = 0;
    }
  }, [entries, active]);
  useLayoutEffect(() => {
    const box = body.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (current !== page) setPage(current);
    if (body.current) body.current.scrollTop = 0;
    if (scrollPosition) scrollPosition.current = 0;
  }, [current, page, query, sort, ascending, recent, archived, criteria, layout, scrollPosition]);
  useLayoutEffect(() => {
    if (visible && !loading && scrollPosition && body.current) body.current.scrollTop = scrollPosition.current;
  }, [visible, loading, scrollPosition]);

  const selectAll = selection && <label className="yp-all">
    <input type="checkbox" checked={all} disabled={disabled} ref={node => {
      if (node) node.indeterminate = !all && !!selection.selected.size;
    }} onChange={() => selection.onChange(new Set(all ? [] : results.map(entry => entry.id)))} />
    全选{filtered ? '匹配项' : '项目'}（{results.length}）
  </label>;

  function identity(entry: ProjectEntry) {
    return <ProjectIdentity entry={entry} disabled={disabled || !!entry.disabled} nameClass={nameClass}
      selecting={!!selection} selected={selection?.selected.has(entry.id)} />;
  }
  function controls(entry: ProjectEntry) {
    return !selection && <ProjectActions entry={entry} disabled={disabled || !!entry.disabled} />;
  }
  function sorter(field: SortField) {
    return {
      key: field, sorter: !disabled,
      sortOrder: sort === field ? (ascending ? 'ascend' as const : 'descend' as const) : null,
    };
  }
  function filterColumn(field: Filter) {
    if (!filters || disabled) return {};
    return {
      filters: filters[field].options.map(value => ({ text: value, value })),
      filteredValue: criteria[field] || null,
      filterIcon: <><MixerHorizontalIcon aria-hidden /><span className="sr-only">{filters[field].label}</span></>,
    };
  }

  const columns: TableProps<ProjectEntry>['columns'] = [
    { title: selectAll || '项目名称', ...(!selection ? sorter('name') : { key: 'name' }), render: (_, entry) => <>
      {identity(entry)}
      {compact && <div className="yp-inline-date">更新于 <ProjectDate value={entry.updatedAt} created={entry.createdAt} /></div>}
      {narrow && <div className="yp-inline-stage">
        <ProjectStage entry={entry} />
        {entry.type && <span>{entry.type} · {entry.versions} 版</span>}
      </div>}
    </> },
    { title: '类型', key: 'type', width: compact ? 86 : '12%', hidden: !filters || narrow, ...filterColumn('type'), render: (_, entry) => entry.type },
    { title: stageLabel, key: 'stage', width: compact ? 105 : '16%', hidden: narrow, ...filterColumn('stage'),
      render: (_, entry) => <ProjectStage entry={entry} /> },
    { title: progressLabel, key: 'progress', width: compact ? 92 : '15%', hidden: !progressLabel,
      render: (_, entry) => <ProjectProgress entry={entry} label={progressLabel!} /> },
    { title: '版本', ...sorter('versions'), width: compact ? 72 : '10%', hidden: !filters || narrow,
      render: (_, entry) => <ProjectProgress entry={entry} label="版本" /> },
    { title: '创建时间', ...sorter('createdAt'), width: '19%', hidden: !showCreated || compact,
      render: (_, entry) => <ProjectDate value={entry.createdAt} /> },
    { title: '最近更新', ...sorter('updatedAt'), width: '19%', hidden: compact,
      render: (_, entry) => <ProjectDate value={entry.updatedAt} created={entry.createdAt} /> },
    { title: '操作', key: 'actions', width: isHistory ? 119 : 154, align: 'right', hidden: !!selection, render: (_, entry) => controls(entry) },
  ];

  const empty = <EmptyState className="yb-project-list-empty"
    title={<><ProjectFolder />{filtered ? '没有匹配的项目' : archive && entries.length ? '项目已归档' : emptyTitle || '还没有项目'}</>}
    hint={filtered ? '调整关键词或清除筛选，查看其他项目。'
      : archive && entries.length ? '显示已归档项目后，可在更多操作中恢复项目。'
      : onCreate ? '建档后可以直接开始工作，也可以选「仅创建」继续登记项目。' : '在「项目管理」中创建项目后，可在这里查找阶段成果。'}>
    {filtered ? <button type="button" className="secondary-action" disabled={disabled} onClick={() => { clearFilters(); search.current?.focus(); }}>{keyword ? '清空搜索' : '查看全部项目'}</button>
      : archive && entries.length ? <button type="button" className="secondary-action" disabled={disabled} onClick={() => setArchived(true)}>显示已归档</button>
      : onCreate && <ProjectCreateButton disabled={disabled || createDisabled} onClick={onCreate} />}
  </EmptyState>;

  return <EnterpriseUiProvider><div className="yb-project-directory">
    <div className="yp-layout" data-space={moduleId} aria-busy={busy || loading}>
      <header className={`yb-project-list-header ${headerClass || ''}`}>
        <WorkspaceArtwork moduleId={moduleId} />
        <div className="yp-heading"><h1>{title}</h1><p>{description}</p></div>
        {active && !selection && !isHistory && !filtered && <button className="yp-resume" type="button" disabled={disabled || active.disabled}
          onClick={active.open} title={`继续工作 · ${active.name}`}>
          <span><CounterClockwiseClockIcon aria-hidden />继续工作</span><strong>{active.name}</strong><ArrowRightIcon aria-hidden />
        </button>}
        <div className="yb-project-list-header-actions">
          {actions}
          {!selection && onCreate && <ProjectCreateButton onClick={onCreate} disabled={disabled || createDisabled} />}
        </div>
      </header>
      {notice}
      <div className="yb-project-list-toolbar">
        <div className="yp-tabs" role="group" aria-label="更新时间范围">
          <button type="button" disabled={disabled} aria-pressed={!recent} onClick={() => switchRange(false)}>
            全部项目<span>{available.length}</span>
          </button>
          <button type="button" disabled={disabled} aria-pressed={recent} onClick={() => switchRange(true)}>
            近 7 天<span>{lastWeek.length}</span>
          </button>
        </div>
        {archive && <label className="yp-archive"><input type="checkbox" checked={archived} disabled={disabled}
          onChange={event => { setArchived(event.target.checked); resetPage(); }} />显示已归档</label>}
        <EnterpriseSearchInput ref={search} aria-label={`搜索${title}`} placeholder={placeholder} value={query}
          disabled={disabled} allowClear onChange={event => { setQuery(event.target.value); resetPage(); }} />
        <Dropdown trigger={['click']} disabled={disabled} menu={{
          selectable: true,
          selectedKeys: [sort, ascending ? 'asc' : 'desc'],
          items: [
            ...(Object.keys(sortLabels) as SortField[])
              .filter(field => field !== 'versions' || filters)
              .map(field => ({ key: field, label: sortLabels[field], icon: field === sort ? <CheckIcon /> : undefined })),
            { type: 'divider' },
            { key: 'asc', label: '升序', icon: <ArrowUpIcon /> },
            { key: 'desc', label: '降序', icon: <ArrowDownIcon /> },
          ],
          onClick: ({ key }) => {
            if (key === 'asc' || key === 'desc') switchSort(sort, key === 'asc');
            else if (key !== sort) switchSort(key as SortField);
          },
        }}>
          <button type="button" className="yp-sort" title={sortDescription} aria-label={sortDescription} disabled={disabled}>
            {ascending ? <ArrowUpIcon /> : <ArrowDownIcon />}<span>{sortLabels[sort]}</span><ChevronDownIcon />
          </button>
        </Dropdown>
        <div className="yp-layout-switch" role="group" aria-label="项目视图">
          {(['list', 'cards'] as const).map(id => {
            const label = id === 'list' ? '列表视图' : '卡片视图';
            return <button type="button" key={id} title={label} aria-label={label} aria-pressed={layout === id} disabled={disabled}
              onClick={() => { setLayout(id); localStorage.setItem(layoutPreference, id); }}>
              {id === 'list' ? <ListBulletIcon /> : <DashboardIcon />}
            </button>;
          })}
        </div>
      </div>
      {(filtered || (inCards && selection) || (filters && (inCards || narrow))) && <div className="yp-criteria">
        {inCards && selectAll}
        {filters && (inCards || narrow) && (['type', 'stage'] as const).map(field => <Dropdown key={field} disabled={disabled}
          trigger={['click']} menu={{ multiple: true, selectable: true, selectedKeys: criteria[field] || [],
            items: filters[field].options.map(key => ({ key, label: key })),
            onClick: ({ key }) => {
              const list = criteria[field] || [];
              setCriteria({ ...criteria, [field]: list.includes(key) ? list.filter(v => v !== key) : [...list, key] });
              resetPage();
            },
          }}>
          <button type="button">{criteria[field]?.join('、') || filters[field].label}<ChevronDownIcon /></button>
        </Dropdown>)}
        {filtered && <><span role="status">找到 {results.length} 个项目</span>
          <button type="button" disabled={disabled} onClick={clearFilters}>清除筛选</button></>}
      </div>}
      <div className={`yp-results ${bodyClass || ''}`} ref={body} tabIndex={-1} role="region" aria-label={`${title}列表`}
        onScroll={event => { if (visible && scrollPosition) scrollPosition.current = event.currentTarget.scrollTop; }}>
        {loading && !entries.length ? <p className="yp-loading" role="status">正在读取项目…</p>
          : inCards ? rows.length ? <div className="yp-grid" data-history={isHistory || undefined}>
            {rows.map(entry => <section key={entry.id} className="yp-card" data-active={entry.active || undefined}
              data-selected={selection?.selected.has(entry.id) || undefined}>
              {identity(entry)}
              <div className="yp-card-main">
                <ProjectStage entry={entry} />
                {(progressLabel || filters) && <ProjectProgress entry={entry} label={progressLabel || '版本'} showLabel />}
                {entry.type && <span>{entry.type}</span>}
                {showCreated && <span>创建于 <ProjectDate value={entry.createdAt} /></span>}
              </div>
              <div className="yp-card-footer">
                <span>更新于 <ProjectDate value={entry.updatedAt} created={entry.createdAt} /></span>
                {controls(entry)}
              </div>
              {entry.details}
            </section>)}
          </div> : empty
          : <Table<ProjectEntry> rowKey="id" size="middle" className="yb-project-list-table" columns={columns} showHeader={entries.length > 0}
            tableLayout="fixed" dataSource={rows} pagination={false}
            sortDirections={['ascend', 'descend', 'ascend']}
            rowClassName={entry => [entry.active && 'yp-active', selection?.selected.has(entry.id) && 'yp-selected'].filter(Boolean).join(' ')}
            expandable={isHistory ? { expandedRowRender: entry => entry.details, showExpandColumn: false,
              expandedRowKeys: rows.filter(entry => entry.expanded).map(entry => entry.id) } : undefined}
            onChange={(_, values, sorter, extra) => {
              if (extra.action === 'sort' && !Array.isArray(sorter)) switchSort(sorter.columnKey as SortField, sorter.order === 'ascend');
              if (extra.action === 'filter') {
                setCriteria({ type: values.type?.map(String), stage: values.stage?.map(String) });
                resetPage();
              }
            }}
            locale={{ emptyText: empty }} />}
      </div>
      <CollectionPagination page={current} total={results.length} pageSize={pageSize} onChange={setPage} disabled={disabled} />
    </div>
  </div></EnterpriseUiProvider>;
}

export default ProjectList;
