import * as Popover from '@radix-ui/react-popover';
import { ChevronDownIcon, DotsHorizontalIcon } from '@radix-ui/react-icons';

export interface SoftwareAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
}

export default function SoftwareMenu({ label, text, items }: { label: string; text?: string; items: SoftwareAction[] }) {
  return <Popover.Root>
    <Popover.Trigger className="sc-btn" aria-label={label} title={label}>
      {text ? <>{text}<ChevronDownIcon /></> : <DotsHorizontalIcon />}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="sc-menu" aria-label={label} align="end" sideOffset={5} collisionPadding={8}>
        {items.map(item => <Popover.Close asChild key={item.label}>
          <button type="button" className={item.danger ? 'sc-danger' : undefined}
            disabled={item.disabled} onClick={item.onSelect}>{item.label}</button>
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
