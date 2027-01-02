import FactorySectionHeading from './FactorySectionHeading';
import {useFactoryChatScroll} from './useFactoryChatScroll';
import FactoryWorkflowProgress from './FactoryWorkflowProgress';
import FactoryWorkflowStatusLabel from './FactoryWorkflowStatusLabel';
import {useFactoryAttachments} from './useFactoryAttachments';
import FactoryConversationMore from './FactoryConversationMore';
import FactoryConversationRemove from './FactoryConversationRemove';
import FactoryConversationPlan from './FactoryConversationPlan';
import FactoryConversationQuestion from './FactoryConversationQuestion';
import FactoryConversationRuntime from './FactoryConversationRuntime';
import FactoryConversationFailure from './FactoryConversationFailure';
import FactoryChatProjectDialog from './FactoryChatProjectDialog';
import type { FactoryChatProject, FactoryProjectContext as ChatProjectContext } from '../../shared/types/factoryConversations';
import { toChineseErrorMessage } from '../../shared/utils/userFacingError';
import FactoryConversationPermissions from './FactoryConversationPermissions';
import {useFactoryMentions} from './useFactoryMentions';
import {FactoryConversationDeliveryDialog} from './FactoryConversationDelivery';
import FactoryConversationSidebar from './FactoryConversationSidebar';
import FactoryMessageActions from './FactoryMessageActions';
import FactoryMessageSearch from './FactoryMessageSearch';
import FactoryMessageResults from './FactoryMessageResults';
import FactoryWorkflowControl from './FactoryWorkflowControl';
import FactoryConversationModel from './FactoryConversationModel';
import {factoryWorkflowProgressUpdated} from './factoryWorkflowStatus';
import type { FactoryRequirementSummary } from '../../shared/types/factoryRequirements';
import FactoryChatOverview from './FactoryChatOverview';
import FactoryWorkflowProposal from './FactoryWorkflowProposal';
import FactoryRequirementPage from './FactoryRequirementPage';
import {canNavigateToSection,registerNavigationBlocker} from '../../shared/navigationBlocker';
import FactoryConversationResults from './FactoryConversationResults';
import FactoryTurnOutcome from './FactoryTurnOutcome';
import { openFactoryWorkspace } from './factoryWorkspaceNavigation';
import ExecutionActivity from './FactoryExecutionActivity';
import FactoryProjectContext from './FactoryProjectContext';
import { factoryDisplayName } from './factoryDisplayName';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import FactoryConversationTask from './FactoryConversationTask';
import FactoryUsage from './FactoryUsage';
import FactorySchedules from './FactorySchedules';
import FactoryCheckpoints from './FactoryCheckpoints';
import FactoryConversationQueue from './FactoryConversationQueue';
import FactoryMcpReviews from './FactoryMcpReviews';
import FactoryConversationReferences from './FactoryConversationReferences';
import type {FactoryConversationReference,FactoryWorkflowProposal as WorkflowProposal} from '../../shared/types/factoryConversations';
import { memo, useEffect, useMemo, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CodeIcon, StopIcon } from '@radix-ui/react-icons';
import type { FactoryConversation, FactoryConversationSummary, FactoryConversationCliStatus } from '../../shared/types/factoryConversations';
import type { SectionId } from '../../shared/types/navigation';
import AppDialog from '../../shared/ui/AppDialog';
import MarkdownContent from '../../shared/ui/MarkdownRenderer';
import { useToast } from '../../shared/ui/ToastProvider';
import './factory.css';
import './factoryChatWorkspace.css';
import {useFactoryChatDraft} from './FactoryChatDraft';

