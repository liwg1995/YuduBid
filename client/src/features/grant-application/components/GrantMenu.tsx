import * as Popover from '@radix-ui/react-popover';
import { useRef, type ReactNode } from 'react';

export type MenuAction = { label: string; count?: number; run: () => void; disabled?: boolean; danger?: boolean };

export default function GrantMenu({ label, children, actions, disabled }: {
  label: string; children: ReactNode; actions: MenuAction[]; disabled?: boolean;
}) {
  const selected = useRef<MenuAction | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <Popover.Root>
    <Popover.Trigger ref={trigger} type="button" className="ga-tool" aria-label={label} title={label} disabled={disabled}>
      {children}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ga-menu" aria-label={label} align="end" sideOffset={6} collisionPadding={10}
        onCloseAutoFocus={event => {
          const action = selected.current;
          selected.current = null;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
          action.run();
        }}>
        {actions.map(action => <Popover.Close type="button" key={action.label} disabled={action.disabled}
          className={action.danger ? 'ga-danger' : ''} onClick={() => { selected.current = action; }}>
          {action.label}{action.count !== undefined && <span className="yb-figure" data-tone={action.count ? 'accent' : 'neutral'}>（{action.count}）</span>}
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
