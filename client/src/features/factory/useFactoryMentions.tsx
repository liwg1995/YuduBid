import {useEffect,useId,useMemo,useRef,useState,type KeyboardEvent,type RefObject} from 'react';
import type {FactoryConversationReference as Reference} from '../../shared/types/factoryConversations';
import { factoryDisplayName, factoryReferenceDescription } from './factoryDisplayName';
const kinds:Record<string,string>={skill:'技能',role:'角色',sop:'流程',requirement:'需求',repository:'仓库'};
export function useFactoryMentions({text,onText,onPick,selected,scope}:{text:string;onText:(text:string)=>void;onPick:(ref:Reference)=>void;selected:Reference[];scope?:string}){
 const input=useRef<HTMLTextAreaElement>(null),dismissed=useRef(''),listId=useId();
 const [token,setToken]=useState<{start:number;end:number;query:string}>(),[items,setItems]=useState<Reference[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[kind,setKind]=useState('all'),[index,setIndex]=useState(0);
 function update(value:string,caret:number,end=caret){const match=value.slice(0,caret).match(/(?:^|[\s(])@([^\s@]{0,80})$/u);if(!match||caret!==end){dismissed.current='';setToken(undefined);return;}const next={start:caret-match[1].length-1,end:caret,query:match[1]};if(dismissed.current===next.start+':'+next.query)return;dismissed.current='';setToken(next);}
 function close(){if(token)dismissed.current=token.start+':'+token.query;setToken(undefined);}
 useEffect(()=>{setToken(undefined);dismissed.current='';},[scope]);
 useEffect(()=>{if(token&&text.slice(token.start,token.end)!=='@'+token.query)setToken(undefined);},[text,token]);
 useEffect(()=>{if(!token)return;let disposed=false;setItems([]);setLoading(true);setError('');setKind('all');void window.yibiao!.factory.conversationReferenceCatalog().then(next=>{if(!disposed)setItems(next);}).catch(error=>{if(!disposed)setError(String(error));}).finally(()=>{if(!disposed)setLoading(false);});return()=>{disposed=true;};},[Boolean(token)]);
 useEffect(()=>{if(!token)return;function outside(event:PointerEvent){if(!(event.target instanceof Element)||!event.target.closest('.factory-chat-composer'))close();}document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[token]);
 const query=token?.query.toLocaleLowerCase()||'';
 const open=Boolean(token);
 const visible=useMemo(()=>{
   if (!open) return [];
   const matches: Reference[]=[];
   for(const item of items){
     if(kind!=='all'&&item.kind!==kind)continue;
     if(query){
       const description=[item.name,factoryDisplayName(item.name),item.description,factoryReferenceDescription(item),kinds[item.kind]].join(' ');
       if(!description.toLocaleLowerCase().includes(query))continue;
     }
     matches.push(item);
     if(matches.length===50)break;
   }
   return matches;
 },[open,items,query,kind]);
 useEffect(()=>setIndex(0),[query,kind]);
 const active=Math.min(index,Math.max(0,visible.length-1));
 function pick(item:Reference){if(!token)return;onPick(item);const next=text.slice(0,token.start)+text.slice(token.end),caret=token.start;onText(next);setToken(undefined);dismissed.current='';setTimeout(()=>{input.current?.focus();input.current?.setSelectionRange(caret,caret);},0);}
 function keyDown(event:KeyboardEvent<HTMLTextAreaElement>){if(!token||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||event.ctrlKey||event.altKey||event.metaKey)return false;if(event.key==='Tab'&&event.shiftKey){close();return false;}if(['ArrowUp','ArrowDown','Enter','Tab','Escape'].includes(event.key)){if(event.key==='Tab'&&!visible.length){close();return false;}event.preventDefault();event.stopPropagation();if(event.key==='Escape')close();else if(event.key==='ArrowUp')setIndex((active+Math.max(1,visible.length)-1)%Math.max(1,visible.length));else if(event.key==='ArrowDown')setIndex((active+1)%Math.max(1,visible.length));else if(visible[active])pick(visible[active]);return true;}return false;}
 return {input,update,keyDown,open,listId,activeId:token&&visible[active]?listId+'-'+active:undefined,menu:token?<FactoryMentionMenu input={input} listId={listId} items={visible} active={active} setIndex={setIndex} kind={kind} setKind={setKind} loading={loading} error={error} selected={selected} onPick={pick} onClose={close}/>:null};
}
function FactoryMentionMenu({input,listId,items,active,setIndex,kind,setKind,loading,error,selected,onPick,onClose}:{input:RefObject<HTMLTextAreaElement|null>;listId:string;items:Reference[];active:number;setIndex:(index:number)=>void;kind:string;setKind:(kind:string)=>void;loading:boolean;error:string;selected:Reference[];onPick:(item:Reference)=>void;onClose:()=>void}){
 const list=useRef<HTMLDivElement>(null);useEffect(()=>{list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});},[active]);
 return <div className="factory-mention-menu" onMouseDown={event=>event.preventDefault()}><header><strong>引用资料与技能</strong><button type="button" aria-label="收起引用候选" onClick={onClose}>×</button></header><nav aria-label="候选类型">{Object.entries({all:'全部',...kinds}).map(([key,name])=><button type="button" key={key} aria-pressed={kind===key} onClick={()=>{setKind(key);input.current?.focus();}}>{name}</button>)}</nav><div ref={list} id={listId} role="listbox" aria-label="引用候选" className="factory-mention-options">{loading?<p role="status">正在读取可用资料…</p>:error?<p role="alert">{error}</p>:items.map((item,index)=><button type="button" role="option" id={listId+'-'+index} aria-selected={active===index} key={item.kind+':'+item.id} onMouseMove={()=>setIndex(index)} onClick={()=>onPick(item)}><span className="factory-mention-kind">{kinds[item.kind]}</span><span><strong>{factoryDisplayName(item.name)}</strong><small>{item.revision?'v'+item.revision+' · ':''}{item.hasScripts?'含脚本／模板 · '+(item.fileCount||0)+'附件 · 运行需开发CLI':factoryReferenceDescription(item)||'引用后在本轮消息中使用'}</small></span>{selected.some(ref=>ref.id===item.id&&ref.kind===item.kind)&&<small>已选</small>}</button>)}{!loading&&!error&&!items.length&&<p>没有匹配项。可调整关键词，或先到“技能与 MCP”导入技能。</p>}</div><footer>↑ ↓ 选择 · Enter / Tab 引用 · Esc 收起<small>引用不会自动启动流程或执行脚本</small></footer></div>;
}
