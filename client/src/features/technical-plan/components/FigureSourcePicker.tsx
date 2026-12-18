import { useState } from 'react';
import { ChevronRightIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { AppDialog } from '../../../shared/ui';

interface Props {
  paragraphs: string[];
  value: number[];
  onChange: (selection: number[]) => void;
  disabled: boolean;
}

export default function FigureSourcePicker({ paragraphs, value, onChange, disabled }: Props) {
  const [selection, setSelection] = useState<Set<number> | null>(null);
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const search = query.trim().toLowerCase();
  const count = selection?.size || 0;
  // 段落序号对应打开配图管理时的正文快照，内容相同的两段也可独立选择。
  const visible = selection
    ? paragraphs.flatMap((text, i) =>
        (!selectedOnly || selection.has(i)) && text.toLowerCase().includes(search) ? [i] : [],
      )
    : [];
  const close = () => setSelection(null);
  return (
    <div className="figure-source">
      <span>绘图依据</span>
      <button
        type="button"
        className="figure-source-trigger"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          setQuery('');
          setSelectedOnly(false);
          setSelection(new Set(value));
        }}
      >
        <span>
          {value.length
            ? `已选 ${value.length} / ${paragraphs.length} 段`
            : `本节全文 · ${paragraphs.length} 段`}
        </span>
        <span>
          {value.length ? '修改选择' : '选择段落'}
          <ChevronRightIcon aria-hidden />
        </span>
      </button>
      <AppDialog
        open={!!selection}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        cardClassName="figure-source-dialog"
        title="选择绘图依据"
        description="可多选，绘图时按原文顺序使用所选段落。未勾选时使用本节全文。"
        actions={
          <>
            <span role="status">
              {count ? `已选 ${count} / ${paragraphs.length} 段` : `本节全文 · ${paragraphs.length} 段`}
            </span>
            <button type="button" className="secondary-action" onClick={close}>
              取消
            </button>
            <button
              type="button"
              className="primary-action"
              onClick={() => {
                if (selection) onChange([...selection].sort((a, b) => a - b));
                close();
              }}
            >
              {count ? '确定选择' : '使用本节全文'}
            </button>
          </>
        }
      >
        {selection && (
          <>
            <div className="figure-source-bar">
              <label>
                <MagnifyingGlassIcon aria-hidden />
                <input
                  type="search"
                  value={query}
                  aria-label="搜索正文段落"
                  placeholder="搜索正文段落"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="secondary-action"
                aria-pressed={selectedOnly}
                disabled={!count && !selectedOnly}
                onClick={() => setSelectedOnly(!selectedOnly)}
              >
                {selectedOnly ? '查看全部' : '只看已选'}
              </button>
              <button
                type="button"
                className="secondary-action"
                disabled={!count}
                onClick={() => {
                  setSelection(new Set());
                  setSelectedOnly(false);
                }}
              >
                清空选择
              </button>
            </div>
            <div className="figure-source-list" key={search + String(selectedOnly)}>
              {visible.map((i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    aria-label={`第 ${i + 1} 段`}
                    aria-describedby={`figure-source-text-${i}`}
                    checked={selection.has(i)}
                    onChange={(e) => {
                      const next = new Set(selection);
                      if (e.target.checked) next.add(i);
                      else next.delete(i);
                      setSelection(next);
                    }}
                  />
                  <span>{String(i + 1).padStart(2, '0')}</span>
                  <span id={`figure-source-text-${i}`}>{paragraphs[i]}</span>
                </label>
              ))}
              {!visible.length && (
                <p role="status">{search ? '没有匹配的段落，请更换关键词。' : '暂无已选段落。'}</p>
              )}
            </div>
          </>
        )}
      </AppDialog>
    </div>
  );
}
