import { useMemo, useRef, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import { Pagination } from 'antd';
import EnterpriseUiProvider from './EnterpriseUiProvider';
import { getStoredUiAppearance } from '../uiAppearance';
import './collectionPagination.css';

interface PaginationOptions {
  label?: string;
  pageSize?: number;
  compact?: boolean;
  disabled?: boolean;
  scrollListIntoView?: boolean;
}

interface PaginationProps extends PaginationOptions {
  page: number;
  total: number;
  onChange: (page: number) => void;
}

export default function CollectionPagination({ page, total, onChange, pageSize = 20, label = '项目列表', compact, disabled, scrollListIntoView }: PaginationProps) {
  const nav = useRef<HTMLElement>(null);
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  const current = Math.max(1, Math.min(pages, page));
  function navigate(next: number) {
    onChange(next);
    if (scrollListIntoView) requestAnimationFrame(() =>
      nav.current?.previousElementSibling?.scrollIntoView({ block: 'start', inline: 'nearest' }));
  }
  return (
    <nav ref={nav} className="yb-collection-pagination" data-compact={compact || undefined} aria-label={`${label}分页`}>
      <span>共 {total} 项{!compact && `，每页 ${pageSize} 项`}</span>
      {!compact && getStoredUiAppearance() === 'modern' ? (
        <EnterpriseUiProvider>
          <Pagination current={current} total={total} pageSize={pageSize} showSizeChanger={false} disabled={disabled} onChange={navigate} />
        </EnterpriseUiProvider>
      ) : (
        <div>
          <button type="button" className="secondary-action" aria-label="上一页" disabled={disabled || current === 1} onClick={() => navigate(current - 1)}>
            {compact ? <ChevronLeftIcon /> : '上一页'}
          </button>
          <span aria-live="polite" aria-atomic="true">{current} / {pages}</span>
          <button type="button" className="secondary-action" aria-label="下一页" disabled={disabled || current === pages} onClick={() => navigate(current + 1)}>
            {compact ? <ChevronRightIcon /> : '下一页'}
          </button>
        </div>
      )}
    </nav>
  );
}

interface CollectionOptions extends PaginationOptions {
  resetKey?: string;
  selection?: { index: number; onSelect: (index: number) => void };
}

// 普通列表筛选后从第一页开始。带预览的列表跟随选中项，翻页时同步选中目标页首项。
export function useCollectionPage<T>(rows: readonly T[], options: CollectionOptions) {
  const { resetKey, selection, pageSize = 8, ...props } = options;
  const [cursor, setCursor] = useState({ page: 1, resetKey });
  const requested = cursor.resetKey === resetKey ? cursor.page : 1;
  const page = selection
    ? 1 + Math.floor(Math.max(0, selection.index) / pageSize)
    : Math.min(requested, Math.max(1, Math.ceil(rows.length / pageSize)));
  if (!selection && (cursor.page !== page || cursor.resetKey !== resetKey)) setCursor({ page, resetKey });

  const offset = (page - 1) * pageSize;
  const items = useMemo(() => rows.slice(offset, offset + pageSize), [rows, offset, pageSize]);
  function changePage(next: number) {
    if (selection) selection.onSelect((next - 1) * pageSize);
    else setCursor({ page: next, resetKey });
  }
  return {
    page, offset, items,
    pagination: <CollectionPagination {...props} page={page} pageSize={pageSize} total={rows.length} onChange={changePage} />,
  };
}
