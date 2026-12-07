import { useLayoutEffect, useRef } from 'react';
import AppDialog, { type AppDialogProps } from '../../shared/ui/AppDialog';

export default function FactoryResourceSurface({inline, inlineClassName, ...props}: AppDialogProps & {inline?: boolean; inlineClassName?: string}) {
  const surface = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!inline) return;
    const scroll = surface.current?.closest('.factory-resource-scroll');
    if (scroll) scroll.scrollTop = 0;
  }, [inline, inlineClassName]);
  if (!inline) return <AppDialog {...props}/>;
  return <section ref={surface} className={['factory-resource-surface', inlineClassName].filter(Boolean).join(' ')}>
    <header className="factory-resource-heading">
      <h2>{props.title}</h2>
      {props.description && <p>{props.description}</p>}
    </header>
    <div className="factory-resource-body">{props.children}</div>
    {props.actions && <footer className="factory-resource-actions">{props.actions}</footer>}
  </section>;
}
