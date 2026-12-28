import { useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import type { ContentFailureKind } from '../../../shared/utils/planChapters.mjs';
import type { ContentGenerationOptions } from '../types';
import { VisioKindPicker } from './VisioSettingsFields';
import FigureOptions from './FigureOptions';
import './contentRetryDialog.css';

type SvgMode = NonNullable<ContentGenerationOptions['svgMode']>;
export type RetryMode = 'text' | 'figure' | 'full';
export interface RetryRow {
  id: string;
  title: string;
  reason: string;
  kind: ContentFailureKind;
  updatedAt?: string;
  previousFigure?: ContentGenerationOptions['singleFigure'];
}
export type RetryItem = Pick<RetryRow, 'id' | 'kind' | 'updatedAt'> & { svgMode?: SvgMode; visioMode?:ContentGenerationOptions['visioMode'] };
export const fullGenerationWarning = '将继续生成未完成的正文，并按配置执行全文审计、字数调整和配图等步骤。已生成的其他章节也可能被修改。';
const isFigure = (row: RetryRow) => row.kind !== 'text' && row.kind !== 'validation';

export function retryLabel(rows: RetryRow[]) {
  if (rows.every(isFigure)) return '重试失败配图';
  if (rows.every(row => row.kind === 'text')) return '重试失败正文';
  return '处理失败小节';
}

export default function ContentRetryDialog({ rows, defaultMode, busy, onCancel, onLocate, onConfirm }: {
  rows: RetryRow[];
  defaultMode?: SvgMode;
  busy: boolean;
  onCancel: () => void;
  onLocate: (id: string) => void;
  onConfirm: (mode: RetryMode, items: RetryItem[]) => void;
}) {
  const figures = rows.filter(isFigure);
  const text = rows.filter(row => row.kind === 'text');
  const validation = rows.filter(row => row.kind === 'validation');
  const [mode, setMode] = useState<RetryMode>(figures.length ? 'figure' : text.length ? 'text' : 'full');
  const [selected, setSelected] = useState(() => new Set(rows.map(row => row.id)));
  const [visioLayouts,setVisioLayouts] = useState<Record<string, ContentGenerationOptions['visioMode']>>(()=>Object.fromEntries(
    figures.filter(row=>row.kind==='visio').map(row=>[row.id,row.previousFigure?.format==='visio' ? row.previousFigure.kind : 'auto']),
  ));
  const [layouts, setLayouts] = useState<Record<string, SvgMode>>(() => Object.fromEntries(
    figures.filter(row => row.kind === 'svg').map(row => [row.id,
      row.previousFigure?.format==='svg' ? row.previousFigure.kind : row.reason.includes('拓扑连接缺少正文依据') ? 'cards' : defaultMode || 'auto']),
  ));
  const visible = mode === 'figure' ? figures : mode === 'text' ? text : [];
  const checked = visible.filter(row => selected.has(row.id));
  const select = (targets: RetryRow[], include: boolean) => setSelected(previous => {
    const next = new Set(previous);
    for (const { id } of targets) {
      if (include) next.add(id);
      else next.delete(id);
    }
    return next;
  });
  const topology = visible.some(row => row.kind === 'svg' && !row.previousFigure && row.reason.includes('拓扑连接缺少正文依据'));
  const submit = () => onConfirm(mode, checked.map(({ id, kind, updatedAt }) => ({
    id, kind, updatedAt, visioMode:kind==='visio' ? visioLayouts[id] : undefined, svgMode:kind === 'svg' ? layouts[id] : undefined,
  })));
  const info = mode === 'full' ? fullGenerationWarning : mode === 'figure'
    ? '只为勾选的小节补图，保留原有文字。跳过全文审计、字数调整和版式补写。补图后请复核分页。'
    : '只重写勾选的小节，成功后才替换原文。跳过配图、全文审计、字数调整和版式补写。重写后请复核全文一致性、篇幅和分页。';

  return <AppDialog open title="处理失败小节" cardClassName="content-retry-dialog"
    description={info} preventClose={busy}
    onOpenChange={open => { if (!open) onCancel(); }}
    actions={<>
      <button className="secondary-action" type="button" onClick={onCancel} disabled={busy}>取消</button>
      <button className="primary-action" type="button" onClick={submit} disabled={busy || (mode !== 'full' && !checked.length)}>
        {mode === 'full' ? '确认继续完整生成' : `确认${mode === 'figure' ? '补图' : '重写'}（${checked.length} 节）`}
      </button>
    </>}>
    <div className="content-retry-modes" role="group" aria-label="处理范围">
      {!!figures.length && <button type="button" aria-pressed={mode === 'figure'} disabled={busy} onClick={() => setMode('figure')}>重试失败配图（{figures.length}）</button>}
      {!!text.length && <button type="button" aria-pressed={mode === 'text'} disabled={busy} onClick={() => setMode('text')}>重试失败正文（{text.length}）</button>}
      <button type="button" aria-pressed={mode === 'full'} disabled={busy} onClick={() => setMode('full')}>继续完整生成</button>
    </div>
    {topology && <p className="content-retry-info">原文缺少拓扑连线依据的小节已预选<strong>要点卡片图</strong>，可逐节更换图型。</p>}
    <div className="content-retry-list" key={mode}>
      {visible.length > 1 && <label>
        <input type="checkbox" checked={checked.length === visible.length} disabled={busy}
          onChange={event => select(visible, event.target.checked)} />
        全选（{checked.length} / {visible.length}）
      </label>}
      {visible.map(row => <div className="content-retry-row" key={row.id}>
        <label>
          <input type="checkbox" checked={selected.has(row.id)} disabled={busy} onChange={event => select([row], event.target.checked)} />
          <span><strong>{row.id}　{row.title}</strong><small>{row.reason}</small>
          </span>
        </label>
        {row.kind === 'visio' && <VisioKindPicker label={row.id + ' 本次 Visio 图型'} value={visioLayouts[row.id]}
          onChange={kind=>setVisioLayouts(prev=>({...prev,[row.id]:kind}))} disabled={busy || !selected.has(row.id)}/>}
        {row.kind === 'svg' && <FigureOptions label={row.id + ' 本次 SVG 图型'} value={layouts[row.id]}
          onChange={svgMode => setLayouts(prev => ({ ...prev, [row.id]:svgMode }))} disabled={busy || !selected.has(row.id)} />}
      </div>)}
      {!!validation.length && <div className="content-retry-validation">
        已有图片需要核对，点击小节后请在「配图与版本」中修复，避免重复插图。
        {validation.map(row => <button key={row.id} type="button" disabled={busy} className="secondary-action" onClick={() => onLocate(row.id)}>
          {row.id}　{row.title}
        </button>)}
      </div>}
    </div>
  </AppDialog>;
}
