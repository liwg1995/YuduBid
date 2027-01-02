import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useEffect, useState } from 'react';
import { CheckCircledIcon, ExclamationTriangleIcon, ReloadIcon } from '@radix-ui/react-icons';
import FactoryResourceSurface from './FactoryResourceSurface';
import { useToast } from '../../shared/ui/ToastProvider';

type Item = Awaited<ReturnType<NonNullable<Window['yibiao']>['factory']['mcpReviews']>>[number];
const labels: Record<string, string> = {
  pending: '待你复核', approved: '已允许', executing: '执行中', completed: '已完成', failed: '执行失败',
  unknown: '结果不明，请到外部服务核对', denied: '已拒绝', cancelled: '已取消', expired: '已超时，未执行', interrupted: '重启后已失效，不会重放',
};
const abnormal = ['unknown', 'failed', 'expired', 'interrupted'];

function ToolRecord({ item, busy, decide }: {
  item: Item;
  busy: boolean;
  decide: (id: string, decision: 'approve' | 'deny') => void;
}) {
  const pending = item.status === 'pending';
  const tone = pending ? 'warning' : abnormal.includes(item.status) ? 'danger' : item.status === 'completed' ? 'success' : 'neutral';
  const [expanded, setExpanded] = useState(false);
  return <article data-pending={pending}>
    <header>
      <strong>{item.serverName} · {item.tool}</strong>
      <span className="yb-indicator" data-tone={tone}>{labels[item.status] || item.status}</span>
    </header>
    <div className="factory-tool-source">
      <span>{item.requestLabel || item.projectName || '当前工具任务'}</span>
      <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })}</time>
    </div>
    {item.error && <p role="alert">{item.error}</p>}
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{pending ? '来源任务与运行编号' : '查看参数和来源'}</summary>
      {expanded && <>
        <p>项目 {item.projectName || item.projectId || '未指定'} · 服务版本 v{item.serverRevision}</p>
        {item.runId && <p>运行编号 {item.runId}</p>}
        {!pending && <pre>{item.argumentsText}</pre>}
      </>}
    </details>
    {pending && <>
      <strong>本次请求参数</strong>
      <pre>{item.argumentsText}</pre>
      <div className="factory-actions">
        <button disabled={busy} onClick={() => decide(item.id, 'deny')}>拒绝本次调用</button>
        <button className="factory-primary" disabled={busy} onClick={() => decide(item.id, 'approve')}>允许本次调用</button>
      </div>
    </>}
  </article>;
}

export default function FactoryMcpReviews({ pendingOnly = true, inline = false }: { pendingOnly?: boolean; inline?: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const { showToast } = useToast();
  const api = window.yibiao!.factory;
  const hidden = pendingOnly && !inline && !open;

  useEffect(() => {
    let disposed = false;
    let loading = false;
    let queued = false;
    async function refresh() {
      if (loading) { queued = true; return; }
      loading = true;
      do {
        queued = false;
        try {
          const records = await api.mcpReviews(hidden);
          if (!disposed) { setItems(records); setError(''); }
        } catch (cause) {
          if (!disposed) setError(cause instanceof Error ? cause.message : String(cause));
        }
        if (!disposed) setLoaded(true);
      } while (queued && !disposed);
      loading = false;
    }
    const unsubscribe = api.onMcpReviewsChanged(refresh);
    void refresh();
    return () => { disposed = true; unsubscribe(); };
  }, [api, hidden, revision]);

  async function decide(id: string, decision: 'approve' | 'deny') {
    setBusy(true);
    try {
      await api.mcpReviewDecide({ id, decision });
      showToast(decision === 'approve' ? '已允许本次调用，正在继续。' : '已拒绝本次调用。', 'success');
    } catch (cause) {
      showToast(String(cause), 'error');
      setRevision(value => value + 1);
    } finally { setBusy(false); }
  }

  const pending = items.filter(item => item.status === 'pending');
  const history = items.filter(item => item.status !== 'pending');
  const term = query.trim().toLocaleLowerCase();
  const matches = history.filter(item => (!issuesOnly || abnormal.includes(item.status)) &&
    (!term || [item.tool, item.serverName, item.requestLabel, item.projectName, item.runId, labels[item.status]].join(' ').toLocaleLowerCase().includes(term)));
  const historyPage = useCollectionPage(matches, { label: '工具调用历史', pageSize: 10, resetKey: JSON.stringify([term, issuesOnly]), compact: true });
  const waitingPage = useCollectionPage(pending, { label: '待确认工具调用', compact: true, disabled: busy });
  const record = (item: Item) => <ToolRecord key={item.id} item={item} busy={busy || Boolean(error)} decide={decide}/>;
  return <>
    {!inline && (!pendingOnly || pending.length > 0 || error) && <div className="factory-mcp-review-entry">
      <button onClick={() => setOpen(true)}>{pending.length ? <><ExclamationTriangleIcon/>待确认工具 · {pending.length} 项待处理</> : error ? '复核记录读取失败' : '工具调用记录'}</button>
    </div>}
    {(inline || open) && <FactoryResourceSurface inline={inline} open title={!inline && pending.length ? '确认工具调用' : '工具调用记录'}
      description={pending.length ? '以下操作会写入外部服务。请核对任务和参数，每次授权仅对本次调用有效。' : '查看最近 100 条写入记录，只读操作无需复核。'}
      cardClassName="factory-page factory-req-dialog factory-mcp-review-dialog" onOpenChange={setOpen} preventClose={busy}
      actions={inline ? undefined : <button disabled={busy} onClick={() => setOpen(false)}>关闭</button>}>
      <div className="factory-mcp-review-body">
        {error && <div role="alert" className="factory-error">{error}<button onClick={() => setRevision(value => value + 1)}><ReloadIcon/>重新加载</button></div>}
        {!loaded && <p role="status">正在读取工具调用…</p>}
        {inline && pending.length>0 && <h3>待确认 <span className="yb-indicator" data-tone="warning">{pending.length}</span></h3>}
        {waitingPage.items.map(record)}
        {waitingPage.pagination}
        {history.length > 0 && <>
          <div className="factory-tool-search">
            <h3>调用历史 <span className="yb-figure">{matches.length}</span></h3>
            <input type="search" placeholder="搜索工具、服务或任务" aria-label="搜索工具调用" value={query} onChange={event => { setQuery(event.target.value); }}/>
            <button aria-pressed={issuesOnly} onClick={() => { setIssuesOnly(!issuesOnly); }}>仅看异常</button>
          </div>
          {historyPage.items.map(record)}
          {historyPage.pagination}
          {!matches.length && <p role="status">没有符合条件的记录。</p>}
        </>}
        {loaded && !items.length && !error && <div className="factory-tool-empty"><CheckCircledIcon/><h3>暂无写入请求</h3><p>工具请求写入时，你可以在这里查看参数并决定是否允许。</p></div>}
      </div>
    </FactoryResourceSurface>}
  </>;
}
