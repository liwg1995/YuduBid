import { ArrowRightIcon, ChevronRightIcon, PlusIcon } from '@radix-ui/react-icons';
import { useId, useRef, useState, type ReactNode } from 'react';
import AppDialog from './AppDialog';
import { useAppDialog } from './AppDialogProvider';
import { useToast } from './ToastProvider';
import { toChineseErrorMessage } from '../utils/userFacingError';
import './projectCreateDialog.css';

export function ProjectCreateButton({ onClick, disabled, children = '新建项目' }: {
  onClick: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return <button type="button" className="primary-action yb-project-create-button" onClick={onClick} disabled={disabled}>
    <PlusIcon aria-hidden="true" />{children}
  </button>;
}

export function ProjectCreateMore({ hint, children }: { hint?: string; children: ReactNode }) {
  return <details className="yb-project-create-more">
    <summary><ChevronRightIcon aria-hidden="true" />更多资料{hint && <small>{hint}</small>}</summary>
    <div className="yb-project-create-grid">{children}</div>
  </details>;
}

interface ProjectCreateProps {
  title: string;
  description: string;
  name: string;
  onNameChange: (name: string) => void;
  placeholder: string;
  nameLabel?: string;
  maxLength?: number;
  initialName?: string;
  children?: ReactNode;
  more?: ReactNode;
  moreHint?: string;
  detailsChanged?: boolean;
  formId?: string;
  busy?: boolean;
  error?: string;
  onCancel: () => void;
  onCreate: (name: string, enter: boolean) => Promise<void>;
  onCloseAutoFocus?: (event: Event) => void;
}

/** 外层按需挂载。业务页面负责保存、刷新列表和跳转，失败时保留原表单。 */
export default function ProjectCreateDialog({
  title, description, name, onNameChange, placeholder, nameLabel = '项目名称', maxLength, initialName = '',
  children, more, moreHint, detailsChanged, formId, busy, error, onCancel, onCreate, onCloseAutoFocus,
}: ProjectCreateProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [action, setAction] = useState<'create' | 'enter'>();
  const [failure, setFailure] = useState('');
  const pending = !!busy || !!action;
  const message = error || failure;
  const trimmed = name.trim();

  async function close() {
    if (pending) return;
    if (trimmed !== initialName.trim() || detailsChanged) {
      const discard = await confirm({
        title: '放弃新建项目？', description: '已填写的内容将丢失，项目不会创建。',
        cancelLabel: '继续编辑', confirmLabel: '放弃新建', danger: true,
      });
      if (!discard) return;
    }
    onCancel();
  }

  async function submit(enter: boolean) {
    if (pending || !trimmed || !form.current?.reportValidity()) return;
    setAction(enter ? 'enter' : 'create');
    setFailure('');
    try {
      await onCreate(trimmed, enter);
    } catch (reason) {
      const text = toChineseErrorMessage(reason, '创建项目失败，请重试。');
      setFailure(text);
      showToast(text, 'error');
    } finally {
      setAction(undefined);
    }
  }

  return <AppDialog open cardClassName="yb-project-create-dialog" title={title} description={description}
    preventClose={pending} onCloseAutoFocus={onCloseAutoFocus} onOpenChange={open => { if (!open) void close(); }}
    actions={<>
      <button type="button" className="secondary-action" disabled={pending} onClick={() => void close()}>取消</button>
      <button type="button" className="secondary-action" disabled={pending || !trimmed} onClick={() => void submit(false)}>
        {action === 'create' ? '创建中…' : '仅创建'}
      </button>
      <button type="submit" form={formId || id} className="primary-action" disabled={pending || !trimmed}>
        {action === 'enter' ? '创建中…' : '创建并进入'}<ArrowRightIcon aria-hidden="true" />
      </button>
    </>}>
    <form ref={form} id={formId || id} className="yb-project-create-form" onSubmit={event => {
      event.preventDefault();
      void submit(true);
    }} onChange={() => { if (failure) setFailure(''); }}>
      <fieldset disabled={pending}>
        <label><span>{nameLabel}<span className="yb-project-required" aria-hidden="true"> *</span></span>
          <input type="text" name="projectName" autoComplete="off" required maxLength={maxLength}
            value={name} onChange={event => onNameChange(event.target.value)} placeholder={placeholder} />
        </label>
        {children}
        {more && <ProjectCreateMore hint={moreHint}>{more}</ProjectCreateMore>}
      </fieldset>
      {message && <div className="yb-operation-error" role="alert">{message}</div>}
    </form>
  </AppDialog>;
}
