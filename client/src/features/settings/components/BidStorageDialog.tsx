import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftIcon, CheckCircledIcon, ExclamationTriangleIcon, FileIcon, FileTextIcon, ImageIcon,
  LockClosedIcon, MagnifyingGlassIcon, ReloadIcon, TrashIcon,
} from '@radix-ui/react-icons';
import type { BidStoragePreview, BidStorageItem } from '../../../shared/types/storage';
import { AppDialog, InlineSpinner, useAppDialog, useToast } from '../../../shared/ui';

interface Props {
  formatBytes: (size: number) => string;
  onBack: () => void;
  onClose: () => void;
}

const sizeOf = (items: BidStorageItem[]) => items.reduce((n, item) => n + item.bytes, 0);
const fileCount = (items: BidStorageItem[]) => items.reduce((n, item) => n + item.files.length, 0);
const label = (item: BidStorageItem) => (item.kind === 'image' ? '生成配图' : '临时文件');

export default function BidStorageDialog({ formatBytes, onBack, onClose }: Props) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [data, setData] = useState<BidStoragePreview>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'moving' | 'error'>('loading');
  const [error, setError] = useState('');
  const [protectedView, setProtectedView] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const moving = status === 'moving';
  const loading = status === 'loading';
  const refresh = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let closed = false;
    setStatus('loading');
    setSelected(new Set());
    setData(undefined);
    setQuery('');
    // 合并开发模式下同一帧的重复挂载。
    const timer = window.setTimeout(async () => {
      try {
        if (!window.yibiao) throw Error('请在桌面客户端中查看方案文件。');
        const result = await window.yibiao.storage.previewBidFiles();
        if (closed) return;
        setData(result);
        setProtectedView(!result.items.some((item) => !item.reason) && !!result.items.length);
        setStatus('ready');
      } catch (e) {
        if (closed) return;
        setError(e instanceof Error ? e.message : '核对失败，文件已保留。');
        setStatus('error');
      }
    }, 0);
    return () => {
      closed = true;
      window.clearTimeout(timer);
    };
  }, [attempt]);

  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [protectedView, query, data]);

  const candidates = data?.items.filter((item) => !item.reason) || [];
  const kept = data?.items.filter((item) => item.reason) || [];
  const term = query.trim().toLowerCase();
  const visible = (protectedView ? kept : candidates).filter(
    (item) =>
      !term ||
      [label(item), item.project, item.reason, ...item.files.map((file) => file.name)]
        .join(' ')
        .toLowerCase()
        .includes(term),
  );
  const files = useCollectionPage(visible, {
    label: '方案文件明细', resetKey: `${protectedView}:${term}`, compact: true, disabled: moving,
  });
  const chosen = candidates.filter((item) => selected.has(item.id));
  const all = visible.length > 0 && visible.every((item) => selected.has(item.id));
  const partial = !all && visible.some((item) => selected.has(item.id));

  function toggle(items: BidStorageItem[], checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const item of items) {
        if (checked) next.add(item.id);
        else next.delete(item.id);
      }
      return next;
    });
  }

  async function move() {
    if (!data || !chosen.length || protectedView || moving) return;
    const hidden = chosen.length - visible.filter((item) => selected.has(item.id)).length;
    const otherPages = chosen.length - hidden - files.items.filter(item => selected.has(item.id)).length;
    if (
      !(await confirm({
        title: '将所选方案文件移到回收站？',
        description:
          '共 ' +
          fileCount(chosen) +
          ' 个文件，' +
          formatBytes(sizeOf(chosen)) +
          (otherPages ? '，其中 ' + otherPages + ' 项位于其他页' : '') +
          (hidden ? '，' + hidden + ' 项不在当前搜索结果中。' : '。') +
          '同组图稿和源文件一起移动。仅核对本机项目，外部文档可能仍需这些图稿。清空系统回收站后才会释放磁盘空间。',
        confirmLabel: '确认移入回收站',
        danger: true,
        cardClassName: 'storage-confirm-dialog',
      }))
    )
      return;
    setStatus('moving');
    try {
      const result = await window.yibiao!.storage.trashBidFiles({
        token: data.token,
        ids: chosen.map((item) => item.id),
      });
      showToast('已将 ' + result.files + ' 个文件移入系统回收站，共 ' + formatBytes(result.bytes), 'success');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '清理失败，请重新扫描。', 'error');
    } finally {
      refresh();
    }
  }

  return (
    <AppDialog
      open
      title={<><FileTextIcon aria-hidden="true" />方案清理预览</>}
      description="核对方案生成、扩写、章节历史和项目快照。保留最近 7 天改动的文件。"
      cardClassName="storage-space-dialog bid-storage-dialog"
      preventClose={moving}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      actions={
        <>
          <button className="secondary-action" type="button" onClick={onBack} disabled={moving}>
            <ArrowLeftIcon aria-hidden="true" />返回存储空间
          </button>
          <button className="secondary-action" type="button" onClick={refresh} disabled={moving || loading}>
            <ReloadIcon aria-hidden="true" />重新扫描
          </button>
          {data && (
            <button
              className="danger-action"
              type="button"
              onClick={move}
              disabled={moving || protectedView || !chosen.length}
            >
              {moving ? <InlineSpinner /> : <TrashIcon aria-hidden="true" />}
              {moving ? '正在核对…' : '移入回收站'}
            </button>
          )}
        </>
      }
    >
      {loading && (
        <div className="storage-space-status" role="status">
          <InlineSpinner />
          正在核对文件引用…
        </div>
      )}
      {status === 'error' && <div className="bid-storage-warning is-error" role="alert"><ExclamationTriangleIcon aria-hidden="true" />{error}</div>}
      {data && (
        <>
          {data.warning && (
            <div role="alert" className="bid-storage-warning">
              <ExclamationTriangleIcon aria-hidden="true" />{data.warning}
            </div>
          )}
          <div className="bid-storage-filter">
            <div role="group" aria-label="清理范围">
              <button
                type="button"
                disabled={moving}
                aria-pressed={!protectedView}
                onClick={() => setProtectedView(false)}
              >
                <CheckCircledIcon aria-hidden="true" />可清理 {candidates.length} 项
              </button>
              <button
                type="button"
                disabled={moving}
                aria-pressed={protectedView}
                onClick={() => setProtectedView(true)}
              >
                <LockClosedIcon aria-hidden="true" />保留 {kept.length} 项
              </button>
            </div>
            <label className="bid-storage-query">
              <MagnifyingGlassIcon aria-hidden="true" />
              <input
                type="search"
                placeholder="搜索文件、项目或原因"
                aria-label="搜索方案文件"
                disabled={moving}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          <div className="bid-storage-summary">
            {!protectedView && !!visible.length && (
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  ref={(node) => { if (node) node.indeterminate = partial; }}
                  disabled={moving}
                  onChange={(event) => toggle(visible, event.target.checked)}
                />
                全选{term ? '匹配项' : '可清理项'}
              </label>
            )}
            <span>
              {visible.length} 项 · {formatBytes(sizeOf(visible))}
            </span>
            <strong aria-live="polite" data-selected={chosen.length > 0}>
              已选 {fileCount(chosen)} 个文件 · {formatBytes(sizeOf(chosen))}
            </strong>
          </div>
          <div className="bid-storage-list" key={files.page} ref={list} tabIndex={0} aria-label="方案文件明细">
            {!visible.length && (
              <div className="storage-space-status">
                {term ? '未找到匹配的文件' : protectedView ? '没有需保留的文件' : '没有可清理的方案文件'}
              </div>
            )}
            {files.items.map((item) => (
              <div key={item.id} className="bid-storage-item" data-selected={selected.has(item.id)}>
                {item.reason ? <LockClosedIcon aria-hidden="true" /> : (
                  <input
                    type="checkbox"
                    disabled={moving}
                    aria-label={'选择 ' + item.files[0].name}
                    checked={selected.has(item.id)}
                    onChange={(event) => toggle([item], event.target.checked)}
                  />
                )}
                <div>
                  <div className="bid-storage-origin">
                    <strong className={`is-${item.kind}`}>
                      {item.kind === 'image' ? <ImageIcon aria-hidden="true" /> : <FileIcon aria-hidden="true" />}
                      {label(item)}
                    </strong>
                    <span>{item.reason || (item.kind === 'image' ? '未发现项目引用' : item.project)}</span>
                  </div>
                  {item.files.map((file) => (
                    <div key={file.name} className="bid-storage-file">
                      <span>{file.name}</span>
                      <span>{formatBytes(file.bytes)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {files.pagination}
        </>
      )}
    </AppDialog>
  );
}
