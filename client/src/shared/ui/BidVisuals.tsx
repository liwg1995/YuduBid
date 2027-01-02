import { CopyIcon, ExclamationTriangleIcon, FileTextIcon, IdCardIcon, ImageIcon, LayersIcon, Pencil2Icon, ReaderIcon, TargetIcon, UploadIcon } from '@radix-ui/react-icons';
import type { ReactNode } from 'react';
import './bidVisuals.css';

const marks = {
  plan: FileTextIcon,
  expansion: Pencil2Icon,
  template: ReaderIcon,
  library: LayersIcon,
  image: ImageIcon,
  company: IdCardIcon,
  opportunity: TargetIcon,
  duplicate: CopyIcon,
  rejection: ExclamationTriangleIcon
};

type MarkKind = keyof typeof marks;

export function BidMark({ kind }: { kind: MarkKind }) {
  const Icon = marks[kind];
  return <i className="yb-bid-mark" data-kind={kind} aria-hidden="true"><Icon /></i>;
}

/** 用同一份纸张插画标识空白列表或尚未载入的预览。 */
export function BidEmptyArt({ kind }: { kind: MarkKind }) {
  const Icon = marks[kind];
  return (
    <svg className="yb-bid-empty-art" data-kind={kind} width="92" height="72" viewBox="0 0 92 72" fill="none" aria-hidden="true">
      <ellipse cx="46" cy="64" rx="37" ry="4" fill="currentColor" opacity=".08" />
      <rect x="17" y="12" width="39" height="49" rx="5" transform="rotate(-12 17 12)" fill="currentColor" opacity=".14" />
      <rect x="30" y="7" width="40" height="53" rx="5" fill="var(--yb-surface)" stroke="currentColor" strokeOpacity=".45" strokeWidth="1.5" />
      <path d="M39 19H55M39 28H61M39 35H59M39 42H50" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".38" />
      <path d="M10 32v8m-4-4h8m64-20v6m-3-3h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".55" />
      <circle cx="67" cy="50" r="14" fill="var(--yb-surface)" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="67" cy="50" r="13" fill="currentColor" opacity=".12" />
      <Icon x="59" y="42" width="16" height="16" />
    </svg>
  );
}

interface BidFileTargetProps {
  label: string;
  disabled: boolean;
  onSelect: () => void;
  children?: ReactNode;
}

export function BidFileTarget({ label, disabled, onSelect, children }: BidFileTargetProps) {
  return (
    <button type="button" className="yb-bid-file-target" onClick={onSelect} disabled={disabled}>
      <UploadIcon aria-hidden="true" />
      <span>{label}</span>
      {children && <small>{children}</small>}
    </button>
  );
}