const MarkdownRenderer = memo(MarkdownContent);
const FactoryExecutionActivity = memo(ExecutionActivity);
const api = () => window.yibiao!.factory;
function syncLinkedWorkflows(session:FactoryConversation|undefined,tasks:Pick<FactoryRequirementSummary,'id'|'status'|'developmentAction'>[]){
  if(!session?.requirements?.length)return session;
  const byId=new Map(tasks.map(task=>[task.id,task]));
  let changed=false;
  const requirements=session.requirements.map(item=>{
    const task=byId.get(item.id);
    if(!task||task.status===item.status&&task.developmentAction===item.developmentAction)return item;
    changed=true;
    return {...item,status:task.status,developmentAction:task.developmentAction};
  });
  return changed?{...session,requirements}:session;
}
export default function FactoryConversationPage({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const {confirm}=useAppDialog();
  const [chatProjects,setChatProjects]=useState<FactoryChatProject[]>([]);
  const [projectDialog,setProjectDialog]=useState<{project?:FactoryChatProject}>();
  const focusProjectChat = useRef(false);
  const [createdProject, setCreatedProject] = useState<{ id: string; entered: boolean }>();
  const [moving,setMoving]=useState<FactoryConversationSummary>();
  const [moveTarget,setMoveTarget]=useState('');
  const [createProjectId,setCreateProjectId]=useState('');
  async function refreshSession(id: string) {
    const next = await api().conversationGet(id);
    setSession(current => current?.id === next.id ? next : current);
  }
  async function refreshProjects() {
    const [groups, list] = await Promise.all([api().conversationProjectsList(), api().conversationList()]);
    setChatProjects(groups);
    setItems(list);
    if (id) await refreshSession(id);
  }
  const [removingConversation,setRemovingConversation]=useState<FactoryConversationSummary>();
  const [items, setItems] = useState<FactoryConversationSummary[]>([]);
  const [id, setId] = useState<string>();
  const [session, setSession] = useState<FactoryConversation>();
  const [text, setText] = useState('');
  const [homeModel,setHomeModel]=useState('default');
  const [summaryOpen,setSummaryOpen]=useState(false);
  const [resultsExpanded,setResultsExpanded]=useState(false);
  const [resultsOpen,setResultsOpen]=useState(false);
  const [deliveryId,setDeliveryId]=useState<string>();
  const [resultsRunId,setResultsRunId]=useState<string>();
  const [flowId,setFlowId]=useState<string>();
  const [taskProposal,setTaskProposal]=useState<WorkflowProposal>();
  const homeDirty=useRef(false);homeDirty.current=!session&&Boolean(text.trim());
  const resultsTrigger=useRef<HTMLButtonElement>(null);
  const [inputHeight,setInputHeight]=useState(72);
  const composing=useRef(false);
  const messagesRef=useRef<HTMLDivElement>(null);
  const followOutput=useRef(true);
  const [readingHistory,setReadingHistory]=useState(false);
  useFactoryChatScroll({messagesRef,followOutput,onReadingHistory:setReadingHistory,conversationId:session?.id});
  const selectionRequest=useRef(0);
  const resultOrigin=useRef<HTMLElement|null>(null);
  const returnToResultOrigin=useRef(false);
  useEffect(()=>{if(resultsOpen||!returnToResultOrigin.current)return;returnToResultOrigin.current=false;const target=resultOrigin.current?.isConnected?resultOrigin.current:resultsTrigger.current;target?.focus();},[resultsOpen]);
  function closeResults(){returnToResultOrigin.current=true;setResultsOpen(false);}
  const submission=useRef<{key:string;id:string}|undefined>(undefined);
  const [allowDevelopment,setAllowDevelopment]=useState(false);
  const [references,setReferences]=useState<FactoryConversationReference[]>([]);
  const {updateDraft, flushDraft, saveInBackground} = useFactoryChatDraft();
  function updateText(value: string) {
    setText(value);
    if (session) updateDraft({id: session.id, text: value});
  }
  function updateReferences(value: FactoryConversationReference[]) {
    setReferences(value);
    if (session) updateDraft({id: session.id, references: value});
  }
  const mentions = useFactoryMentions({
    text, onText: updateText, selected: references, scope: session?.id,
    onPick: ref => {
      if (!references.some(item => item.kind === ref.kind && item.id === ref.id)) updateReferences([...references, ref]);
    },
  });
  useLayoutEffect(()=>{const input=mentions.input.current;if(!input)return;input.style.height='56px';input.style.height=Math.max(inputHeight,text?Math.min(144,input.scrollHeight):56)+'px';},[text,inputHeight,session?.id]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attachmentBusy,setAttachmentBusy]=useState(false);
  const attachments=useFactoryAttachments({value:references,onChange:updateReferences,scope:session?.id||'home',modelResourceId:session?.modelResourceId||homeModel,disabled:busy,onBusy:setAttachmentBusy});
  if(!session&&attachments.hasAttachments)homeDirty.current=true;
  const [creating, setCreating] = useState(false);
  const [taskOpen,setTaskOpen]=useState(false);
  const [taskWorkflow,setTaskWorkflow]=useState('personal-full-delivery');
  useEffect(() => {
    if (flowId) return;
    return registerNavigationBlocker(async () => {
      if (attachmentBusy) {
        showToast('请等待附件读取完成。', 'info');
        return false;
      }
      try { await flushDraft(); }
      catch (error) { showToast(String(error), 'error'); return false; }
      return !homeDirty.current || await confirm({
        title:'需求尚未发送', description:'离开会放弃首页中尚未发送的需求，可以取消并先发送。', confirmLabel:'放弃并离开'
      });
    });
  }, [flowId, confirm, flushDraft, showToast, attachmentBusy]);
  async function showResults(runId?:string,trigger?:HTMLElement){resultOrigin.current=trigger||resultsTrigger.current;if(flowId&&!await canNavigateToSection('factory-chat'))return;setFlowId(undefined);setResultsRunId(runId);setResultsOpen(true);}
  async function toggleLinkedFlow(next: string) {
    if (flowId !== next) { await openFlow(next); return; }
    if (await canNavigateToSection('factory-chat')) setFlowId(undefined);
  }
  async function openFlow(next:string){if(flowId&&flowId!==next&&!await canNavigateToSection('factory-chat'))return;setResultsOpen(false);setFlowId(next);}
  function openTask(id:string){localStorage.setItem('factory-active-requirement',id);onNavigate('factory-tasks');}
  const [existingSource, setExistingSource] = useState(false);
  const [executor, setExecutor] = useState('model');
  const [model, setModel] = useState('');
  const [runtime, setRuntime] = useState<'native' | 'docker'>('native');
  const [dockerImage, setDockerImage] = useState('');
  const [detection, setDetection] = useState<FactoryConversationCliStatus>();
  const [executors, setExecutors] = useState<{ id: string; name: string }[]>([]);
  useEffect(()=>{const selected=localStorage.getItem('factory-active-conversation');if(selected){localStorage.removeItem('factory-active-conversation');void select(selected).then(()=>{const source=localStorage.getItem('factory-chat-flow-source');if(source){localStorage.removeItem('factory-chat-flow-source');try{const value=JSON.parse(source);if(value.conversationId===selected)setFlowId(value.taskId);}catch{}}}).catch(err=>showToast(String(err),'error'));}},[]);
  useEffect(() => { void api().projectExecutors().then(setExecutors).catch(err => showToast(String(err), 'error')); }, [showToast]);
  useEffect(() => {
    let disposed=false,timer:number,listRequest=0;
    async function readList(){
      const request=++listRequest;
      const list=await api().conversationList();
      if(!disposed&&request===listRequest)setItems(list);
    }
    let polling = false;
    async function poll(){
      if (polling) return;
      polling = true;
      try{
        const [,groups]=await Promise.all([readList(),api().conversationProjectsList()]);
        if(!disposed){setChatProjects(groups);setError('');}
      }catch(error){if(!disposed)setError(String(error));}
      finally {
        polling = false;
        if (!disposed && !document.hidden) timer = window.setTimeout(poll,3000);
      }
    }
    const refreshWorkflowBadges=()=>void readList().catch(error=>{if(!disposed)setError(String(error));});
    const onVisibility = () => {
      window.clearTimeout(timer);
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(factoryWorkflowProgressUpdated,refreshWorkflowBadges);
    void poll();
    return()=>{
      disposed=true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(factoryWorkflowProgressUpdated,refreshWorkflowBadges);
    };
  },[id]);
  useEffect(()=>{
    if (!id || !session?.requirements?.length) return;
    const onUpdated = (event: Event) => {
      const task = (event as CustomEvent<FactoryRequirementSummary>).detail;
      setSession(previous => previous?.id === id ? syncLinkedWorkflows(previous, [task]) : previous);
    };
    window.addEventListener(factoryWorkflowProgressUpdated, onUpdated);
    return () => window.removeEventListener(factoryWorkflowProgressUpdated, onUpdated);
  }, [id, session?.requirements?.length]);
  useEffect(()=>api().onConversationUpdate(event=>{
    if(event.id!==id)return;
    setSession(previous=>{
      if(!previous||previous.id!==event.id)return previous;
      if(event.workspace){
        let workspace=event.workspace;
        if(event.workspaceDelta&&previous.workspace?.id===workspace.id){
          const runs=new Map(previous.workspace.runs.map(run=>[run.id,run]));
          for(const run of workspace.runs)runs.set(run.id,{...runs.get(run.id),...run});
          workspace={...previous.workspace,...workspace,runs:[...runs.values()]};
        }
        const task=previous.executionTask;
        const run=event.workspace.runs.find(item=>item.id===(previous.runId||task?.lastRunId));
        const plan=run?.completionTask?.id===task?.id?run?.completionTask?.plan:undefined;
        return {...previous,workspace,executionTask:task&&plan&&plan.revision>(task.plan?.revision||0)?{...task,plan}:task};
      }
      if(event.state){const state=event.state;const live=state.status==='running'&&state.live?.status==='正在生成回复'&&previous.live&&previous.live.messageId===state.activeMessageId&&previous.live.content.length>state.live.content.length?previous.live:state.live;return {...state,live,workspace:previous.workspace,requirements:previous.requirements};}
      return event.live&&previous.status==='running'&&event.live.messageId===previous.activeMessageId?{...previous,live:event.live}:previous;
    });
    if(event.state&&event.state.status!=='running')void api().conversationGet(event.id).then(next=>setSession(previous=>previous?.id===next.id&&!(previous.status==='running'&&previous.activeMessageId!==next.activeMessageId)?next:previous)).catch(()=>{});
  }),[id]);
  const actionPending = useRef(false);
  async function act(action: () => Promise<unknown>) {
    if (actionPending.current || busy) return;
    actionPending.current = true;
    setBusy(true); try { await action(); } catch (err) { showToast(err instanceof Error ? err.message : String(err), 'error'); } finally { actionPending.current = false; setBusy(false); }
  }
  async function removeConversation(item:FactoryConversationSummary) {
    if(flowId&&!await canNavigateToSection('factory-chat'))return;
    if (item.id === id) {
      try { await flushDraft(); } catch (error) { showToast(String(error), 'error'); return; }
    }
    setRemovingConversation(item);
  }
  function resetSelection(value?: FactoryConversation) {
    setFlowId(undefined);
    setId(value?.id);
    setResultsOpen(false);
    setResultsExpanded(false);
    setResultsRunId(undefined);
    setSummaryOpen(false);
    setTaskOpen(false);
    setAllowDevelopment(false);
    followOutput.current = true;
    composing.current = false;
    setReadingHistory(false);
    submission.current = undefined;
    setSession(value);
    setText(value?.draft ?? '');
    setReferences(value?.draftReferences ?? []);
  }
  async function removedConversation(item: FactoryConversationSummary) {
    if (id === item.id) resetSelection();
    if (localStorage.getItem('factory-active-conversation') === item.id) localStorage.removeItem('factory-active-conversation');
    setItems(await api().conversationList());
  }
  async function returnHome() {
    if (flowId && !await canNavigateToSection('factory-chat')) return;
    await flushDraft();
    selectionRequest.current++;
    resetSelection();
  }

  async function select(nextId: string, navigationChecked = false) {
    if (!navigationChecked && (flowId || homeDirty.current) && !await canNavigateToSection('factory-chat')) return;
    const request = ++selectionRequest.current;
    await flushDraft();
    const value = await api().conversationGet(nextId);
    if (request !== selectionRequest.current) return;
    resetSelection(value);
    return value;
  }
  async function openNewConversation(nextId: string) {
    const initial = !session && (text || references.length) ? {id: nextId, text, references} : undefined;
    const value = await select(nextId, true);
    if (!value) return;
    setCreating(false);
    if (initial) {
      setText(initial.text);
      setReferences(initial.references);
      updateDraft(initial);
      await flushDraft();
    }
    return value;
  }
  async function createChatProject(context: ChatProjectContext, sourceProjectId: string | null, enter: boolean) {
    if (enter) {
      if (flowId && !await canNavigateToSection('factory-chat')) return;
      await flushDraft();
    }
    const project = await api().conversationProjectsSave({ context, sourceProjectId });
    // 分组已经落盘。首条对话打开失败时仍保留项目，避免再次提交创建重复分组。
    setChatProjects(groups => [{ ...project, conversationCount: 0 }, ...groups.filter(group => group.id !== project.id)]);
    let entered = false;
    try {
      if (enter) {
        const nextId = await api().conversationCreate({ chatProjectId: project.id, modelResourceId: homeModel });
        entered = !!await openNewConversation(nextId);
      }
      showToast(entered ? '项目已创建，已打开首条对话。' : '项目已创建。', 'success');
    } catch (error) {
      showToast('项目已创建，打开首条对话时遇到问题。' + toChineseErrorMessage(error), 'error');
    } finally {
      focusProjectChat.current = entered;
      setCreatedProject({ id: project.id, entered });
      setProjectDialog(undefined);
    }
  }
  async function create(existing = false) {
    if(flowId&&!await canNavigateToSection('factory-chat'))return;
    await flushDraft();
    let sourceProjectId: string | undefined;
    if (existing) { const project = await api().projectOpen(); if (!project) return; sourceProjectId = project.id; }

    const created=await api().conversationCreate({ chatProjectId:createProjectId||undefined,sourceProjectId, modelResourceId:executor==='model'?homeModel:undefined, executor: executor as NonNullable<FactoryConversation['executor']>, model: model || undefined, runtime: executor === 'codex' ? runtime : 'native', dockerImage: executor === 'codex' && runtime === 'docker' ? dockerImage.trim() : undefined });
    await openNewConversation(created);
  }
  async function startFromHome() {
    if ((!text.trim() && !attachments.hasAttachments) || (flowId && !await canNavigateToSection('factory-chat'))) return;
    const id = await api().conversationCreate({modelResourceId: homeModel});
    // Preserve both text and uploaded files if the model refuses the first send.
    const created = await openNewConversation(id);
    if (created) await submit('send', created);
  }
  function openCreate(existing = false,projectId?:string) { setCreateProjectId(projectId||'');setExistingSource(existing); setCreating(true); }
  const cliName = executors.find(item => item.id === session?.executor)?.name || session?.executor;
  const usesCli = Boolean(session?.executor && session.executor !== 'model');
  const running = session?.status === 'running';
  const hasDeveloper=references.some(item=>item.kind==='role'&&item.roleKind==='development');
  useEffect(()=>{if(!hasDeveloper)setAllowDevelopment(false);},[hasDeveloper]);
  const run = session?.workspace?.runs.find(item => item.id === session.runId);
  async function submit(mode:'send'|'queue'|'steer', target = session) {
    if (!target) return;
    await flushDraft();
    const key=JSON.stringify({id:target.id,text,references,allowDevelopment,mode});
    if(submission.current?.key!==key)submission.current={key,id:crypto.randomUUID()};
    await api().conversationSend({id:target.id,text:text.trim()||(attachments.hasAttachments?'请查看这些附件。':''),references,allowDevelopment:hasDeveloper&&allowDevelopment,mode,requestId:submission.current.id,expectedMessageId:target.activeMessageId});
    submission.current = undefined;
    setText('');
    setReferences(references.filter(item => item.kind !== 'attachment'));
    setAllowDevelopment(false);
    const next = await api().conversationGet(target.id);
    setReferences(next.draftReferences || []);
    setSession(next);
    requestAnimationFrame(() => {
      // 提交时禁用输入框会让焦点回到 body。用户若已打开模型选择器等控件，保留新焦点。
      if (document.activeElement === document.body) mentions.input.current?.focus({preventScroll: true});
    });
  }
  async function queueAction(payload:Parameters<ReturnType<typeof api>['conversationQueueAction']>[0]) {
    setBusy(true);try{await api().conversationQueueAction(payload);await refreshSession(payload.id);return true;}catch(err){showToast(String(err),'error');return false;}finally{setBusy(false);}
  }

  function quoteMessage(content: string) {
    const input = mentions.input.current;
    if (!input || input.disabled) return;
    const quote = '> ' + content.trim().split('\n').join('\n> ');
    const next = (input.value ? input.value + '\n\n' : '') + quote + '\n\n';
    if (next.length > 8000) { showToast('引用后超过8000字，请先选取需要的片段。', 'info'); return; }
    updateText(next);
    input.focus();
  }
  const projectName = session?.chatProjectId
    ? chatProjects.find(project => project.id === session.chatProjectId)?.name || session.projectContext?.name
    : session?.projectContext?.name;
  const resultsVisible = resultsOpen && Boolean(session?.workspace);
  const sidebar = useMemo(() => (
      <FactoryConversationSidebar items={items} projects={chatProjects} createdProject={createdProject} id={id} busy={busy||attachmentBusy} onCreate={projectId=>openCreate(false,projectId)} onProjectCreate={()=>setProjectDialog({})} onProjectEdit={project=>setProjectDialog({project})} onMove={item=>{setMoving(item);setMoveTarget(item.chatProjectId||'');}} onSelect={next=>void act(()=>select(next))} onRemove={item=>void removeConversation(item)}/>
  ), [items, chatProjects, createdProject, id, busy, attachmentBusy, flowId, flushDraft, showToast]);

  const runs = useMemo(() => new Map(session?.workspace?.runs.map(run => [run.id, run])), [session?.workspace?.runs]);
  const rolesByMessage = useMemo(() => {
    const index = new Map<string, Map<string, string>>();
    for (const call of session?.roleCalls || []) {
      if (!call.runId) continue;
      const roles = index.get(call.messageId) ?? new Map<string, string>();
      roles.set(call.runId, call.roleName);
      index.set(call.messageId, roles);
    }
    return index;
  }, [session?.roleCalls]);

  // Keep the transcript independent of keystrokes and sidebar polling. Quoting
  // reads the live textarea so memoized message controls cannot overwrite edits.
  const transcript = useMemo(() => {
    if (!session) return null;
    const displayedMessages = [...session.messages];
    const latestAssistantId=displayedMessages.slice().reverse().find(message=>message.role==='assistant')?.id;
    const active = session.messages.find(message => message.id === session.activeMessageId);
    if ((running || session.live || active?.executionIntro) && session.activeMessageId
      && !session.messages.some(message => message.replyToId === session.activeMessageId)) {
      displayedMessages.push({
        id: 'pending-' + session.activeMessageId, replyToId: session.activeMessageId, role: 'assistant',
        executionIntro: active?.executionIntro,
        content: session.phase==='workspace' || session.phase==='collaboration' ? '' : session.live?.content || '',
        reasoning: session.live?.reasoning, at: active?.at || session.updatedAt, pending: true,
      });
    }
    return <div ref={messagesRef} key={session.id} className="factory-chat-messages" aria-label="对话消息">{displayedMessages.length ? displayedMessages.map(message => <article key={message.replyToId?'reply-'+message.replyToId:message.id} className={message.pending?'factory-chat-live':undefined} data-message-id={message.id} tabIndex={-1} data-role={message.role}><header>{message.role==='assistant'&&<span className="factory-chat-avatar" aria-hidden="true"><CodeIcon/></span>}{message.role === 'user' ? '我' : '开发助手'}{message.trigger==='steer'&&<small>转向消息</small>}{message.pending&&<small className="factory-chat-state" data-active={running} role="status">{running?(session.phase==='workspace'?'正在执行开发任务':session.phase==='collaboration'?'正在协作':session.live?.status||'正在连接模型…'):session.status==='stopped'?'你已停止'+(run?' · 已用时 '+Math.max(0,Math.round((Date.parse(run.finishedAt||session.updatedAt)-Date.parse(run.startedAt))/1000))+'秒':''):session.status==='waiting'?'待你补充':session.status==='interrupted'?'执行中断':'本轮未完成'}</small>}<time>{new Date(message.at).toLocaleTimeString('zh-CN')}</time></header><>{message.pending&&!message.content&&!message.reasoning&&!run&&<p className="factory-chat-waiting">{running?(session.live?.status.includes('整理')?'正在整理对话上下文':session.phase==='workspace'?'正在执行开发任务':usesCli?'正在等待执行器回复':'正在等待模型回复'):session.status==='waiting'?'请在下方补充必要信息。':session.status==='stopped'?'本轮回复已停止。':'本轮回复未完成，请查看下方错误信息。'}{running&&<span className="factory-chat-waiting-dots" aria-hidden="true"><i/><i/><i/></span>}</p>}{message.role==='assistant'&&message.executionIntro&&<div className="factory-chat-intro factory-chat-content"><MarkdownRenderer allowRawHtml={false}>{message.executionIntro}</MarkdownRenderer></div>}{message.role==='assistant'&&<FactoryExecutionActivity showRaw={false} previewLimit={12} projectId={session.workspace?.id} runs={session.workspace?.runs} run={message.runId?runs.get(message.runId):message.pending?run:undefined}/>}{message.reasoning&&<details className="factory-chat-thinking"><summary><span className="factory-chat-thinking-label" data-active={Boolean(message.pending&&running&&!message.content)}>{message.pending&&running&&!message.content?'思考中':'思考过程'}</span><span className="factory-chat-thinking-note">模型返回 · 可展开</span></summary><pre>{message.reasoning}</pre></details>}<div className="factory-chat-content"><MarkdownRenderer allowRawHtml={false}>{message.content}</MarkdownRenderer>{message.workflowControl&&<FactoryWorkflowControl control={message.workflowControl} conversationId={session.id} messageId={message.id} busy={busy||running} onBusy={setBusy} beforeExecute={async()=>!flowId||await canNavigateToSection('factory-chat')} onOpen={next=>void openFlow(next)} onConversation={next=>void select(next,true)}/>}{message.workflowProposal&&<FactoryWorkflowProposal proposal={message.workflowProposal} linkedTask={session.requirements?.find(item=>item.sourceMessageId===message.id)} onOpenTask={next=>void openFlow(next)} current={!running&&message.id===session.messages.at(-1)?.id} busy={busy} onConfirm={()=>{setTaskProposal(message.workflowProposal);setTaskWorkflow(message.workflowProposal!.workflowId);setTaskOpen(true);}}/>}{message.references?.length?<details className="factory-chat-reference-receipt"><summary>已引用 {message.references.length} 项资料</summary><ul>{message.references.map(item=><li key={item.kind+item.id}>{item.archive?<button type="button" className="factory-archive-history-trigger" onClick={()=>attachments.open(item)}>{factoryDisplayName(item.name)} · {item.archive.files} 个文件</button>:factoryDisplayName(item.name)}{item.revision?' · v'+item.revision:''}</li>)}</ul></details>:null}</div></>{message.role==='user'&&message.status&&message.status!=='completed'&&message.status!=='running'&&(!session.error||message.id!==session.activeMessageId)&&<small className="factory-chat-turn-status">{({stopped:'本轮已停止，已写入的文件保留',failed:'本轮执行失败',interrupted:'上次执行中断',waiting:'待你补充'} as Record<string,string>)[message.status]||message.status}{message.trigger==='steer'?' · 来自中途转向':''}</small>}{!message.pending&&!(message.role==='assistant'&&message.id===latestAssistantId&&session.requirements?.some(item=>['running','pausing','stopping'].includes(item.status)))&&<FactoryMessageActions content={message.content} disabled={busy} onQuote={quoteMessage}/>}{message.id===latestAssistantId&&Boolean(session.requirements?.length)&&<div className="factory-chat-content">
            {session.requirements?.map(item=><FactoryWorkflowProgress onQuote={quoteMessage} key={item.id} id={item.id} onOpen={()=>void openFlow(item.id)}/>)}
          </div>}{message.role==='assistant'&&<FactoryMessageResults runs={runs} roles={message.replyToId ? rolesByMessage.get(message.replyToId) : undefined} runId={message.runId||(message.pending?run?.id:undefined)} onOpen={(next,trigger)=>void showResults(next,trigger)}/>}</article>) : <div className="factory-req-empty"><CodeIcon /><h2>先说说你想做什么</h2><p>写下需求或遇到的问题，输入 @ 引用项目资料。</p></div>}

            {session.executionTask?.plan&&<FactoryConversationPlan key={session.executionTask.id} session={session} onChanged={next=>setSession(current=>current?.id===next.id?next:current)}/>}
            {session.roleCalls?.map(call=><details key={call.id} className="factory-chat-collaboration"><summary>{call.roleName} · v{call.revision} · {({running:'执行中',completed:'已完成',failed:'失败',stopped:'已停止',interrupted:'执行中断'} as Record<string,string>)[call.status]||call.status}</summary><p>{call.task}</p><small>{call.capability==='workspace'?`工作区开发 · ${call.runtime==='docker'?'Docker · ':''}${call.executor==='model'?'文本模型':executors.find(item=>item.id===call.executor)?.name||call.executor||'准备执行环境'}`:'独立只读分析 · 本轮不运行CLI或MCP'}</small>{call.runId&&<details><summary>文件操作与脚本执行记录</summary><FactoryExecutionActivity showRaw={false} previewLimit={12} projectId={session.workspace?.id} runs={session.workspace?.runs} run={runs.get(call.runId)}/>{session.workspace?.runs.filter(item=>item.parentRunId===call.runId).map(item=><div key={item.id}><strong>{item.script} · {item.status} · 退出码 {item.exitCode??'等待'}</strong><pre className="factory-project-log">{item.output}</pre></div>)}</details>}<MarkdownRenderer allowRawHtml={false}>{call.output||call.error||'等待角色回复…'}</MarkdownRenderer></details>)}
            {session.pendingQuestion&&<FactoryConversationQuestion key={session.pendingQuestion.id} session={session} onChanged={async()=>{const next=await api().conversationGet(session.id);setSession(current=>current?.id===next.id?next:current);}}/>}
            <FactoryConversationFailure key={session.id+':'+session.activeMessageId} session={session}/>

          </div>;
  }, [session, busy, flowId, executors, showToast, updateDraft, flushDraft, mentions.input, runs, rolesByMessage]);
  return <section className="factory-page factory-chat-page" data-conversation={Boolean(session)}>
    <FactorySectionHeading section="chat"><FactoryMcpReviews/><FactoryUsage/><FactorySchedules onOpen={(kind,next)=>{if(kind==='conversation')void act(()=>select(next));else {localStorage.setItem('factory-active-requirement',next);onNavigate('factory-tasks');}}}/></FactorySectionHeading>
    {error && <p role="alert" className="factory-error">{error}</p>}
    <div className="factory-chat-layout" data-results={Boolean(flowId) || resultsVisible} data-results-expanded={resultsVisible && resultsExpanded && !flowId}>
      {removingConversation&&<FactoryConversationRemove id={removingConversation.id} onClose={()=>setRemovingConversation(undefined)} onRemoved={async()=>removedConversation(removingConversation)}/>}
      {sidebar}
      <div className="factory-chat-main">
        {session ? <><header className="factory-chat-heading">
          <button type="button" className="factory-chat-home" title="返回对话首页" aria-label="返回对话首页" disabled={busy||attachmentBusy} onClick={()=>void act(returnHome)}><ArrowLeftIcon/></button>
          <div className="factory-chat-heading-meta">
            <div className="factory-chat-title-line">
              {projectName && projectName!==session.title && <span className="factory-chat-project-name" title={projectName}>{projectName}</span>}
              <strong title={session.title}>{session.title}</strong>
              {(running || session.pendingQuestion) && <span className="yb-indicator" data-tone={session.pendingQuestion?'warning':'accent'}>{session.pendingQuestion?'待你补充':'执行中'}</span>}
            </div>
            <FactoryTurnOutcome session={session} onContinue={()=>{
              if (busy) return;
              if (!text.trim()) updateText(session.executionTask?.status==='pending'||session.error?'继续完成未完成的事宜':'继续修改：');
              mentions.input.current?.focus();
            }}/>
          </div>
          <div className="factory-chat-heading-actions" aria-label="对话操作">
            <FactoryConversationRuntime session={session} onRefresh={async()=>{const next=await api().conversationGet(session.id);setSession(current=>current?.id===next.id?next:current);}}/>
            <button type="button" className="factory-chat-delivery-trigger" onClick={()=>setDeliveryId(session.id)}>成果与复核</button>
            {session.workspace&&<button ref={resultsTrigger} aria-expanded={resultsOpen} onClick={()=>{if(resultsOpen)setResultsOpen(false);else void showResults();}}><CodeIcon/>查看成果</button>}
            <FactoryConversationMore>
            <FactoryProjectContext session={session} onSaved={()=>refreshSession(session.id)}/>
            {session.workspace&&<FactoryCheckpoints id={session.id} kind="conversation" canSave={!running} onRestore={next=>{void act(()=>select(next));}}/>}
            <button data-compact-label="创建流程任务" aria-label="从对话创建流程任务" disabled={busy||running||!session.messages.length||session.queue?.some(item=>item.status==='pending')} title="先结束当前回复并处理待发队列，再整理任务" onClick={()=>{setTaskProposal(undefined);setTaskWorkflow('personal-full-delivery');setTaskOpen(true);}}>从对话创建流程任务</button>
            </FactoryConversationMore>
          </div>
        </header>
          {session.requirements?.length ? (
            <nav className="factory-chat-task-links" aria-label="关联流程任务">
              <span>关联流程</span>
              {session.requirements.map(item=>(
                <div className="factory-chat-task-link" key={item.id}>
                  <span className="factory-chat-task-name" title={item.title}>{item.title}</span>
                  <FactoryWorkflowStatusLabel status={item.status} repository={item.repository} developmentAction={item.developmentAction} />
                  <button className="factory-chat-view-task" type="button" aria-expanded={flowId === item.id}
                    aria-controls={flowId === item.id ? 'factory-chat-flow-inspector' : undefined}
                    onClick={() => void toggleLinkedFlow(item.id)}>
                    查看任务<ArrowRightIcon aria-hidden="true" />
                  </button>
                </div>
              ))}
            </nav>
          ):null}
          {transcript}

          {readingHistory&&<div className="factory-jump-latest"><button type="button" onClick={()=>{messagesRef.current?.dispatchEvent(new Event('factory-follow-latest'));followOutput.current=true;setReadingHistory(false);if(messagesRef.current)messagesRef.current.scrollTop=messagesRef.current.scrollHeight;}}>回到最新消息</button></div>}
          {session.cliTurns?.length ? <div className="factory-chat-receipt">最近执行：{cliName} · {session.cliTurns.at(-1)!.isolation === 'docker' ? 'Docker容器' : session.cliTurns.at(-1)!.isolation==='full-access'?'本机完全访问':'本机隔离'} · {session.cliTurns.at(-1)!.resumed ? '原生会话续接' : '新会话（含上下文）'} · 退出码 {session.cliTurns.at(-1)!.exitCode}</div> : null}
          {!!session.requirements?.length&&<div className="factory-chat-task-dock" aria-label="对话任务栏">{session.requirements.map(item=><FactoryWorkflowProgress onQuote={quoteMessage} key={item.id} id={item.id} docked onOpen={()=>void openFlow(item.id)}/>)}</div>}
          <form className="factory-chat-composer" {...attachments.handlers} onSubmit={event => { event.preventDefault(); if(busy||attachmentBusy||(!text.trim()&&!attachments.hasAttachments))return; messagesRef.current?.dispatchEvent(new Event('factory-follow-latest'));followOutput.current=true;setReadingHistory(false);void act(()=>submit(running||(session.queue?.some(item=>item.status==='pending'))?'queue':'send')); }}>
            <div className="factory-input-resizer" role="separator" aria-label="调整输入框高度" aria-orientation="horizontal" aria-valuemin={56} aria-valuemax={240} aria-valuenow={inputHeight} tabIndex={0} title="向上拖动扩大输入框，向下拖动缩小；也可按方向键调整" onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();setInputHeight(height=>Math.max(56,Math.min(240,height+(event.key==='ArrowUp'?16:-16))));}}} onPointerDown={event=>{if(event.button!==0)return;event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);event.currentTarget.dataset.startY=String(event.clientY);event.currentTarget.dataset.startHeight=String(inputHeight);}} onPointerMove={event=>{if(!event.currentTarget.hasPointerCapture(event.pointerId))return;const main=event.currentTarget.closest('.factory-chat-main');const max=Math.max(56,Math.min(240,(main?.clientHeight||480)-260));setInputHeight(Math.max(56,Math.min(max,Number(event.currentTarget.dataset.startHeight)+Number(event.currentTarget.dataset.startY)-event.clientY)));}} onPointerUp={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}}><span/></div>
            <div className="factory-chat-composer-body">
            <FactoryConversationQueue key={session.id} session={session} busy={busy} onAction={queueAction}/>
            {attachments.receipts}<div className="factory-chat-tools"><FactoryConversationReferences onCreateWorkflow={!running&&session.messages.length&&!session.queue?.some(item=>item.status==='pending')?id=>{setTaskProposal(undefined);setTaskWorkflow(id);setTaskOpen(true);}:undefined} value={references} disabled={busy} onChange={updateReferences}/></div>

            {hasDeveloper&&<div className="factory-chat-development"><label><input type="checkbox" aria-label="允许本轮开发委派" disabled={busy||session.permissions==='read'} checked={allowDevelopment} onChange={event=>setAllowDevelopment(event.target.checked)}/>允许开发角色本轮修改工作区并运行测试</label><small>沿用角色的模型或已检测开发CLI及其运行环境，每轮发送后关闭此开关。</small></div>}
            <div className="factory-mention-input">{mentions.menu}<textarea ref={mentions.input} aria-autocomplete="list" aria-expanded={mentions.open} aria-controls={mentions.open?mentions.listId:undefined} aria-activedescendant={mentions.activeId} style={{height:inputHeight}} aria-label="开发消息" onBlur={saveInBackground} title="Enter发送，Shift+Enter换行；草稿自动保存在本机" rows={2} maxLength={8000} value={text} disabled={busy} placeholder={session.messages.length?"补充要求，输入 @ 引用资料…":"描述目标、问题或验收条件…"} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={event=>{composing.current=false;mentions.update(event.currentTarget.value,event.currentTarget.selectionStart,event.currentTarget.selectionEnd);}} onKeyDown={event=>{
              if(!composing.current&&mentions.keyDown(event))return;
              if(event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.nativeEvent.isComposing||composing.current||event.nativeEvent.keyCode===229)return;
              event.preventDefault();if(!busy&&!attachmentBusy&&(text.trim()||attachments.hasAttachments)&&!event.repeat){followOutput.current=true;event.currentTarget.form?.requestSubmit();}
            }} onSelect={event=>{if(!composing.current)mentions.update(event.currentTarget.value,event.currentTarget.selectionStart,event.currentTarget.selectionEnd);}} onChange={event => {const value=event.target.value;updateText(value);if(!composing.current)mentions.update(value,event.target.selectionStart,event.target.selectionEnd);}} /></div>
            </div>
            <div className="factory-chat-composer-footer"><div className="factory-chat-input-hints">{attachments.control}<FactoryConversationModel session={session} onNew={()=>openCreate()} onSelected={()=>{void api().conversationGet(session.id).then(next=>setSession(previous=>previous?.id===next.id?next:previous)).catch(error=>showToast(String(error),'error'));}}/><FactoryConversationPermissions key={'permissions-'+session.id} session={session} disabled={busy} onSaved={next=>{setSession(previous=>previous?.id===next.id?next:previous);if(next.permissions==='read')setAllowDevelopment(false);}}/><FactoryMessageSearch key={session.id} session={session} onLocate={messageId=>{const target=Array.from(messagesRef.current?.querySelectorAll<HTMLElement>('[data-message-id]')||[]).find(item=>item.dataset.messageId===messageId);if(!target){console.warn('[factory-message-search]',{messageId,reason:'message-unavailable'});return;}followOutput.current=false;setReadingHistory(true);target.scrollIntoView({block:'start'});target.focus({preventScroll:true});}}/>{session.contextSummary&&<button className="factory-context-link" type="button" onClick={()=>setSummaryOpen(true)}>查看上下文摘要</button>}</div>{running ? <div className="factory-chat-send-actions"><button type="button" disabled={busy||attachmentBusy||(!text.trim()&&!attachments.hasAttachments)||Boolean(session.steerId)} onClick={()=>void act(()=>submit('steer'))}>立即转向</button><button className="factory-primary" disabled={busy||attachmentBusy||(!text.trim()&&!attachments.hasAttachments)}><ArrowUpIcon/>加入队列</button><button type="button" title="停止当前回复并暂停队列" disabled={busy} onClick={() => void act(() => api().conversationStop({ id: session.id }))}><StopIcon />停止回复</button></div> : <button className="factory-primary" disabled={busy||attachmentBusy||(!text.trim()&&!attachments.hasAttachments)}><ArrowUpIcon />{session.queue?.some(item=>item.status==='pending')?'加入队列':'发送'}</button>}</div>
          </form>
        </> : <FactoryChatOverview attachmentToolbar={attachments.control} attachmentReceipts={attachments.receipts} attachmentHandlers={attachments.handlers} hasAttachments={attachments.hasAttachments} onConversationTask={setDeliveryId} modelControl={<FactoryConversationModel homeResourceId={homeModel} onSelected={setHomeModel}/>} text={text} onText={setText} busy={busy} attachmentBusy={attachmentBusy} onStart={()=>void act(startFromHome)} onExisting={()=>openCreate(true)} onTask={next=>void openFlow(next)}/>}

      </div>
      {deliveryId&&<FactoryConversationDeliveryDialog key={deliveryId} id={deliveryId} onNavigate={onNavigate} onConversation={next=>void act(()=>select(next))} onClose={()=>setDeliveryId(undefined)}/>}
    {flowId&&<aside id="factory-chat-flow-inspector" className="factory-conversation-results factory-chat-flow-inspector" aria-label="对话关联流程"><FactoryRequirementPage key={flowId} initialId={flowId} embedded contextMessage={session?.takeoverRequirementId===flowId?'已接管此流程的源码工作区；继续流程前请完成修改和验证。':session?'流程使用独立源码快照，后续聊天改动不会自动同步。修改流程代码前请先暂停，再从对话接管。':'在此查看流程进度、产物与复核，源码来源和运行记录保留。'} onClose={()=>setFlowId(undefined)} onNavigate={onNavigate} onTaskUpdate={task=>setSession(previous=>syncLinkedWorkflows(previous,[task]))} onOpenConversation={next=>void select(next,true)} onOpenWorkspace={task=>{if(session&&task.workspace){localStorage.setItem('factory-chat-flow-source',JSON.stringify({conversationId:session.id,taskId:task.id}));openFactoryWorkspace('factory-chat',session.id,task.workspace.id,onNavigate,task.title);}else if(task.workspace)openFactoryWorkspace('factory-tasks',task.id,task.workspace.id,onNavigate,task.title);}}/></aside>}
      {session?.workspace&&resultsOpen&&<FactoryConversationResults expanded={resultsExpanded} onToggleExpand={()=>setResultsExpanded(value=>!value)} key={session.id} session={session} runId={resultsRunId} onRunChange={setResultsRunId} onClose={closeResults} onWorkspace={()=>openFactoryWorkspace('factory-chat',session.id,session.workspace!.id,onNavigate,session.chatProjectId?session.title:session.projectContext?.name||session.title)} onRestore={next=>void act(()=>select(next))}/>}
    </div>
    <AppDialog open={summaryOpen} onOpenChange={setSummaryOpen} title="对话上下文摘要" description="用于减少重复上下文，原始聊天记录仍然保留。此摘要不会覆盖后续消息或实际执行结果。" cardClassName="factory-page factory-req-dialog" actions={<button onClick={()=>setSummaryOpen(false)}>关闭</button>}><div className="factory-summary-document factory-chat-content"><small>已整理 {session?.contextSummary?.messageCount||0} 条较早消息</small><MarkdownRenderer allowRawHtml={false}>{session?.contextSummary?.content||'暂无摘要'}</MarkdownRenderer></div></AppDialog>
    {taskOpen&&session&&<FactoryConversationTask proposal={taskProposal} initialWorkflowId={taskWorkflow} session={session} onClose={()=>setTaskOpen(false)} onCreated={(next,started)=>{messagesRef.current?.dispatchEvent(new Event('factory-follow-latest'));setTaskOpen(false);void api().conversationGet(session.id).then(next=>setSession(previous=>previous?.id===next.id?next:previous)).catch(error=>showToast(String(error),'error'));if(started)void openFlow(next);else openTask(next);}}/>}
    {projectDialog && <FactoryChatProjectDialog project={projectDialog.project}
      hasHomeDraft={!session && !!(text || references.length)} onCreate={createChatProject}
      onCloseAutoFocus={event => {
        if (!focusProjectChat.current) return;
        focusProjectChat.current = false;
        if (mentions.input.current) {
          event.preventDefault();
          mentions.input.current.focus({ preventScroll: true });
        }
      }}
      onClose={() => setProjectDialog(undefined)} onSaved={refreshProjects} />}
    <AppDialog open={Boolean(moving)} onOpenChange={open=>{if(!open)setMoving(undefined);}} preventClose={busy} title="移动对话" description="只改变项目归属；已有消息、权限、源码和交付物保留。移入项目后，后续消息使用该项目公共说明。" cardClassName="factory-page factory-req-dialog" actions={<><button disabled={busy} onClick={()=>setMoving(undefined)}>取消</button><button disabled={busy} className="factory-primary" onClick={()=>void act(async()=>{await api().conversationProjectsMove({id:moving!.id,chatProjectId:moveTarget||undefined});await refreshProjects();setMoving(undefined);showToast('对话已移动。','success');})}>移动对话</button></>}><label>目标项目<select aria-label="移动目标项目" value={moveTarget} disabled={busy} onChange={event=>setMoveTarget(event.target.value)}><option value="">独立对话</option>{chatProjects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label></AppDialog>
    <AppDialog open={creating} onOpenChange={setCreating} title="新建开发对话" description="执行方式按对话保存。已有对话不会随新设置改变。" cardClassName="factory-page factory-req-dialog factory-chat-dialog" preventClose={busy} actions={<><small className="factory-req-foot-note">{executor === 'model' ? '创建后即可开始讨论' : detection?.available ? '环境检测通过，可以创建' : '请先完成环境检测'}</small><button disabled={busy} onClick={() => setCreating(false)}>取消</button><button className="factory-primary" disabled={busy || (executor !== 'model' && (!detection?.available || detection.executor !== executor))} onClick={() => void act(() => create(existingSource))}>创建对话</button></>}>
      <div className="factory-req-create-form factory-chat-setup">
        <section className="factory-setup-section" aria-label="对话设置"><label>所属项目<select aria-label="对话所属项目" value={createProjectId} disabled={busy} onChange={event=>setCreateProjectId(event.target.value)}><option value="">独立对话</option>{chatProjects.map(project=><option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          <label>执行方式<select aria-label="对话执行方式" disabled={busy} value={executor} onChange={event => { setExecutor(event.target.value); setRuntime('native'); setDetection(undefined); }}><option value="model">文本模型（全局或独立编程配置）</option>{executors.map(item => <option value={item.id} key={item.id}>{factoryDisplayName(item.name)}</option>)}</select></label>
          <p className="factory-field-hint">{existingSource ? '选择已有源码后，执行时复制到独立工作区。原目录保留。' : '先讨论，需要操作代码时再创建独立工作区。'}</p>
        </section>
        {executor !== 'model' && <>
          <section className="factory-setup-section" aria-label="执行配置">
            <div className="factory-setup-fields" data-paired={executor === 'codex'}>
              <label>CLI模型（可选）<input aria-label="对话CLI模型" disabled={busy} value={model} onChange={event => setModel(event.target.value)} placeholder={executor === 'opencode' ? '如 deepseek/deepseek-chat' : '留空沿用CLI配置'} /></label>
              {executor === 'codex' && <label>运行环境<select aria-label="对话运行环境" disabled={busy} value={runtime} onChange={event => { setRuntime(event.target.value as 'native' | 'docker'); setDetection(undefined); }}><option value="native">本机原生隔离（默认）</option><option value="docker">Docker 容器（可选）</option></select></label>}
            </div>
            {executor === 'codex' && <p className="factory-field-hint">默认使用本机环境，Docker按需选择。</p>}
            {executor === 'codex' && runtime === 'docker' && <><label>本地Docker镜像<input aria-label="对话Docker镜像" disabled={busy} value={dockerImage} placeholder="例如 local/codex-dev:1" onChange={event => { setDockerImage(event.target.value); setDetection(undefined); }} /></label><p className="factory-field-hint">镜像需包含Linux版Codex和开发工具，应用不会自动拉取镜像。</p></>}
            {executor === 'opencode' && <p className="factory-field-hint">支持OpenCode 2私有服务模式，使用进程环境中的API Key及基础JSON模型配置；暂不复制账号数据库或JSONC配置。</p>}
          </section>
          <section className="factory-cli-check" aria-label="运行环境检测" data-state={detection ? detection.available ? 'ready' : 'unavailable' : 'pending'}>
            <div className="factory-cli-check-heading"><div><strong>运行环境</strong><small>检查程序、续接参数和本机隔离能力</small></div><button disabled={busy} onClick={() => void act(async () => setDetection(await api().conversationCliStatus(executor, { runtime: executor === 'codex' ? runtime : 'native', dockerImage: runtime === 'docker' ? dockerImage.trim() : undefined })))}>检测CLI与隔离环境</button></div>
            <p role="status">{detection?.available ? `${detection.version} · ${detection.isolation?.message}` : detection?.reason || (runtime === 'docker' && executor === 'codex' ? '检测本地Docker服务、镜像及镜像内Codex，通过后才可创建。' : '检测通过后才能创建；当前支持macOS Seatbelt与Linux bwrap。')}</p>
            {detection?.installUrl && !detection.available && <a href={detection.installUrl} target="_blank" rel="noreferrer">查看官方安装说明</a>}
          </section>
          <details className="factory-cli-help"><summary>登录与配置说明</summary><div><p>配置与会话保存在对话专属目录，不修改终端原配置，不复制历史对话、插件或MCP配置。</p>{executor === 'claude' && <p>若Claude仅使用系统钥匙串登录，请使用可供子进程读取的API Key或OAuth Token。</p>}{executor === 'opencode' && <p>OpenCode终端中保存在账号数据库内的登录暂不能自动复用，请配置对应服务的API Key；支持新建和续接独立会话。</p>}<p>检测不代表登录或模型权限可用。更新终端登录后，请新建对话读取最新凭据。</p></div></details>
        </>}
      </div>
    </AppDialog>
  </section>;
}
