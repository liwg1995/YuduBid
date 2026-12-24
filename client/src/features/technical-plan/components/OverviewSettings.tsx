import { useState } from 'react';
import type { OutlineItem } from '../../../shared/types';
import { overviewWords } from '../../../shared/utils/planChapters.mjs';
import type { ContentGenerationOptions } from '../types';
import './overviewSettings.css';

type Overrides = NonNullable<ContentGenerationOptions['overviewOverrides']>;
interface Props {
  items: OutlineItem[];
  initialId?: string;
  single?: boolean;
  disabled: boolean;
  value?: Overrides;
  onChange: (value:Overrides) => void;
}

export default function OverviewSettings({items, initialId, single, disabled, value, onChange}: Props) {
  const [id,setId] = useState(initialId);
  const item = items.find(entry=>entry.id===id) || items[0];
  if (!item) return null;
  const key = item.chapterKey || item.id;
  const current = value?.[key] || {};
  const skipped = items.filter(row=>value?.[row.chapterKey || row.id]?.skip).length;
  const toggleAll = () => {
    const next = {...value};
    for (const row of items) {
      const id = row.chapterKey || row.id;
      if (skipped < items.length) next[id] = {...next[id], skip:true};
      else {
        const {skip, ...previous} = next[id];
        if (previous.regular || previous.words != null || previous.table != null || previous.figure != null) next[id] = previous;
        else delete next[id];
      }
    }
    onChange(next);
  };
  const update = (patch?:Overrides[string]) => {
    const next = {...value};
    const entry = patch && {...current,...patch};
    if (entry && (entry.skip || entry.regular || entry.words != null || entry.table != null || entry.figure != null)) next[key] = entry;
    else delete next[key];
    onChange(next);
  };
  const media = (field:'table'|'figure', title:string, on:string, off:string) => <label>{title}
    <select aria-label={'概述'+title} value={current[field] == null ? '' : String(current[field])} disabled={disabled}
      onChange={e=>update({[field]:e.target.value ? e.target.value==='true' : undefined})}>
      <option value="">默认{off}</option><option value="true">{on}</option><option value="false">{off}</option>
    </select>
  </label>;
  const controls = <div className="overview-fields">
    <div className="overview-fields-hint">
      <small>{single ? '设置仅用于当前章节。' : '可逐节设置，子章节独立生成。'}概述优先一段，最多两段。</small>
      {!single && <button type="button" className="secondary-action" disabled={disabled} onClick={toggleAll}>
        {skipped === items.length ? '取消全部留空' : '全部设为空'}
      </button>}
    </div>
    {!single && <select aria-label="选择概述章节" value={item.id} disabled={disabled} onChange={e=>setId(e.target.value)}>
      {items.map(row=><option key={row.id} value={row.id}>{row.id} {row.title}{value?.[row.chapterKey || row.id]?.skip ? ' · 为空' : value?.[row.chapterKey || row.id] ? ' · 已设置' : ''}</option>)}
    </select>}
    <div className="overview-fields-row">
      <label>写法
        <select aria-label="本节写法" value={current.skip ? 'skip' : current.regular ? 'regular':'overview'} disabled={disabled}
          onChange={e=>update({skip:e.target.value==='skip',regular:e.target.value==='regular'})}>
          <option value="overview">概述</option><option value="regular">普通正文</option><option value="skip">为空</option>
        </select>
      </label>
      {current.skip ? <small>只保留标题，正文留空。{item.content?.trim() ? '执行时将清空本节已有内容。' : ''}</small> : current.regular ? <small>按普通章节的全局字数和图表策略生成。</small> : <>
        <label>字数<input type="number" min={1} max={5000} aria-label="概述字数" placeholder={String(overviewWords)}
          disabled={disabled} value={current.words ?? ''} onChange={e=>update({words:e.target.value ? Number(e.target.value) : undefined})}/></label>
        {!single && media('figure','配图','矢量图','不配图')}
        {media('table','表格','配表','不加表')}
      </>}
    </div>
    {value?.[key] && <button type="button" className="secondary-action" disabled={disabled} onClick={()=>update()}>恢复本节默认</button>}
  </div>;
  if (single) return controls;
  return <details className="content-generation-config-row overview-settings">
    <summary><strong>概述与上级目录</strong> · {items.length} 节 <small>{skipped ? ' · '+skipped+' 节为空，仅保留标题' : '默认约 500 字，不配图、不加表'}</small></summary>
    {controls}
  </details>;
}
