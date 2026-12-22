import { useEffect, useState } from 'react';
import type { OutlineItem } from '../../../shared/types';
import './chapterModels.css';

type Choices = { entries: { id: string; label: string; disabled: boolean }[]; defaultName?: string; failed?: boolean };
type Selection = { value?: string; disabled?: boolean; onChange: (id: string) => void };

export function useChapterModels() {
  const [choices, setChoices] = useState<Choices>();
  useEffect(() => {
    let cancelled = false;
    window.yibiao?.config.load().then(config => {
      if (cancelled) return;
      const entries = (config.text_model_presets?.entries || []).map(({ id, name, config: profile }) => {
        const model = profile.model_name || '未配置模型';
        const label = name && name !== model ? name + ' · ' + model : model;
        return { id, label, disabled: !profile.model_name?.trim() || !profile.base_url?.trim() };
      });
      setChoices({entries, defaultName: config.model_name});
    }).catch(() => { if (!cancelled) setChoices({ entries: [], failed: true }); });
    return () => { cancelled = true; };
  }, []);
  return choices;
}

export function ChapterModelSelect({choices, value, onChange, disabled}: Selection & { choices?: Choices }) {
  const selected = choices?.entries.find(row => row.id === value);
  const inherit = '跟随默认' + (choices?.defaultName ? ' · ' + choices.defaultName : '');
  return <select aria-label="本节正文模型" title={selected?.label || (value ? '请检查模型预设' : inherit)}
    value={value || ''} disabled={disabled || !choices} onChange={event => onChange(event.target.value)}>
    <option value="">{inherit}</option>
    {value && !selected && <option value={value} disabled>{!choices ? '正在读取…' : '原预设不可用，请重新选择'}</option>}
    {choices?.entries.map(row => <option key={row.id} value={row.id} disabled={row.disabled}>{row.label}</option>)}
  </select>;
}

export function SingleChapterModel(props: Selection) {
  const choices = useChapterModels();
  return <div className="chapter-model-field">
    <label>本节正文模型<ChapterModelSelect {...props} choices={choices}/></label>
    <small>{choices?.failed ? '读取模型配置失败，请重新打开。' : '仅本次重写生效。指定后不自动切换模型。'}</small>
  </div>;
}

interface Props {
  items: OutlineItem[];
  initialId?: string;
  disabled: boolean;
  value?: Record<string,string>;
  onChange: (value: Record<string,string>) => void;
}

export default function ChapterModels({items, initialId, disabled, value, onChange}: Props) {
  const choices = useChapterModels();
  const [id, setId] = useState(initialId);
  const [query, setQuery] = useState('');
  const assigned = items.filter(row => value?.[row.chapterKey || row.id]);
  const unavailable = choices && !choices.failed && assigned.some(row =>
    !choices.entries.some(entry => !entry.disabled && entry.id === value?.[row.chapterKey || row.id]));
  const filter = query.trim().toLowerCase();
  const visible = filter ? items.filter(row => (row.id+' '+row.title).toLowerCase().includes(filter)) : items;
  const current = visible.find(row => row.id === id) || visible[0];
  const key = current?.chapterKey || current?.id;
  function choose(modelId: string) {
    const next = {...value};
    if (modelId) next[key] = modelId;
    else delete next[key];
    onChange(next);
  }
  return <details className="content-generation-config-row chapter-model-settings">
    <summary><strong>分节正文模型</strong> · {assigned.length ? '已指定 '+assigned.length+' 节' : '全部跟随默认'}
      {unavailable && <small role="alert"> · 部分预设已失效，请重新选择</small>}
    </summary>
    <div className="chapter-model-field">
      {items.length > 12 && <input type="search" aria-label="搜索模型配置章节" placeholder="搜索章节编号或标题"
        value={query} onChange={e => setQuery(e.target.value)}/>}
      {current ? <>
        <label>章节<select aria-label="选择模型配置章节" value={current.id} onChange={e => setId(e.target.value)}>
          {visible.map(row => <option key={row.id} value={row.id}>
            {value?.[row.chapterKey || row.id] ? '已指定 · ' : ''}{row.id} {row.title}
          </option>)}
        </select></label>
        <label>正文模型<ChapterModelSelect choices={choices} value={value?.[key]} onChange={choose} disabled={disabled}/></label>
      </> : <small>没有匹配的章节</small>}
      <small>{choices?.failed ? '读取模型配置失败，请重新打开。' :
        choices && !choices.entries.some(entry => !entry.disabled) ? '请先在设置中配置文本模型。' :
        '指定后，本节编排和正文只用所选模型。其他章节与配图沿用全局设置。'}</small>
    </div>
  </details>;
}
