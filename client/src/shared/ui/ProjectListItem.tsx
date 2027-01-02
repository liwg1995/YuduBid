import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dropdown } from 'antd';
import {
  ArchiveIcon, ArrowRightIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon,
  CopyIcon, DotsHorizontalIcon, Pencil2Icon, ResetIcon, TrashIcon,
} from '@radix-ui/react-icons';

const projectTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
export function formatProjectListTime(value?: string) {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? '时间未知' : projectTimeFormatter.format(date);
}

const actionIcons = {
  edit: Pencil2Icon, rename: Pencil2Icon, delete: TrashIcon, duplicate: CopyIcon,
  snapshots: ClockIcon, archive: ArchiveIcon, restore: ResetIcon,
};
interface ProjectAction {
  key: keyof typeof actionIcons;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export interface ProjectEntry {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  active?: boolean;
  archived?: boolean;
  meta?: string;
  keywords?: string[];
  type?: string;
  stage: string;
  tone?: 'accent' | 'warning' | 'success' | 'neutral';
  detail?: string;
  progress?: { value: number; total: number; unit?: string; title?: string };
  versions?: number;
  disabled?: boolean;
  open: () => void;
  actions?: ProjectAction[];
  editor?: ReactNode;
  expanded?: boolean;
  details?: ReactNode;
}

export function ProjectDate({ value, created }: { value: string; created?: string }) {
  const formatted = formatProjectListTime(value);
  const [day, time] = formatted.split(' ');
  return <time className="yp-date" dateTime={value} title={created ? `创建于 ${formatProjectListTime(created)}` : formatted}>
    {day} {time && <span>{time}</span>}
  </time>;
}

export function ProjectFolder() {
  return <svg className="yp-folder" aria-hidden="true" viewBox="0 0 44 40" fill="none">
    <path fill="var(--art-shade)" d="M3 9a5 5 0 0 1 5-5h8c3 0 4 5 7 5h13a5 5 0 0 1 5 5v17a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Z"/>
    <rect x="7" y="11" width="29" height="14" rx="2" fill="var(--art-edge)" transform="rotate(-7 22 18)"/>
    <rect x="7" y="13" width="30" height="14" rx="2" fill="white"/>
    <path fill="var(--art-color)" d="M2 20a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4l-1 11a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Z"/>
    <path d="M2 20a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4l-.5 6-39 5Z" fill="white" opacity=".16"/>
    <path d="M27 30h8" stroke="white" strokeWidth="2" strokeLinecap="round"/>
  </svg>;
}

export function ProjectIdentity({ entry, disabled, selecting, selected, nameClass }: {
  entry: ProjectEntry; disabled: boolean; selecting?: boolean; selected?: boolean; nameClass?: string;
}) {
  return <div className="yp-identity">
    {selecting ? <input type="checkbox" aria-label={`选择${entry.name}`} checked={selected} disabled={disabled} onChange={entry.open} />
      : <ProjectFolder />}
    <div className="yb-project-list-name">
      {entry.editor || <>
        <div className="yp-name-line">
          {entry.archived ? <strong title={entry.name}>{entry.name}</strong> :
            <button className={nameClass} data-project-id={entry.id} type="button" disabled={disabled} onClick={entry.open}
              aria-expanded={entry.expanded} title={entry.name}>{entry.name}</button>}
          {entry.active && !entry.archived && <span className="yp-current">当前项目</span>}
        </div>
        {entry.meta && entry.meta !== entry.name && <small title={entry.meta}>{entry.meta}</small>}
      </>}
    </div>
  </div>;
}

export function ProjectStage({ entry }: { entry: ProjectEntry }) {
  return <div className="yp-stage">
    <span className="yb-indicator" data-tone={entry.archived ? 'neutral' : entry.tone || 'accent'}>
      {entry.archived ? '已归档' : entry.stage}
    </span>
    {entry.detail && <small title={entry.detail}>{entry.detail}</small>}
  </div>;
}

export function ProjectProgress({ entry, label, showLabel }: { entry: ProjectEntry; label: string; showLabel?: boolean }) {
  if (entry.versions !== undefined) return <span className="yp-versions">{entry.versions} 版</span>;
  const progress = entry.progress;
  if (!progress?.total) return <span className="yp-pending">尚无目录</span>;
  const { value, total, unit, title } = progress;
  return <div className="yp-progress" data-tone={value === total ? 'success' : value ? 'accent' : 'neutral'} title={title}>
    <span>{showLabel && <small>{label}</small>}{value} / {total}{unit && ` ${unit}`}</span>
    <progress aria-label={label} value={value} max={total} />
  </div>;
}

export function ProjectActions({ entry, disabled }: { entry: ProjectEntry; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const expanded = open && !disabled;
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const trigger = useRef<HTMLButtonElement>(null);
  const history = entry.expanded !== undefined;
  const items = entry.actions || [];
  return <div className="yb-project-list-actions" onKeyDownCapture={event => {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
    }
  }}>
    {!entry.archived && <button type="button" className="yp-enter" disabled={disabled} onClick={entry.open} aria-expanded={entry.expanded}>
      {history ? entry.expanded ? '收起成果' : '查看成果' : '进入项目'}
      {history ? entry.expanded ? <ChevronDownIcon /> : <ChevronRightIcon /> : <ArrowRightIcon />}
    </button>}
    {items.length > 0 && <Dropdown autoFocus disabled={disabled} open={expanded} onOpenChange={next => setOpen(!disabled && next)}
      trigger={['click']} placement="bottomRight" menu={{
        items: items.map(({ key, label, danger, disabled }) => {
          const Icon = actionIcons[key];
          return { key, label, danger, disabled, icon: <Icon aria-hidden="true" /> };
        }),
        onClick: ({ key, domEvent }) => {
          domEvent.preventDefault();
          const action = items.find(item => item.key === key);
          if (disabled || !action || action.disabled) return;
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
          action.onClick();
        },
      }}>
      <button ref={trigger} className="yp-more" type="button" disabled={disabled} data-project-menu-id={entry.id}
        title="更多操作" aria-haspopup="menu" aria-expanded={expanded} aria-label={`${entry.name}的更多操作`}
        onKeyDown={event => { if (event.key === 'ArrowDown' && !disabled) { event.preventDefault(); setOpen(true); } }}>
        <DotsHorizontalIcon aria-hidden="true" /><span className="sr-only">更多</span>
      </button>
    </Dropdown>}
  </div>;
}

export function ProjectNameEditor({ value, onChange, onSave, onCancel, saving, maxLength }: {
  value: string; onChange: (value: string) => void; onSave: () => void; onCancel: () => void;
  saving?: boolean; maxLength?: number;
}) {
  return <form className="yp-rename" onSubmit={event => { event.preventDefault(); if (!saving && value.trim()) onSave(); }}>
    <input autoFocus aria-label="编辑项目名称" value={value} maxLength={maxLength} disabled={saving}
      onFocus={event => event.currentTarget.select()} onChange={event => onChange(event.currentTarget.value)}
      onKeyDown={event => {
        if (saving || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }} />
    <button type="submit" className="primary-action" disabled={saving || !value.trim()}>{saving ? '保存中…' : '保存'}</button>
    <button type="button" className="secondary-action" disabled={saving} onClick={onCancel}>取消</button>
  </form>;
}
