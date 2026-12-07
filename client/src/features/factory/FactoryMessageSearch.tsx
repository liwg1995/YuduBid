import {useEffect,useRef,useState} from 'react';
import {MagnifyingGlassIcon} from '@radix-ui/react-icons';
import type {FactoryConversation} from '../../shared/types/factoryConversations';
import AppDialog from '../../shared/ui/AppDialog';

export default function FactoryMessageSearch({session,onLocate}:{session:FactoryConversation;onLocate:(id:string)=>void}) {
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const selected=useRef<string|undefined>(undefined),locate=useRef(onLocate);locate.current=onLocate;
 useEffect(()=>{if(open||!selected.current)return;const id=selected.current;const timer=setTimeout(()=>locate.current(id),0);return()=>clearTimeout(timer);},[open]);
 const keyword=query.trim().toLocaleLowerCase(),matches=keyword?session.messages.filter(item=>(item.content+'\n'+(item.executionIntro||'')).toLocaleLowerCase().includes(keyword)):[];
 return <><button className="factory-message-search-trigger" type="button" onClick={()=>{selected.current=undefined;setOpen(true);}}><MagnifyingGlassIcon/>查找消息</button><AppDialog open={open} onOpenChange={setOpen} onCloseAutoFocus={event=>{if(selected.current)event.preventDefault();}} title="查找当前对话" description="搜索消息正文和执行说明，点击结果返回消息位置。" cardClassName="factory-page factory-req-dialog" actions={<button onClick={()=>setOpen(false)}>关闭</button>}><div className="factory-message-search"><input type="search" aria-label="搜索消息正文" placeholder="输入关键词" value={query} onChange={event=>setQuery(event.target.value)}/><small role="status">{keyword?`${matches.length} 条匹配消息${matches.length>100?'，仅展示前100条':''}`:'输入关键词查找历史消息'}</small>{matches.slice(0,100).map(item=>{const content=[item.executionIntro,item.content].filter(Boolean).join('\n'),index=content.toLocaleLowerCase().indexOf(keyword),start=Math.max(0,index-45);return <button type="button" key={item.id} onClick={()=>{selected.current=item.id;setOpen(false);}}><small>{item.role==='user'?'我':'开发助手'} · {new Date(item.at).toLocaleString('zh-CN')}</small><span>{start?'…':''}{content.slice(start,start+220)}{content.length>start+220?'…':''}</span></button>;})}</div></AppDialog></>;
}
