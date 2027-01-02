import type { ReactNode } from 'react';

type RowProps = {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  note?: string;
};

export function PreferenceSwitch({ title, checked, onChange }: {
  title: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
  return <span className="settings-switch-control">
    <input type="checkbox" aria-label={title} checked={checked} onChange={event => onChange(event.target.checked)} />
    <span className="settings-switch-track" aria-hidden="true"><span className="settings-switch-thumb" /></span>
  </span>;
}

export function RowSummary({ icon, title, description, note }: RowProps) {
  return <span className="pref-summary">
    <span className="pref-glyph" aria-hidden="true">{icon}</span>
    <span className="pref-copy">
      <span className="pref-label">{title}{note && <small>{note}</small>}</span>
      <span className="pref-hint">{description}</span>
    </span>
  </span>;
}

export function PreferenceRow(props: RowProps & ({ action: ReactNode } | { checked: boolean; onChange: (checked: boolean) => void })) {
  if ('action' in props) return <div className="pref-row"><RowSummary {...props} />{props.action}</div>;
  return <label className="pref-row">
    <RowSummary {...props} />
    <PreferenceSwitch title={props.title} checked={props.checked} onChange={props.onChange} />
  </label>;
}
