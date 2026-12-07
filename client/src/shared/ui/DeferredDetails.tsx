import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';

interface DeferredDetailsProps extends Omit<ComponentPropsWithoutRef<'details'>, 'open' | 'onToggle'> {
  summary: ReactNode;
  initiallyOpen?: boolean;
}

// Closed native details still mount their React children unless rendering is gated here.
export default function DeferredDetails({ summary, initiallyOpen = false, children, ...props }: DeferredDetailsProps) {
  const [open, setOpen] = useState(initiallyOpen);

  return <details {...props} open={open} onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{summary}</summary>
    {open && children}
  </details>;
}
