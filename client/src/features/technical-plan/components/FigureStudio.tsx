import { useEffect, useId, useMemo, useState } from 'react';
import { ArrowUpIcon, ArrowDownIcon, PlusIcon, TrashIcon } from '@radix-ui/react-icons';
import type { FigureDraft, FigureItem, FigureResponse } from '../../../shared/types/figure';
import FigureStyleFields from './FigureStyleFields';
import FigureOptions from './FigureOptions';
import {
  directedKinds,
  figureItemLimits,
  isSoftwareKind,
  softwareFigures,
} from '../../../shared/utils/softwareFigures.mjs';
import FigureLightbox from './FigureLightbox';
import { highlightFigure } from './figurePreview';

interface EditState {
  draft: FigureDraft;
  active: number;
}

interface Props {
  initial: FigureDraft;
  history?: FigureResponse['history'];
  preview: (draft: FigureDraft) => Promise<FigureResponse>;
  apply: (draft: FigureDraft) => void;
  busy: boolean;
  batch?: boolean;
  embedded?: boolean;
  cancel: () => void;
}
export function isDirected(kind: string) {
  return directedKinds.includes(kind);
}
export default function FigureStudio({
  initial,
  history = [],
  preview,
  apply,
  busy,
  cancel,
  batch,
  embedded,
}: Props) {
  const [past, setPast] = useState<EditState[]>([]);
  const [future, setFuture] = useState<EditState[]>([]);
  const [draft, setDraft] = useState(initial);
  const [active, setActive] = useState(0);
  const [large, setLarge] = useState(false);
  const [proof, setProof] = useState<{ draft: FigureDraft; result: FigureResponse }>();
  const [highlight, setHighlight] = useState(true);
  const limitId = useId();
  const result = proof?.result;
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(true);
  const { items, kind } = draft;
  const row = items[active];
  const directed = isDirected(kind);
  const software = isSoftwareKind(kind) ? softwareFigures[kind] : undefined;
  const decisions = kind === 'activity' || kind === 'bpmn';
  function withDefaults(type: string, item: FigureItem) {
    if (!isSoftwareKind(type)) return item;
    const next = { ...item };
    for (const { key, choices } of softwareFigures[type].fields) {
      if (choices && !choices.includes(next[key] || '')) next[key] = choices[0];
    }
    return next;
  }
  const { min, max } = figureItemLimits(kind);
  const itemName = draft.legacy
    ? '文字'
    : kind === 'state'
      ? '转换'
      : kind === 'useCase'
        ? '用例'
        : directed
          ? '连线'
          : '节点';
  const unit = directed ? '条' : kind === 'state' ? '次' : '个';
  const limitHint =
    items.length >= max ? `已达上限，最多 ${max} ${unit}${itemName}。删至 ${max - 1} ${unit}后可新增。` : '';
  // 重新排版期间仍显示上次有效图。增删和换序时按原条目定位，避免高亮错误的行。
  const oldIndex = row && proof?.draft.items.indexOf(row);
  const previewIndex =
    proof?.draft.kind !== kind || problem
      ? -1
      : oldIndex !== undefined && oldIndex >= 0
        ? oldIndex
        : proof.draft.items.length === items.length
          ? active
          : -1;
  const image = useMemo(
    () => (highlight ? highlightFigure(result?.preview, previewIndex) : result?.preview),
    [highlight, result?.preview, previewIndex],
  );
  useEffect(() => {
    if (import.meta.env.DEV && !draft.legacy)
      console.debug('[图稿编辑] 条目限制', {
        kind,
        count: items.length,
        min,
        max,
        canAdd: !busy && items.length < max,
      });
  }, [kind, items.length, min, max, busy, draft.legacy]);
  useEffect(() => {
    let alive = true;
    setPending(true);
    const timer = setTimeout(() => {
      preview(draft)
        .then((res) => {
          if (alive) {
            setProof({ draft, result: res });
            setProblem('');
          }
        })
        .catch((e) => {
          if (alive) {
            setProblem(e instanceof Error ? e.message : '排版失败');
          }
        })
        .finally(() => {
          if (alive) setPending(false);
        });
    }, 210);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [draft, preview]);
  function change(patch: Partial<FigureDraft>) {
    setPast((prev) => [...prev.slice(-79), { draft, active }]);
    setFuture([]);
    setDraft({ ...draft, ...patch });
  }
  function go(next: EditState[], previous: EditState[], redo = false) {
    const value = next[next.length - 1];
    if (!value) return;
    (redo ? setFuture : setPast)(next.slice(0, -1));
    (redo ? setPast : setFuture)([...previous, { draft, active }]);
    setDraft(value.draft);
    setActive(value.active);
  }
  function edit(patch: Partial<FigureItem>) {
    change({
      items: items.map((item, i) => {
        if (i === active) return { ...item, ...patch };
        if (patch.label !== undefined && row.label) {
          if (software && item.target === row.label) return { ...item, target: patch.label };
          if (kind === 'hierarchy' && item.parent === row.label) return { ...item, parent: patch.label };
          if (kind === 'mesh')
            return { ...item, links: item.links?.map((v) => (v === row.label ? patch.label! : v)) };
        }
        return item;
      }),
    });
  }
  function move(by: number) {
    const next = [...items];
    const at = active + by;
    [next[active], next[at]] = [next[at], next[active]];
    change({ items: next });
    setActive(at);
  }
  function input(name: string, key: Exclude<keyof FigureItem, 'links'>, maxLength = 8) {
    return (
      <label>
        {name}
        <input
          aria-label={name}
          value={row[key] || ''}
          maxLength={maxLength}
          onChange={(e) =>
            edit({
              [key]: e.target.value,
              ...(decisions && key === 'detail' && !e.target.value.trim() && { target: '' }),
            })
          }
        />
      </label>
    );
  }
  return (
    <div className="svg-studio">
      <section className="svg-proof">
        <div className="svg-studio-bar">
          <strong>本地预览</strong>
          <label className="svg-highlight" title="仅在编辑预览中高亮，不会写入图片">
            <input type="checkbox" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} />
            高亮{itemName} {String(active + 1).padStart(2, '0')}
          </label>
          <button
            className="secondary-action"
            disabled={!past.length || busy}
            onClick={() => go(past, future)}
          >
            撤销
          </button>
          <button
            className="secondary-action"
            disabled={!future.length || busy}
            onClick={() => go(future, past, true)}
          >
            重做
          </button>
          <button
            className="secondary-action"
            disabled={busy || draft === initial}
            onClick={() => {
              change(initial);
              setActive(0);
            }}
          >
            恢复原图
          </button>
        </div>
        <button
          className="svg-proof-paper"
          aria-label="放大编辑预览"
          disabled={!result?.preview}
          onClick={() => setLarge(true)}
        >
          {image ? <img src={image} alt={draft.title} /> : <span>填写图稿后显示预览</span>}
        </button>
        {large && image && <FigureLightbox src={image} title={draft.title} onClose={() => setLarge(false)} />}
        <div role="status" className="svg-status" data-error={!!problem}>
          {pending
            ? '正在排版…'
            : (problem && (result?.preview ? problem + '（显示上次有效预览）' : problem)) ||
              result?.notices?.join('。') ||
              (batch ? '可点击放大。应用后仍需确认替换。' : '可点击放大。应用后仍需保存章节修改。')}
        </div>
      </section>
      <fieldset className="svg-inspector" disabled={busy}>
        {!!history.length && (
          <label>
            历史图稿
            <select
              aria-label="历史图稿"
              value=""
              onChange={(e) => {
                const item = history[Number(e.target.value)];
                if (item) {
                  change(item.draft);
                  setActive(0);
                }
              }}
            >
              <option value="" disabled>
                选择旧版预览，应用后才替换
              </option>
              {history.map((item, i) => (
                <option key={i} value={i}>
                  {new Date(item.savedAt).toLocaleString()} · {item.draft.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          图题
          <input
            aria-label="图稿标题"
            readOnly={embedded}
            title={embedded ? '沿用原稿的 Word 图题' : undefined}
            value={draft.title}
            maxLength={32}
            onChange={(e) => change({ title: e.target.value })}
          />
        </label>
        {draft.legacy && (
          <div className="svg-original-text">
            <strong>原图文字（{draft.legacyText?.length || 0}）</strong>
            <small className="svg-status">保留原版式和连线。按原图中的文字逐行修改。</small>
            {draft.legacyText?.map((value, index) => (
              <label key={index}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <input
                  aria-label={'原图文字 ' + (index + 1)}
                  onFocus={() => setActive(index)}
                  value={value}
                  maxLength={Math.max(64, initial.legacyText?.[index]?.length || 0)}
                  onChange={(event) =>
                    change({
                      legacyText: draft.legacyText?.map((t, i) => (i === index ? event.target.value : t)),
                    })
                  }
                />
              </label>
            ))}
          </div>
        )}
        {!draft.legacy && (
          <>
            <label>
              图型
              <FigureOptions
                label="编辑图型"
                manual
                value={kind}
                disabled={busy}
                onChange={(kind) =>
                  change({
                    kind,
                    items: items.map((item) => withDefaults(kind, item)),
                    paired: isDirected(kind) && draft.paired,
                  })
                }
              />
            </label>
            {software?.subject && (
              <label>
                {software.subject}
                <input
                  aria-label={software.subject}
                  value={draft.subject || ''}
                  maxLength={16}
                  onChange={(e) => change({ subject: e.target.value })}
                />
              </label>
            )}
            {software?.note && <small className="svg-status">{software.note}</small>}
            <div className="svg-studio-bar">
              <strong>
                {itemName} {items.length} / {max}
              </strong>
              <button
                type="button"
                className="secondary-action"
                disabled={items.length >= max}
                aria-describedby={limitHint ? limitId : undefined}
                title={limitHint || `新增${itemName}，还可添加 ${max - items.length} ${unit}`}
                onClick={() => {
                  change({ items: [...items, withDefaults(kind, { label: '', detail: '' })] });
                  setActive(items.length);
                }}
              >
                <PlusIcon />
                新增
              </button>
              <button
                type="button"
                className="secondary-action"
                aria-label="上移"
                disabled={!active}
                onClick={() => move(-1)}
              >
                <ArrowUpIcon />
              </button>
              <button
                type="button"
                className="secondary-action"
                aria-label="下移"
                disabled={active === items.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDownIcon />
              </button>
              <button
                type="button"
                aria-label="删除当前项"
                className="danger-action"
                disabled={items.length <= min}
                title={items.length <= min ? `至少保留 ${min} ${unit}${itemName}` : '删除当前项'}
                onClick={() => {
                  change({
                    items: items
                      .filter((_, i) => i !== active)
                      .map((item) =>
                        software && item.target === row.label ? { ...item, target: '' } : item,
                      ),
                  });
                  setActive(Math.max(0, active - 1));
                }}
              >
                <TrashIcon />
              </button>
            </div>
            {limitHint && (
              <small id={limitId} className="svg-status svg-limit" role="status">
                {limitHint}
              </small>
            )}
            <select
              aria-label="选择编辑项"
              value={active}
              onChange={(e) => setActive(Number(e.target.value))}
            >
              {items.map((item, i) => (
                <option key={i} value={i}>
                  {String(i + 1).padStart(2, '0')} · {item.label || '未命名'}
                </option>
              ))}
            </select>
            {software?.fields.map(({ key, label, max, choices, reference }) => {
              if (reference && decisions && !row.detail) return null;
              if (
                ['er', 'umlClass', 'deployment'].includes(kind) &&
                (key === 'relation' || key === 'verb') &&
                !row.target
              )
                return null;
              if (!choices && !reference)
                return (
                  <div key={key} className="svg-software-field">
                    {input(label, key, max)}
                  </div>
                );
              const list =
                choices ||
                items
                  .filter((item, i) => i !== active && !!item.label && (!decisions || i !== active + 1))
                  .map((item) => item.label);
              return (
                <label key={key}>
                  {label}
                  <select
                    aria-label={label}
                    value={row[key] || choices?.[0] || ''}
                    onChange={(e) => edit({ [key]: e.target.value })}
                  >
                    {reference && <option value="">{decisions ? '结束' : '无'}</option>}
                    {row[key] && !list.includes(row[key]!) && (
                      <option disabled value={row[key]}>
                        请重新选择
                      </option>
                    )}
                    {[...new Set(list)].map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            {directed && (
              <>
                {!software && (
                  <div className="svg-ends">
                    {input('发送方', 'from', 16)}
                    {input('接收方', 'to', 16)}
                  </div>
                )}
                <div className="svg-studio-bar">
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() =>
                      edit({ from: row.to, to: row.from, fromType: row.toType, toType: row.fromType })
                    }
                  >
                    反转方向
                  </button>
                  <label className="svg-pair">
                    <input
                      type="checkbox"
                      checked={!!draft.paired}
                      onChange={(e) => change({ paired: e.target.checked })}
                    />
                    逐线说明表
                  </label>
                </div>
              </>
            )}
            {!software && (
              <>
                {input(
                  directed ? '数据项' : kind === 'branch' && active > 0 ? '分支条件' : '节点名称',
                  'label',
                )}
                {input(
                  ['bars', 'trend', 'share'].includes(kind)
                    ? '原文数值及单位'
                    : directed
                      ? '数据内容'
                      : '说明',
                  'detail',
                  20,
                )}
                {kind === 'swimlane' && input('责任方', 'owner')}
                {kind === 'hierarchy' && input('上级名称（根节点留空）', 'parent')}
                {kind === 'gantt' && input('原文起止区间', 'period', 24)}
                {['matrix', 'mesh'].includes(kind) && (
                  <label>
                    {kind === 'matrix' ? '关联列' : '连接节点'}（用顿号分隔）
                    <input
                      aria-label="关联名称"
                      value={row.links?.join('、') || ''}
                      onChange={(e) => edit({ links: e.target.value ? e.target.value.split(/[、,，]/) : [] })}
                    />
                  </label>
                )}
              </>
            )}
          </>
        )}
        <details className="svg-style-fold">
          <summary>编辑样式 · 风格、配色、字体{!embedded && '与图题'}</summary>
          <FigureStyleFields
            embedded={embedded}
            legacy={draft.legacy}
            style={draft.style}
            onChange={(style) => change({ style })}
            theme={draft.theme}
            onTheme={(theme) => change({ theme, style: { ...draft.style, color: undefined } })}
          />
        </details>
      </fieldset>
      <div className="svg-studio-foot">
        <small>{embedded ? '本地编辑 · 保留原图位置和 Word 图题' : '编辑与预览不调用模型'}</small>
        <button className="secondary-action" disabled={busy} onClick={cancel}>
          取消编辑
        </button>
        <button
          className="primary-action"
          disabled={busy || pending || !!problem || proof?.draft !== draft || !result?.preview}
          onClick={() => apply(draft)}
        >
          应用图稿
        </button>
      </div>
    </div>
  );
}
