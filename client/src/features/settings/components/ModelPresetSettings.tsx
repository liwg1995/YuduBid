import * as Dialog from '@radix-ui/react-dialog';
import { useRef, useState } from 'react';
import ModelConnectionStatus from '../../../shared/ui/ModelConnectionStatus';
import type { ImageModelStatus, ModelPreset, ModelPresets } from '../../../shared/types/config';

interface ModelIdentity {
  provider: string;
  model_name: string;
  base_url?: string;
}

interface Props<Model extends ModelIdentity> {
  label: string;
  presets: ModelPresets<Model>;
  disabled: boolean;
  testingId?: string;
  providerLabel: (provider: Model['provider']) => string;
  getStatus: (entry: ModelPreset<Model>) => ImageModelStatus | undefined;
  onEdit: (id: string) => void;
  onCreate: () => void;
  onTest: (entry: ModelPreset<Model>) => void;
  onMakeDefault: (id: string) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
}

export function modelPresetName(entry: ModelPreset<ModelIdentity>) {
  return entry.name.trim() || entry.config.model_name || '未命名模型';
}

function displayEndpoint(value?: string) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin + url.pathname.replace(/\/$/, '');
  } catch {
    return '';
  }
  return '';
}

export default function ModelPresetSettings<Model extends ModelIdentity>({
  label, presets, disabled, testingId, providerLabel, getStatus, onEdit, onCreate, onTest, onMakeDefault, onRemove,
}: Props<Model>) {
  const [removeTarget, setRemoveTarget] = useState<ModelPreset<Model> | null>(null);
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const active = presets.entries.find((entry) => entry.id === presets.active_id);
  const entries = active ? [active, ...presets.entries.filter((entry) => entry.id !== active.id)] : presets.entries;
  const busy = disabled || Boolean(testingId);

  return (
    <section className="settings-model-library" aria-label={`${label}列表`}>
      <div className="settings-model-library-header">
        <div>
          <h2>已配置模型</h2>
          <p>默认模型用于应用后续发起的{label === '文本模型' ? '文本请求' : '生图请求'}。</p>
        </div>
        <button ref={addButton} type="button" className="primary-action" disabled={busy} onClick={onCreate}>
          <span aria-hidden="true">＋</span> 添加{label}
        </button>
      </div>
      <ul className="settings-model-list">
        {entries.map((entry) => {
          const name = modelPresetName(entry);
          const isDefault = entry.id === presets.active_id;
          const status = getStatus(entry) || 'untested';
          const endpoint = displayEndpoint(entry.config.base_url);
          return (
            <li key={entry.id} className="settings-model-card" data-default={isDefault || undefined}>
              <div className="settings-model-card-copy">
                <div className="settings-model-card-title">
                  <h3>{name}</h3>
                  {isDefault && <span className="settings-model-default-label">默认</span>}
                </div>
                <p>{entry.config.model_name && entry.config.model_name !== name && `${entry.config.model_name} · `}
                  {providerLabel(entry.config.provider)}</p>
                <div className="settings-model-card-details">
                  <ModelConnectionStatus status={testingId === entry.id ? 'testing' : status} />
                  {endpoint && <span title={endpoint}>{endpoint}</span>}
                </div>
              </div>
              <div className="settings-model-card-actions" role="group" aria-label={`${name}的操作`}>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => onEdit(entry.id)}>编辑</button>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => onTest(entry)}>检测连接</button>
                {!isDefault && <>
                  <button type="button" className="secondary-action settings-model-default-button" disabled={busy} onClick={async (event) => {
                    const editButton = event.currentTarget.closest('li')?.querySelector('button');
                    if (await onMakeDefault(entry.id)) requestAnimationFrame(() => editButton?.focus());
                  }}>设为默认</button>
                  <button type="button" className="settings-model-remove-button" aria-label={`删除 ${name}`} disabled={busy}
                    onClick={(event) => { removeTrigger.current = event.currentTarget; setRemoveTarget(entry); }}>删除</button>
                </>}
              </div>
            </li>
          );
        })}
      </ul>
      <Dialog.Root open={Boolean(removeTarget)} onOpenChange={(open) => { if (!open && !disabled) setRemoveTarget(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="app-action-dialog-overlay settings-model-overlay" />
          <Dialog.Content className="app-action-dialog-card" onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = removeTrigger.current;
            (target?.isConnected ? target : addButton.current)?.focus();
          }}>
            <div className="app-action-dialog-head">
              <Dialog.Title>删除模型方案</Dialog.Title>
              <Dialog.Description>确定删除「{removeTarget && modelPresetName(removeTarget)}」及其本地连接配置？</Dialog.Description>
            </div>
            <div className="app-action-dialog-actions">
              <Dialog.Close asChild><button type="button" className="secondary-action" disabled={disabled}>取消</button></Dialog.Close>
              <button type="button" className="secondary-action settings-model-remove-button" disabled={disabled} onClick={async () => {
                if (removeTarget && await onRemove(removeTarget.id)) setRemoveTarget(null);
              }}>确认删除</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
