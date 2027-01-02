import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import ModelSymbol, { type ModelIdentity } from './ModelSymbol';
import * as Dialog from '@radix-ui/react-dialog';
import {
  LightningBoltIcon, Link2Icon, MagnifyingGlassIcon,
  Pencil1Icon, PlusIcon, StarFilledIcon, StarIcon, TrashIcon,
} from '@radix-ui/react-icons';
import { useRef, useState } from 'react';
import ModelConnectionStatus from '../../../shared/ui/ModelConnectionStatus';
import type { ImageModelStatus, ModelPreset, ModelPresets } from '../../../shared/types/config';
import './modelPreferences.css';

interface Props<Model extends ModelIdentity> {
  kind: 'text' | 'image';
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

function TestTime({ date }: { date?: string }) {
  if (!date || !Number.isFinite(Date.parse(date))) return null;
  const time = new Date(date);
  return <time dateTime={date} title={`上次检测 ${time.toLocaleString('zh-CN')}`}>
    {time.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
  </time>;
}

export default function ModelPresetSettings<Model extends ModelIdentity>({
  kind, label, presets, disabled, testingId, providerLabel, getStatus, onEdit, onCreate, onTest, onMakeDefault, onRemove,
}: Props<Model>) {
  const [query, setQuery] = useState('');
  const [removeTarget, setRemoveTarget] = useState<ModelPreset<Model> | null>(null);
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const active = presets.entries.find((entry) => entry.id === presets.active_id);
  const entries = active ? [active, ...presets.entries.filter((entry) => entry.id !== active.id)] : presets.entries;
  const busy = disabled || Boolean(testingId);
  const search = query.trim().toLowerCase();
  const matches = search ? entries.filter(({ name, config }) =>
    [name, config.model_name, providerLabel(config.provider)].some(value => value?.toLowerCase().includes(search))
  ) : entries;
  const models = useCollectionPage(matches, {
    label, resetKey: `${label}:${presets.active_id}:${search}`, disabled: busy, scrollListIntoView: true,
  });

  return (
    <section className="settings-model-library" data-kind={kind} aria-label={`${label}列表`}>
      <div className="settings-model-library-header">
        <h2>已配置模型 <span aria-live="polite">{search ? `${matches.length} / ${entries.length}` : entries.length}</span></h2>
        {(entries.length >= 3 || query) && (
          <label className="settings-model-search">
            <MagnifyingGlassIcon aria-hidden="true" />
            <input type="search" value={query} onChange={event => setQuery(event.target.value)}
              aria-label={`查找${label}`} placeholder="搜索名称或服务商" />
          </label>
        )}
        <button ref={addButton} type="button" className="primary-action" disabled={busy} onClick={() => { setQuery(''); onCreate(); }}>
          <PlusIcon aria-hidden="true" />添加{label}
        </button>
      </div>
      <ul className="settings-model-list">
        {models.items.map((entry) => {
          const name = modelPresetName(entry);
          const isDefault = entry.id === presets.active_id;
          const status = testingId === entry.id ? 'testing' : getStatus(entry) || 'untested';
          const endpoint = displayEndpoint(entry.config.base_url);
          return (
            <li key={entry.id} className="settings-model-card" data-default={isDefault || undefined}>
              <ModelSymbol kind={kind} model={entry.config} name={name} />
              <div className="settings-model-card-copy">
                <div className="settings-model-card-title">
                  <h3>{name}</h3>
                  {isDefault && <span className="settings-model-default-label"><StarFilledIcon aria-hidden="true" />默认</span>}
                </div>
                <div className="settings-model-card-details">
                  <span>{providerLabel(entry.config.provider)}</span>
                  {entry.config.model_name && entry.config.model_name !== name && <span>{entry.config.model_name}</span>}
                </div>
                {endpoint && <p title={endpoint}><Link2Icon aria-hidden="true" />{endpoint}</p>}
              </div>
              <div className="settings-model-card-state">
                <ModelConnectionStatus status={status} />
                {(status === 'available' || status === 'unavailable') && <TestTime date={entry.config.tested_at} />}
              </div>
              <div className="settings-model-card-actions" role="group" aria-label={`${name}的操作`}>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => onEdit(entry.id)}><Pencil1Icon aria-hidden="true" />编辑</button>
                <button type="button" className="secondary-action" disabled={busy} onClick={() => onTest(entry)}><LightningBoltIcon aria-hidden="true" />检测连接</button>
                {!isDefault && <>
                  <button type="button" className="secondary-action settings-model-default-button" disabled={busy} onClick={async (event) => {
                    const editButton = event.currentTarget.closest('li')?.querySelector('button');
                    if (await onMakeDefault(entry.id)) requestAnimationFrame(() => editButton?.focus());
                  }}><StarIcon aria-hidden="true" />设为默认</button>
                  <button type="button" className="settings-model-remove-button" aria-label={`删除 ${name}`} title={`删除 ${name}`} disabled={busy}
                    onClick={(event) => { removeTrigger.current = event.currentTarget; setRemoveTarget(entry); }}><TrashIcon aria-hidden="true" /></button>
                </>}
              </div>
            </li>
          );
        })}
      </ul>
      {!matches.length && <div className="settings-model-empty" role="status">
        {search ? '没有匹配的模型' : '尚未配置模型'}
        {search && <button type="button" onClick={() => setQuery('')}>清除搜索</button>}
      </div>}
      {models.pagination}
      <Dialog.Root open={Boolean(removeTarget)} onOpenChange={(open) => { if (!open && !disabled) setRemoveTarget(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="app-action-dialog-overlay settings-model-overlay" />
          <Dialog.Content className="app-action-dialog-card settings-model-delete" onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = removeTrigger.current;
            (target?.isConnected ? target : addButton.current)?.focus();
          }}>
            <div className="app-action-dialog-head">
              <Dialog.Title><TrashIcon aria-hidden="true" />删除模型方案</Dialog.Title>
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
