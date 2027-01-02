import { useRef } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDownIcon, DownloadIcon } from '@radix-ui/react-icons';

type Option = { label: string; run: () => void; disabled?: boolean };

export default function PresalesExportMenu({ options, busy, primary }: { options: Option[]; busy: boolean; primary: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = useRef<Option | undefined>(undefined);
  return <Popover.Root>
    <Popover.Trigger ref={trigger} type="button" disabled={busy} className={primary ? 'primary-action' : 'secondary-action'}>
      <DownloadIcon aria-hidden />导出<ChevronDownIcon aria-hidden />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="ps-export-menu" aria-label="导出选项" align="end" sideOffset={6} collisionPadding={12}
        onCloseAutoFocus={event => {
          const option = selected.current;
          selected.current = undefined;
          if (!option) return;
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
          option.run();
        }}>
        {options.map(option => <Popover.Close type="button" key={option.label}
          disabled={option.disabled} onClick={() => { selected.current = option; }}>{option.label}</Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
