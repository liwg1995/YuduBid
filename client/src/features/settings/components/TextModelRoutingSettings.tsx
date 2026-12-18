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
    <label className="settings-row">
      <div className="settings-row-copy"><strong>文本模型自动切换</strong><span>默认模型请求失败时，按你设置的顺序使用备用模型。</span></div>
      <span className="settings-switch-control"><input type="checkbox" checked={value.enabled} onChange={event => onChange({ ...value, enabled: event.target.checked })} /><span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span></span>
    </label>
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
          <div className="settings-routing-order">{selected ? <><span className="settings-routing-rank">备用 {index + 1}</span><button type="button" className="inline-action" aria-label={`上移 ${model.name || model.config.model_name}`} title="上移" disabled={index === 0} onClick={() => reorder(model.id, -1)}>↑</button><button type="button" className="inline-action" aria-label={`下移 ${model.name || model.config.model_name}`} title="下移" disabled={index === backups.length - 1} onClick={() => reorder(model.id, 1)}>↓</button></> : <span className="settings-routing-unused">未选用</span>}</div>
        </div>;
      })}
      </div>
      {!backups.length && models.length > 1 && <p className="settings-routing-empty">勾选后，默认模型失败时才会自动切换。</p>}
      <p className="settings-routing-disclosure-note">请求资料会发送至选中的备用服务，请仅选择你认可的模型。</p>
      <details className="settings-routing-rules"><summary>切换规则</summary><p>默认模型优先，最多尝试 3 个模型、合计 5 次请求，不修改默认设置。能力不足的模型会跳过；默认模型短暂故障先重试，仍失败仅为当前请求切换。1 分钟内连续两次请求失败后冷却 1 分钟，鉴权或额度异常冷却 10 分钟，限流遵循服务端等待时间。冷却结束后用一次实际请求验证默认模型，成功后自动回切，持续故障则重新冷却。明确指定模型的任务与连接检测不参与切换；停止任务也会停止重试。</p></details>
    </div>}
  </div>;
}
