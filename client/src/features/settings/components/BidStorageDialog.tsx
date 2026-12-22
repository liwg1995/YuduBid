import { useEffect, useRef, useState } from 'react';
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
const pageSize = 50;

export default function BidStorageDialog({ formatBytes, onBack, onClose }: Props) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [data, setData] = useState<BidStoragePreview>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'moving' | 'error'>('loading');
  const [error, setError] = useState('');
  const [protectedView, setProtectedView] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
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
    setLimit(pageSize);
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
  const chosen = candidates.filter((item) => selected.has(item.id));
  const all = visible.length > 0 && visible.every((item) => selected.has(item.id));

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
    if (
      !(await confirm({
        title: '将所选方案文件移到回收站？',
        description:
          '共 ' +
          fileCount(chosen) +
          ' 个文件，' +
          formatBytes(sizeOf(chosen)) +
          (hidden ? '，其中 ' + hidden + ' 项不在当前搜索结果中。' : '。') +
          '同组图稿和源文件一起移动。仅核对本机项目，外部文档可能仍需这些图稿。清空系统回收站后才会释放磁盘空间。',
        confirmLabel: '确认移入回收站',
        danger: true,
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
      kicker="存储空间"
      title="方案清理预览"
      description="核对方案生成、扩写、章节历史和项目快照。保留最近 7 天改动的文件。"
      cardClassName="storage-space-dialog bid-storage-dialog"
      preventClose={moving}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      actions={
        <>
          <button className="secondary-action" type="button" onClick={onBack} disabled={moving}>
            返回存储空间
          </button>
          <button className="secondary-action" type="button" onClick={refresh} disabled={moving || loading}>
            重新扫描
          </button>
          {data && (
            <button
              className="danger-action"
              type="button"
              onClick={move}
              disabled={moving || protectedView || !chosen.length}
            >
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
      {status === 'error' && <p role="alert">{error}</p>}
      {data && (
        <>
          {data.warning && (
            <div role="alert" className="bid-storage-warning">
              {data.warning}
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
                可清理 {candidates.length} 项
              </button>
              <button
                type="button"
                disabled={moving}
                aria-pressed={protectedView}
                onClick={() => setProtectedView(true)}
              >
                保留 {kept.length} 项
              </button>
            </div>
            <input
              type="search"
              placeholder="搜索文件、项目或原因"
              aria-label="搜索方案文件"
              disabled={moving}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="bid-storage-summary">
            {!protectedView && !!visible.length && (
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  disabled={moving}
                  onChange={(event) => toggle(visible, event.target.checked)}
                />
                全选{term ? '匹配项' : '可清理项'}
              </label>
            )}
            <span>
              {visible.length} 项 · {formatBytes(sizeOf(visible))}
            </span>
            <strong aria-live="polite">
              已选 {fileCount(chosen)} 个文件 · {formatBytes(sizeOf(chosen))}
            </strong>
          </div>
          <div className="bid-storage-list" ref={list} tabIndex={0} aria-label="方案文件明细">
            {!visible.length && (
              <div className="storage-space-status">
                {term ? '未找到匹配的文件' : protectedView ? '没有需保留的文件' : '没有可清理的方案文件'}
              </div>
            )}
            {visible.slice(0, limit).map((item) => (
              <div key={item.id} className="bid-storage-item" data-selected={selected.has(item.id)}>
                {!item.reason && (
                  <input
                    type="checkbox"
                    disabled={moving}
                    aria-label={'选择 ' + item.files[0].name}
                    checked={selected.has(item.id)}
                    onChange={(event) => toggle([item], event.target.checked)}
                  />
                )}
                <div>
                  <span>
                    {label(item)} · {item.reason || (item.kind === 'image' ? '未发现项目引用' : item.project)}
                  </span>
                  {item.files.map((file) => (
                    <div key={file.name} className="bid-storage-file">
                      <span>{file.name}</span>
                      <span>{formatBytes(file.bytes)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {visible.length > limit && (
              <button type="button" className="secondary-action" onClick={() => setLimit((n) => n + pageSize)}>
                显示更多
              </button>
            )}
          </div>
        </>
      )}
    </AppDialog>
  );
}
