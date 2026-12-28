import * as Popover from '@radix-ui/react-popover';
import { ChevronDownIcon, CheckCircledIcon, ClipboardCopyIcon, FileTextIcon, ImageIcon, ListBulletIcon,
  Pencil2Icon, ReaderIcon, TableIcon, ViewGridIcon } from '@radix-ui/react-icons';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './contentTools.css';

const tools = {
  revision: ['edit', Pencil2Icon, '批量替换或用 AI 调整选定章节'],
  figures: ['edit', ImageIcon, '统一配图样式，或选择多张重绘'],
  consistency: ['review', CheckCircledIcon, '仅送审变更、未核验或未通过的章节，保留原稿'],
  materials: ['review', ReaderIcon, '核对原方案来源和章节对应关系'],
  restore: ['edit', ClipboardCopyIcon, '预览并回填原稿内容到空白小节'],
  quality: ['review', CheckCircledIcon, '汇总问题，跳转到对应章节'],
  deviation: ['review', ReaderIcon, '逐条比对招标要求和正文承诺'],
  scoring: ['review', ListBulletIcon, '核对评分项有没有对应的正文'],
  response: ['tables', FileTextIcon, '按招标原表逐条填写响应'],
  schedules: ['tables', TableIcon, '编制人员、设备、进度等附表'],
} as const;
const groups = { edit: '编辑与配图', review: '检查与核对', tables: '投标表格' };

type Menu = { container: HTMLDivElement | null; choose: () => void };
const ToolMenu = createContext<Menu | null>(null);

// 只把入口放到菜单里，关掉菜单不会卸载弹窗、草稿或后台任务监听。
export function ContentToolAction({ tool, children, disabled, onClick, title }: {
  tool: keyof typeof tools;
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
  title?: string;
}) {
  const menu = useContext(ToolMenu);
  if (!menu) return <button type="button" className="secondary-action" disabled={disabled} title={title} onClick={onClick}>{children}</button>;
  const [group, Icon, description] = tools[tool];
  const target = menu.container?.querySelector('[data-tools="' + group + '"]');
  if (!target) return null;
  return createPortal(
    <button type="button" disabled={disabled} title={title} onClick={() => { menu.choose(); onClick(); }}>
      <Icon aria-hidden="true" />
      <span><strong>{children}</strong><small>{disabled && title ? title : description}</small></span>
    </button>, target,
  );
}

export default function ContentTools({ children, activity }: { children: ReactNode; activity?: string }) {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const switching = useRef(false);
  const choose = () => {
    switching.current = true;
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  return <>
    <Popover.Root open={open} onOpenChange={value => { switching.current = false; setOpen(value); }}>
      <Popover.Trigger asChild>
        <button ref={trigger} type="button" className="secondary-action plan-tools-trigger">
          <ViewGridIcon aria-hidden="true" />{activity || '正文工具'}<ChevronDownIcon aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="plan-tools-menu" align="end" sideOffset={8} collisionPadding={14}
          aria-label="正文工具" ref={setContainer}
          onCloseAutoFocus={event => { if (switching.current) event.preventDefault(); }}
          onOpenAutoFocus={event => {
            event.preventDefault();
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.plan-tools-menu button:not(:disabled)')?.focus({ preventScroll: true }));
          }}>
          {Object.entries(groups).map(([id, label]) => <section key={id} data-tools={id} aria-label={label}><h4>{label}</h4></section>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    <ToolMenu.Provider value={{ container, choose }}>{children}</ToolMenu.Provider>
  </>;
}
