import { ContentToolAction } from './ContentTools';
import { Pencil2Icon, UpdateIcon, MixerHorizontalIcon } from '@radix-ui/react-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineItem } from '../../../shared/types';
import type { TechnicalPlanProjectPayload } from '../types';
import { styleMermaid } from '../../../shared/utils/mermaidSource.mjs';
import { illustrationBlocks, replaceFigure } from '../../../shared/utils/figureDocument.mjs';
import type {
  FigureDraft,
  FigureResponse,
  FigureStyle,
  FigureTheme,
  RenderedFigure,
} from '../../../shared/types/figure';
import FigureStyleFields, { PaletteOptions } from './FigureStyleFields';
import { allowReplacement, isLocalFigure } from './figureSync';
import { AppDialog, useToast, useAppDialog } from '../../../shared/ui';
import BidImageViewer, { type FigurePreview } from '../../../shared/ui/BidImageViewer';
import FigureStudio, { isDirected } from './FigureStudio';
import FigureOptions from './FigureOptions';
import FigureDrawProgress from './FigureDrawProgress';
import './figureTools.css';

const directionLimit = 4000;

type Row = ReturnType<typeof images>[number];
type EditSession = {
  row: Row;
  original: FigureDraft;
  initial: FigureDraft;
  history: FigureResponse['history'];
  expected: string;
};
type Result = {
  notices?: string[];
  preview?: string;
  originalPreview?: string;
  draft?: FigureDraft;
  edited?: boolean;
  keepTable?: boolean;
  figure?: RenderedFigure;
  originalTable?: string;
  error?: string;
  signature?: string;
};
interface Props extends TechnicalPlanProjectPayload {
  items: OutlineItem[];
  defaults?: { figureTheme?: FigureTheme; figureStyle?: FigureStyle };
  disabled: boolean;
  save: (item: OutlineItem, content: string) => Promise<void> | void;
}
function images(items: OutlineItem[]) {
  return items.flatMap((item) =>
    illustrationBlocks(item.content || '').map((row, index) => ({
      ...row,
      index,
      format: row.mermaid ? 'Mermaid' : isLocalFigure(row.url) ? 'SVG'
        : /^yibiao-asset:\/\/generated-images\/visio-[a-f\d-]{36}\.png$/.test(row.url) ? 'Visio'
        : /^yibiao-asset:\/\/generated-images\/html-[a-f\d-]{36}\.png$/.test(row.url) ? 'HTML' : '',
      item,
      title: row.title || item.title,
      key: JSON.stringify([item.id, index, row.mermaid ? row.start : row.url]),
    })),
  );
}
export default function BatchFigures({ items, projectId, workflowKind, disabled, save, defaults }: Props) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [local, setLocal] = useState(false);
  const [style, setStyle] = useState<FigureStyle>({});
  const list = useMemo(() => images(items), [items]);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<FigurePreview | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [samples, setSamples] = useState<Record<string, Result>>({});
  const [kind, setKind] = useState('auto');
  const [theme, setTheme] = useState('');
  const [direction, setDirection] = useState('');
  const [busy, setBusy] = useState('');
  const [drawingKey, setDrawingKey] = useState<string>();
  const [editing, setEditing] = useState<EditSession>();
  const [editingBusy, setEditingBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [workflowKind, projectId],
  );
  const [usage, setUsage] = useState({ tokens: 0, unknown: 0 });
  const palette = theme || defaults?.figureTheme || 'software';
  const signature = JSON.stringify(local ? [local, palette, style] : [local, theme, kind, direction]);
  const redrawable = list.filter(row => !row.mermaid);
  const eligible = local ? list.filter(row => row.format) : redrawable;

  const visible = eligible.filter((row) =>
    (row.item.title + ' ' + row.title).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const picked = eligible.filter((row) => selected.includes(row.key));
  const scope = picked.length ? picked : eligible;
  const hasSvg = scope.some(row => row.format === 'SVG');
  const mixed = scope.some(row => row.format !== 'SVG');
  const active = (key: string) => {
    // 手动编辑的图稿单独保留，切换批量参数不覆盖用户对节点和连线的修改。
    if (results[key]?.edited) return results[key];
    const result = local ? samples[key] : results[key];
    return result?.signature === signature ? result : undefined;
  };
  const imageUrl = (key: string) => active(key)?.figure?.url || active(key)?.preview;
  const pending = picked.filter((row) => !imageUrl(row.key));
  const ready = picked.filter((row) => !!imageUrl(row.key));
  const outdated = local ? 0 : picked.filter((row) => results[row.key]?.figure && !active(row.key)).length;
  const [baseline, setBaseline] = useState<Map<string, string | undefined>>(new Map());
  // 本地预览不写文件，确认替换后才更新正文与图稿。
  const waiting = local ? pending.filter((row) => !active(row.key)?.error) : [];
  const nextSample = waiting[0];
  const nextExpected = nextSample ? baseline.get(nextSample.item.id) || '' : '';
  const debounce = useRef('');
  useEffect(() => {
    if (!open || !nextSample || editing || disabled || saving) return;
    let cancelled = false;
    const row = nextSample;
    const timer = setTimeout(
      async () => {
        debounce.current = signature;
        let sample: Result;
        try {
          const { preview, originalPreview, draft, notices } = await window.yibiao!.technicalPlan.figureAction({
            projectId,
            workflowKind,
            nodeId: row.item.id,
            url: row.url,
            title: row.title,
            action: 'preview',
            mermaidStart: row.mermaid ? row.start : undefined,
            expected: nextExpected,
            theme: palette,
            style,
          });
          if (!preview) throw Error('无法生成预览');
          sample = { preview, originalPreview, draft, signature, keepTable: true, notices };
        } catch (error) {
          sample = { signature, error: error instanceof Error ? error.message : '预览失败' };
        }
        if (!cancelled) setSamples((previous) => ({ ...previous, [row.key]: sample }));
      },
      debounce.current === signature ? 0 : 220,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    open,
    nextSample,
    nextExpected,
    editing,
    saving,
    disabled,
    projectId,
    workflowKind,
    signature,
    palette,
    style,
  ]);
  function start() {
    setBaseline(new Map(items.map((item) => [item.id, item.content])));
    setPreview(null);
    setQuery('');
    setKind('auto');
    setTheme('');
    setLocal(!redrawable.length);
    setStyle(defaults?.figureStyle || {});
    setResults({});
    setSamples({});
    setSelected([]);
    setDirection('');
    setUsage({ tokens: 0, unknown: 0 });
    setOpen(true);
  }
  async function openEditor(row: Row) {
    setEditingBusy(true);
    try {
      const expected = baseline.get(row.item.id) || '';
      if (expected !== row.item.content) throw Error('正文已更新，请重新打开。');
      const result = await window.yibiao!.technicalPlan.figureAction({
        projectId,
        workflowKind,
        nodeId: row.item.id,
        action: 'draft',
        url: row.url,
        expected,
      });
      const initial = active(row.key)?.figure?.draft || active(row.key)?.draft || result.draft;
      if (!initial || !result.draft) throw Error('暂时无法读取此图稿');
      setEditing({ row, initial, expected, history: result.history, original: result.draft });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取图稿失败', 'error');
    } finally {
      setEditingBusy(false);
    }
  }
  const previewDraft = useCallback(
    async (draft: FigureDraft) => {
      if (!editing) throw Error('请重新打开图稿');
      const { row, expected } = editing;
      return window.yibiao!.technicalPlan.figureAction({
        projectId,
        workflowKind,
        nodeId: row.item.id,
        action: 'preview',
        url: row.url,
        expected,
        draft,
      });
    },
    [projectId, workflowKind, editing],
  );
  async function stageDraft(draft: FigureDraft) {
    if (!editing || editingBusy || disabled) return;
    const { row, expected, original } = editing;
    setEditingBusy(true);
    try {
      const { figure, originalTable } = await window.yibiao!.technicalPlan.figureAction({
        projectId,
        workflowKind,
        nodeId: row.item.id,
        action: 'render',
        url: row.url,
        expected,
        draft,
      });
      if (!figure) throw Error('未返回配图');
      const keepTable =
        !!draft.legacy ||
        (original.paired === draft.paired && JSON.stringify(draft.items) === JSON.stringify(original.items));
      setResults((prev) => ({
        ...prev,
        [row.key]: { edited: true, keepTable, figure, signature, originalTable },
      }));
      setSelected((prev) => (prev.includes(row.key) ? prev : [...prev, row.key]));
      setEditing(undefined);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '编辑配图失败', 'error');
    } finally {
      setEditingBusy(false);
    }
  }
  async function draw() {
    stop.current = false;
    const start = Date.now();
    try {
      const layouts = new Map(picked.map((row) => [row.key, active(row.key)?.figure?.kind]));
      const positions = new Map(picked.map((row, index) => [row.key, index]));
      for (const [i, row] of pending.entries()) {
        if (stop.current) break;
        setDrawingKey(row.key);
        const seconds = i ? Math.ceil((((Date.now() - start) / i) * (pending.length - i)) / 1000) : 0;
        setBusy(
          `重绘 ${i + 1}/${pending.length} · ${row.item.title}${seconds ? ' · 余约 ' + seconds + ' 秒' : ''}`,
        );
        try {
          const expected = baseline.get(row.item.id) || '';
          if (expected !== row.item.content) throw Error('正文已更新，请重新打开。');
          const previousLayouts: string[] = [];
          const position = positions.get(row.key)!;
          for (let distance = 1; distance <= 3; distance++) {
            for (const index of [position - distance, position + distance]) {
              previousLayouts.push(layouts.get(picked[index]?.key) || '');
            }
          }
          const res = await window.yibiao!.technicalPlan.figureAction({
            projectId,
            workflowKind,
            nodeId: row.item.id,
            action: 'draw',
            url: row.url,
            title: row.title,
            paired: row.table && (kind === 'auto' || isDirected(kind)) ? true : undefined,
            expected,
            kind,
            previousLayouts,
            theme: theme || defaults?.figureTheme,
            direction: `针对原图「${row.title}」重绘。${direction}`,
          });
          if (!res.figure) throw Error('未返回配图');
          setUsage((prev) => ({
            tokens: prev.tokens + (res.usage?.tokens || 0),
            unknown: prev.unknown + (res.usage?.unknown || 0),
          }));
          layouts.set(row.key, res.figure.kind);
          setResults((prev) => ({
            ...prev,
            [row.key]: { figure: res.figure, originalTable: res.originalTable, signature },
          }));
        } catch (error) {
          setResults((prev) => ({
            ...prev,
            [row.key]: { signature, error: error instanceof Error ? error.message : '重绘失败' },
          }));
        }
      }
    } finally {
      setDrawingKey(undefined);
      setBusy('');
    }
  }
  async function apply() {
    setSaving(true);
    let count = 0;
    try {
      for (const row of ready) {
        const result = active(row.key)!;
        if (!result.keepTable && !(await allowReplacement(confirm, row, result.figure!, result.originalTable)))
          return;
      }
      for (const id of new Set(ready.map((row) => row.item.id))) {
        const rows = ready.filter((row) => row.item.id === id).reverse();
        const item = rows[0].item;
        let next = baseline.get(id) || '';
        if (next !== item.content) throw Error('正文已更新，请重新打开。');
        for (const row of rows) {
          const result = active(row.key)!;
          if (row.mermaid) {
            next = next.slice(0, row.start) + styleMermaid(row.block, palette, style) + next.slice(row.end);
            continue;
          }
          const fig =
            result.figure ||
            (
              await window.yibiao!.technicalPlan.figureAction({
                projectId,
                workflowKind,
                nodeId: id,
                url: row.url,
                title: row.title,
                action: 'restyle',
                expected: baseline.get(id) || '',
                theme: palette,
                style,
              })
            ).figure;
          if (!fig) throw Error('未返回配图');
          if (fig.kind === 'html') {
            next = next.slice(0,row.start) + row.block.replace(']('+row.url+')', ']('+fig.url+')') + next.slice(row.end);
            continue;
          }
          next = replaceFigure(next, row, result.keepTable ? { ...fig, paired: false } : fig, result.keepTable);
        }
        if (next === item.content) continue;
        await save(item, next);
        setBaseline((prev) => new Map(prev).set(id, next));
        count += rows.length;
      }
      showToast(count ? `已替换 ${count} 张配图` : '所选配图样式未变化', 'success');
      if (!pending.length) {
        setOpen(false);
        setSamples({});
      }
    } catch (error) {
      showToast(`已保存 ${count} 张。${error instanceof Error ? error.message : '保存失败'}`, 'error');
    } finally {
      setSaving(false);
    }
  }
  if (!list.length && !open) return null;
  const locked = !!busy || saving || editingBusy;
  return (
    <>
      <ContentToolAction tool="figures" disabled={disabled} onClick={start}>
        批量配图（{list.length}）
      </ContentToolAction>
      <AppDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSamples({});
        }}
        preventClose={locked}
        cardClassName="batch-figures"
        title="批量配图"
        description={
          local
            ? '勾选后在本地预览，确认替换才会写入正文。Visio、SVG、Mermaid 和有源文件的 HTML 图可统一主色与字体。'
            : '重新绘制会使用文本模型。Visio 保留原图型及可编辑格式，批量图型仅用于其他图片。'
        }
        actions={
          <>
            <button className="secondary-action" disabled={locked} onClick={() => setOpen(false)}>
              关闭
            </button>
            {busy ? (
              <button
                className="secondary-action"
                onClick={() => {
                  stop.current = true;
                }}
              >
                当前图完成后停止
              </button>
            ) : local ? (
              pending.length > waiting.length && (
                <button
                  className="secondary-action"
                  disabled={locked || disabled}
                  onClick={() =>
                    setSamples((prev) => Object.fromEntries(Object.entries(prev).filter(([, v]) => !v.error)))
                  }
                >
                  重试预览
                </button>
              )
            ) : (
              <button
                className="secondary-action"
                disabled={disabled || locked || !pending.length}
                onClick={() => void draw()}
              >
                {outdated
                  ? '按新参数重绘'
                  : Object.values(results).some((row) => !row.edited && row.signature)
                    ? '重试未完成'
                    : '开始重绘'}
                （{pending.length}）
              </button>
            )}
            <button
              className="primary-action"
              disabled={locked || disabled || !ready.length || !!waiting.length}
              onClick={() => void apply()}
            >
              确认替换（{ready.length}）
            </button>
          </>
        }
      >
        <div className="bid-figure-tools">
          <fieldset disabled={locked || disabled} className="batch-figure-options">
            <div className="batch-figure-modes" role="group" aria-label="批量操作">
              <button type="button" disabled={!redrawable.length} aria-pressed={!local} onClick={() => setLocal(false)}>
                <UpdateIcon />
                重新绘制
              </button>
              <button type="button" aria-pressed={local} onClick={() => setLocal(true)}>
                <MixerHorizontalIcon />
                本地换样式
              </button>
            </div>
            {!local && (
              <label>
                绘图类型
                <FigureOptions label="批量图型" value={kind} onChange={setKind} disabled={locked} />
              </label>
            )}
            <label>
              配色方案
              <select
                aria-label="批量配色"
                value={theme}
                onChange={(e) => {
                  setTheme(e.target.value);
                  setStyle((prev) => ({ ...prev, color: undefined }));
                }}
              >
                <option value="">项目配色</option>
                <PaletteOptions />
              </select>
            </label>
            {local ? (
              <>
                <FigureStyleFields
                  style={style}
                  svg={hasSvg}
                  mixed={mixed}
                  onChange={setStyle}
                  theme={(theme || defaults?.figureTheme) as FigureTheme}
                />
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => setSelected(eligible.map((row) => row.key))}
                >
                  全选可调整配图（{eligible.length}）
                </button>
              </>
            ) : (
              <label className="batch-figure-direction">
                <span>
                  重绘方向（可选）
                  <small>
                    {direction.length} / {directionLimit}
                  </small>
                </span>
                <textarea
                  value={direction}
                  placeholder="为所选图片补充统一要求，例如突出关键步骤、标明数据流向、简化节点文字。"
                  aria-label="批量重绘方向"
                  maxLength={directionLimit}
                  rows={6}
                  onChange={(e) => setDirection(e.target.value)}
                />
              </label>
            )}
          </fieldset>
          <div className="batch-figure-results">
            <fieldset disabled={locked} className="batch-figure-filter">
              <input
                type="search"
                placeholder="搜索章节或图题"
                aria-label="搜索章节或图题"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                className="secondary-action"
                disabled={!visible.length}
                onClick={() => setSelected([...new Set([...selected, ...visible.map((row) => row.key)])])}
              >
                全选筛选结果
              </button>
              <button className="secondary-action" disabled={!selected.length} onClick={() => setSelected([])}>
                清空选择
              </button>
            </fieldset>
            <div role="status">
              {busy || (
                <>
                  已选 <strong>{picked.length}</strong> 张 · {local ? '已预览' : '已生成'}{' '}
                  <strong>{ready.length}</strong> 张{!!waiting.length && ' · 正在排版…'}
                  {local && !picked.length && ' · 勾选图片查看样式'}
                </>
              )}
              {!!outdated && <span> · {outdated} 张预览已过期，请重新生成</span>}
              {usage.tokens > 0 && ' · ' + usage.tokens.toLocaleString() + ' Token'}
              {usage.unknown > 0 && ' · 部分用量未知'}
            </div>
            <div className="batch-figure-list">
              {!visible.length && (
                <p>{local && !eligible.length ? '当前没有可调整样式的配图。' : '未找到匹配图片。'}</p>
              )}
              {visible.map((row) => (
                <article key={row.key} data-format={row.format}>
                  <header>
                    <label>
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={selected.includes(row.key)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, row.key] : selected.filter((key) => key !== row.key),
                          )
                        }
                      />{' '}
                      {row.item.title} · 图 {row.index + 1} · {row.title}{local && row.format && !row.title.includes(row.format) && ' · ' + row.format}
                    </label>
                    {isLocalFigure(row.url) && (
                      <button
                        type="button"
                        className="secondary-action figure-edit-action"
                        disabled={disabled || locked}
                        onClick={() => void openEditor(row)}
                      >
                        <Pencil2Icon />
                        编辑图形
                      </button>
                    )}
                  </header>
                  <div>
                    {row.mermaid && !active(row.key)?.originalPreview ? (
                      <span>勾选后对照原图</span>
                    ) : <button
                      type="button"
                      aria-label={`查看原图 ${row.title}`}
                      onClick={() => setPreview({ src: active(row.key)?.originalPreview || row.url, title: '原图 · ' + row.title })}
                    >
                      <span className="figure-compare-label">原图</span>
                      <img loading="lazy" src={active(row.key)?.originalPreview || row.url} alt="原图" />
                    </button>}
                    {drawingKey === row.key ? (
                      <FigureDrawProgress key={row.key} kind={kind} redraw compact />
                    ) : imageUrl(row.key) ? (
                      <button
                        type="button"
                        aria-label={`查看${local ? '样式' : '重绘'}预览 ${row.title}`}
                        onClick={() =>
                          setPreview({
                            src: imageUrl(row.key)!,
                            title: (local ? '样式预览 · ' : '重绘预览 · ') + row.title,
                          })
                        }
                      >
                        <span className="figure-compare-label">
                          {active(row.key)?.edited ? '编辑后' : local ? '样式预览' : '重绘预览'}
                        </span>
                        <img src={imageUrl(row.key)} alt={local ? '样式预览' : '重绘预览'} />
                      </button>
                    ) : (
                      <span>
                        {active(row.key)?.error ||
                          (local
                            ? selected.includes(row.key)
                              ? '正在预览…'
                              : '勾选后预览'
                            : results[row.key]?.figure
                              ? '参数已更改'
                              : '待重绘')}
                      </span>
                    )}
                  </div>
                  {active(row.key)?.edited && (
                    <small className="svg-status">已单独编辑，批量参数不会覆盖这张预览。</small>
                  )}
                  {!!active(row.key)?.notices?.length && (
                    <p className="svg-status">{active(row.key)?.notices?.join('。')}</p>
                  )}
                  {!!active(row.key)?.figure?.notices?.length && (
                    <p className="svg-status">{active(row.key)?.figure?.notices?.join('。')}</p>
                  )}
                  {active(row.key)?.figure && (
                    <button
                      className="secondary-action"
                      disabled={locked}
                      onClick={() => setResults((prev) => ({ ...prev, [row.key]: {} }))}
                    >
                      放弃这张预览
                    </button>
                  )}
                </article>
              ))}
            </div>
          </div>
          {preview && <BidImageViewer {...preview} onClose={() => setPreview(null)} />}
        </div>
      </AppDialog>
      {editing && (
        <AppDialog
          open
          onOpenChange={(next) => {
            if (!next) setEditing(undefined);
          }}
          title="编辑图形"
          description="在本地修改这张图。应用后返回批量预览，确认替换后才写入正文。"
          preventClose={editingBusy}
          cardClassName="bid-figure-dialog"
        >
          <div className="bid-figure-tools">
            <FigureStudio
              initial={editing.initial}
              embedded={!!editing.row.originalKey}
              history={editing.history}
              preview={previewDraft}
              busy={editingBusy || disabled}
              apply={(data) => void stageDraft(data)}
              cancel={() => setEditing(undefined)}
              batch
            />
          </div>
        </AppDialog>
      )}
    </>
  );
}
