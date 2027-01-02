import * as Dialog from '@radix-ui/react-dialog';
import ModelSymbol, { type ModelIdentity } from './ModelSymbol';
import { CheckIcon, Cross2Icon } from '@radix-ui/react-icons';
import { useRef, type ReactNode } from 'react';
import InlineSpinner from '../../../shared/ui/InlineSpinner';

interface Props {
  kind: 'text' | 'image';
  model: ModelIdentity;
  title: string;
  description: string;
  name: string;
  saving: boolean;
  canSave: boolean;
  error: string;
  onNameChange: (name: string) => void;
  onCancel: () => void;
  onSave: () => void;
  returnFocus: HTMLElement | null;
  children: ReactNode;
}

export default function ModelPresetEditor({
  kind, model, title, description, name, saving, canSave, error, onNameChange, onCancel, onSave, returnFocus, children,
}: Props) {
  const nameInput = useRef<HTMLInputElement>(null);
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !saving) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="app-action-dialog-overlay settings-model-overlay" />
        <Dialog.Content className="app-action-dialog-card settings-model-editor" data-kind={kind}
          onOpenAutoFocus={(event) => { event.preventDefault(); nameInput.current?.focus(); }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus?.focus(); }}>
          <header className="app-action-dialog-head settings-model-editor-header">
            <ModelSymbol kind={kind} model={model} name={name} />
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description>{description}</Dialog.Description>
            </div>
            <Dialog.Close className="settings-model-editor-close" type="button" aria-label="关闭编辑" disabled={saving}>
              <Cross2Icon aria-hidden="true" />
            </Dialog.Close>
          </header>
          <div className="settings-model-editor-body">
            <fieldset disabled={saving} className="settings-model-editor-fields">
              <label className="settings-row">
                <span className="settings-row-copy"><strong>方案名称</strong><span>用账号或用途区分同名模型。</span></span>
                <input ref={nameInput} aria-label="方案名称" value={name} maxLength={80} placeholder="例如 日常使用、备用账号"
                  onChange={(event) => onNameChange(event.target.value)} />
              </label>
              {children}
            </fieldset>
          </div>
          <footer className="settings-model-editor-footer">
            {error && <p role="alert">{error}</p>}
            <div className="settings-model-editor-actions">
              <Dialog.Close asChild><button type="button" className="secondary-action" disabled={saving}>取消</button></Dialog.Close>
              <button type="button" className="primary-action" disabled={!canSave || saving} onClick={onSave}>
                {saving ? <InlineSpinner /> : <CheckIcon aria-hidden="true" />}
                {saving ? '保存中…' : '保存模型'}
              </button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
