import { useEffect, useRef, useState } from 'react';
import './storageSpace.css';
import BidStorageDialog from './BidStorageDialog';
import {
  ArchiveIcon, ChevronRightIcon, ClockIcon, FileTextIcon, LockClosedIcon, ReloadIcon, StackIcon, TrashIcon,
} from '@radix-ui/react-icons';
import type { StorageCleanGroupId, StorageCleanResult, StorageUsage, StorageUsageGroup, StorageUsageGroupId } from '../../../shared/types/storage';
import { AppDialog, InlineSpinner, useAppDialog, useToast } from '../../../shared/ui';

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const storageIcons = { legacy: ArchiveIcon, temporary: ClockIcon, protected: LockClosedIcon };

function formatBytes(bytes: number) {
  let value = Math.max(0, bytes);
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${unitIndex === 0 ? value : value.toFixed(value >= 100 ? 0 : 1)} ${BYTE_UNITS[unitIndex]}`;
}

// 跳过的清理项按原因合并成一句提示。
function describeCleanResult(result: StorageCleanResult) {
  const parts = [`已释放 ${formatBytes(result.freedBytes)}`];
  if (result.failedCount > 0) parts.push(`${result.failedCount} 项文件被占用未删除`);
  const skippedByReason = new Map<string, string[]>();
  result.skipped.forEach(({ label, reason }) => skippedByReason.set(reason, [...(skippedByReason.get(reason) || []), label]));
  skippedByReason.forEach((labels, reason) => parts.push(`${reason}，已跳过${labels.join('、')}`));
  return parts.join('；');
}

// 打开即统计占用；删除完成后直接使用 Main 返回的最新统计。分组默认折叠，展开查看明细。
export default function StorageSpaceDialog({ onClose }: { onClose: () => void }) {
  const [review, setReview] = useState(false);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [cleaningGroup, setCleaningGroup] = useState<StorageCleanGroupId | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<StorageUsageGroupId>>(() => new Set());
  const mounted = useRef(false);
  const { showToast } = useToast();
  const { confirm } = useAppDialog();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let disposed = false;
    setStatus('loading');
    void (window.yibiao?.storage.getUsage() ?? Promise.reject(new Error('请在桌面客户端中管理存储空间'))).then((nextUsage) => {
      if (disposed) return;
      setUsage(nextUsage);
      setStatus('ready');
    }).catch((error) => {
      if (disposed) return;
      setStatus('error');
      showToast(error instanceof Error ? error.message : '计算占用空间失败', 'error');
    });
    return () => { disposed = true; };
  }, [attempt, showToast]);

  const toggleGroup = (groupId: StorageUsageGroupId) => {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const cleanGroup = async (group: StorageUsageGroup) => {
    const groupId = group.id;
    if (cleaningGroup || groupId === 'protected' || !group.bytes) return;
    const confirmed = await confirm({
      title: `删除“${group.label}”吗？`,
      description: `本次统计占用 ${formatBytes(group.bytes)}，包含${group.items.map(item => item.label).join('、')}。这些文件将直接删除，无法从回收站恢复。`,
      confirmLabel: '确认删除',
      danger: true,
      cardClassName: 'storage-confirm-dialog',
    });
    if (!confirmed || !mounted.current) return;
    setCleaningGroup(groupId);
    try {
      if (!window.yibiao) throw new Error('请在桌面客户端中管理存储空间');
      const result = await window.yibiao.storage.clean(groupId);
      if (!mounted.current) return;
      setUsage(result.usage);
      showToast(describeCleanResult(result), result.skipped.length || result.failedCount ? 'info' : 'success');
    } catch (error) {
      if (mounted.current) showToast(error instanceof Error ? error.message : '清理失败', 'error');
    } finally {
      if (mounted.current) setCleaningGroup(null);
    }
  };

  if (review) return <BidStorageDialog onClose={onClose} formatBytes={formatBytes}
    onBack={() => { setReview(false); setAttempt(value => value + 1); }} />;

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={<><StackIcon aria-hidden="true" />存储空间</>}
      description={usage && status === 'ready' ? (
        <span className="storage-space-overview">
          <span>共占用 <strong>{formatBytes(usage.totalBytes)}</strong></span>
          <span>可清理 <b>{formatBytes(usage.groups.reduce((sum, group) => group.id === 'protected' ? sum : sum + group.bytes, 0))}</b></span>
          <span className="storage-space-meter" aria-hidden="true">
            {usage.groups.map(group => group.bytes > 0 && (
              <span key={group.id} className={`is-${group.id}`} style={{ flexGrow: group.bytes }} />
            ))}
          </span>
        </span>
      ) : '查看本机数据和缓存的占用情况。'}
      cardClassName="storage-space-dialog"
      preventClose={cleaningGroup !== null}
      actions={(
        <>
          <button type="button" className="secondary-action" disabled={status === 'loading' || cleaningGroup !== null} onClick={() => setAttempt((value) => value + 1)}>
            <ReloadIcon aria-hidden="true" />{status === 'error' ? '重试' : '重新统计'}
          </button>
          <button type="button" className="secondary-action" disabled={cleaningGroup !== null} onClick={onClose}>关闭</button>
          <button type="button" className="primary-action" disabled={cleaningGroup !== null} onClick={() => setReview(true)}>
            <FileTextIcon aria-hidden="true" />预览方案清理
          </button>
        </>
      )}
    >
      <div className="storage-space-body" aria-busy={status === 'loading' || cleaningGroup !== null}>
        {status !== 'ready' || !usage ? (
          <div className="storage-space-status" role="status">
            {status === 'loading' && <InlineSpinner />}
            {status === 'loading' ? '正在计算占用空间…' : '占用空间计算失败，请重试'}
          </div>
        ) : usage.groups.map((group) => {
          const expanded = expandedGroups.has(group.id);
          const Icon = storageIcons[group.id];
          return (
            <section className={`storage-space-group is-${group.id}${expanded ? ' is-expanded' : ''}`} key={group.id}>
              <div className="storage-space-group-head">
                <button
                  type="button"
                  className="storage-space-group-toggle"
                  aria-expanded={expanded}
                  aria-controls={expanded ? `storage-space-items-${group.id}` : undefined}
                  onClick={() => toggleGroup(group.id)}
                >
                  <ChevronRightIcon className="storage-space-group-chevron" aria-hidden="true" />
                  <Icon className="storage-space-group-icon" aria-hidden="true" />
                  <span className="storage-space-group-copy">
                    <strong>{group.label}</strong>
                    <span>{group.description}</span>
                  </span>
                  <span className="storage-space-size">{formatBytes(group.bytes)}</span>
                </button>
                {group.id === 'protected' ? <span className="storage-protected-label">已保护</span> : (
                  <button
                    type="button"
                    className="danger-action"
                    aria-label={`删除${group.label}`}
                    disabled={cleaningGroup !== null || group.bytes === 0}
                    onClick={() => { void cleanGroup(group); }}
                  >
                    {cleaningGroup === group.id ? <InlineSpinner /> : <TrashIcon aria-hidden="true" />}
                    {cleaningGroup === group.id ? '删除中' : '删除'}
                  </button>
                )}
              </div>
              {expanded && (
                <ul className="storage-space-items" id={`storage-space-items-${group.id}`}>
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <div className="storage-space-item-copy">
                        <span>{item.label}</span>
                        <small>{item.description}</small>
                      </div>
                      <span className="storage-space-size">{formatBytes(item.bytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </AppDialog>
  );
}
