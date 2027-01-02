import {useState} from 'react';
import type {FactoryConversation,FactoryQueuedMessage} from '../../shared/types/factoryConversations';
import AppDialog from '../../shared/ui/AppDialog';
interface Props {session:FactoryConversation;busy:boolean;onAction:(payload:Parameters<NonNullable<Window['yibiao']>['factory']['conversationQueueAction']>[0])=>Promise<boolean>}
export default function FactoryConversationQueue({session,busy,onAction}:Props){
 const [editing,setEditing]=useState<FactoryQueuedMessage>(),[text,setText]=useState('');
 const items=session.queue?.filter(item=>item.status==='pending')||[];
 if(!items.length)return null;
 const waitingForAnswer=Boolean(session.pendingQuestion);
 return <section className="factory-chat-queue" aria-label="排队中的消息">
  <header><div><strong>待发送 · {items.length}/10</strong><small role="status">{waitingForAnswer?'请先回答或暂停上方问题，再继续发送。':session.steerId?'正在停止当前任务，随后转向指定消息':session.queuePaused?'已暂停自动发送':session.status==='running'?'当前回复结束后依次发送':'等待处理'}</small></div>{session.queuePaused&&<button type="button" disabled={busy||waitingForAnswer} onClick={()=>void onAction({id:session.id,action:'resume'})}>{session.status==='running'?'结束后继续发送':'继续发送'}</button>}</header>
  <ol>{items.map((item,index)=><li key={item.id}><div><span title={item.text}>{index+1}. {item.text}</span><small>{item.references.length?`引用 ${item.references.length} 项 · `:''}{item.allowDevelopment?'允许开发委派':'未开启开发委派'}{session.steerId===item.id?' · 正在转向':''}</small></div><div className="factory-chat-queue-actions"><button type="button" disabled={busy||waitingForAnswer||Boolean(session.steerId)} onClick={()=>void onAction({id:session.id,action:'steer',itemId:item.id,expectedRevision:item.revision,expectedMessageId:session.activeMessageId})}>{session.status==='running'?'转向此条':'立即发送'}</button><button type="button" disabled={busy||session.steerId===item.id} onClick={()=>{setEditing(item);setText(item.text);}}>编辑</button><button type="button" disabled={busy||session.steerId===item.id} onClick={()=>void onAction({id:session.id,action:'cancel',itemId:item.id,expectedRevision:item.revision})}>取消排队</button></div></li>)}</ol>
  <AppDialog open={Boolean(editing)} onOpenChange={open=>{if(!open)setEditing(undefined);}} title="编辑排队消息" description="修改消息正文；沿用入队时保存的引用、开发许可和模型配置。已开始执行的消息不能修改。" cardClassName="factory-page factory-req-dialog" preventClose={busy} actions={<><button type="button" disabled={busy} onClick={()=>setEditing(undefined)}>取消</button><button type="button" className="factory-primary" disabled={busy||!text.trim()} onClick={()=>{if(editing)void onAction({id:session.id,action:'edit',itemId:editing.id,expectedRevision:editing.revision,text}).then(saved=>{if(saved)setEditing(undefined);});}}>保存修改</button></>}><label className="factory-chat-queue-edit">消息正文<textarea aria-label="排队消息正文" rows={7} maxLength={8000} value={text} disabled={busy} onChange={event=>setText(event.target.value)}/></label></AppDialog>
 </section>;
}
