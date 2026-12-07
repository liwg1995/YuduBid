import FactoryWorkflowQuestion from './FactoryWorkflowQuestion';
import FactoryWorkflowStatusLabel from './FactoryWorkflowStatusLabel';
import {factoryExecutionFailureSummary, factoryDevelopmentActionLabels } from './factoryWorkflowStatus';
import FactoryDevelopmentPlan from './FactoryDevelopmentPlan';
import {factoryDevelopmentProgress} from './factoryDevelopmentProgress';
import FactoryConversationMore from './FactoryConversationMore';
import FactoryConversationDeliveries from './FactoryConversationDelivery';
import FactoryNodeDetails from './FactoryNodeDetails';
import {factoryRequirementNodeState} from './factoryRequirementNodeState';
import FactoryExecutionActivity from './FactoryExecutionActivity';
import FactoryReviewEvidence from './FactoryReviewEvidence';
import { openFactoryWorkspace } from './factoryWorkspaceNavigation';
import { factoryDisplayName } from './factoryDisplayName';
import FactoryCheckpoints from './FactoryCheckpoints';
import FactoryDevelopmentPreview from './FactoryDevelopmentPreview';
import FactorySubSopRuns from './FactorySubSopRuns';
import FactoryMcpReviews from './FactoryMcpReviews';
import FactorySopPreview from './FactorySopPreview';
import FactoryMultiDelivery from './FactoryMultiDelivery';
import FactoryDeliveryArchive from './FactoryDeliveryArchive';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, CodeIcon, Cross2Icon, DotsHorizontalIcon, EnterFullScreenIcon, FileTextIcon, MagnifyingGlassIcon, PlayIcon, PlusIcon, ReloadIcon, StopIcon } from '@radix-ui/react-icons';
import type { SectionId } from '../../shared/types/navigation';
import type { FactoryRequirement, FactoryRequirementSummary, FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';
import type { FactoryProjectSummary, FactoryCliExecutor, FactoryCommandRun } from '../../shared/types/factoryProjects';
import { useToast } from '../../shared/ui/ToastProvider';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import AppDialog from '../../shared/ui/AppDialog';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import FactoryDeliverables from './FactoryDeliverables';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import FactorySopEditor from './FactorySopEditor';
import FactoryRepositoryDeliveryPanel from './FactoryRepositoryDeliveryPanel';
import './factory.css';

const api = () => window.yibiao!.factory;
const labels: Record<string, string> = { 'needs-input':'待补充信息', ready: '待启动', running: '执行中', waiting: '待你复核', completed: '已交付', failed: '需要处理', interrupted: '执行中断', stopped: '已停止', paused:'已暂停',pausing:'正在保存检查点', passed: '执行成功', stopping: '正在停止', 'child-completed': '已完成' };
const headings = { tasks: '流程任务', templates: '流程模板', review: '待我复核', archive: '交付档案' };
const descriptions = { tasks: '统一查看对话开发与标准流程任务，提交成果、复核并完成交付。', templates: '标准流程规定每一步做什么、输出什么，以及何时由你复核。选择模板后即可创建任务。', review: '核对对话成果或流程产物，通过验收或退回修改。', archive: '查看已确认的阶段成果与最终交付。' };
const workflowDescriptions: Record<string, string> = {
  'generic-backend-delivery': '服务、接口与业务逻辑的完整开发交付。',
  'generic-frontend-delivery': '页面、组件与交互体验的完整开发交付。',
  'issue-fix-production': '基于已有源码定位问题、修复并验证。',
  'generic-product-delivery': '澄清需求、完成方案与独立评审，不执行编码。',
};
function Status({ value }: { value: string }) { return <span className="factory-req-status" data-status={value}>{labels[value] || value}</span>; }
function time(value: string) { return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }

function RequirementRunDetails({ task, attempt, run }: {
  task: FactoryRequirement;
  attempt: FactoryRequirement['attempts'][number];
  run?: FactoryCommandRun;
}) {
  const [detail, setDetail] = useState<Awaited<ReturnType<NonNullable<typeof window.yibiao>['factory']['requirementRunDetails']>>>();
  const [error, setError] = useState('');
  const needsDetails = Boolean(task.progressSnapshot && !attempt.childRequirementId && run && !['running', 'stopping'].includes(run.status));
  useEffect(() => {
    if (!needsDetails) return;
    let disposed = false;
    void api().requirementRunDetails({ id: task.id, runId: attempt.runId }).then(value => {
      if (!disposed) setDetail(value);
    }).catch(error => {
      if (!disposed) setError(String(error));
    });
    return () => { disposed = true; };
  }, [needsDetails, task.id, attempt.runId]);
  if (attempt.childRequirementId) return <pre className="factory-project-log">子流程执行详情、个人复核及产物见子流程记录。</pre>;
  if (needsDetails && !detail) return <p className="factory-field-hint" role="status">{error || '正在读取本次完整记录…'}</p>;
  const current = detail?.run || run;
  return <>
    {current?.kind === 'script' && <p className="factory-field-hint">本机脚本 · {current.command} · 退出码 {current.exitCode ?? '未返回'}{current.timedOut ? ' · 已超时' : ''}</p>}
    {current?.kind === 'script' && current.error && <p role="status" className="factory-field-hint">{current.error}</p>}
    {current?.kind === 'coding'
      ? <FactoryExecutionActivity run={current} projectId={attempt.projectId || task.workspace?.id} runs={detail?.related || task.workspace?.runs}/>
      : <pre className="factory-project-log">{current?.output || current?.error || '等待输出…'}</pre>}
    {current?.scriptEvidence?.map((item, index) => <p className="factory-field-hint" key={index}>实际验证：Docker · npm run {item.script} · 退出码 {item.exitCode ?? '未取得'} · {item.status === 'passed' ? '成功' : '失败'}</p>)}
  </>;
}

export default function FactoryRequirementPage({ view = 'tasks', onNavigate,initialId,embedded=false,onClose,onOpenWorkspace,onOpenConversation,onTaskUpdate,contextMessage }: { contextMessage?:string;initialId?:string;embedded?:boolean;onClose?:()=>void;onOpenWorkspace?:(task:FactoryRequirement)=>void;onOpenConversation?:(id:string)=>void;onTaskUpdate?:(task:FactoryRequirement)=>void;view?: 'tasks' | 'templates' | 'review' | 'archive'; onNavigate: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [items, setItems] = useState<FactoryRequirementSummary[]>([]);
  const [workflows, setWorkflows] = useState<FactoryRequirementWorkflow[]>([]);
  const [sources, setSources] = useState<FactoryProjectSummary[]>([]);
  const [executors, setExecutors] = useState<FactoryCliExecutor[]>([]);
  const [id, setId] = useState<string>();
  const [previewId, setPreviewId] = useState<string>();
  const [task, setTask] = useState<FactoryRequirement>();
  const currentTaskId=useRef<string|undefined>(undefined);currentTaskId.current=task?.id;
  const [creating, setCreating] = useState(false);
  const [editorId, setEditorId] = useState<string>();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTask,setReviewTask]=useState<FactoryRequirement>();
  const [busy, setBusy] = useState(false);
  const [moreActions,setMoreActions]=useState(false);
  const [error, setError] = useState('');
  const modelDirty = false;
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [workflowId, setWorkflowId] = useState('generic-backend-delivery');
  const [sourceMode, setSourceMode] = useState<'new' | 'existing'>('new');
  const [sourceId, setSourceId] = useState('');
  const [executionSummary,setExecutionSummary]=useState('正在读取默认执行配置…');
  useEffect(()=>{if(!creating)return;let disposed=false;void Promise.all([api().executionDefaults(),api().executionResources()]).then(([defaults,resources])=>{if(!disposed)setExecutionSummary('默认文本：'+(resources.find(item=>item.id===defaults.textResourceId)?.name||'全局文本模型')+'；默认开发：'+(resources.find(item=>item.id===defaults.developmentResourceId)?.name||'默认文本模型')+'。角色显式选择优先。');}).catch(error=>{if(!disposed)setExecutionSummary(String(error));});return()=>{disposed=true;};},[creating]);
  const [note, setNote] = useState('');
  const [artifactId, setArtifactId] = useState('');
  const [retry, setRetry] = useState('');
  const [selectedNode,setSelectedNode]=useState('');
  const nodeDetailsRef=useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLOListElement>(null);
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [detailTab, setDetailTab] = useState<'acceptance' | 'node' | 'artifacts' | 'runs' | 'requirement' | 'development'>('acceptance');
  const [loading, setLoading] = useState(true);
  useEffect(()=>{if(detailTab==='node')nodeDetailsRef.current?.scrollIntoView({block:'start'});},[selectedNode,detailTab]);
  const pendingSelection = useRef<string | undefined>(undefined);
  const dirty = (creating && Boolean(title.trim() || description.trim())) || (task?.status === 'waiting' && Boolean(note.trim()));
  const leave = useRef(async () => true);
  leave.current = async () => !(dirty || modelDirty) || await confirm({ title: '还有未保存内容', description: '离开将放弃未保存的需求、复核意见或编程模型配置修改。', confirmLabel: '放弃并离开' });
  useEffect(() => {
    if (initialId) { void openTask(initialId); return; }
    const active = localStorage.getItem('factory-active-requirement');
    if (!active) return;
    const showArtifacts = sessionStorage.getItem('factory-active-artifacts') === active;
    localStorage.removeItem('factory-active-requirement');
    sessionStorage.removeItem('factory-active-artifacts');
    void openTask(active, false, '', showArtifacts);
  }, [initialId]);
  useEffect(() => registerNavigationBlocker(() => leave.current()), []);
  useEffect(() => {
    let disposed = false;
    void Promise.all([api().requirementWorkflows(), api().projectList(), api().projectExecutors()])
      .then(([w, p, e]) => { if (!disposed) { setWorkflows(w); setSources(p); setExecutors(e); } })
      .catch(err => showToast(String(err), 'error'));
    return () => { disposed = true; };
  }, [showToast]);
  useEffect(()=>{if(view!=='archive'&&task?.nodes[task.cursor]?.id==='implement'&&['ready','review'].includes(task.developmentPlan?.status||''))setDetailTab(current=>current==='artifacts'?current:'development');},[task?.id,task?.developmentPlan?.revision,view]);
  async function refresh() {
    setItems(await api().requirementList());
    if (id) setTask(await api().requirementGet(id));
  }
  useEffect(() => {
    let disposed = false;
    let timer: number;
    const poll = async () => {
      try {
        const factory = api();
        const selected = id ? (typeof factory.requirementProgress === 'function' ? factory.requirementProgress(id) : factory.requirementGet(id)) : Promise.resolve(undefined);
        const [list, next] = await Promise.all([factory.requirementList(), selected]);
        if (!disposed) { setItems(list); setTask(next);if(next)onTaskUpdate?.(next); setError(''); }
      } catch (err) { if (!disposed) setError(String(err)); }
      finally { if (!disposed) { setLoading(false); timer = window.setTimeout(poll, 1200); } }
    };
    void poll();
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [id]);
  useEffect(() => { setId(initialId||pendingSelection.current); pendingSelection.current = undefined; setTask(undefined); setCreating(false); setFilter('all'); setSearch(''); }, [view]);
  async function act(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); await refresh(); }
    catch (err) { showToast(err instanceof Error ? err.message : String(err), 'error'); }
    finally { setBusy(false); }
  }
  function newRequirement(workflow?: string) {
    setCreating(true); setTitle(''); setDescription(''); setRetry(''); setNote(''); setArtifactId('');
    if (workflow) { setWorkflowId(workflow); if (workflow === 'issue-fix-production' || workflows.find(item => item.id === workflow)?.source.derivedFrom === 'issue-fix-production') setSourceMode('existing'); }
  }
  async function openTask(nextId: string, saved = false, documentId = '', showArtifacts = false) {
    if(!saved&&!await leave.current())return;
    setMoreActions(false); setTimelineOpen(true);
    setTask(undefined); setId(nextId); setArtifactId(documentId); setNote(''); setRetry(''); setDetailTab(documentId||showArtifacts?'artifacts':view==='review'?'acceptance':'runs'); setSelectedNode(''); setReviewOpen(false);
  }
  async function closeCreate() { if (!busy && await leave.current()) setCreating(false); }
  const inView = items.filter(item => view === 'review' ? item.status === 'waiting' : view === 'archive' ? item.status === 'completed'&&!item.parentRequirementId : !item.parentRequirementId);
  const visible = inView.filter(item => (filter === 'all' || item.status === filter) && (!search.trim() || `${item.title} ${factoryDisplayName(item.workflowName)} ${item.id}`.toLowerCase().includes(search.trim().toLowerCase())));
  const selectedWorkflow = workflows.find(item => item.id === workflowId);
  const hasCode = task?.nodes.some(node => node.id === 'implement');
  const currentNode = task?.nodes[task.cursor];
  useEffect(() => {
    const timeline = timelineRef.current;
    const active = timeline?.querySelector<HTMLElement>('li[data-state="current"]');
    if (!embedded || !timelineOpen || !timeline || !active) return;
    const viewport = timeline.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    timeline.scrollLeft += item.left - viewport.left;
  }, [embedded, timelineOpen, task?.id, currentNode?.id]);
  const lastAttempt = task?.attempts.at(-1);
  const pendingRun = task?.pendingDecision ? task.workspace?.runs.find(run => run.id === lastAttempt?.runId && run.question?.id === task.pendingDecision) : undefined;
  const canStart = task && !task.pendingDecision && !task.parentRequirementId && ['ready', 'failed', 'interrupted', 'stopped','paused'].includes(task.status);

  async function openReview(){if(!task)return;const current=await api().requirementGet(task.id);if(currentTaskId.current!==current.id)return;if(current.status!=='waiting')throw Error('流程已不在待复核阶段，请刷新后查看当前状态。');if(reviewTask?.reviewId!==current.reviewId&&note.trim()&&!await confirm({title:'复核阶段已更新',description:'当前意见属于上一次复核。重新打开将清空这些未提交意见，请先复制需要保留的内容。',confirmLabel:'打开当前复核'}))return;if(reviewTask?.reviewId!==current.reviewId)setNote('');setTask(current);setReviewTask(current);setReviewOpen(true);}
  const taskStatus = task?.parentRequirementId && task.status === 'completed' ? 'child-completed' : task?.status || '';
  const planNeedsAttention = embedded && currentNode?.id === 'implement' && ['ready', 'review'].includes(task?.developmentPlan?.status || '');
  const hasSecondaryActions = Boolean(task && (task.workspace || ['running', 'waiting'].includes(task.status) || (planNeedsAttention && canStart)));
  const showStart = canStart && (!planNeedsAttention || moreActions);
  const showRunbar = !embedded || (moreActions && hasSecondaryActions) || showStart || task?.status === 'waiting' || Boolean(pendingRun && task?.developmentPlan);
  async function openSourceConversation() {
    const source = task?.originConversation;
    if (!source || source.deleted || !await leave.current()) return;
    if (onOpenConversation) onOpenConversation(source.id);
    else {
      localStorage.setItem('factory-active-conversation', source.id);
      onNavigate('factory-chat');
    }
  }
  const reviewStale=Boolean(reviewTask&&reviewTask.reviewId!==task?.reviewId);
  function openWorkspace(){if(!task?.workspace)return;if(onOpenWorkspace)onOpenWorkspace(task);else openFactoryWorkspace('factory-tasks',task.id,task.workspace.id,onNavigate,task.title);}
  return <section data-detail={Boolean(id&&task)} className={"factory-page factory-requirement-page"+(embedded?" factory-requirement-embedded":"")}>
    {embedded && <header className="factory-embedded-controls">
      <h2 title={task?.title}>{task?.title || '流程任务'}</h2>
      {taskStatus && (task?.developmentAction ? <FactoryWorkflowStatusLabel status={taskStatus} developmentAction={task.developmentAction} /> : <Status value={taskStatus} />)}
      <div className="factory-embedded-toolbar">
        {hasSecondaryActions && <button type="button" title="更多操作" aria-label="更多操作" aria-expanded={moreActions} onClick={() => setMoreActions(value => !value)}><DotsHorizontalIcon /></button>}
        <button type="button" title="完整任务视图" aria-label="完整任务视图" disabled={!id} onClick={() => {
          if (!id) return;
          localStorage.setItem('factory-active-requirement', id);
          if (detailTab === 'artifacts') sessionStorage.setItem('factory-active-artifacts', id);
          else sessionStorage.removeItem('factory-active-artifacts');
          onNavigate('factory-tasks');
        }}><EnterFullScreenIcon /><span>完整任务视图</span></button>
        <button type="button" title="收起流程" aria-label="收起流程" onClick={() => void leave.current().then(allowed => { if (allowed) onClose?.(); })}><Cross2Icon /><span>收起流程</span></button>
      </div>
    </header>}
    {!id && !embedded && <header className="factory-header">
      <div><h1>{headings[view]}</h1><p className="factory-page-description">{descriptions[view]}</p></div>
      <div className="factory-actions"><FactoryMcpReviews/>
        {view === 'tasks' && <button className="factory-primary" disabled={busy} onClick={() => newRequirement()}><PlusIcon />新建需求</button>}
      </div>
    </header>}
    {error && <p role="alert" className="factory-error">{error}</p>}
    {view === 'templates' ? <div className="factory-req-catalog">
      {workflows.map(workflow => <article className="factory-panel factory-req-template" key={workflow.id}>
        <div className="factory-req-template-title"><span className="factory-req-icon"><CodeIcon /></span><div><h2>{factoryDisplayName(workflow.name)}</h2><small>{workflow.builtin === false ? '我的标准流程' : '内置'} · {workflow.published === false ? '草稿' : `v${workflow.version}`}</small></div></div>
        <p>{workflowDescriptions[workflow.id] || workflow.description}</p>
        <ol className="factory-req-flow-preview">{workflow.nodes.map(node => <li key={node.id} data-human={node.type === 'approval' || undefined}>{node.name}</li>)}</ol>
        <details><summary>阶段产物与复核返工目标</summary><ul>{workflow.nodes.map(node => <li key={node.id}>{node.name}<span>{node.artifact || `退回至 ${workflow.nodes.find(n => n.id === node.rejectTo)?.name || '上游'}`}</span></li>)}</ul></details>
        <div className="factory-req-template-foot"><button className="factory-template-preview-link" onClick={() => setPreviewId(workflow.id)}>预览模板</button><div className="factory-actions"><button disabled={busy} onClick={() => void act(async () => { const next = workflow.builtin === false ? workflow.id : await api().sopCopy({ id: workflow.id }); setEditorId(next); })}>{workflow.builtin === false ? '编辑流程' : '编辑个人副本'}</button><button disabled={workflow.published === false} onClick={() => newRequirement(workflow.id)}>使用此流程<ArrowRightIcon /></button></div></div>
      </article>)}
    </div> : id ? task ? <div className="factory-req-detail" data-execution-layout={!task.previews?.length&&!task.children?.length&&task.status!=='completed'}>
      <div className="factory-task-overview">
      {!embedded && <header className="factory-req-detail-heading">
        <button className="factory-req-back" aria-label="返回需求列表" onClick={() => { void leave.current().then(allowed => { if (allowed) setId(undefined); }); }}><ArrowLeftIcon />返回列表</button>
        <div><h2 title={task.title}>{task.title}</h2></div>
        <Status value={taskStatus} />
      </header>}
      {showRunbar && <div className="factory-req-runbar" data-more={moreActions}>{!embedded && <FactoryMcpReviews/>}
        <div><span className="factory-field-hint">当前进度</span><strong>{task.status === 'completed' ? task.parentRequirementId?'子流程已完成':'交付已完成' : currentNode?.name || '准备启动'}</strong></div>
        <div className="factory-actions">
          {task.workspace && <button className={embedded?"factory-flow-secondary":undefined} onClick={() => { openWorkspace(); }}><CodeIcon />{embedded?'打开本次运行工作区':'运行工作区'}</button>}
          {showStart && task.status !== 'ready' && <select aria-label="重试起点" value={retry} onChange={event => setRetry(event.target.value)}><option value="">重试当前节点</option>{task.nodes.slice(0, task.cursor + 1).filter(node => node.type !== 'approval').map(node => <option key={node.id} value={node.id}>从{node.name}重新执行</option>)}</select>}
          {showStart && <button className="factory-primary" disabled={busy || modelDirty} onClick={() => void act(async () => {
            if(task.developmentPlan&&['ready','review'].includes(task.developmentPlan.status)&&!retry){setDetailTab('development');return;}
            if ((task.status==='ready'||retry)&&!await confirm({ title: '启动需求流程？', description: hasCode ? '将按模板执行需求、设计、实现与检查，在独立工作区修改代码并按需运行项目脚本；个人复核处会暂停。' : '将完成需求定型、方案设计和独立评审，在个人复核处暂停，通过后形成交付汇总。', confirmLabel: '启动流程' })) return;
            await api().requirementStart({ id: task.id, target: retry || undefined });
          })}><PlayIcon />{task.status === 'ready' ? '启动流程' : task.developmentPlan&&['ready','review'].includes(task.developmentPlan.status)&&!retry?'查看开发计划':task.status==='paused'?'继续流程':'重试流程'}</button>}
          {pendingRun && task.developmentPlan && <button className="factory-primary" onClick={() => setDetailTab('development')}>{task.developmentBaseline?'查看构建核验':'处理当前模块'}</button>}
          {task.status === 'waiting' && <button className="factory-primary" disabled={busy} onClick={() => void act(openReview)}><CheckIcon />进行复核</button>}
          {task.workspace&&!task.parentRequirementId&&(embedded?<span className="factory-flow-secondary factory-inline-actions"><FactoryCheckpoints id={task.id} kind="requirement" canSave={!['running','pausing'].includes(task.status)} onRestore={openTask}/>{['running','waiting'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{await api().requirementPause({id:task.id});})}>暂停并保存检查点</button>}{['paused','stopped','failed','interrupted'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{const next=await api().conversationTakeover({requirementId:task.id});if(onOpenConversation)onOpenConversation(next);else {localStorage.setItem('factory-active-conversation',next);onNavigate('factory-chat');}})}>从对话接管</button>}</span>:<FactoryConversationMore label="更多任务操作" trigger="更多操作"><FactoryCheckpoints id={task.id} kind="requirement" canSave={!['running','pausing'].includes(task.status)} onRestore={openTask}/>{['running','waiting'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{await api().requirementPause({id:task.id});})}>暂停并保存检查点</button>}{['paused','stopped','failed','interrupted'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{const next=await api().conversationTakeover({requirementId:task.id});if(onOpenConversation)onOpenConversation(next);else {localStorage.setItem('factory-active-conversation',next);onNavigate('factory-chat');}})}>从对话接管</button>}</FactoryConversationMore>)}
          {['running', 'waiting'].includes(task.status) && <button className={embedded?'factory-flow-secondary':undefined} disabled={busy} onClick={() => void act(() => api().requirementStop({ id: task.id }))}><StopIcon />停止流程</button>}
        </div>
      </div>}
      {!task.parentRequirementId && task.status === 'completed' && task.nodes.some(node => node.id === 'mr') && <><FactoryRepositoryDeliveryPanel key={task.id} task={task} /><FactoryMultiDelivery key={task.id+'-multi'} task={task}/></>}
      {!embedded && <details className="factory-task-meta"><summary>任务信息</summary><p>{factoryDisplayName(task.workflow.name)} · {task.parentRequirementId?'共享父流程源码':task.sourceMode === 'new' ? '从零创建' : '已有源码副本'} · {task.runtime === 'docker' ? 'Docker容器' : '本机执行'}</p>{task.originConversation&&<div className="factory-req-notice factory-source-conversation"><strong>来源于开发对话 · {task.originConversation.title}</strong>{task.originConversation.deleted?<small>来源对话已删除，任务保留创建时的摘录。</small>:<button onClick={() => void openSourceConversation()}>返回来源对话</button>}</div>}</details>}

      {task.error && <details className="factory-task-error"><summary><strong>流程停在{currentNode?.name}</strong><span>{factoryExecutionFailureSummary(task.error)}</span><small>查看详情</small></summary><p>{task.error}</p><small>已有文件已保留，可查看执行记录定位原因。</small></details>}
      </div>
      {task.parentRequirementId&&<div className="factory-req-notice factory-sub-sop-parent"><strong>当前为子流程</strong><p>共享父流程源码工作区；本流程完成后交接声明产物，由父流程继续评审和交付。</p>{task.parentHandoff&&<p>承接前序资料 {task.parentHandoff.artifacts.length} 份{task.parentHandoff.input?'；补充要求：'+task.parentHandoff.input:'，沿用父流程需求。'}</p>}<button onClick={()=>openTask(task.parentRequirementId!)}>返回父流程</button></div>}
      {!!task.previews?.length&&<section className="factory-sub-sop-runs" aria-label="应用预览"><header><strong>应用预览</strong><small>静态快照保留30天 · 服务会话最长30分钟</small></header>{task.previews.map(preview=>preview.kind==='development'?<FactoryDevelopmentPreview key={preview.id} task={task} preview={preview} busy={busy} act={act}/>:<div key={preview.id}><span><strong>{task.nodes.find(node=>node.id===preview.nodeId)?.name}</strong><small>{time(preview.createdAt)} · {preview.entry} · {preview.bytes} 字节{preview.spaFallback?' · SPA入口回退':''}{preview.status==='deleted'?' · 已删除':preview.status==='expired'?' · 已过期':''}</small></span><div className="factory-actions"><button disabled={busy||preview.status==='deleted'||preview.status==='expired'} onClick={()=>void act(()=>api().requirementPreviewOpen({id:task.id,previewId:preview.id}))}>打开应用预览</button><button disabled={busy||preview.status==='deleted'||preview.status==='expired'} onClick={()=>void act(async()=>{if(await confirm({title:'删除预览快照？',description:'关闭当前预览链接并删除构建快照。源码和阶段文档会保留。',confirmLabel:'删除快照'}))await api().requirementPreviewRemove({id:task.id,previewId:preview.id});})}>删除快照</button></div></div>)}</section>}
      <FactorySubSopRuns task={task} onOpen={openTask}/>

      <div className="factory-req-run-layout">
        <aside className="factory-req-timeline" aria-label="标准流程节点进度">
          <details open={!embedded || timelineOpen} onToggle={embedded ? event => setTimelineOpen(event.currentTarget.open) : undefined}>
            <summary>
              <span>执行流程 · {currentNode?.name || '已结束'}</span>
              {embedded && task.nodes.length > 0 && <small>{task.status === 'completed' ? '已完成全部 ' + task.nodes.length + ' 步' : '第 ' + Math.min(task.cursor + 1, task.nodes.length) + ' / ' + task.nodes.length + ' 步'}</small>}
            </summary>
            <ol ref={embedded ? timelineRef : undefined}>
              {task.nodes.map((node, index) => {
                const state = factoryRequirementNodeState(task, index);
                return <li key={node.id} data-state={state.key} data-tone={state.tone}>
                  <button title={node.name + ' · 查看节点详情'} aria-pressed={detailTab === 'node' && selectedNode === node.id}
                    aria-current={index === task.cursor || (node.parallelGroup && node.parallelGroup === currentNode?.parallelGroup) ? 'step' : undefined}
                    onClick={() => { setSelectedNode(node.id); setDetailTab('node'); }}>
                    <span className="factory-req-step-number">{state.key === 'done' ? <CheckIcon /> : index + 1}</span>
                    <span><strong>{node.name}{node.parallelGroup ? ' · 并行' : ''}</strong>
                      {!embedded && node.roleName && <small>{node.roleName} · {node.roleExecutor === 'inherit' ? (node.id === 'implement' ? '默认开发配置' : '默认文本模型') : node.roleExecutor === 'model' ? '文本模型' : node.roleExecutor}{node.roleModel ? ' · ' + node.roleModel : ''}</small>}
                      <small className="factory-workflow-status-label factory-req-node-status" data-state={state.tone}>
                        <i aria-hidden="true" />
                        {state.key === 'current' && task.developmentAction ? factoryDevelopmentActionLabels[task.developmentAction] : state.label}
                      </small>
                    </span>
                  </button>
                </li>;
              })}
            </ol>
          </details>
        </aside>
        <div className="factory-req-run-content">
          <nav className="factory-req-tabs" aria-label="需求详情">{task.developmentPlan&&<button aria-pressed={detailTab==='development'} onClick={()=>setDetailTab('development')}>开发计划 {factoryDevelopmentProgress(task.developmentPlan).finished}/{task.developmentPlan.modules.length}</button>}<button aria-pressed={detailTab==='requirement'} onClick={()=>setDetailTab('requirement')}>需求信息</button><button aria-pressed={detailTab==='runs'} onClick={()=>setDetailTab('runs')}>执行记录 <small>{task.attempts.length}</small></button><button aria-pressed={detailTab==='acceptance'} onClick={()=>setDetailTab('acceptance')}>成果验收</button><button aria-pressed={detailTab==='artifacts'} onClick={()=>setDetailTab('artifacts')}>阶段产物 <small>{task.artifacts.length}</small></button>{selectedNode&&<button aria-pressed={detailTab==='node'} onClick={()=>setDetailTab('node')}>节点详情</button>}</nav>
          {detailTab==='development'&&task.developmentPlan?<div className="factory-acceptance-content">{pendingRun&&<FactoryWorkflowQuestion key={pendingRun.id} task={task} run={pendingRun} onUpdated={setTask}/>}<FactoryDevelopmentPlan key={task.id+':'+task.developmentPlan.revision} task={task} onUpdated={setTask}/></div>:detailTab === 'node' ? <div className="factory-node-inspection" ref={nodeDetailsRef}><FactoryNodeDetails task={task} nodeId={selectedNode} busy={busy} canRetry={Boolean(canStart&&task.status!=='ready')} onChild={openTask} onArtifact={next=>{setArtifactId(next);setDetailTab('artifacts');}} onRetry={()=>void act(async()=>{if(!await confirm({title:'从此阶段重新执行？',description:'将从“'+task.nodes.find(node=>node.id===selectedNode)?.name+'”重新执行后续流程，保留历史产物与记录，受影响的旧产物会标为待重新生成。',confirmLabel:'重新执行'}))return;await api().requirementStart({id:task.id,target:selectedNode});})}/></div> : detailTab === 'acceptance' ? <div className="factory-acceptance-content"><FactoryReviewEvidence task={task} onWorkspace={openWorkspace}/></div> : detailTab === 'artifacts' ? <FactoryDeliverables listOnly={embedded} source={{kind:'requirement',id:task.id}} initialDocumentId={artifactId} refreshKey={task.artifacts.map(item=>item.id).join(',')+'|'+task.invalidatedArtifactIds?.join(',')}/>
            : detailTab === 'runs' ? <div className="factory-req-runs">{task.attempts.length ? task.attempts.map(attempt => { const run = task.workspace?.runs.find(item => item.id === attempt.runId); return <DeferredDetails key={attempt.runId+':'+(run?.status==='running')} data-active={run?.status==='running'} initiallyOpen={run?.status==='running'} summary={<><span>{task.nodes.find(node => node.id === attempt.nodeId)?.name}<small>{time(attempt.at)}</small></span><Status value={attempt.childRequirementId?task.children?.find(item=>item.id===attempt.childRequirementId)?.status||'interrupted':run?.status==='waiting'?'needs-input':run?.status || 'running'} /></>}>{attempt.childRequirementId&&<button onClick={()=>openTask(attempt.childRequirementId!)}>查看子流程记录</button>}{attempt.projectId&&<p className="factory-field-hint">隔离并行分支 · {attempt.projectId.slice(0,8)}</p>}<RequirementRunDetails task={task} attempt={attempt} run={run}/></DeferredDetails>; }) : <p>流程尚未启动，暂无执行记录。</p>}</div>
              : <dl className="factory-req-information"><dt>需求描述</dt><dd className="factory-prewrap">{task.description}</dd><dt>开发执行方式</dt><dd>{task.executor === 'model' ? '文本模型（统一配置）' : executors.find(item => item.id === task.executor)?.name || task.executor}</dd><dt>开发运行环境</dt><dd>{task.runtime === 'docker' ? `Docker容器 · ${task.dockerImage}` : '本机执行（不依赖Docker）'}</dd><dt>代码来源</dt><dd>{task.sourceMode === 'new' ? '从零创建，启动时准备工作区' : '在独立工作区中修改源码副本'}</dd>{task.workspace && <><dt>工作区目录</dt><dd>{task.workspace.root}</dd></>}{embedded && contextMessage && <><dt>关联工作区</dt><dd>{contextMessage}</dd></>}{embedded && task.originConversation && <><dt>来源对话</dt><dd>{task.originConversation.deleted ? task.originConversation.title + '（已删除）' : <button onClick={() => void openSourceConversation()}>{task.originConversation.title}</button>}</dd></>}<dt>模板依据</dt><dd>LoopForge 内置 标准流程 · 节点顺序、角色职责、产物和退回路径随需求保存</dd></dl>}
        </div>
      </div>
    </div> : <div className="factory-req-empty" role="status">正在读取需求…</div> : <div className="factory-req-list-panel">
      <FactoryConversationDeliveries view={view} onNavigate={onNavigate}/>
      {view === 'archive' ? <FactoryDeliveryArchive items={inView} stageItems={items.filter(item=>!item.parentRequirementId&&(item.confirmedArtifacts?.length||item.confirmedBatches?.length))} onOpen={openTask} onOpenArtifact={(id,documentId)=>void openTask(id,false,documentId)} onReload={refresh} /> : <>
      <h2 className="factory-standard-flow-heading">{view==='review'?'标准流程复核':'标准流程任务'}</h2>
      <div className="factory-req-list-toolbar"><div className="factory-req-filter"><label>状态<select aria-label="需求状态" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部状态 · {inView.length}</option>{['ready', 'running', 'waiting', 'failed', 'interrupted', 'stopped', 'completed'].map(value => <option key={value} value={value}>{labels[value]} · {inView.filter(item => item.status === value).length}</option>)}</select></label></div><label className="factory-req-search"><MagnifyingGlassIcon /><input aria-label="搜索需求" type="search" placeholder="搜索需求标题、流程或编号" value={search} onChange={event => setSearch(event.target.value)} /></label><button aria-label="刷新需求" title="刷新需求" disabled={busy} onClick={() => void act(refresh)}><ReloadIcon /></button></div>
      {loading ? <div className="factory-req-empty" role="status">正在读取需求…</div> : visible.length ? <><div className="factory-req-list-columns" aria-hidden="true"><span>需求</span><span>状态</span><span>当前节点</span><span>最近更新</span><span /></div>{visible.map(item => <button className="factory-requirement-row" key={item.id} onClick={() => openTask(item.id)}><span><strong>{item.title}</strong><small>{factoryDisplayName(item.workflowName)}</small></span><Status value={item.status} /><span>{item.stage || '已结束'}</span><time>{time(item.updatedAt)}</time><ArrowRightIcon /></button>)}</> : <div className="factory-req-empty"><span className="factory-req-empty-mark"><FileTextIcon /></span><h2>{search || filter !== 'all' ? '没有匹配的需求' : view === 'review' ? '暂无待复核的标准流程' : '把要做的事，变成一次完整交付'}</h2><p>{search || filter !== 'all' ? '试试其他关键词，或切换状态筛选。' : view === 'review' ? '流程运行到个人复核节点时会暂停，你可以在这里查看产物、通过或退回。' : '描述需求、选择 标准流程。可以从零创建，也可以基于已有源码继续开发。'}</p>{view === 'tasks' && !search && filter === 'all' && <button className="factory-primary" onClick={() => newRequirement()}><PlusIcon />创建第一个需求</button>}</div>}
      <footer className="factory-req-list-footer"><span>{visible.length} 条需求</span><span>运行状态自动更新</span></footer></>}
    </div>}
    <AppDialog open={Boolean(reviewOpen && task?.status === 'waiting')} onOpenChange={setReviewOpen} title={currentNode?.name||'个人复核'} description={currentNode?.id!=='accept'?'请核对当前阶段文档。通过后才会进入下一阶段；退回后重新修改对应产物。':hasCode ? '核对源码、独立评审和测试记录后，决定是否继续交付。' : '核对需求、方案设计和独立评审后，决定是否继续交付。'} cardClassName="factory-page factory-req-dialog" preventClose={busy} actions={<><button disabled={busy} onClick={() => setReviewOpen(false)}>返回查看产物</button><button disabled={busy || reviewStale || !note.trim()} onClick={() => void act(async () => { await api().requirementReview({ id: task!.id, decision: 'return', note, expectedReviewId:reviewTask?.reviewId }); setNote(''); setReviewOpen(false); })}>退回修改</button><button className="factory-primary" disabled={busy || reviewStale} onClick={() => void act(async () => { await api().requirementReview({ id: task!.id, decision: 'approve', note, expectedReviewId:reviewTask?.reviewId }); setNote(''); setReviewOpen(false); })}><CheckIcon />{currentNode?.id==='accept'?'复核通过并继续交付':currentNode?.id==='development_check'?'用例复核通过，开始开发':'复核通过，进入下一阶段'}</button></>}>
      <div className="factory-req-review factory-req-review-dialog-body">{reviewStale&&<p role="alert">复核阶段已变化，请关闭此窗口，重新打开当前复核。原意见保留供复制。</p>}{reviewTask&&<FactoryReviewEvidence task={reviewTask} onWorkspace={()=>{if(task?.workspace){setReviewOpen(false);openWorkspace();}}}/>}<label>复核意见<textarea aria-label="需求复核意见" value={note} maxLength={4000} rows={4} placeholder="通过时可填写结论；退回时请说明需要修改的内容。" onChange={event => setNote(event.target.value)} /></label><p>退回目标：<strong>{task?.nodes.find(node => node.id === currentNode?.rejectTo)?.name || '模板指定节点'}</strong></p><small>通过后进入流程中的下一阶段；退回后从上述节点重新执行。</small></div>
    </AppDialog>
    {editorId && <FactorySopEditor id={editorId} onClose={() => { setEditorId(undefined); void api().requirementWorkflows().then(setWorkflows).catch(err => showToast(String(err), 'error')); }} />}
    <AppDialog open={creating} onOpenChange={open => { if (!open) void closeCreate(); }} title="新建需求" description="描述目标，选择交付流程。创建后由你决定何时启动。" cardClassName="factory-page factory-req-dialog" preventClose={busy} actions={<><span className="factory-req-foot-note">创建不会调用模型或修改代码</span><button disabled={busy} onClick={() => void closeCreate()}>取消</button><button className="factory-primary" type="submit" form="factory-requirement-create" disabled={busy || !title.trim() || !description.trim() || (sourceMode === 'existing' && !sourceId)}>{busy ? '正在创建…' : '创建需求'}<ArrowRightIcon /></button></>}>
      <form id="factory-requirement-create" className="factory-req-create-form" onSubmit={event => { event.preventDefault(); void act(async () => { const created = await api().requirementCreate({ title, description, workflowId, sourceMode, sourceProjectId: sourceMode === 'existing' ? sourceId : undefined }); setCreating(false); if (view !== 'tasks') { pendingSelection.current = created; onNavigate('factory-tasks'); } else void openTask(created,true); setTitle(''); setDescription(''); }); }}>
        <label>需求标题<input aria-label="需求标题" value={title} maxLength={100} required placeholder="例如：为订单增加批量导出功能" onChange={event => setTitle(event.target.value)} /></label>
        <label className="factory-req-composer">需求描述<textarea aria-label="需求描述" value={description} rows={4} maxLength={12000} required placeholder="要解决什么问题？期望什么结果？补充功能范围、使用场景和约束。" onChange={event => setDescription(event.target.value)} /><small>{description.length} / 12000</small></label>
        <label>标准流程<select aria-label="需求标准流程" value={workflowId} onChange={event => { setWorkflowId(event.target.value); if (event.target.value === 'issue-fix-production' || workflows.find(item => item.id === event.target.value)?.source.derivedFrom === 'issue-fix-production') setSourceMode('existing'); }}>{workflows.map(workflow => <option key={workflow.id} value={workflow.id} disabled={workflow.published === false}>{factoryDisplayName(workflow.name)}{workflow.published === false ? "（草稿）" : ""}</option>)}</select></label>
        <p className="factory-field-hint">{executionSummary}</p>
        <fieldset className="factory-req-source"><legend>代码来源</legend><div><label data-selected={sourceMode === 'new'}><input type="radio" name="sourceMode" checked={sourceMode === 'new'} disabled={workflowId === 'issue-fix-production' || selectedWorkflow?.source.derivedFrom === 'issue-fix-production'} onChange={() => setSourceMode('new')} /><span><strong>从零创建</strong><small>无需提前准备项目目录</small></span></label><label data-selected={sourceMode === 'existing'}><input type="radio" name="sourceMode" checked={sourceMode === 'existing'} onChange={() => setSourceMode('existing')} /><span><strong>已有源码</strong><small>复制到独立工作区执行</small></span></label></div></fieldset>
        {sourceMode === 'existing' && <div className="factory-req-source-picker"><label>已有源码<select aria-label="已有源码" value={sourceId} onChange={event => setSourceId(event.target.value)}><option value="">请选择本地源码</option>{sources.filter(item => !item.managedWorkspace).map(item => <option value={item.id} key={item.id}>{factoryDisplayName(item.name)}</option>)}</select></label><button type="button" disabled={busy} onClick={() => void act(async () => { const project = await api().projectOpen(); if (project) { setSources(await api().projectList()); setSourceId(project.id); } })}>选择本地源码目录</button></div>}
        <p className="factory-field-hint">{sourceMode === 'new' ? '启动时自动准备独立工作区，阶段文档与源码分别保存。' : '运行时复制源码，不直接修改原目录；依赖、构建产物、环境密钥与归档目录不带入。'}</p>
        {selectedWorkflow && <details className="factory-req-preview"><summary>查看流程 · {selectedWorkflow.nodes.length} 个节点</summary><ol className="factory-req-flow-preview">{selectedWorkflow.nodes.map(node => <li key={node.id}>{node.name}</li>)}</ol></details>}
      </form>
    </AppDialog>
    {previewId&&<FactorySopPreview id={previewId} onClose={()=>setPreviewId(undefined)}/>}
  </section>;
}
