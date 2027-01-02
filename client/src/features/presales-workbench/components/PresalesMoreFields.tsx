import { useState, type ReactNode } from 'react';

interface Props {
  title: string;
  values: string[];
  children: ReactNode;
}

export default function PresalesMoreFields({ title, values, children }: Props) {
  const filled = values.filter(value => value?.trim()).length;
  // 只在进入阶段时根据已填内容展开，编辑或清空字段时保持用户的开合选择。
  const [open, setOpen] = useState(filled > 0);
  return (
    <details className="ps-more" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{title}{filled > 0 && <small> · 已填 <b className="yb-figure">{filled}</b> 项</small>}</summary>
      <div className="ps-fields">{children}</div>
    </details>
  );
}
