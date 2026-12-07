import {useState} from 'react';
import type {FactoryConversation,FactoryProjectContext as Context} from '../../shared/types/factoryConversations';
import AppDialog from '../../shared/ui/AppDialog';
import {useToast} from '../../shared/ui/ToastProvider';
import FactoryConversationReferences from './FactoryConversationReferences';
export default function FactoryProjectContext({session,onSaved}:{session:FactoryConversation;onSaved:()=>Promise<void>}){
 const [revision,setRevision]=useState<number>();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [value,setValue]=useState<Context>({name:'',goal:'',stack:'',conventions:'',references:[]});
 const {showToast}=useToast();
 async function save(){setBusy(true);try{await window.yibiao!.factory.conversationDraft({id:session.id,projectContext:value,projectRevision:revision});await onSaved();setOpen(false);showToast('项目配置已保存，后续消息自动沿用。','success');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 return <><button disabled={session.status==='running'} onClick={()=>{setRevision(session.chatProject?.revision);setValue(session.projectContext||{name:'',goal:'',stack:'',conventions:'',references:[]});setOpen(true);}}>项目配置</button><AppDialog open={open} onOpenChange={setOpen} preventClose={busy} title="项目配置" description={session.chatProjectId?'修改项目公共说明，将用于项目内所有对话的后续消息；已有消息和排队消息保留原快照。':'公共资料和技术约定自动用于后续消息；同一已有源码项目的对话共享此配置。'} cardClassName="factory-page factory-req-dialog" actions={<><button disabled={busy} onClick={()=>setOpen(false)}>取消</button><button disabled={busy} className="factory-primary" onClick={()=>void save()}>保存项目配置</button></>}><div className="factory-project-context-form">{([['name','项目名称'],['goal','项目目标与范围'],['stack','技术栈与目录分工'],['conventions','开发与验收约定']] as const).map(([key,label])=><label key={key}>{label}<textarea aria-label={label} rows={key==='name'?1:2} maxLength={8000} disabled={busy} value={value[key]} onChange={event=>setValue({...value,[key]:event.target.value})}/></label>)}<div><strong>项目公共资料</strong><p>选择需求、技能、标准流程和仓库说明；不必每轮重新选择。远端仓库说明不会自动拉取源码。</p><FactoryConversationReferences materialsOnly value={value.references} disabled={busy} onChange={references=>setValue({...value,references})}/></div><p>默认开发助手可处理全栈任务。需要分工时，在任务中明确目录、接口和验收条件；特殊协作角色按需选择。</p></div></AppDialog></>;
}
