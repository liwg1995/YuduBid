import { useEffect, useState } from 'react';
import { ArrowRightIcon, ReloadIcon, StopIcon } from '@radix-ui/react-icons';
import type { FactoryRequirement, FactoryRepositoryBinding, FactoryScmSavedConnection } from '../../shared/types/factoryRequirements';
import FactoryRepositoryRemoteStatus from './FactoryRepositoryRemoteStatus';
import FactoryScmSettings from './FactoryScmSettings';
import AppDialog from '../../shared/ui/AppDialog';
import { useToast } from '../../shared/ui/ToastProvider';
const api = (targetId?:string) => {const base=window.yibiao!.factory;return {...base,repositoryInspect:(payload:Parameters<typeof base.repositoryInspect>[0])=>base.repositoryInspect({...payload,targetId}),repositoryPrepare:(payload:Parameters<typeof base.repositoryPrepare>[0])=>base.repositoryPrepare({...payload,targetId}),repositoryPublish:(payload:Parameters<typeof base.repositoryPublish>[0])=>base.repositoryPublish({...payload,targetId}),repositoryStop:(payload:Parameters<typeof base.repositoryStop>[0])=>base.repositoryStop({...payload,targetId}),repositoryRefresh:(payload:Parameters<typeof base.repositoryRefresh>[0])=>base.repositoryRefresh({...payload,targetId})};};
const statusLabels: Record<string, string> = { 'local-committed': '本地分支已保存', unbound: '尚未绑定', preparing: '正在准备预览', prepared: '待提交', publishing: '正在提交', pushed: '分支已推送', published: 'PR/MR已关联', stopped: '已停止', failed: '需要处理', interrupted: '上次提交中断' };
export default function FactoryRepositoryDeliveryPanel({ task, targetId }: { task: FactoryRequirement; targetId?: string }) {
  const { showToast } = useToast();
  const [savedTargets,setSavedTargets]=useState<FactoryScmSavedConnection[]>([]);
  const [target,setTarget]=useState('');
  useEffect(()=>{let disposed=false;void api().gitConnections().then(items=>{if(!disposed)setSavedTargets(items.filter(item=>item.projectId));}).catch(error=>showToast(String(error),'error'));return()=>{disposed=true;};},[task.id,showToast]);
  const [binding, setBinding] = useState<FactoryRepositoryBinding>();
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [createPullRequest, setCreatePullRequest] = useState(false);
  const delivery = task.repositoryDelivery;
  const canCreate = Boolean(delivery?.github && !delivery.scm || delivery?.scm && delivery.scm.provider !== 'git');
  const uncertain = delivery?.commit && delivery.remote && !delivery.localOnly && !delivery.pushedAt &&
    ['failed','interrupted','stopped'].includes(delivery.status);
  const running = ['preparing', 'publishing'].includes(delivery?.status || '');
  async function act(action: () => Promise<void>) { setBusy(true); try { await action(); } catch (error) { showToast(error instanceof Error ? error.message : String(error), 'error'); } finally { setBusy(false); } }
  async function select() {
    let projectId = task.sourceProjectId;
    if (!projectId && target) projectId = savedTargets.find(item=>item.id===target)?.projectId;
    if (!projectId) { const project = await api().projectOpen(); if (!project) return; projectId = project.id; }
    setBinding(await api(targetId).repositoryInspect({ id: task.id, projectId }));
  }
  return <section className="factory-repository-panel" aria-label="仓库交付">
    <header><div><h2>仓库交付</h2><p>本地交付已完成。需要提交代码时，再选择仓库并核对差异。</p></div><span className="factory-req-status">{statusLabels[delivery?.status || 'unbound']}</span></header>
    {!task.sourceProjectId&&!delivery?.pushedAt&&!delivery?.localCommittedAt&&<label>已登记本地Git仓库<select aria-label="交付目标仓库" disabled={busy||running} value={target} onChange={event=>setTarget(event.target.value)}><option value="">手动选择其他目录</option>{savedTargets.map(item=><option key={item.id} value={item.id}>{item.remote}</option>)}</select></label>}
    {delivery?.error && <p role="alert" className="factory-error">{delivery.error}{delivery.pushedAt ? '交付分支已推送，重试会核对同一提交。' : ''}</p>}
    {delivery?.commit ? <>
      <dl className="factory-repository-facts"><div><dt>目标仓库</dt><dd>{delivery.remote || delivery.repositoryPath || '仅本地Git'}</dd></div><div><dt>分支</dt><dd>{delivery.branch} → {delivery.baseBranch}</dd></div><div><dt>提交</dt><dd>{delivery.commit.slice(0, 12)}</dd></div></dl>
      <div className="factory-repository-actions"><small>{delivery.localCommittedAt ? '本地交付分支已保存；当前分支及工作目录未修改。' : delivery.pushedAt ? '远程分支已保留；原项目目录未修改。' : uncertain ? '尚未收到推送回执，请先核对远程分支。' : '预览已准备，尚未向远程仓库提交。'}</small><div>{delivery.pullRequestUrl && <a href={delivery.pullRequestUrl} target="_blank" rel="noreferrer">查看{delivery.scm?.requestLabel || 'PR'}</a>}<button disabled={busy || running} onClick={() => setPreview(true)}>查看交付预览<ArrowRightIcon /></button>{!delivery.pushedAt && !delivery.localCommittedAt && <button disabled={busy || running} onClick={() => void act(select)}><ReloadIcon />重新选择仓库</button>}</div></div>
    </> : <div className="factory-repository-actions"><small>选择干净的本地Git仓库；有origin时可推送，没有远端也可保存本地交付分支。</small><button disabled={busy || running} onClick={() => void act(select)}>{task.sourceProjectId ? '检查原始仓库' : '选择目标仓库'}<ArrowRightIcon /></button></div>}
    {delivery && (delivery.pushedAt || uncertain) && <FactoryRepositoryRemoteStatus delivery={delivery} busy={busy || running} refreshing={refreshing} onRefresh={() => void act(async () => { setRefreshing(true); try { await api(targetId).repositoryRefresh({ id: task.id }); } finally { setRefreshing(false); } })} onStop={() => void api(targetId).repositoryStop({ id: task.id }).catch(error => showToast(String(error), 'error'))} />}
    {binding && !running && !delivery?.pushedAt && <div className="factory-repository-binding"><dl className="factory-repository-facts"><div><dt>目标仓库</dt><dd>{binding.remote || binding.repositoryPath || '仅本地Git'}</dd></div><div><dt>目标基线</dt><dd>{binding.baseBranch} · {binding.baseCommit.slice(0, 12)}</dd></div><div><dt>提交人</dt><dd>{binding.authorName} &lt;{binding.authorEmail}&gt;</dd></div></dl><div className="factory-repository-actions"><small>先在独立目录生成提交和差异，再决定是否推送。</small><button className="factory-primary" disabled={busy} onClick={() => void act(async () => { await api(targetId).repositoryPrepare({ id: task.id, projectId: binding.projectId }); setBinding(undefined); })}>生成提交预览<ArrowRightIcon /></button></div></div>}
    {running && <div className="factory-repository-actions" role="status"><small>{delivery?.status === 'preparing' ? '正在核对复核快照并准备独立提交…' : '正在核对远程基线并提交代码…'}</small><button disabled={busy} onClick={() => void act(() => api(targetId).repositoryStop({ id: task.id }))}><StopIcon />停止</button></div>}
    <AppDialog open={preview} onOpenChange={setPreview} title="核对仓库交付" description="确认仓库、分支与文件差异后再提交。推送不会合并到目标分支。" cardClassName="factory-page factory-req-dialog factory-repository-dialog" preventClose={busy} actions={<><small className="factory-req-foot-note">{delivery?.pushedAt ? '已推送分支保留' : '点击提交前，不会推送代码'}</small><button disabled={busy} onClick={() => setPreview(false)}>关闭预览</button>{!['published','local-committed'].includes(delivery?.status||'') && <button className="factory-primary" disabled={busy || running || !delivery?.previewId} onClick={() => void act(async () => { await api(targetId).repositoryPublish({ id: task.id, previewId: delivery!.previewId!, createPullRequest: createPullRequest && canCreate }); setPreview(false); })}>{delivery?.localOnly ? '保存本地交付分支' : createPullRequest && canCreate ? '推送并创建' + (delivery?.scm?.requestLabel || 'PR') : delivery?.pushedAt ? '核对已推送分支' : '推送交付分支'}<ArrowRightIcon /></button>}</>}>
      <div className="factory-req-create-form"><dl className="factory-repository-facts"><div><dt>仓库</dt><dd>{delivery?.remote || delivery?.repositoryPath || '仅本地Git'}</dd></div><div><dt>分支</dt><dd>{delivery?.branch} → {delivery?.baseBranch}</dd></div><div><dt>提交人</dt><dd>{delivery?.authorName} &lt;{delivery?.authorEmail}&gt;</dd></div></dl><pre className="factory-repository-stat">{delivery?.stat}</pre>{!delivery?.localOnly && delivery?.commit && (delivery.status !== 'published' || delivery.scm) && <FactoryScmSettings key={delivery.previewId} id={task.id} targetId={targetId} delivery={delivery} disabled={running || busy} onBusyChange={setBusy} />}{canCreate && delivery?.status !== 'published' && <label className="factory-repository-checkbox"><input type="checkbox" checked={createPullRequest} onChange={event => setCreatePullRequest(event.target.checked)} />同时创建{delivery?.scm?.requestLabel || 'PR'}（支持时使用草稿）</label>}<details open><summary>文件差异</summary><pre className="factory-repository-diff">{delivery?.diff}</pre></details><p className="factory-field-hint">提交前会再次核对源码、目标基线和交付分支；任一变化都会停止提交。</p></div>
    </AppDialog>
  </section>;
}
