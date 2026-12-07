import { factoryDisplayName } from './factoryDisplayName';
import { useState } from 'react';
import { ArrowRightIcon, ChevronRightIcon, FileTextIcon, ReloadIcon } from '@radix-ui/react-icons';
import type { FactoryRequirementSummary, FactoryRepositorySummary } from '../../shared/types/factoryRequirements';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryArchivedBatchFiles from './FactoryArchivedBatchFiles';
const labels: Record<FactoryRepositorySummary['category'], string> = { local: '本地交付', prepared: '待推送', pushed: '分支已推送', linked: 'PR/MR待查询', open: 'PR/MR已打开', merged: '已合并', closed: '已关闭', changed: '远程提交变化', attention: '需要处理' };

function ArchivedStages({ item, onOpenArtifact }: { item: FactoryRequirementSummary; onOpenArtifact: (id: string, documentId: string) => void }) {
  const batches = item.confirmedBatches || [];
  const automatic = batches.filter(batch=>batch.automatic).length;
  const artifacts = item.confirmedArtifacts || [];
  const stages = new Map<string, { name: string; documents: typeof artifacts }>();
  for (const artifact of artifacts) {
    const key = artifact.nodeId || (artifact.stage === '开发实现' ? 'implement' : artifact.stage);
    const stage = stages.get(key) || { name: artifact.stage, documents: [] };
    stage.documents.push(artifact);
    stages.set(key, stage);
  }
  if (batches.length && !stages.has('implement')) stages.set('implement', { name: '开发实现', documents: [] });

  return <section className="factory-archive-stage">
    <header><div><h3>{item.title}</h3><p>{factoryDisplayName(item.workflowName)}</p></div>
      <small>{artifacts.length ? `${artifacts.length} 份文档` : ''}{artifacts.length && batches.length ? ' · ' : ''}{automatic ? `${batches.length} 批开发成果 · ${automatic} 批自动核验` : batches.length ? `${batches.length} 批已确认开发` : ''}</small>
    </header>
    {[...stages].map(([key, stage]) => <section key={key} className="factory-archive-phase">
      <h4>{stage.name}</h4>
      <div className="factory-archive-phase-contents">
        {stage.documents.length > 0 && <ul className="factory-archive-file-list">
          {stage.documents.map(artifact => <li key={artifact.id}><button type="button" onClick={() => onOpenArtifact(item.id, artifact.id)}>
            <FileTextIcon aria-hidden="true" /><span>{artifact.path}</span><small>阶段文档</small><ArrowRightIcon aria-hidden="true" />
          </button></li>)}
        </ul>}
        {key === 'implement' && batches.map(batch => <DeferredDetails key={batch.id} className="factory-archive-batch" summary={<>
          <ChevronRightIcon aria-hidden="true" /><strong>{batch.modules.join('、') || '已确认开发批次'}</strong>
          {batch.automatic&&<small>自动核验通过</small>}
          {batch.confirmedAt && <time dateTime={batch.confirmedAt}>{new Date(batch.confirmedAt).toLocaleDateString('zh-CN')}</time>}
        </>}><FactoryArchivedBatchFiles id={item.id} batchId={batch.id} /></DeferredDetails>)}
      </div>
    </section>)}
  </section>;
}
export default function FactoryDeliveryArchive({ items, stageItems, onOpen, onOpenArtifact, onReload }: {
  items: FactoryRequirementSummary[];
  stageItems: FactoryRequirementSummary[];
  onOpen: (id: string) => void;
  onOpenArtifact: (id: string, documentId: string) => void;
  onReload: () => Promise<void>;
}) {
  const [filter, setFilter] = useState('all'); const [search, setSearch] = useState(''); const [refreshing, setRefreshing] = useState<string>();
  const { showToast } = useToast();
  const category = (item: FactoryRequirementSummary) => item.repository?.category || 'local';
  const visible = items.filter(item => (filter === 'all' || category(item) === filter) && `${item.title} ${factoryDisplayName(item.workflowName)} ${item.repository?.remote || ''} ${item.repository?.branch || ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  async function refresh(id: string) {
    setRefreshing(id);
    try { await window.yibiao!.factory.repositoryRefresh({ id }); }
    catch (error) { showToast(String(error), 'error'); }
    finally { try { await onReload(); } catch (error) { showToast(String(error), 'error'); } setRefreshing(undefined); }
  }
  return <>
    <h2 className="factory-standard-flow-heading">已确认阶段成果</h2>
    {stageItems.length ? <div className="factory-archive-stages">
      {stageItems.map(item => <ArchivedStages key={item.id} item={item} onOpenArtifact={onOpenArtifact} />)}
    </div> : <p className="factory-archive-empty">阶段复核或开发批次确认后，可在这里查看文档和代码成果。</p>}
    <h2 className="factory-standard-flow-heading">标准流程交付</h2>
    {!items.length ? <p className="factory-archive-empty">整个流程通过交付验收后，最终交付会显示在这里。</p> : <div className="factory-delivery-archive">
    <div className="factory-archive-overview"><strong>{items.length} 次交付</strong><span>{items.filter(item => category(item) === 'merged').length} 已合并</span><span>{items.filter(item => ['attention', 'changed'].includes(category(item))).length} 需要关注</span><small>远程状态为上次主动查询结果</small></div>
    <div className="factory-archive-filters"><label>交付状态<select aria-label="交付状态" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部交付</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label} · {items.filter(item => category(item) === key).length}</option>)}</select></label><label>查找交付<input aria-label="查找交付" placeholder="需求、仓库或分支" value={search} onChange={event => setSearch(event.target.value)} /></label></div>
    {visible.length ? <div className="factory-archive-cards">{visible.map(item => { const repo = item.repository; return <article key={item.id} className="factory-archive-card"><header><div><h2>{item.title}</h2><p>{factoryDisplayName(item.workflowName)}</p></div><span className="factory-req-status">{labels[category(item)]}{repo?.category === 'open' && repo.draft ? ' · 草稿' : ''}</span></header>{repo?.remote || repo?.localCommittedAt ? <dl><div><dt>目标仓库</dt><dd>{repo.remote || '仅本地Git · 交付分支已保存'}</dd></div><div><dt>交付分支</dt><dd>{repo.branch} · {repo.commit?.slice(0, 12)}</dd></div></dl> : <p>源码与阶段产物已保存在本地，尚未绑定远程仓库。</p>}{repo?.error && <p className="factory-error">{repo.error}</p>}{repo?.branchExists === false && <p>上次查询时远程分支不存在，请结合PR/MR状态核对。</p>}<footer><small>{repo?.checkedAt ? '远程查询：' + new Date(repo.checkedAt).toLocaleString() : '交付记录：' + new Date(item.updatedAt).toLocaleString()}</small><div>{repo?.pullRequestUrl && <a href={repo.pullRequestUrl} target="_blank" rel="noreferrer">查看PR/MR</a>}{repo?.pushedAt && <button disabled={Boolean(refreshing)} onClick={() => void refresh(item.id)}><ReloadIcon />{refreshing === item.id ? '查询中…' : '查询远程'}</button>}<button onClick={() => onOpen(item.id)}>查看交付<ArrowRightIcon /></button></div></footer></article>; })}</div> : <div className="factory-req-empty"><h2>{items.length ? '没有匹配的交付' : '交付结果会保存在这里'}</h2><p>{items.length ? '调整状态或搜索关键词后再试。' : '完成需求流程与个人复核后，可在这里查看源码、阶段产物及仓库交付结果。'}</p></div>}
    </div>}
  </>;
}
