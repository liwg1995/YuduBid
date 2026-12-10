import { useId, useState, type ReactNode } from 'react';
import type { TypoGroup, TypoOccurrence } from '../../../shared/utils/typoGrouping.mjs';
interface Props {
  group: TypoGroup;
  onIgnore: (ids: string[]) => void;
  onCopyWrong: () => void;
  renderOccurrence: (item: TypoOccurrence, index: number) => ReactNode;
}
export default function TypoFindingGroup({ group, onIgnore, onCopyWrong, renderOccurrence }: Props) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const located = group.occurrences.filter((item) => item.verified).length;
  const pending = group.occurrences.length - located;
  return <article className={`rejection-finding-item typo-finding-group${open ? ' is-expanded' : ''}`}>
    <div className="rejection-finding-row">
      <button type="button" className="rejection-finding-toggle" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(!open)}>
        <span className="rejection-finding-chevron" aria-hidden="true">{open ? '−' : '+'}</span>
        <span className="rejection-finding-title-wrap"><strong className="typo-finding-title">{group.wrongText} <i aria-hidden="true">→</i> {group.correctText}</strong><small>{located} 处已定位{pending ? ` · ${pending} 条待确认定位` : ''}</small></span>
      </button>
      <div className="rejection-finding-actions"><button type="button" className="rejection-finding-copy" onClick={onCopyWrong}>复制错字</button><button type="button" className="rejection-finding-delete" onClick={() => onIgnore(group.occurrences.flatMap((item) => item.ids))}>忽略本组</button></div>
    </div>
    {open && <div id={detailId} className="typo-group-occurrences">{group.occurrences.map(renderOccurrence)}</div>}
  </article>;
}
