import type { FactoryRepositoryDelivery } from '../../shared/types/factoryRequirements';
import { ReloadIcon, StopIcon } from '@radix-ui/react-icons';

export default function FactoryRepositoryRemoteStatus({ delivery, busy, refreshing, onRefresh, onStop }: {
  delivery: FactoryRepositoryDelivery;
  busy: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onStop: () => void;
}) {
  const status = delivery.remoteStatus;
  const request = status?.pullRequest;
  const requestLabel = request?.state === 'merged' ? '已合并' : request?.state === 'closed' ? '已关闭' : request?.draft ? '草稿，待继续处理' : '已打开，待合并';
  const changed = status?.matchesPreview === false || request?.matchesPreview === false;
  return <section className="factory-repository-remote" aria-label="远程交付状态">
    <header><div><h3>远程交付状态</h3><p>{status ? '上次查询：' + new Date(status.checkedAt).toLocaleString() : delivery.pushedAt ? '在这里查询分支和 PR/MR 状态。' : '推送结果待核对，先查询远程是否已收到本次提交。'}</p></div><button disabled={busy && !refreshing} onClick={refreshing ? onStop : onRefresh}>{refreshing ? <StopIcon /> : <ReloadIcon />}{refreshing ? '停止查询' : '刷新远程状态'}</button></header>
    {status && <div className="factory-repository-remote-grid"><div><span>交付分支</span><strong>{status.branchExists ? '远程分支存在' : '远程分支不存在'}</strong><small>{status.headCommit ? status.headCommit.slice(0, 12) : '可能已删除；不代表合并结果。'}</small></div>{request && <div><span>{delivery.scm?.requestLabel || 'PR'}</span><strong>{requestLabel}</strong><small>{request.headCommit ? '来源提交 ' + request.headCommit.slice(0, 12) : '平台未提供来源提交编号'}</small></div>}</div>}
    {!delivery.pushedAt && !delivery.remoteCheckError && status && !changed && <p className="factory-repository-notice" role="status">
      {status.matchesPreview ? '远程分支与本次交付提交一致。可在交付预览中重试确认，同一提交不会重复推送。' : '未查到交付分支，请先核对目标仓库和分支，再决定是否重试。'}
    </p>}
    {changed && <p className="factory-repository-notice" role="status">远程来源提交已变化，与本次个人复核的交付提交不一致。请到仓库核对变更。</p>}
    {delivery.remoteCheckError && <p className="factory-error" role="alert">本次查询失败：{delivery.remoteCheckError}{status ? '以上保留上次成功查询结果。' : ''}</p>}
    <small>仅查询远程状态，不会推送、合并或删除分支。</small>
  </section>;
}
