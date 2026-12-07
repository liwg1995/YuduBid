import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { factoryDisplayName } from './factoryDisplayName';
import { useEffect, useRef, useState } from 'react';
import type { FactoryConversation,FactoryWorkflowProposal } from '../../shared/types/factoryConversations';
import type { FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import { useToast } from '../../shared/ui/ToastProvider';

export default function FactoryConversationTask({session,onClose,onCreated,initialWorkflowId='personal-full-delivery',proposal}:{proposal?:FactoryWorkflowProposal;initialWorkflowId?:string;session:FactoryConversation;onClose:()=>void;onCreated:(id:string,started?:boolean)=>void}) {
  const [source]=useState(session);
  const initialTitle=proposal?.title||source.title.slice(0,100);
  const initialWorkflow=proposal?.workflowId||initialWorkflowId;
  const [title,setTitle]=useState(initialTitle);
  const initialDescription=proposal?.description||[source.projectContext?.goal?.slice(0,1000),source.messages.filter(item=>item.role==='user').slice(-6).map(item=>item.content).join('\n\n').slice(-2800)].filter(Boolean).join('\n\n');
  const [description,setDescription]=useState(initialDescription);
  const [workflows,setWorkflows]=useState<FactoryRequirementWorkflow[]>([]);
  const [workflowId,setWorkflowId]=useState(initialWorkflow);
  const [busy,setBusy]=useState(false);
  const requestId=useRef(crypto.randomUUID());
  const {confirm}=useAppDialog();
  async function close(){const initial=initialDescription;if(title!==initialTitle||description!==initial||workflowId!==initialWorkflow){if(!await confirm({title:'放弃未保存的任务要求？',description:'关闭后不会创建任务，原对话和源码仍保留。',confirmLabel:'放弃并关闭'}))return;}onClose();}
  const {showToast}=useToast();
  useEffect(()=>{let disposed=false;void window.yibiao!.factory.requirementWorkflows().then(items=>{if(!disposed)setWorkflows(items.filter(item=>item.published!==false));}).catch(error=>showToast(String(error),'error'));return()=>{disposed=true;};},[showToast]);
  async function create(start=false){setBusy(true);let created:string|undefined;try{created=await window.yibiao!.factory.conversationRequirementCreate({id:source.id,title,description,workflowId,expectedWorkflowVersion:workflows.find(item=>item.id===workflowId)?.version,requestId:requestId.current,expectedMessageId:source.messages.at(-1)!.id});if(start)await window.yibiao!.factory.requirementStart({id:created});showToast(start?'流程已启动，可在对话旁查看进度。':'流程任务已创建，确认后可手动启动。','success');onCreated(created,start);}catch(error){showToast(created?'任务已创建，启动未完成：'+String(error):String(error),'error');if(created)onCreated(created,true);}finally{setBusy(false);}}
  return <AppDialog open title="从对话创建流程任务" description="默认先生成需求规格、设计说明和测试用例，经个人复核后再开始编码。确认并启动后开始执行，到个人复核节点等待你处理。" cardClassName="factory-page factory-req-dialog" preventClose={busy} onOpenChange={open=>{if(!open)void close();}} actions={<><small className="factory-req-foot-note">保留原对话，沿用角色与默认模型配置</small><button disabled={busy} onClick={()=>void close()}>取消</button><button type="button" disabled={busy||!title.trim()||!description.trim()||!workflows.length} onClick={()=>void create(false)}>创建并查看任务</button><button className="factory-primary" form="factory-conversation-task" type="submit" disabled={busy||!title.trim()||!description.trim()||!workflows.length}>{busy?'正在创建…':'确认并启动流程'}</button></>}>
    <form id="factory-conversation-task" className="factory-req-create-form" onSubmit={event=>{event.preventDefault();void create(true);}}>
      <section className="factory-handoff-summary" aria-label="对话交接清单"><strong>将交接给标准流程</strong><ul><li>来源对话：{source.projectContext?.name||source.title}</li><li>源码：{source.workspace||source.sourceProjectId?'复制当前源码形成独立快照，原目录保留':'从零创建工作区'}</li><li>资料：项目公共资料 {source.projectContext?.references.length||0} 项，保留对话摘录；待发消息不纳入</li><li>验证：已有执行记录作为参考，新流程需要核对自己的源码与检查结果</li></ul><p>确认后将执行以下步骤；标为个人复核的节点会暂停等待你。</p><ol>{workflows.find(item=>item.id===workflowId)?.nodes.map(node=><li key={node.id}>{node.name}{node.type==='approval'?' · 等待你复核':''}</li>)}</ol></section>
      {proposal&&<p className="factory-field-hint">助手建议：{proposal.name} v{proposal.version}；确认时使用当前已发布的 v{workflows.find(item=>item.id===workflowId)?.version||'…'}，请核对下方要求及步骤。</p>}
      <label>任务标题<input aria-label="对话任务标题" required maxLength={100} disabled={busy} value={title} onChange={event=>setTitle(event.target.value)}/></label>
      <label>确认任务要求<textarea aria-label="对话任务要求" required rows={6} maxLength={4000} disabled={busy} value={description} onChange={event=>setDescription(event.target.value)}/><small>补充功能边界、约束和验收条件。以此处确认的要求为准，对话摘录仅供参考。</small></label>
      <label>标准流程<select aria-label="对话任务标准流程" disabled={busy} value={workflowId} onChange={event=>setWorkflowId(event.target.value)}>{workflows.map(item=><option key={item.id} value={item.id} disabled={item.id==='issue-fix-production'&&!source.workspace&&!source.sourceProjectId}>{factoryDisplayName(item.name)}{item.id==='issue-fix-production'&&!source.workspace&&!source.sourceProjectId?'（需要已有源码）':''}</option>)}</select></label>
      <p className="factory-field-hint">{source.workspace||source.sourceProjectId?'将复制当前源码到独立快照，后续标准流程不修改原目录。':'当前只有讨论内容，将从零创建工作区。'}流程仍从需求定型开始，再进入设计与后续阶段。</p>
      <details><summary>查看将引用的对话摘录</summary><pre className="factory-conversation-excerpt">{source.messages.slice(-20).map(item=>(item.role==='user'?'我':'助手')+'：'+item.content).join('\n\n').slice(-6000)}</pre><small>最多引用最近20条消息及末尾6000字，较早内容请在要求中补充。草稿和待发消息不纳入。</small></details>
    </form>
  </AppDialog>;
}
