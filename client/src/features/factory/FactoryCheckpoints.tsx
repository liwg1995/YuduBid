import { factoryDisplayName } from './factoryDisplayName';
import {useState} from 'react';
import AppDialog from '../../shared/ui/AppDialog';
import {useToast} from '../../shared/ui/ToastProvider';
import type {FactoryCheckpoint} from '../../shared/types/factoryConversations';
export default function FactoryCheckpoints({id,kind,canSave,onRestore}:{id:string;kind:'requirement'|'conversation';canSave:boolean;onRestore:(id:string)=>void}){
 const [open,setOpen]=useState(false),[items,setItems]=useState<FactoryCheckpoint[]>([]),[busy,setBusy]=useState(false);const {showToast}=useToast();const api=window.yibiao!.factory;
 async function load(){setItems(await(kind==='requirement'?api.requirementCheckpointList(id):api.conversationCheckpointList(id)));}
 async function act(run:()=>Promise<void>){setBusy(true);try{await run();}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 return <><button type="button" onClick={()=>{setOpen(true);void act(load);}}>检查点</button><AppDialog open={open} onOpenChange={setOpen} title="工作区检查点" description="保存源码与流程位置；恢复时创建独立副本，保留原目录。依赖缓存、Git元数据和密钥文件不纳入快照，恢复后可能需要重新安装依赖。" cardClassName="factory-page factory-req-dialog" preventClose={busy} actions={<><button disabled={busy||!canSave} onClick={()=>void act(async()=>{await(kind==='requirement'?api.requirementCheckpoint({id}):api.conversationCheckpoint({id}));await load();showToast('工作区检查点已保存。','success');})}>保存当前检查点</button><button disabled={busy} onClick={()=>setOpen(false)}>完成</button></>}><div className="factory-checkpoint-list">{items.map(item=><article key={item.id}><div><strong>{factoryDisplayName(item.name)}</strong><small>{new Date(item.at).toLocaleString('zh-CN')} · {item.fileCount} 个文件 · {(item.bytes/1024).toFixed(1)} KB</small></div><button disabled={busy} onClick={()=>void act(async()=>{const next=await(kind==='requirement'?api.requirementCheckpointRestore({id,checkpointId:item.id}):api.conversationCheckpointRestore({id,checkpointId:item.id}));setOpen(false);onRestore(next);})}>恢复为副本</button></article>)}{!items.length&&<p>暂无检查点。暂停流程会自动保存，也可以在任务空闲时手动保存。</p>}{!canSave&&<small>运行中的工作区不能保存快照，请先暂停流程或停止回复。</small>}</div></AppDialog></>;
}
