import {useEffect,useRef,type ReactNode} from 'react';
import {DotsHorizontalIcon} from '@radix-ui/react-icons';
export default function FactoryConversationMore({children,label='更多对话操作',trigger}:{children:ReactNode;label?:string;trigger?:ReactNode}){
 const ref=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{const close=(event:PointerEvent)=>{if(ref.current?.open&&!ref.current.contains(event.target as Node))ref.current.open=false;};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[]);
 return <details ref={ref} className="factory-conversation-more" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}}}><summary title={label} aria-label={label}>{trigger||<DotsHorizontalIcon/>}</summary><div onClick={event=>{if((event.target as HTMLElement).closest('button')&&ref.current){ref.current.open=false;ref.current.querySelector('summary')?.focus();}}}>{children}</div></details>;
}
