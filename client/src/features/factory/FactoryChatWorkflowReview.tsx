import {useState} from 'react';
import type {FactoryRequirement} from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import {useToast} from '../../shared/ui/ToastProvider';
import {useAppDialog} from '../../shared/ui/AppDialogProvider';
import FactoryReviewEvidence from './FactoryReviewEvidence';

/** Keep review evidence and the decision in the chat; the Main service validates the review ID. */
export default function FactoryChatWorkflowReview({task,onUpdated,onOpen}:{task:FactoryRequirement;onUpdated:(task:FactoryRequirement)=>void;onOpen:()=>void}) {
 const [snapshot,setSnapshot]=useState<FactoryRequirement>(),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
 const {showToast}=useToast(),{confirm}=useAppDialog();
 const stale=Boolean(snapshot&&(task.status!=='waiting'||snapshot.reviewId!==task.reviewId));
 async function open(){setBusy(true);try{const current=await window.yibiao!.factory.requirementProgress(task.id);onUpdated(current);if(current.status!=='waiting')throw Error('流程已不在待复核阶段，请查看最新进展。');setSnapshot(current);setNote('');}catch(error){showToast(String(error),'error');}finally{setBusy(false);}}
 async function close(){if(busy)return false;if(note.trim()&&!await confirm({title:'放弃未提交的复核意见？',description:'复核尚未提交，关闭后会清空本次填写的意见。',confirmLabel:'放弃意见'}))return false;setSnapshot(undefined);setNote('');return true;}
 async function review(decision:'approve'|'return'){
  if(!snapshot||stale||busy||decision==='return'&&!note.trim())return;
  setBusy(true);
  try{
   await window.yibiao!.factory.requirementReview({id:task.id,decision,note:note.trim(),expectedReviewId:snapshot.reviewId});
   setSnapshot(undefined);setNote('');
   showToast(decision==='approve'?'复核已通过，流程将继续执行。':'已退回修改。','success');
   onUpdated(await window.yibiao!.factory.requirementProgress(task.id));
  }catch(error){showToast(String(error),'error');}finally{setBusy(false);}
 }
 const node=snapshot?.nodes[snapshot.cursor];
 return <><button type="button" disabled={busy} onClick={task.status==='waiting'?()=>void open():onOpen}>{task.status==='waiting'?(busy&&!snapshot?'正在读取复核…':'在对话中复核'):'任务详情'}</button>
 <AppDialog open={Boolean(snapshot)} onOpenChange={open=>{if(!open)void close();}} title={node?.name||'流程复核'} description="在当前对话核对阶段成果并提交复核，结果会同步到流程任务。" cardClassName="factory-page factory-req-dialog factory-chat-review-dialog" preventClose={busy} actions={<><button type="button" disabled={busy} onClick={()=>void close()}>返回对话</button><button type="button" disabled={busy||stale||!note.trim()} onClick={()=>void review('return')}>退回修改</button><button type="button" className="factory-primary" disabled={busy||stale} onClick={()=>void review('approve')}>{busy?'正在提交…':'复核通过并继续'}</button></>}>
  <div className="factory-chat-review-layout">{stale&&<p role="alert">复核阶段已变化，请保留需要的意见，关闭后重新打开当前复核。</p>}<div className="factory-chat-review-evidence">{snapshot&&<FactoryReviewEvidence task={snapshot} onWorkspace={()=>{void close().then(closed=>{if(closed)onOpen();});}}/>}</div><aside className="factory-chat-review-decision"><div className="factory-review-decision-heading"><small>你的决定</small><h3>核对后继续流程</h3><p>通过会进入下一阶段；退回会重新生成对应产物。</p></div><label>复核意见<textarea aria-label="对话流程复核意见" value={note} onChange={event=>setNote(event.target.value)} maxLength={4000} rows={6} placeholder="通过时可补充结论；退回时请说明需要修改的内容。"/></label><p>退回目标：{snapshot?.nodes.find(item=>item.id===node?.rejectTo)?.name||'模板指定阶段'}</p><small>退回时请写明修改要求，便于下一轮逐项处理。</small></aside></div>
 </AppDialog></>;
}
