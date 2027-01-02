import * as Popover from '@radix-ui/react-popover';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import { useRef } from 'react';

interface Action {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

/** 通过 Portal 避免被分栏滚动区裁剪。打开下一个对话框前先把焦点还给触发按钮。 */
export default function ReportActionMenu({ label, actions, disabled }: { label: string; actions: Action[]; disabled?: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const next = useRef<Action | undefined>(undefined);
  return <Popover.Root>
    <Popover.Trigger ref={trigger} type="button" className="secondary-action fr-menu-button" disabled={disabled}>
      {label}<ChevronDownIcon aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="fr-action-list" sideOffset={5} align="end" collisionPadding={12}
        aria-label={label} onCloseAutoFocus={event => {
          const action = next.current;
          next.current = undefined;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
          action.onSelect();
        }}>
        {actions.map(action => <Popover.Close type="button" key={action.label} disabled={action.disabled}
          className={action.danger ? 'is-danger' : undefined} onClick={() => { next.current = action; }}>
          {action.label}
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
