import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { factoryDisplayName } from './factoryDisplayName';
import { useDeferredValue, useMemo, useState } from 'react';
import { ArrowRightIcon, BackpackIcon, CheckCircledIcon, ChevronRightIcon, CodeIcon, FileTextIcon, InfoCircledIcon, MagnifyingGlassIcon, ReloadIcon } from '@radix-ui/react-icons';
import type { FactoryArchivedBatch, FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryArchivedBatchFiles from './FactoryArchivedBatchFiles';
import FactoryFormalDocuments from './FactoryFormalDocuments';
import type { SectionId } from '../../shared/types/navigation';
import { ConversationRows, FactoryConversationDeliveryDialog } from './FactoryConversationDelivery';
import useFactoryOverview from './useFactoryOverview';
import { time } from './FactoryRequirementList';
import { deliveryLabels as labels, deliveryLabel, deliveryNeedsAction, matchesTaskSearch, taskState } from './factoryTaskState';
import './factoryDelivery.css';
import './factoryArchive.css';

type Source = 'flow' | 'stage' | 'conversation';
type OpenArtifact = (id: string, documentId: string) => void;
const archivePlaceholders: Record<Source, string> = {
  flow: '搜索任务、文档或仓库', stage: '搜索任务、文档或模块', conversation: '搜索对话名称',
};
const category = (item: FactoryRequirementSummary) => item.repository?.category || 'local';

function ArchivedBatches({ id, batches }: { id: string; batches: FactoryArchivedBatch[] }) {
  const page = useCollectionPage(batches, { label: '开发批次', pageSize: 6, compact: true, scrollListIntoView: true });
  return <div className="factory-archive-batches">
    <div>
      {page.items.map(batch => {
        const title = batch.modules.join('、') || '已确认开发批次';
        return <DeferredDetails key={batch.id} className="factory-archive-batch" summary={<>
          <ChevronRightIcon aria-hidden="true" />
          <strong title={title}>{title}</strong>
          {(batch.automatic || batch.confirmedAt) && <span>
            {batch.automatic && <small><CheckCircledIcon aria-hidden="true" />自动核验通过</small>}
            {batch.confirmedAt && <time dateTime={batch.confirmedAt}>{new Date(batch.confirmedAt).toLocaleDateString('zh-CN')}</time>}
          </span>}
        </>}>
          <FactoryArchivedBatchFiles id={id} batchId={batch.id} title={title} />
        </DeferredDetails>;
      })}
    </div>
    {page.pagination}
  </div>;
}

function ArchivedStages({ item, onOpenArtifact, first }: { item: FactoryRequirementSummary; onOpenArtifact: OpenArtifact; first: boolean }) {
  const batches = item.confirmedBatches || [];
  const automatic = batches.filter(batch => batch.automatic).length;
  const artifacts = item.confirmedArtifacts || [];
  const stages = new Map<string, { name: string; documents: typeof artifacts }>();
  for (const artifact of artifacts) {
    const key = artifact.nodeId || (artifact.stage === '开发实现' ? 'implement' : artifact.stage);
    const stage = stages.get(key) || { name: artifact.stage, documents: [] };
    stage.documents.push(artifact);
    stages.set(key, stage);
  }
  if (batches.length && !stages.has('implement')) stages.set('implement', { name: '开发实现', documents: [] });

  return <DeferredDetails className="factory-archive-stage" initiallyOpen={first} summary={<>
    <ChevronRightIcon aria-hidden="true" />
    <span className="factory-archive-name"><strong title={item.title}>{item.title}</strong><small>{factoryDisplayName(item.workflowName)}</small></span>
    <span className="factory-archive-totals">
      {artifacts.length > 0 && <span><b className="yb-figure" data-tone="accent">{artifacts.length}</b>份文档</span>}
      {batches.length > 0 && <span><b className="yb-figure">{batches.length}</b>批开发</span>}
      {automatic > 0 && <span><b className="yb-figure" data-tone="success">{automatic}</b>批自动核验</span>}
    </span>
  </>}>
    {[...stages].map(([key, stage]) => {
      const hasBatches = key === 'implement' && batches.length > 0;
      return <section key={key} className="factory-archive-phase">
        <h4>{hasBatches ? <CodeIcon aria-hidden="true" /> : <FileTextIcon aria-hidden="true" />}{stage.name}</h4>
        {stage.documents.length > 0 && <ul className="factory-archive-file-list">
          {stage.documents.map(artifact => <li key={artifact.id}><button type="button" onClick={() => onOpenArtifact(item.id, artifact.id)}>
            <span>{artifact.path}</span><small>查看文档</small><ArrowRightIcon aria-hidden="true" />
          </button></li>)}
        </ul>}
        {hasBatches && <ArchivedBatches id={item.id} batches={batches} />}
      </section>;
    })}
  </DeferredDetails>;
}

function DeliveryRow({ item, onOpen, onRefresh, refreshing }: {
  item: FactoryRequirementSummary;
  onOpen: (id: string) => void;
  onRefresh: (id: string) => void;
  refreshing?: string;
}) {
  const repo = item.repository;
  const status = category(item);
  const warning = deliveryNeedsAction(repo);
  return <article className="factory-archive-card">
    <div className="factory-delivery-main">
      <div className="factory-delivery-info">
        <h2 title={item.title}>{item.title}</h2>
        <span className="factory-req-status yb-indicator" data-tone={warning ? 'warning' : status === 'merged' ? 'success' : 'neutral'}>
          {repo ? deliveryLabel(repo) : labels.local}{status === 'open' && repo?.draft ? ' · 草稿' : ''}
        </span>
        <small>{factoryDisplayName(item.workflowName)} · <time dateTime={item.updatedAt}>{time(item.updatedAt)}</time></small>
      </div>
      <div className="factory-delivery-actions">
        <FactoryFormalDocuments id={item.id} title={item.title} />
        <button className="factory-req-quiet" onClick={() => onOpen(item.id)}>查看交付<ArrowRightIcon /></button>
      </div>
    </div>
    {(repo?.remote || repo?.localCommittedAt || repo?.pushedAt || repo?.pullRequestUrl) && <div className="factory-archive-repo">
      <DeferredDetails summary={<><ChevronRightIcon />{repo.branch || '仓库详情'}{repo.commit && ' · ' + repo.commit.slice(0, 12)}</>}>
        <dl>
          <div><dt>目标仓库</dt><dd>{repo.remote || '本地 Git'}</dd></div>
          {repo.branch && <div><dt>交付分支</dt><dd>{repo.branch}</dd></div>}
          {repo.commit && <div><dt>提交</dt><dd>{repo.commit}</dd></div>}
        </dl>
      </DeferredDetails>
      {repo.checkedAt && <small>上次查询 {time(repo.checkedAt)}</small>}
      {repo.pullRequestUrl && <a href={repo.pullRequestUrl} target="_blank" rel="noreferrer">查看 PR/MR</a>}
      {repo.pushedAt && <button className="factory-req-quiet" disabled={Boolean(refreshing)} onClick={() => onRefresh(item.id)}>
        <ReloadIcon className={refreshing === item.id ? 'factory-loading-spin' : undefined} />{refreshing === item.id ? '查询中…' : '查询远程'}
      </button>}
    </div>}
    {repo?.error && <p className="factory-error">{repo.error}</p>}
    {repo?.branchExists === false && <p>上次查询时远程分支不存在，请结合 PR/MR 状态核对。</p>}
  </article>;
}

function ReviewRow({ item, onOpen }: { item: FactoryRequirementSummary; onOpen: (id: string) => void }) {
  const { stage } = taskState(item);
  return <button className="factory-requirement-row factory-awaiting-review" onClick={() => onOpen(item.id)}>
    <span><strong title={item.title}>{item.title}</strong><small>{factoryDisplayName(item.workflowName)}{item.parentRequirementId && ' · 子流程'}</small></span>
    <span className="yb-indicator" data-tone="warning" title={stage}>{stage || '待复核'}</span>
    <time dateTime={item.updatedAt}>{time(item.updatedAt)}</time>
    <span>查看复核 <ArrowRightIcon aria-hidden="true" /></span>
  </button>;
}

export default function FactoryDeliveryArchive({ view, items, stageItems, onOpen, onOpenArtifact, onReload, onNavigate, search, setSearch }: {
  view: 'archive' | 'review';
  items: FactoryRequirementSummary[];
  stageItems: FactoryRequirementSummary[];
  onOpen: (id: string) => void;
  onOpenArtifact: OpenArtifact;
  onReload: () => Promise<void>;
  onNavigate: (section: SectionId) => void;
  search: string;
  setSearch: (next: string) => void;
}) {
  const archive = view === 'archive';
  const [selected, setSelected] = useState<string>();
  const [choice, setChoice] = useState<Source>();
  const [filter, setFilter] = useState('all');
  const [chatFilter, setChatFilter] = useState('all');
  const [refreshing, setRefreshing] = useState<string>();
  const { deliveries, error } = useFactoryOverview(false, Boolean(selected));
  const query = useDeferredValue(search.trim().toLocaleLowerCase());
  const { showToast } = useToast();
  const { flows, stages } = useMemo(() => {
    if (!query) return { flows: items, stages: stageItems };
    const matchesTask = (item: FactoryRequirementSummary) =>
      matchesTaskSearch(item, query) || [item.repository?.remote, item.repository?.branch]
        .join(' ').toLocaleLowerCase().includes(query);
    const matchesDoc = (artifact: NonNullable<FactoryRequirementSummary['confirmedArtifacts']>[number]) =>
      [artifact.stage, artifact.path].join(' ').toLocaleLowerCase().includes(query);
    const matchesBatch = (batch: FactoryArchivedBatch) => batch.modules.some(module => module.toLocaleLowerCase().includes(query));
    const flows = items.filter(item => matchesTask(item) || item.confirmedArtifacts?.some(matchesDoc) || item.confirmedBatches?.some(matchesBatch));
    // 仅命中文档或批次时直接展示匹配项，避免查到的模块仍藏在后续页。
    const stages = stageItems.flatMap(item => {
      if (matchesTask(item)) return [item];
      const confirmedArtifacts = item.confirmedArtifacts?.filter(matchesDoc);
      const confirmedBatches = item.confirmedBatches?.filter(matchesBatch);
      return confirmedArtifacts?.length || confirmedBatches?.length ? [{ ...item, confirmedArtifacts, confirmedBatches }] : [];
    });
    return { flows, stages };
  }, [items, stageItems, query]);
  const chats = useMemo(() => deliveries.filter(item =>
    (archive || item.status === 'waiting' || item.status === 'changed') &&
    (!query || item.title.toLocaleLowerCase().includes(query))
  ), [archive, deliveries, query]);
  const source = choice || (flows.length ? 'flow' : stages.length ? 'stage' : chats.length ? 'conversation' : 'flow');
  const visibleFlows = filter === 'all' ? flows : flows.filter(item => category(item) === filter);
  const visibleChats = chatFilter === 'all' ? chats : chats.filter(item => (chatFilter === 'accepted') === (item.acceptedCount > 0));
  const flowsPage = useCollectionPage(visibleFlows, { label: archive ? '流程交付' : '流程复核', pageSize: 8, resetKey: JSON.stringify([query, filter]) });
  const stagesPage = useCollectionPage(stages, { label: '阶段成果', pageSize: 6, resetKey: query, scrollListIntoView: true });
  const chatsPage = useCollectionPage(visibleChats, { label: '对话成果', pageSize: 8, resetKey: JSON.stringify([query, chatFilter]) });
  const groups: { key: Source; label: string; count: number }[] = [
    { key: 'flow', label: archive ? '流程交付' : '流程复核', count: flows.length },
    { key: 'stage', label: '阶段成果', count: stages.length },
    { key: 'conversation', label: archive ? '对话产出' : '对话复核', count: chats.length },
  ];
  const empty = source === 'stage' ? !stages.length : source === 'flow' ? !visibleFlows.length : !visibleChats.length;
  const filtered = Boolean(query || (source === 'flow' && filter !== 'all') || (source === 'conversation' && chatFilter !== 'all'));
  async function refresh(id?: string) {
    setRefreshing(id || 'list');
    try {
      if (id) await window.yibiao!.factory.repositoryRefresh({ id });
    } catch (error) { showToast(String(error), 'error'); }
    finally {
      try { await onReload(); } catch (error) { showToast(String(error), 'error'); }
      setRefreshing(undefined);
    }
  }
  return <div className="factory-delivery-archive" data-archive={archive || undefined}>
    <div className="factory-delivery-toolbar">
      <nav aria-label={archive ? '档案分类' : '复核分类'}>
        {groups.map(({ key, label, count }) => (archive || key !== 'stage') && <button key={key}
          aria-pressed={source === key} onClick={() => setChoice(key)}>
          {label}<span className="yb-figure">{count}</span>
        </button>)}
      </nav>
      <div className="factory-delivery-filters">
        <label className="factory-req-search">
          <MagnifyingGlassIcon />
          <input type="search" aria-label={archive ? '查找交付' : '搜索需求'} placeholder={archive ? archivePlaceholders[source] : '搜索任务、节点或对话'}
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {archive && source === 'flow' && items.length > 0 && <select aria-label="交付状态" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">全部状态</option>
          {Object.entries(labels).map(([key, label]) => {
            const count = flows.filter(item => category(item) === key).length;
            return <option key={key} value={key}>{label} · {count}</option>;
          })}
        </select>}
        {archive && source === 'conversation' && <select aria-label="对话产出状态" value={chatFilter} onChange={event => setChatFilter(event.target.value)}>
          <option value="all">全部产出</option><option value="pending">尚未验收</option><option value="accepted">已有验收版本</option>
        </select>}
        {source !== 'conversation' && <button aria-label="刷新需求" title="刷新需求" disabled={Boolean(refreshing)} onClick={() => void refresh()}>
          <ReloadIcon className={refreshing === 'list' ? 'factory-loading-spin' : undefined} />
        </button>}
      </div>
    </div>
    {error && <p role="alert" className="factory-error">{error}</p>}
    {empty ? <div className="factory-req-empty">
      <span className="factory-req-empty-mark">{archive ? <BackpackIcon /> : <CheckCircledIcon />}</span>
      <h2>{filtered ? archive ? '没有匹配的交付' : '没有匹配的复核记录' : source === 'stage' ? '暂无阶段成果' :
        source === 'conversation' ? archive ? '暂无对话产出' : '暂无待复核的对话成果' :
        archive ? '暂无流程交付' : '暂无待复核的流程'}</h2>
      {filtered ? <button onClick={() => { setSearch(''); setFilter('all'); setChatFilter('all'); }}>清除筛选</button> :
        <p>{archive ? source === 'stage' ? '复核通过后，可在这里查看阶段文档和开发批次。' :
          source === 'conversation' ? '开发对话中保存的成果会显示在这里。' : '整个流程通过交付验收后，可在这里查看交付并生成正式文档。' :
          '有新提交时，可在这里查看成果并决定通过或退回。'}</p>}
    </div> : source === 'stage' ? <>
      {!items.length && <p className="factory-archive-empty"><InfoCircledIcon aria-hidden="true" />整个流程通过验收后，可在「流程交付」生成正式文档。</p>}
      <div className="factory-archive-stages" key={query}>
        {stagesPage.items.map((item, index) => <ArchivedStages key={item.id} item={item} first={!index} onOpenArtifact={onOpenArtifact} />)}
      </div>
      {stagesPage.pagination}
    </> : source === 'conversation' ? <>
      <ConversationRows items={chatsPage.items} view={view} onSelect={setSelected} />
      {chatsPage.pagination}
    </> : <>
      <div className="factory-archive-cards">{flowsPage.items.map(item => archive
        ? <DeliveryRow key={item.id} item={item} onOpen={onOpen} onRefresh={refresh} refreshing={refreshing} />
        : <ReviewRow key={item.id} item={item} onOpen={onOpen} />)}</div>
      {flowsPage.pagination}
    </>}
    {selected && <FactoryConversationDeliveryDialog key={selected} id={selected} archive={archive && Boolean(deliveries.find(item=>item.id===selected)?.acceptedCount)} onClose={() => setSelected(undefined)} onNavigate={onNavigate} />}
  </div>;
}
