import { ChevronDownIcon, ChevronRightIcon } from '@radix-ui/react-icons';
import { useId, useState } from 'react';
import AppSwitch from '../../../shared/ui/AppSwitch';
import InlineSpinner from '../../../shared/ui/InlineSpinner';
import type { TextModelConfig, TextModelPresetConfig } from '../../../shared/types/config';

interface Props {
  model: TextModelPresetConfig;
  reasoningEfforts: string[];
  loading: boolean;
  onFill: () => void;
  onChange: (partial: Partial<TextModelConfig>) => void;
}

const numericParameters = [
  { key: 'context_length_limit', label: '上下文上限', unit: 'Token', min: 0 },
  { key: 'output_token_limit', label: '输出上限', unit: 'Token', min: 0 },
  { key: 'concurrency_limit', label: '并发上限', unit: '', min: 1 },
] as const;

export default function TextModelAdvancedSettings({ model, reasoningEfforts, loading, onFill, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const limitsHintId = useId();
  const maxConcurrency = model.provider === '100milionseek' ? 5 : 100;
  const exceedsConcurrency = (model.concurrency_limit ?? 0) > maxConcurrency;

  return (
    <div className="settings-model-advanced">
      <div className="settings-model-advanced-header">
        <button type="button" className="settings-model-advanced-toggle" aria-expanded={open} aria-controls={panelId}
          onClick={() => setOpen((previous) => !previous)}>
          <ChevronRightIcon aria-hidden="true" />
          <span>高级参数</span>
        </button>
        {open && (
          <button type="button" className="inline-action" aria-label="自动填充高级参数" onClick={onFill} disabled={loading}>
            {loading && <InlineSpinner />}
            {loading ? '正在填充…' : '自动填充'}
          </button>
        )}
      </div>
      <div id={panelId} className="settings-model-advanced-body" hidden={!open}>
        <div className="settings-row settings-model-advanced-switch-row">
          <div className="settings-row-copy"><strong>支持多模态</strong><span>允许文本模型接收图片。</span></div>
          <div className="settings-model-advanced-control">
            <AppSwitch aria-label="支持多模态" checked={model.multimodal_enabled === true}
              onCheckedChange={(checked) => onChange({ multimodal_enabled: checked })} />
          </div>
        </div>
        <label className="settings-row">
          <span className="settings-row-copy"><strong>思考强度</strong><span>可沿用服务商默认值。</span></span>
          {reasoningEfforts.length > 0 ? (
            <span className="settings-model-advanced-select">
              <select aria-label="思考强度" value={model.reasoning_effort || ''} onChange={(event) => onChange({ reasoning_effort: event.target.value })}>
                <option value="">服务商默认值</option>
                {reasoningEfforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
              </select>
              <ChevronDownIcon aria-hidden="true" />
            </span>
          ) : (
            <input aria-label="思考强度" value={model.reasoning_effort || ''} placeholder="服务商默认值"
              onChange={(event) => onChange({ reasoning_effort: event.target.value })} />
          )}
        </label>
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>用量限制</strong>
            <span id={limitsHintId}>上下文上限填 0 时跳过检查，输出上限填 0 时使用服务商默认值。超出并发上限的请求会排队。</span>
          </div>
          <div className="settings-model-advanced-limits" role="group" aria-label="用量限制">
            {numericParameters.map(({ key, label, unit, min }) => (
              <label key={key}>
                <span>{label}</span>
                <span className="settings-model-advanced-number" data-unit={unit || undefined}>
                  <input type="number" aria-label={label} aria-describedby={unit ? `${limitsHintId}-${key} ${limitsHintId}` : limitsHintId} min={min} step="1"
                    max={key === 'concurrency_limit' ? maxConcurrency : undefined}
                    value={model[key] ?? ''}
                    onChange={(event) => onChange({ [key]: event.target.value === '' ? undefined : Math.max(min, event.target.valueAsNumber) })} />
                  {unit && <small id={`${limitsHintId}-${key}`}>{unit}</small>}
                </span>
              </label>
            ))}
            {exceedsConcurrency && <span className="settings-model-limit-warning" role="status">并发上限超过允许范围，保存时将使用 {maxConcurrency}。</span>}
          </div>
        </div>
        <label className="settings-row">
          <span className="settings-row-copy"><strong>请求方式</strong></span>
          <span className="settings-model-advanced-select">
            <select aria-label="请求方式" value={model.request_mode || 'normal'} onChange={(event) => onChange({ request_mode: event.target.value === 'stream' ? 'stream' : 'normal' })}>
              <option value="normal">普通请求</option>
              <option value="stream">流式请求</option>
            </select>
            <ChevronDownIcon aria-hidden="true" />
          </span>
        </label>
        <div className="settings-row settings-model-advanced-switch-row">
          <div className="settings-row-copy"><strong>模型温度</strong><span>开启后可手动调节温度。</span></div>
          <div className="settings-model-advanced-control">
            <AppSwitch aria-label="启用模型温度" checked={model.temperature_enabled === true}
              onCheckedChange={(checked) => onChange({ temperature_enabled: checked })} />
            {model.temperature_enabled && (
              <div className="settings-model-temperature">
                <input type="range" min="0" max="2" step="0.1" value={model.temperature ?? 0.7} aria-label="模型温度数值"
                  onChange={(event) => onChange({ temperature: event.target.valueAsNumber })} />
                <output>{(model.temperature ?? 0.7).toFixed(1)}</output>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
