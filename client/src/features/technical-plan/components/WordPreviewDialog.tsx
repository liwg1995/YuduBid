import * as Dialog from '@radix-ui/react-dialog';
import type { ReactNode, Ref } from 'react';
import useDialogReturnFocus from '../../../shared/ui/useDialogReturnFocus';
import './contentWordPreview.css';

interface WordPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  className?: string;
}

export function WordPreviewViewport({ children, inline = false, scrollRef }: { children: ReactNode; scrollRef?: Ref<HTMLDivElement>; inline?: boolean }) {
  return <div ref={scrollRef} className={`content-word-preview${inline ? ' is-inline' : ''}`} role="region" aria-label="Word 正文预览" tabIndex={0}>
    {children}
  </div>;
}

export default function WordPreviewDialog({ open, onOpenChange, title, description, children, className }: WordPreviewDialogProps) {
  const { focusProps } = useDialogReturnFocus();

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="content-word-overlay" />
      <Dialog.Content className={`content-word-dialog${className ? ` ${className}` : ''}`} {...focusProps}>
        <header className="content-word-dialog-head">
          <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description>{description}</Dialog.Description></div>
          <Dialog.Close type="button" className="secondary-action">关闭</Dialog.Close>
        </header>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
