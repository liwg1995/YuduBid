import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, SymbolIcon } from '@radix-ui/react-icons';
import { PreferenceRow } from './PreferenceRows';
import type { ModelPreset, TextModelPresetConfig, TextModelRouting } from '../../../shared/types/config';

interface Props {
  value: TextModelRouting;
  models: ModelPreset<TextModelPresetConfig>[];
  activeId: string;
  providerLabel: (provider: TextModelPresetConfig['provider']) => string;
  onChange: (value: TextModelRouting) => void;
}

export default function TextModelRoutingSettings({ value, models, activeId, providerLabel, onChange }: Props) {
  const backups = value.backup_ids.map(id => models.find(model => model.id === id)).filter((model): model is ModelPreset<TextModelPresetConfig> => Boolean(model) && model?.id !== activeId);
  const remaining = models.filter(model => model.id !== activeId && !backups.some(backup => backup.id === model.id));
  const reorder = (id: string, direction: number) => {
    const ids = backups.map(model => model.id);
    const index = ids.indexOf(id);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= ids.length) return;
    [ids[index], ids[next]] = [ids[next], ids[index]];
    onChange({ ...value, backup_ids: ids });
  };
  return <div className="settings-model-routing">
    <PreferenceRow title="文本模型自动切换" icon={<SymbolIcon className="pref-violet" />}
      description="默认模型请求失败时，按优先级尝试备用模型。" checked={value.enabled}
      onChange={enabled => onChange({ ...value, enabled })} />
    {value.enabled && <div className="settings-routing-details">
      <div className="settings-routing-heading"><div><strong>备用模型</strong><p>勾选允许使用的模型，上移或下移调整优先级。</p></div><span className="settings-routing-count">已选 {backups.length} 个</span></div>
      <div className="settings-routing-primary"><span>默认优先</span><strong>{models.find(model => model.id === activeId)?.name || models.find(model => model.id === activeId)?.config.model_name || '当前默认模型'}</strong></div>
      {models.length <= 1 && <p>请先在“文本模型”中添加其他模型。</p>}
      <div className="settings-routing-list" role="region" aria-label="备用模型列表" tabIndex={0}>
      {[...backups, ...remaining].map(model => {
        const index = backups.findIndex(backup => backup.id === model.id);
        const selected = index >= 0;
        return <div className={`settings-routing-model${selected ? ' is-selected' : ''}`} key={model.id}>
          <label><input type="checkbox" checked={selected} onChange={event => onChange({ ...value, backup_ids: event.target.checked ? [...backups.map(backup => backup.id), model.id] : backups.filter(backup => backup.id !== model.id).map(backup => backup.id) })} /><span className="settings-routing-check" aria-hidden="true">{selected && <svg viewBox="0 0 16 16" fill="none"><path d="m3.5 8 3 3 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span><span className="settings-routing-identity"><strong>{model.name || model.config.model_name}</strong><small>{model.name && model.name !== model.config.model_name ? `${model.config.model_name} · ` : ''}{providerLabel(model.config.provider)}</small></span></label>
          <div className="settings-routing-order">{selected ? <><span className="settings-routing-rank">备用 {index + 1}</span><button type="button" className="inline-action" aria-label={`上移 ${model.name || model.config.model_name}`} title="上移" disabled={index === 0} onClick={() => reorder(model.id, -1)}><ArrowUpIcon /></button><button type="button" className="inline-action" aria-label={`下移 ${model.name || model.config.model_name}`} title="下移" disabled={index === backups.length - 1} onClick={() => reorder(model.id, 1)}><ArrowDownIcon /></button></> : <span className="settings-routing-unused">未选用</span>}</div>
        </div>;
      })}
      </div>
      {!backups.length && models.length > 1 && <p className="settings-routing-empty">勾选后，默认模型失败时才会自动切换。</p>}
      <p className="settings-routing-disclosure-note">请求资料会发送至选中的备用服务，请仅选择你认可的模型。</p>
      <details className="settings-routing-rules">
        <summary><ChevronDownIcon aria-hidden="true" />切换规则</summary>
        <dl>
          <dt>重试</dt><dd>优先使用默认模型。短暂故障会先重试，再按顺序尝试备用模型，跳过能力不足的模型。最多尝试 3 个模型、合计 5 次请求。</dd>
          <dt>冷却</dt><dd>1 分钟内连续失败两次后暂停 1 分钟，鉴权或额度异常时暂停 10 分钟。遇到限流时按服务端要求等待。</dd>
          <dt>恢复</dt><dd>冷却结束后，用一次实际请求验证默认模型。成功后自动回切，失败则重新冷却。切换只影响当前请求，默认设置保持不变。</dd>
          <dt>适用范围</dt><dd>指定模型的任务和连接检测不自动切换。停止任务也会停止重试。</dd>
        </dl>
      </details>
    </div>}
  </div>;
}
