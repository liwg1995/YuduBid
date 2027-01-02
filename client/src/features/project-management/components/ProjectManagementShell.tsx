import { useRef, useState, type ReactNode } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DotsHorizontalIcon } from '@radix-ui/react-icons';
import type { InputRef } from 'antd';
import ProjectList from '../../../shared/ui/ProjectList';
import EnterpriseSearchInput from '../../../shared/ui/EnterpriseSearchInput';
import EnterpriseUiProvider from '../../../shared/ui/EnterpriseUiProvider';
import type { ProjectManagementProjectRecord as Project } from '../types';
import { modules, projectSearchText } from '../model/projectManagementPageModel';

interface Action {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  run: () => void;
}

export function ProjectMenu({ label, trigger, actions, disabled }: {
  label: string; trigger?: ReactNode; actions: Action[]; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
    <Popover.Trigger asChild>
      <button className="pm-tool" type="button" aria-label={label} title={label} disabled={disabled} ref={button}>
        {trigger || <DotsHorizontalIcon />}
      </button>
    </Popover.Trigger>
    {open && <Popover.Portal>
      <Popover.Content className="pm-menu" align="end" sideOffset={5} collisionPadding={12} aria-label={label}
        onCloseAutoFocus={event => event.preventDefault()}
        onEscapeKeyDown={() => button.current?.focus({ preventScroll: true })}
        onKeyDown={event => {
          if (!['ArrowUp', 'ArrowDown', 'End', 'Home'].includes(event.key)) return;
          event.preventDefault();
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
          const i = items.findIndex(item => item === document.activeElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }}>
        {actions.map(action => <button key={action.label} type="button" disabled={action.disabled}
          className={action.danger ? 'pm-danger' : ''} onClick={() => {
            button.current?.focus({ preventScroll: true });
            setOpen(false);
            action.run();
          }}>{action.icon}{action.label}</button>)}
      </Popover.Content>
    </Popover.Portal>}
  </Popover.Root>;
}

export function ProjectHeader({ title, search, onSearch, actions, searchRef, placeholder = '搜索项目、客户或分组' }: {
  title: ReactNode; search: string; onSearch: (value: string) => void; actions: ReactNode;
  searchRef?: React.Ref<InputRef>; placeholder?: string;
}) {
  return <header className="pm-index-head">
    {typeof title === 'string' ? <h1>{title}</h1> : title}
    <EnterpriseUiProvider>
      <EnterpriseSearchInput ref={searchRef} aria-label={placeholder} placeholder={placeholder} value={search}
        allowClear onChange={event => onSearch(event.target.value)} />
    </EnterpriseUiProvider>
    <div className="pm-actions">{actions}</div>
  </header>;
}

interface DirectoryProps {
  title: string;
  description: string;
  projects: Project[];
  onOpen: (project: Project) => void;
  disabled?: boolean;
  running?: boolean;
  actions: ReactNode;
  onCreate?: () => void;
  onDelete?: (project: Project) => void;
  bulk?: { selected: Set<string>; onChange: (ids: Set<string>) => void };
  expandedId?: string;
  renderDetails?: (project: Project) => ReactNode;
}

export function ProjectDirectory({
  title, description, projects, onOpen, disabled, running, onCreate, onDelete, actions, bulk, expandedId, renderDetails,
}: DirectoryProps) {
  function choose(project: Project) {
    if (!bulk) return onOpen(project);
    const ids = new Set(bulk.selected);
    if (ids.has(project.id)) ids.delete(project.id);
    else ids.add(project.id);
    bulk.onChange(ids);
  }

  return <ProjectList title={title} moduleId="project-management" description={description}
    placeholder="搜索项目、客户或分组" nameClass="pm-project-link" progressLabel="已有成果"
    actions={actions} busy={disabled} selection={bulk} onCreate={onCreate} createDisabled={running}
    emptyTitle={renderDetails ? '暂无项目历史' : undefined}
    entries={projects.filter(item => item.hasContent).map(project => {
      const generating = running && project.isActive;
      const expanded = expandedId === project.id;
      return {
        id: project.id, name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
        meta: [project.clientName, project.projectType, project.projectGroup].filter(Boolean).join(' · '),
        keywords: [projectSearchText(project)], active: project.isActive,
        disabled: !renderDetails && running && !project.isActive,
        stage: generating ? '生成中' : project.currentStage || (project.completedCount ? '已有成果' : '待启动'),
        tone: generating ? 'warning' : project.currentStage || project.completedCount ? 'accent' : 'neutral',
        progress: { value: project.completedCount, total: modules.length,
          title: modules.filter(item => project.completedModules.includes(item.id)).map(item => item.label).join('、') },
        open: () => choose(project),
        actions: onDelete ? [{ key: 'delete', label: '删除项目', danger: true, disabled: running, onClick: () => onDelete(project) }] : undefined,
        expanded: renderDetails ? expanded : undefined,
        details: expanded && renderDetails?.(project),
      };
    })} />;
}
