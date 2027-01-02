import FactorySectionHeading from './FactorySectionHeading';
import FactoryWorkflowQuestion from './FactoryWorkflowQuestion';
import FactoryWorkflowStatusLabel from './FactoryWorkflowStatusLabel';
import FactoryDevelopmentPlan from './FactoryDevelopmentPlan';
import {factoryDevelopmentProgress} from './factoryDevelopmentProgress';
import FactoryConversationMore from './FactoryConversationMore';
import FactoryConversationDeliveries from './FactoryConversationDelivery';
import FactoryNodeDetails from './FactoryNodeDetails';
import FactoryRequirementCatalog from './FactoryRequirementCatalog';
import FactoryRequirementComposer from './FactoryRequirementComposer';
import { defaultWorkflowId } from './factoryRequirementOptions';
import FactoryRequirementList, { Status } from './FactoryRequirementList';
import FactoryRunHistory from './FactoryRunHistory';
import { useFactoryRequirementData } from './useFactoryRequirementData';
import FactoryReviewEvidence from './FactoryReviewEvidence';
import { openFactoryWorkspace } from './factoryWorkspaceNavigation';
import { factoryDisplayName } from './factoryDisplayName';
import FactoryCheckpoints from './FactoryCheckpoints';
import FactoryTaskUtilities from './FactoryTaskUtilities';
import FactoryExecutionTimeline from './FactoryExecutionTimeline';
import FactorySubSopRuns from './FactorySubSopRuns';
import FactoryMcpReviews from './FactoryMcpReviews';
import FactorySopPreview from './FactorySopPreview';
import FactoryMultiDelivery from './FactoryMultiDelivery';
import FactoryFormalDocuments from './FactoryFormalDocuments';
import FactoryDeliveryArchive from './FactoryDeliveryArchive';
import { Activity, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, CheckIcon, CodeIcon, Cross2Icon, DotsHorizontalIcon, EnterFullScreenIcon, PlayIcon, PlusIcon, ReloadIcon, StopIcon } from '@radix-ui/react-icons';
import type { SectionId } from '../../shared/types/navigation';
import type { FactoryRequirement, FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';
import type { FactoryCliExecutor } from '../../shared/types/factoryProjects';
import { useToast } from '../../shared/ui/ToastProvider';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import FactoryRequirementReview from './FactoryRequirementReview';
import FactoryDeliverables from './FactoryDeliverables';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import FactorySopEditor from './FactorySopEditor';
import FactoryRepositoryDeliveryPanel from './FactoryRepositoryDeliveryPanel';
import './factory.css';
import './factoryFlowWorkspace.css';
import { FactoryTaskQueue, FactoryBudgetControl, FactoryRecoveryScope, FactoryTaskInsights } from './FactoryTaskDesk';
import { deliveryLabel, deliveryNeedsAction, taskState } from './factoryTaskState';
import { caseState } from './FactoryAcceptancePanel';
import './factoryHarness.css';

const api = () => window.yibiao!.factory;

// Activity 隐藏列表时会暂停其订阅，返回时复用筛选、翻页和已展开的阶段。
function ListPanel({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const trigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = panel.current!;
    node.scrollTop = position.current;
    if (trigger.current && node.contains(trigger.current)) trigger.current.focus({ preventScroll: true });
    return () => {
      position.current = node.scrollTop;
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    };
  }, []);
  return <div ref={panel} className="factory-req-list-panel">{children}</div>;
}

