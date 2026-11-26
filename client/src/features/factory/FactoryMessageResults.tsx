import type {FactoryConversation} from '../../shared/types/factoryConversations';
export default function FactoryMessageResults({session,messageId,runId,onOpen}:{session:FactoryConversation;messageId?:string;runId?:string;onOpen:(id:string,trigger:HTMLButtonElement)=>void}) {
 const ids=[...new Set([runId,...(session.roleCalls||[]).filter(item=>item.messageId===messageId).map(item=>item.runId)].filter((id):id is string=>Boolean(id)))];
 if(!ids.length)return null;
 return <div className="factory-message-results" aria-label="此轮执行成果">{ids.map(id=>{const run=session.workspace?.runs.find(item=>item.id===id);if(!run)return <small key={id}>此轮执行记录暂不可用</small>;const count=new Set(run.writtenFiles||run.events?.filter(item=>item.action==='write'&&item.phase==='completed'&&item.success!==false).map(item=>item.path).filter(Boolean)).size;const role=session.roleCalls?.find(item=>item.runId===id);return <button type="button" key={id} data-run-id={id} onClick={event=>onOpen(id,event.currentTarget)}>{ids.length>1?(role?.roleName||'工作区执行')+' · ':''}查看此轮成果{count?' · '+count+' 个写入文件':''}</button>;})}</div>;
}
