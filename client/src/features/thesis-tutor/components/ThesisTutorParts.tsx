import { useRef, type ReactNode, type ChangeEvent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CheckIcon, ChevronDownIcon } from '@radix-ui/react-icons';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { RunAction } from '../hooks/useThesisTutorLifecycle';
import type { ThesisTutorPanel, ThesisTutorState } from '../types';

export type Collection = 'chapters' | 'references' | 'feedbackItems' | 'checkItems';
export type Tool =
  | { kind: 'library'; collection: Collection; itemId?: string; seed?: string }
  | { kind: 'profile'; title?: string; group?: '目录与文献' | '研究与数据' | '学校与导师' }
  | { kind: 'materials' | 'history' | 'templates' | 'help' | 'evidence' | 'preflight' };

export interface ToolProps {
  state: ThesisTutorState;
  panel: ThesisTutorPanel;
  run: RunAction;
  busy: boolean;
  close: () => void;
  open: (tool: Tool) => void;
  go: (panel: ThesisTutorPanel) => void;
}

interface Choice {
  label: string;
  icon?: ReactNode;
  hint?: string;
  current?: boolean;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
  action: () => void;
}

export function ActionMenu({ label, children, items, align = 'end', className = '', disabled, arrow = true }: {
  label: string; children: ReactNode; items: Choice[]; align?: 'start' | 'end';
  className?: string; disabled?: boolean; arrow?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  return <Popover.Root>
    <Popover.Trigger asChild>
      <button type="button" className={`tt-btn ${className}`} disabled={disabled} title={label} aria-label={label}>
        {children}{arrow && <ChevronDownIcon />}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="tt-menu" aria-label={label} align={align} sideOffset={5} collisionPadding={12} ref={list}
        onOpenAutoFocus={event => {
          const current = list.current?.querySelector<HTMLElement>('[aria-current="step"]');
          if (current) { event.preventDefault(); current.focus(); }
        }}
        onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll('button:enabled')) as HTMLButtonElement[];
          if (!buttons.length) return;
          event.preventDefault();
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
            (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
          buttons[next].focus();
        }}>
        {items.map(item => <Popover.Close asChild key={item.label}>
          <button type="button" aria-current={item.current ? 'step' : undefined} disabled={item.disabled}
            className={`tt-option${item.divider ? ' tt-divide' : ''}${item.danger ? ' tt-danger' : ''}`} onClick={item.action}>
            {item.icon}<span>{item.label}</span>{item.hint && <small>{item.hint}</small>}{item.current && <CheckIcon />}
          </button>
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function Sheet({ title, actions, children, busy, close, size = '', changed = false }: {
  title: ReactNode; children: ReactNode; actions?: ReactNode; close: () => void;
  busy?: boolean; size?: string; changed?: boolean;
}) {
  const { confirm } = useAppDialog();
  async function dismiss() {
    if (busy) return;
    if (changed && !await confirm({ title: '放弃未保存的修改？', description: '关闭后，这次在窗口中填写的内容会丢失。',
      cancelLabel: '继续编辑', confirmLabel: '放弃修改', danger: true })) return;
    close();
  }
  return <AppDialog open title={title} cardClassName={`tt-dialog ${size}`} preventClose={busy}
    onOpenChange={open => { if (!open) void dismiss(); }} actions={actions}>{children}</AppDialog>;
}

type Options = readonly (string | { label: string; value: string })[];
export type Fields = Array<{ key: string; label: string; limit?: number; rows?: number;
  options?: Options; wide?: boolean; placeholder?: string }>;
export type Groups = Record<string, Fields>;

export function FormFields({ fields, value, update, disabled }: {
  fields: Fields; value: object; update: (key: string, next: string) => void; disabled?: boolean;
}) {
  return <div className="tt-fields">{fields.map(field => {
    const content = String((value as Record<string, unknown>)[field.key] ?? '');
    const props = { name: field.key, disabled, value: content, 'aria-label': field.label,
      onChange: (event: ChangeEvent<HTMLSelectElement | HTMLTextAreaElement | HTMLInputElement>) => update(field.key, event.target.value) };
    const options = field.options?.map(option => typeof option === 'string' ? { label: option, value: option } : option);
    return <label className={field.wide || field.rows ? 'tt-wide' : ''} key={field.key}>
      <span>{field.label}{field.limit && content.length >= field.limit * 0.9 && <small><span className="yb-figure" data-tone="warning">{content.length}</span> / {field.limit}</small>}</span>
      {options ? <select {...props}>
        {!options.some(option => option.value === content) && <option value={content}>{content || '请选择'}</option>}
        {options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select> : field.rows
        ? <textarea {...props} maxLength={field.limit} rows={field.rows} placeholder={field.placeholder} />
        : <input {...props} maxLength={field.limit} placeholder={field.placeholder} />}
    </label>;
  })}</div>;
}

export function Tabs({ labels, selected, onSelect, label }: {
  labels: string[]; selected: string; onSelect: (value: string) => void; label: string;
}) {
  return <div className="tt-tabs" role="group" aria-label={label}>
    {labels.map(key => <button type="button" key={key} aria-pressed={selected === key}
      onClick={() => onSelect(key)}>{key}</button>)}
  </div>;
}

export function useCopy() {
  const { showToast } = useToast();
  return async (value: string, name: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`已复制${name}`, 'success');
    } catch {
      showToast('无法访问剪贴板，请选中内容后手动复制', 'error');
    }
  };
}