export default function FactoryRequirementPage({ view = 'tasks', onNavigate,initialId,embedded=false,onClose,onOpenWorkspace,onOpenConversation,onTaskUpdate,contextMessage }: { contextMessage?:string;initialId?:string;embedded?:boolean;onClose?:()=>void;onOpenWorkspace?:(task:FactoryRequirement)=>void;onOpenConversation?:(id:string)=>void;onTaskUpdate?:(task:FactoryRequirement)=>void;view?: 'tasks' | 'templates' | 'review' | 'archive'; onNavigate: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [initial] = useState(() => initialId || (view !== 'templates' && !embedded ? localStorage.getItem('factory-active-requirement') || undefined : undefined));
  const [id, setId] = useState(initial);
  const [loadedDelivery, setLoadedDelivery] = useState<string>();
  const showQueue = !embedded && (view==='tasks'||view==='review');
  const [reviewHash,setReviewHash]=useState('');
  const { items, task, setTask, error, loading, refresh, queueError, refreshQueue } = useFactoryRequirementData(id, view !== 'templates', onTaskUpdate, showQueue);
  const [workflows, setWorkflows] = useState<FactoryRequirementWorkflow[]>([]);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [catalogError, setCatalogError] = useState('');
  const [executors, setExecutors] = useState<FactoryCliExecutor[]>([]);
  const [previewId, setPreviewId] = useState<string>();
  const currentTaskId = useRef(id);
  currentTaskId.current = id;
  const [creating, setCreating] = useState<string>();
  const [editorId, setEditorId] = useState<string>();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTask, setReviewTask] = useState<FactoryRequirement>();
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const [moreActions,setMoreActions]=useState(false);
  const reviewNote = useRef('');
  const [artifactId, setArtifactId] = useState('');
  const [retry, setRetry] = useState('');
  const [selectedNode,setSelectedNode]=useState('');
  const nodeDetailsRef=useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  type Tab = 'insights' | 'acceptance' | 'node' | 'artifacts' | 'runs' | 'requirement' | 'development';
  const [tab, setDetailTab] = useState<Tab | undefined>(() => initial && sessionStorage.getItem('factory-active-artifacts') === initial ? 'artifacts' : undefined);
  const detailTab = tab || (task?.status === 'waiting' ? 'acceptance' :
    task?.status === 'completed' ? 'artifacts' :
    task?.nodes[task.cursor]?.id === 'implement' && task.developmentPlan && (task.pendingDecision || ['ready','review'].includes(task.developmentPlan.status)) ? 'development' :
    task?.status === 'ready' && !task.attempts.length ? 'requirement' : 'runs');
  useEffect(() => {
    if (detailTab === 'node' && nodeDetailsRef.current) {
      nodeDetailsRef.current.scrollTop = 0;
      nodeDetailsRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedNode, detailTab]);

  const leave = useRef(async () => true);
  leave.current = async () => !reviewNote.current.trim() || await confirm({
    title: '还有未保存内容', description: '离开将放弃未提交的复核意见。', confirmLabel: '放弃并离开',
  });
  useEffect(() => {
    if (!initial || initialId) return;
    localStorage.removeItem('factory-active-requirement');
    sessionStorage.removeItem('factory-active-artifacts');
  }, [initial, initialId]);
  useEffect(() => {
    if (creating || editorId) return;
    return registerNavigationBlocker(() => leave.current());
  }, [creating, editorId]);
  const needWorkflows = view === 'templates' || Boolean(creating);
  useEffect(() => {
    if (!needWorkflows) return;
    let disposed = false;
    setCatalogError('');
    void api().requirementWorkflows().then(list => {
      if (disposed) return;
      setWorkflows(list);
      if (!list.length) setCatalogError('还没有可用的流程模板。');
    }).catch(error => { if (!disposed) setCatalogError(String(error)); });
    return () => { disposed = true; };
  }, [needWorkflows, catalogRevision]);
  const needExecutors = detailTab === 'requirement' && task && task.executor !== 'model';
  useEffect(() => {
    if (!needExecutors || executors.length) return;
    let disposed = false;
    void api().projectExecutors().then(list => { if (!disposed) setExecutors(list); })
      .catch(error => { if (!disposed) showToast(String(error), 'error'); });
    return () => { disposed = true; };
  }, [needExecutors, executors.length, showToast]);

  async function act(action: () => Promise<void>) {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try {
      await action();
      if (view !== 'templates') await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      acting.current = false;
      setBusy(false);
    }
  }
  function newRequirement(workflow = defaultWorkflowId) { setCreating(workflow); }
  function created(nextId: string) {
    setCreating(undefined);
    if (view === 'tasks') {
      void refreshQueue();
      void openTask(nextId, true);
    } else {
      localStorage.setItem('factory-active-requirement', nextId);
      onNavigate('factory-tasks');
    }
  }
  async function openTask(nextId?: string, saved = false, documentId = '') {
    if (!saved && !await leave.current()) return;
    setMoreActions(false);
    setLoadedDelivery(undefined);
    setId(nextId);
    setArtifactId(documentId);
    reviewNote.current = '';
    setRetry('');
    setDetailTab(documentId ? 'artifacts' : undefined);
    setSelectedNode('');
    setReviewOpen(false);
    setReviewTask(undefined);
    if (id === nextId) void refresh();
  }
  const inView = useMemo(() => items.filter(item => view === 'review' ? item.status === 'waiting' :
    !item.parentRequirementId && (view !== 'archive' || item.status === 'completed')), [items, view]);
  const hasQueue = showQueue && inView.length > 1;
  const queue = useMemo(() => !task || !hasQueue ? inView : inView.map(item => item.id === task.id ? {
    ...item, status: task.status, developmentAction: task.developmentAction, pendingDecision: task.pendingDecision,
    budgetPause: task.budgetPause, technicalRecovery: task.technicalRecovery, stage: task.nodes[task.cursor]?.name,
    repository: task.repository, cursor: task.cursor, nodeCount: task.nodes.length,
  } : item), [task, hasQueue, inView]);
  const hasCode = task?.nodes.some(node => node.id === 'implement');
  const currentNode = task?.nodes[task.cursor];
  const pendingRun = task?.pendingDecision ? task.workspace?.runs.find(run => run.question?.id === task.pendingDecision) : undefined;
  const canStart = task && !task.pendingDecision && !task.parentRequirementId && ['ready', 'failed', 'interrupted', 'stopped','paused'].includes(task.status);

  async function openReview() {
    if (!task) return;
    // The review dialog reads full logs only when the checks tab is opened.
    const bridge = api();
    const current = await (bridge.requirementProgress ? bridge.requirementProgress(task.id) : bridge.requirementGet(task.id));
    if (currentTaskId.current !== current.id) return;
    if (current.status !== 'waiting') {
      await refresh();
      throw Error('该任务已不在待复核阶段，已更新流程状态。');
    }
    if (reviewTask?.reviewId !== current.reviewId) {
      if (reviewNote.current.trim() && !await confirm({
        title: '复核阶段已更新', description: '当前意见属于上一次复核。重新打开将清空这些未提交意见，请先复制需要保留的内容。', confirmLabel: '打开当前复核',
      })) return;
      reviewNote.current = '';
    }
    setReviewHash('');
    setReviewTask(current);
    setReviewOpen(true);
  }
  const taskStatus = task?.parentRequirementId && task.status === 'completed' ? 'child-completed' : task?.status || '';
  const planNeedsAttention = embedded && currentNode?.id === 'implement' && ['ready', 'review'].includes(task?.developmentPlan?.status || '');
  const hasSecondaryActions = Boolean(task && (task.workspace || ['running', 'waiting'].includes(task.status) || (planNeedsAttention && canStart)));
  const showStart = canStart && !task?.budgetPause && (!planNeedsAttention || moreActions);
  const completedMain = task?.status === 'completed' && !task.parentRequirementId;
  const deliveries = [task?.repositoryDelivery, ...(task?.repositoryTargets || []).map(item => item.delivery)];
  const deliveryWarning = deliveryNeedsAction(task?.repository) || deliveries.some(item => item?.error || item?.remoteCheckError || item?.status === 'failed');
  const delivering = deliveries.some(item => item && ['preparing', 'publishing'].includes(item.status));
  const pendingCases=reviewTask?.nodes[reviewTask.cursor]?.id==='accept'
    ?reviewTask.criteria?.filter(item=>caseState(item,reviewHash,reviewTask.reviewId)!=='已通过').length:0;
  const showRunbar = completedMain || !embedded || (moreActions && hasSecondaryActions) || showStart || task?.status === 'waiting' || Boolean(pendingRun && task?.developmentPlan);
  async function openSourceConversation() {
    const source = task?.originConversation;
    if (!source || source.deleted || !await leave.current()) return;
    if (onOpenConversation) onOpenConversation(source.id);
    else {
      localStorage.setItem('factory-active-conversation', source.id);
      onNavigate('factory-chat');
    }
  }
  const reviewStale = Boolean(reviewTask && (task?.status !== 'waiting' || reviewTask.reviewId !== task.reviewId));
  function openWorkspace(){if(!task?.workspace)return;if(onOpenWorkspace)onOpenWorkspace(task);else openFactoryWorkspace(view === 'review' ? 'factory-review' : view === 'archive' ? 'factory-archive' : 'factory-tasks', task.id,task.workspace.id,onNavigate,task.title);}
  return <section data-view={view} data-detail={Boolean(id&&task)} className={"factory-page factory-requirement-page"+(embedded?" factory-requirement-embedded":"")}>
    {embedded && <header className="factory-embedded-controls">
      <h2 title={task?.title}>{task?.title || '流程任务'}</h2>
      {taskStatus && (task?.developmentAction || completedMain
        ? <FactoryWorkflowStatusLabel status={taskStatus} repository={task?.repository} developmentAction={task?.developmentAction} />
        : <Status value={taskStatus} />)}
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
    {!id && !embedded && <FactorySectionHeading section={view}>
        <FactoryMcpReviews/>
        {view === 'tasks' && <button className="factory-req-quiet" onClick={() => onNavigate?.('factory-documents')}>历史文档任务</button>}
        {view === 'tasks' && <button className="factory-primary" disabled={busy} onClick={() => newRequirement()}><PlusIcon />新建需求</button>}
    </FactorySectionHeading>}
    {error && <div role="alert" className="factory-error factory-flow-load-error">
      <span>{error}</span><button onClick={() => void refresh()}><ReloadIcon />重新读取</button>
    </div>}
    {queueError && <div role="alert" className="factory-error factory-flow-load-error">
      <span>任务队列刷新失败。{queueError}</span><button onClick={() => void refreshQueue()}><ReloadIcon />重试</button>
    </div>}
    {view === 'templates' ? catalogError ? <div className="factory-req-empty" role="alert">
      {catalogError}<button onClick={() => setCatalogRevision(value => value + 1)}>重新读取模板</button>
    </div> : !workflows.length ? <div className="factory-req-empty" role="status">正在读取模板…</div> :
      <FactoryRequirementCatalog workflows={workflows} busy={busy} onPreview={setPreviewId} onCreate={newRequirement}
        onDelete={workflow => void act(async () => {
          if (workflow.builtin !== false) return;
          if (!api().sopDelete) throw Error('请保存当前工作并重启客户端，加载新版流程管理功能。');
          if (!await confirm({
            title: '删除个人流程？',
            description: '将永久删除「' + factoryDisplayName(workflow.name) + '」的草稿和全部已发布版本。已有任务和交付档案会保留。',
            confirmLabel: '删除流程', danger: true,
          })) return;
          await api().sopDelete({ id: workflow.id });
          setWorkflows(list => list.filter(item => item.id !== workflow.id));
          showToast('个人流程已删除', 'success');
        })}
        onEdit={workflow => void act(async () => { setEditorId(workflow.builtin === false ? workflow.id : await api().sopCopy({ id: workflow.id })); })} /> : id ? <div className="factory-desk" data-queue={hasQueue}>
      {hasQueue && <FactoryTaskQueue items={queue} id={id} onOpen={next => { if (next !== id) void openTask(next); }}
        onCreate={view === 'tasks' ? () => newRequirement() : undefined} />}
      {task ? <div key={task.id} className="factory-req-detail" data-execution-layout={!pendingRun&&!task.parentRequirementId&&!task.children?.length&&task.status!=='completed'}>
      <div className="factory-task-overview">
      {!embedded && <header className="factory-req-detail-heading">
        <button className="factory-req-back" aria-label="返回需求列表" onClick={() => void openTask()}><ArrowLeftIcon />返回列表</button>
        <div><h2 title={task.title}>{task.title}</h2></div>
        {completedMain?<span className="yb-indicator" data-tone={taskState(task).tone}>{deliveryLabel(task.repository)}</span>:<Status value={taskStatus} />}
      </header>}
      {showRunbar && <div className="factory-req-runbar" data-more={moreActions}>{!embedded && <FactoryMcpReviews/>}
        <div className="factory-actions">
          {completedMain && <FactoryFormalDocuments key={task.id} id={task.id} title={task.title} primary />}
          {task.workspace && <button className={embedded?"factory-flow-secondary":undefined} onClick={() => { openWorkspace(); }}><CodeIcon />{embedded?'打开本次运行工作区':'运行工作区'}</button>}
          {showStart && task.status !== 'ready' && <select aria-label="重试起点" value={retry} onChange={event => setRetry(event.target.value)}><option value="">重试当前节点</option>{task.nodes.slice(0, task.cursor + 1).filter(node => node.type !== 'approval').map(node => <option key={node.id} value={node.id}>从{node.name}重新执行</option>)}</select>}
          {showStart && <button className="factory-primary" disabled={busy} onClick={() => void act(async () => {
            if(task.developmentPlan&&['ready','review'].includes(task.developmentPlan.status)&&!retry){setDetailTab('development');return;}
            {
              const start = retry ? task.nodes.findIndex(node => node.id === retry) : task.cursor;
              const gate = task.nodes.slice(start).find(node => node.type === 'approval');
              const effect = hasCode
                ? '开发时会在独立工作区修改代码，并按需运行项目脚本。'
                : '按模板生成文档并进行独立评审。';
              const pause = gate ? '流程将在「' + gate.name + '」暂停，等你确认。' : '';
              const initial = task.status === 'ready';
              const node = task.nodes[start];
              const scope = initial ? '' : '从「'+(node?.name||'当前节点')+'」继续。'+(retry?'重试起点及后续的旧产物将标为待重新生成。':'保留已有进度。');
              if (!await confirm({ title: initial ? '启动需求流程？' : '确认继续执行？', description: scope + effect + pause, confirmLabel: initial ? '启动流程' : '继续执行' })) return;
            }
            await api().requirementStart({ id: task.id, target: retry || undefined });
          })}><PlayIcon />{task.status === 'ready' ? '启动流程' : task.developmentPlan&&['ready','review'].includes(task.developmentPlan.status)&&!retry?'查看开发计划':task.status==='paused'?'继续流程':'重试流程'}</button>}
          {pendingRun && task.developmentPlan && <button className="factory-primary" onClick={() => setDetailTab('development')}>{task.developmentBaseline?'查看构建核验':'处理当前模块'}</button>}
          {task.status === 'waiting' && <button className="factory-primary" disabled={busy} onClick={() => void act(openReview)}><CheckIcon />进行复核</button>}
          {task.workspace&&!task.parentRequirementId&&(embedded?<span className="factory-flow-secondary factory-inline-actions"><FactoryCheckpoints id={task.id} kind="requirement" canSave={!['running','pausing'].includes(task.status)} onRestore={openTask}/>{['running','waiting'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{await api().requirementPause({id:task.id});})}>暂停并保存检查点</button>}{['paused','stopped','failed','interrupted'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{const next=await api().conversationTakeover({requirementId:task.id});if(onOpenConversation)onOpenConversation(next);else {localStorage.setItem('factory-active-conversation',next);onNavigate('factory-chat');}})}>从对话接管</button>}</span>:<FactoryConversationMore label="更多任务操作" trigger="更多操作"><FactoryCheckpoints id={task.id} kind="requirement" canSave={!['running','pausing'].includes(task.status)} onRestore={openTask}/>{['running','waiting'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{await api().requirementPause({id:task.id});})}>暂停并保存检查点</button>}{['paused','stopped','failed','interrupted'].includes(task.status)&&<button disabled={busy} onClick={()=>void act(async()=>{const next=await api().conversationTakeover({requirementId:task.id});if(onOpenConversation)onOpenConversation(next);else {localStorage.setItem('factory-active-conversation',next);onNavigate('factory-chat');}})}>从对话接管</button>}</FactoryConversationMore>)}
          {['running', 'waiting'].includes(task.status) && <button className={embedded?'factory-flow-secondary':undefined} disabled={busy} onClick={() => void act(() => api().requirementStop({ id: task.id }))}><StopIcon />停止流程</button>}
        </div>
      </div>}
      <FactoryTaskUtilities key={task.id} task={task} embedded={embedded} busy={busy} act={act} onSource={openSourceConversation}/>
      {task.budgetPause&&<FactoryBudgetControl key={task.id} task={task} busy={busy} onResume={tokenBudget=>void act(async()=>{
        if(!await confirm({title:'继续执行？',description:tokenBudget?'将本任务的 Token 预算调整为 '+tokenBudget.toLocaleString()+'，从当前节点继续。':'取消本任务的 Token 预算后继续执行。',confirmLabel:'继续执行'}))return;
        await api().requirementStart({id:task.id,tokenBudget});
      })}/>}
      {pendingRun && !task.developmentPlan && <FactoryWorkflowQuestion key={pendingRun.question?.id} task={task} run={pendingRun} onUpdated={setTask}/>}
      {completedMain && task.nodes.some(node => node.id === 'mr') &&
        <details open={deliveryWarning||undefined} key={task.id + '-repo'} className="factory-task-meta factory-code-delivery"
          onToggle={event => { if (event.currentTarget.open) setLoadedDelivery(task.id); }}>
          <summary>源码交付
            {deliveryWarning ? <span className="yb-indicator" data-tone="warning">{deliveryNeedsAction(task.repository)?deliveryLabel(task.repository):'需要处理'}</span>
              : delivering ? <span className="yb-indicator" data-tone="accent">正在交付</span>
              : <small>仓库与多目标交付</small>}
          </summary>
          {(loadedDelivery===task.id||deliveryWarning) && <>
            <FactoryRepositoryDeliveryPanel task={task} />
            <FactoryMultiDelivery task={task} />
          </>}
        </details>}
      </div>
      {task.parentRequirementId&&<div className="factory-req-notice factory-sub-sop-parent"><strong>当前为子流程</strong><p>共享父流程源码工作区；本流程完成后交接声明产物，由父流程继续评审和交付。</p>{task.parentHandoff&&<p>承接前序资料 {task.parentHandoff.artifacts.length} 份{task.parentHandoff.input?'；补充要求：'+task.parentHandoff.input:'，沿用父流程需求。'}</p>}<button onClick={()=>openTask(task.parentRequirementId!)}>返回父流程</button></div>}
      {!embedded&&<FactoryRecoveryScope task={task} retry={retry}/>}
      <FactorySubSopRuns task={task} onOpen={openTask}/>

      <div className="factory-req-run-layout">
        <FactoryExecutionTimeline task={task} embedded={embedded} selectedNode={detailTab === 'node' ? selectedNode : undefined}
          onSelect={nodeId => { setSelectedNode(nodeId); setDetailTab('node'); }} />
        <div className="factory-req-run-content">
          <nav className="factory-req-tabs" aria-label="需求详情">{task.developmentPlan&&<button aria-pressed={detailTab==='development'} onClick={()=>setDetailTab('development')}>开发计划 {factoryDevelopmentProgress(task.developmentPlan).finished}/{task.developmentPlan.modules.length}</button>}<button aria-pressed={detailTab==='requirement'} onClick={()=>setDetailTab('requirement')}>需求信息</button><button aria-pressed={detailTab==='runs'} onClick={()=>setDetailTab('runs')}>执行记录 <small className="yb-figure">{task.attempts.length}</small></button><button aria-pressed={detailTab==='acceptance'} onClick={()=>setDetailTab('acceptance')}>成果验收</button><button aria-pressed={detailTab==='artifacts'} onClick={()=>setDetailTab('artifacts')}>阶段产物</button><button aria-pressed={detailTab==='insights'} onClick={()=>setDetailTab('insights')}>用量与记忆</button>{selectedNode&&<button aria-pressed={detailTab==='node'} onClick={()=>setDetailTab('node')}>节点详情</button>}</nav>
          {detailTab==='insights'?<FactoryTaskInsights key={task.id} task={task} onAdd={text=>act(async()=>{
            await api().requirementAcceptance({id:task.id,action:'append',text,expectedReviewId:task.reviewId});
            showToast('已加入本任务的验收清单','success');
            if (currentTaskId.current === task.id) setDetailTab('acceptance');
          })}/>:detailTab==='development'&&task.developmentPlan?<div className="factory-acceptance-content">{pendingRun&&<FactoryWorkflowQuestion key={pendingRun.question?.id} task={task} run={pendingRun} onUpdated={setTask}/>}<FactoryDevelopmentPlan key={task.id+':'+task.developmentPlan.revision} task={task} onUpdated={setTask}/></div>:detailTab === 'node' ? <div className="factory-node-inspection" ref={nodeDetailsRef}><FactoryNodeDetails task={task} nodeId={selectedNode} busy={busy} canRetry={Boolean(canStart&&!task.budgetPause&&task.status!=='ready')} onChild={openTask} onArtifact={next=>{setArtifactId(next);setDetailTab('artifacts');}} onRetry={()=>void act(async()=>{if(!await confirm({title:'从此阶段重新执行？',description:'将从“'+task.nodes.find(node=>node.id===selectedNode)?.name+'”重新执行后续流程，保留历史产物与记录，受影响的旧产物会标为待重新生成。',confirmLabel:'重新执行'}))return;await api().requirementStart({id:task.id,target:selectedNode});})}/></div> : detailTab === 'acceptance' ? <div className="factory-acceptance-content"><FactoryReviewEvidence task={task} onCases={()=>void refresh()} onWorkspace={openWorkspace}/></div> : detailTab === 'artifacts' ? <FactoryDeliverables listOnly={embedded} source={{kind:'requirement',id:task.id}} initialDocumentId={artifactId} refreshKey={task.artifacts.map(item=>item.id).join(',')+'|'+task.invalidatedArtifactIds?.join(',')}/>
            : detailTab === 'runs' ? <FactoryRunHistory key={task.id} task={task} onChild={openTask}/>
              : <dl className="factory-req-information"><dt>需求描述</dt><dd className="factory-prewrap">{task.description}</dd>
                {Boolean(task.criteria?.length)&&<><dt>验收条件</dt><dd>{task.criteria?.map(c=><div key={c.id}><code>{c.id}</code>　{c.text}</div>)}</dd></>}
                {task.tokenBudget&&<><dt>Token 预算</dt><dd>{task.tokenBudget.toLocaleString()} Token</dd></>}
                <dt>开发执行方式</dt><dd>{task.executor === 'model' ? '文本模型（统一配置）' : executors.find(item => item.id === task.executor)?.name || task.executor}</dd><dt>开发运行环境</dt><dd>{task.runtime === 'docker' ? `Docker容器 · ${task.dockerImage}` : '本机执行（不依赖Docker）'}</dd><dt>代码来源</dt><dd>{task.sourceMode === 'new' ? '从零创建，启动时准备工作区' : '在独立工作区中修改源码副本'}</dd>{task.workspace && <><dt>工作区目录</dt><dd>{task.workspace.root}</dd></>}{embedded && contextMessage && <><dt>关联工作区</dt><dd>{contextMessage}</dd></>}{embedded && task.originConversation && <><dt>来源对话</dt><dd>{task.originConversation.deleted ? task.originConversation.title + '（已删除）' : <button onClick={() => void openSourceConversation()}>{task.originConversation.title}</button>}</dd></>}<dt>模板依据</dt><dd>{factoryDisplayName(task.workflow.name)} · 节点顺序、角色职责、产物和退回路径随需求保存</dd></dl>}
        </div>
      </div>
    </div> : <div className="factory-req-empty" role="status">
      {!error && '正在读取需求…'}
      {!embedded && <button onClick={() => void openTask()}><ArrowLeftIcon />返回列表</button>}
    </div>}</div> : null}
    {view !== 'templates' && !embedded && <Activity mode={id ? 'hidden' : 'visible'}>
      <ListPanel>
        {view === 'tasks' && <FactoryConversationDeliveries onNavigate={onNavigate}/>}
        {loading ? <div className="factory-req-empty" role="status">正在读取需求…</div> :
          view !== 'tasks' ? <FactoryDeliveryArchive key={view} view={view} items={inView} onNavigate={onNavigate}
            search={search} setSearch={setSearch} stageItems={view === 'archive' ? items.filter(item => !item.parentRequirementId && (item.confirmedArtifacts?.length || item.confirmedBatches?.length)) : []}
            onOpen={openTask} onOpenArtifact={(id, documentId) => void openTask(id, false, documentId)} onReload={refresh} />
          : !id && error && !items.length ? null : <FactoryRequirementList items={inView} busy={busy}
              onCreate={() => newRequirement()} onOpen={openTask} onRefresh={() => void refresh()} />}
      </ListPanel>
    </Activity>}
    {reviewOpen && task && reviewTask && <FactoryRequirementReview snapshot={reviewTask} pendingCases={pendingCases} initialNote={reviewNote.current}
      onNote={value => { reviewNote.current = value; }} stale={reviewStale} busy={busy} onClose={() => setReviewOpen(false)}
      onDecision={(decision, note) => void act(async () => {
        await api().requirementReview({ id: reviewTask.id, decision, note, expectedReviewId: reviewTask.reviewId });
        reviewNote.current = '';
        setReviewOpen(false);
        setReviewTask(undefined);
        setDetailTab(undefined);
      })}>
      <FactoryReviewEvidence task={reviewTask} onCases={(criteria,hash)=>{
        if(currentTaskId.current!==reviewTask.id)return;
        setReviewTask(previous=>previous && previous.reviewId===reviewTask.reviewId?{...previous,criteria}:previous);
        setReviewHash(hash||'');
        void refresh();
      }} onWorkspace={task.workspace ? () => { setReviewOpen(false); openWorkspace(); } : undefined}/>
    </FactoryRequirementReview>}
    {editorId && <FactorySopEditor id={editorId} onClose={() => { setEditorId(undefined); setCatalogRevision(value => value + 1); }} />}
    {creating && <FactoryRequirementComposer initial={creating} workflows={workflows} onCreated={created}
      onClose={() => setCreating(undefined)} workflowError={catalogError} onReload={() => setCatalogRevision(value => value + 1)} />}
    {previewId && <FactorySopPreview id={previewId} onClose={() => setPreviewId(undefined)}
      onUse={() => newRequirement(previewId)} onEditDraft={() => setEditorId(previewId)} />}
  </section>;
}
