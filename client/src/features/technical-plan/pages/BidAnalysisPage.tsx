import { useMemo, useState } from 'react';
import { canContinuePlanExpansionAnalysis, getBidAnalysisTasks } from '../services/bidAnalysisWorkflow';
import { MarkdownPreview, MarkdownRenderer, useAppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { ActivityWaiting } from '../../../shared/ui/ActivityWaiting';
import type { BackgroundTaskState, BidAnalysisMode, BidAnalysisTasks, BidAnalysisTaskState, TechnicalPlanWorkflowKind } from '../types';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import './modernBidAnalysis.css';

interface BidAnalysisPageProps {
  projectId?: string;
  workflowKind: TechnicalPlanWorkflowKind;
  generationScope?: 'technical' | 'business' | 'complete';
  hasTenderFile: boolean;
  keepText?: boolean;
  mode: BidAnalysisMode;
  tasks: BidAnalysisTasks;
  task?: BackgroundTaskState;
  progress: number;
  onModeChange: (mode: BidAnalysisMode) => void;
  onTasksChange: (updater: (prev: BidAnalysisTasks) => BidAnalysisTasks) => void;
  onProgressChange: (progress: number) => void;
  onRequiredResultChange: (projectOverview: string, techRequirements: string) => void;
}

const modeOptions: Array<{ id: BidAnalysisMode; title: string; desc: string; badge: string }> = [
  {
    id: 'key',
    title: '只解析关键项',
    desc: '按本次成册范围提取必需信息。',
    badge: '默认',
  },
  {
    id: 'full',
    title: '完整解析',
    desc: '并发提取项目、甲方、代理、评标、合同等完整信息。',
    badge: '范围更广',
  },
];

const optionalGroups = [
  { title: '投标流程', ids: ['keyInfo', 'marginInfo', 'openBid'] },
  { title: '评审要求', ids: ['qualificationReview', 'complianceCheck', 'evaluationBid', 'techRequirements', 'businessScoring', 'responseFileRequirements', 'businessVolumeRequirements'] },
  { title: '主体与合同', ids: ['agentInfo', 'discardedBids', 'signingProcess', 'terminationCondition'] },
];

const statusLabel: Record<BidAnalysisTaskState['status'], string> = {
  idle: '待解析',
  running: '解析中',
  success: '已完成',
  error: '失败',
};

const jsonFieldLabels: Record<string, string> = {
  project_name: '项目名称',
  project_number: '项目编号',
  project_type: '项目类型',
  project_budget: '项目预算',
  project_address: '项目地址',
  company_name: '公司名称',
  address: '地址',
  contact_person: '联系人',
  contact_phone: '联系电话',
  email: '联系邮箱',
  bank_account_name: '银行账户名称',
  bank_account_number: '银行账户账号',
  bank_account_address: '银行账户开户行',
  bank_account_address_detail: '银行账户开户行地址',
  bid_announcement_time: '招标公告发布日期',
  bid_file_get_way: '招标文件获取方式',
  bid_file_price: '招标文件售价',
  get_bid_file_time: '获取招标文件时间',
  bid_document_submission_location: '投标文件提交地点',
  bid_submission_deadline: '投标截止时间',
  bid_opening_time: '开标时间',
  bid_opening_address: '开标地点',
  other_notes: '其他注意事项',
  bidding_deposit: '投标保证金',
  payment_method: '缴纳方式',
  due_date: '截止日期',
  refund_conditions: '退还条件',
  non_refundable_conditions: '不予退还的情形',
  time_place: '时间地点',
  part_req: '参与要求',
  invalid_bid: '无效标认定',
  objection: '异议处理',
  bid_process: '开标流程',
  committee: '评标委员会组成',
  duties: '评标委员会职责',
  scoring: '评分构成',
  method: '评标方法类型',
  principles: '评标原则和方法细节',
  others: '其他信息',
  bid_notice: '中标公示',
  contract_sign: '合同签订',
  performance_bond: '履约保证金',
  contract_text: '合同文本',
  breach_termination: '违约解除',
  force_majeure: '不可抗力',
  contract_termination: '合同终止',
  dispute_resolution: '争议解决',
  implementation_period: '实施周期/工期/交付期限',
  delivery_scope: '交付范围',
  delivery_location: '交付/实施地点',
  acceptance_requirements: '验收要求',
  warranty_period: '质保期',
  after_sales_service: '售后服务要求',
  response_time: '响应时限',
  training_requirements: '培训要求',
  documentation_requirements: '资料/文档交付要求',
};

function tryParseJsonObject(content: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function formatJsonValue(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '没有提及';
  }

  if (typeof value === 'object') {
    return JSON.stringify(value, null, 2);
  }

  return String(value);
}

function JsonResultTable({ content }: { content: string }) {
  const data = tryParseJsonObject(content);

  if (!data) {
    return (
      <div className="markdown-viewer bid-analysis-output">
        <MarkdownRenderer>
          {`\`\`\`json\n${content}\n\`\`\``}
        </MarkdownRenderer>
      </div>
    );
  }

  return (
    <div className="bid-analysis-json-table-wrap">
      <table className="bid-analysis-json-table">
        <tbody>
          {Object.entries(data).map(([key, value]) => (
            <tr key={key}>
              <th>{jsonFieldLabels[key] || key}</th>
              <td>{formatJsonValue(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BidAnalysisPage({
  projectId,
  workflowKind,
  generationScope: configuredScope = 'technical',
  hasTenderFile,
  keepText,
  mode,
  tasks: appliedTasks,
  task,
  progress: appliedProgress,
  onModeChange,
  onTasksChange,
  onProgressChange,
  onRequiredResultChange,
}: BidAnalysisPageProps) {
  const expansion = workflowKind === 'existing-plan-expansion';
  const pageTitle = expansion ? '技术要求解析' : '招标文件解析';
  const generationScope = expansion ? 'technical' : configuredScope;
  const [running, setRunning] = useState(false);
  const { confirm } = useAppDialog();
  const review = !expansion && task?.status !== 'stopped' ? task?.stats?.bidReview : undefined;
  const tasks = review?.items ?? appliedTasks;
  const progress = review ? task?.progress ?? 0 : appliedProgress;
  const [selectedTaskId, setSelectedTaskId] = useState('projectOverview');
  const [progressCollapsed, setProgressCollapsed] = useState(false);
  const { showToast } = useToast();
  const selectedTasks = useMemo(() => getBidAnalysisTasks(mode, generationScope), [mode, generationScope]);
  const requiredTasks = useMemo(() => getBidAnalysisTasks('key', generationScope), [generationScope]);
  const requiredLabels = requiredTasks.map(item => item.label).join('、');
  const visibleModes = modeOptions.map(option => option.id === 'key' ? { ...option, desc: requiredLabels } : option);
  const requiredIds = requiredTasks.map(item => item.id);
  const taskGroups = [
    { title: '关键项', ids: requiredIds },
    ...optionalGroups.map(group => ({...group, ids: group.ids.filter(id => !requiredIds.includes(id))})),
  ];
  const visibleSelectedTaskId = selectedTasks.some((task) => task.id === selectedTaskId)
    ? selectedTaskId
    : selectedTasks[0]?.id || 'projectOverview';
  const activeTask = selectedTasks.find((task) => task.id === visibleSelectedTaskId) || selectedTasks[0];
  const activeTaskState = activeTask ? tasks[activeTask.id] : undefined;
  const activeTaskStatus = activeTaskState?.status || 'idle';
  const activeTaskContent = activeTaskState?.content || '';
  const succeeded = (item: {id:string}) => tasks[item.id]?.status === 'success' && Boolean(tasks[item.id]?.content?.trim());
  const successTaskCount = selectedTasks.filter(succeeded).length;
  const failedTaskCount = selectedTasks.filter((task) => tasks[task.id]?.status === 'error').length;
  const allSelectedTasksSucceeded = selectedTasks.length > 0 && successTaskCount === selectedTasks.length;
  const doneCount = selectedTasks.filter((task) => {
    const status = tasks[task.id]?.status;
    return status === 'success' || status === 'error';
  }).length;
  const status = task?.status;
  const taskActive = status === 'running' || status === 'pausing' || status === 'paused' || status === 'stopping';
  const taskRunning = running || taskActive;
  const [controlPending, setControlPending] = useState(false);
  const pending = requiredTasks.filter(item => !succeeded(item));
  const requiredDone = expansion ? !taskRunning && canContinuePlanExpansionAnalysis(tasks, status) : !pending.length;
  const requiredHint = requiredDone ? '关键项已解析完成，可以进入下一步。'
    : pending.length ? '请先完成' + pending.map(item => item.label).join('、') + '的解析。' : '请等待当前任务结束。';

  const syncProgressForMode = (nextMode: BidAnalysisMode) => {
    const nextTasks = getBidAnalysisTasks(nextMode, generationScope);
    const nextDoneCount = nextTasks.filter((task) => {
      const status = tasks[task.id]?.status;
      return status === 'success' || status === 'error';
    }).length;
    onProgressChange(Math.round((nextDoneCount / nextTasks.length) * 100));
  };

  const handleReview = async (action: 'apply' | 'discard' | 'retry') => {
    if (!task || !review || taskRunning) return;
    if (action === 'apply' && !await confirm({
      title:'应用这次解析结果？', description:keepText ? '将替换原解析，清空全局事实和生成进度。已有目录和正文保留，请复核受影响的章节。' : '将替换原解析，清空目录、全局事实、正文及生成进度。可在项目列表的“项目快照”恢复。',
      confirmLabel:'确认应用', danger:true,
    })) return;
    if (action === 'discard' && !await confirm({ title:'放弃本次解析？', description:'将保留之前的解析和原稿。', confirmLabel:'放弃本次结果' })) return;
    try {
      setRunning(true);
      await window.yibiao!.tasks.startBidAnalysis({ workflowKind, projectId, action, reviewTaskId:task.task_id });
      showToast(action === 'apply' ? '已应用新解析' : action === 'retry' ? '正在重试失败项' : '已保留原稿','success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '处理解析结果失败','error');
    } finally { setRunning(false); }
  };

  const startAnalysis = async (taskIds?: string[]) => {
    if (!hasTenderFile) {
      showToast('请先上传招标文件', 'info');
      return;
    }

    const retryTask = taskIds?.length === 1 ? selectedTasks.find((task) => task.id === taskIds[0]) : undefined;
    const forceRerun = !taskIds?.length && allSelectedTasksSucceeded;
    if (review) return;
    if (((forceRerun && expansion) || (retryTask && tasks[retryTask.id]?.content)) && !await confirm({
      title: retryTask ? '重新解析「' + retryTask.label + '」？' : '重新解析全部技术要求？',
      description: '本次结果会覆盖原解析内容。已有事实大纲、目录和正文保留，请根据新结果复核。',
      confirmLabel: '开始重新解析', danger: true,
    })) return;
    if (forceRerun && !expansion && !await confirm({
      title: '重新解析全部？', description: keepText ? '将先保存项目快照。确认应用后需重新生成全局事实，已有目录和正文保留。' : '将先保存项目快照。你可以逐项核对新结果，确认应用后才会清空旧目录、全局事实和正文。',
      confirmLabel: '开始重新解析',
    })) return;

    try {
      setRunning(true);
      await window.yibiao?.tasks.startBidAnalysis({ workflowKind, projectId, mode, task_ids: taskIds, force_rerun: forceRerun });
      showToast(retryTask ? `${retryTask.label}重新解析任务已在后台启动` : '招标文件解析任务已在后台启动', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '启动解析任务失败', 'error');
    } finally {
      setRunning(false);
    }
  };

  const retryActiveTask = () => {
    if (!activeTask || activeTaskStatus !== 'error') {
      showToast('当前解析项没有失败，无需单独重试', 'info');
      return;
    }

    startAnalysis([activeTask.id]);
  };

  const copyActiveResult = async () => {
    if (!activeTaskContent) {
      showToast('当前没有可复制的解析结果', 'info');
      return;
    }

    try {
      await navigator.clipboard.writeText(activeTaskContent);
      showToast('解析结果已复制', 'success');
    } catch {
      showToast('复制失败，请重试', 'error');
    }
  };

  const controlAnalysis = async (action: 'pause' | 'resume' | 'stop') => {
    const api = window.yibiao?.tasks;
    if (!api || controlPending) return;
    setControlPending(true);
    try {
      const payload = { workflowKind, projectId };
      if (action === 'pause') await api.pauseBidAnalysis(payload);
      if (action === 'resume') await api.resumeBidAnalysis(payload);
      if (action === 'stop') await api.stopBidAnalysis(payload);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '控制解析任务失败', 'error');
    } finally {
      setControlPending(false);
    }
  };
  const controls = taskActive ? <div className="bid-analysis-run-actions">
    {status !== 'stopping' && <button type="button" className="primary-action" disabled={controlPending || status === 'pausing'} onClick={() => void controlAnalysis(status === 'paused' ? 'resume' : 'pause')}>
      {status === 'pausing' ? '正在暂停…' : status === 'paused' ? '继续解析' : '暂停解析'}
    </button>}
    <button type="button" className="secondary-action" disabled={controlPending || status === 'stopping'} onClick={() => void controlAnalysis('stop')}>
      {status === 'stopping' ? '正在停止…' : '停止解析'}
    </button>
  </div> : review ? <div className="bid-analysis-run-actions">
    <button type="button" className="secondary-action" disabled={running} onClick={()=>void handleReview('discard')}>保留原稿</button>
    {failedTaskCount ? <button type="button" className="primary-action" disabled={running} onClick={()=>void handleReview('retry')}>重试失败项（{failedTaskCount}）</button>
      : <button type="button" className="primary-action" disabled={running || !allSelectedTasksSucceeded} onClick={()=>void handleReview('apply')}>应用新解析</button>}
  </div> : null;

  const analysisProgress = <section className="modern-bid-analysis-progress" aria-label="解析进度">
    <div className="modern-bid-analysis-counts" role="status">
      <span className="is-complete">已成功 <b>{successTaskCount}</b></span>
      <span className={failedTaskCount ? 'has-errors' : ''}>失败 <b>{failedTaskCount}</b></span>
      <span className="is-remaining">未结束 <b>{selectedTasks.length - doneCount}</b></span>
    </div>
    {(expansion || taskRunning || failedTaskCount > 0) && <TaskProgressSummary label="解析任务进度"
      detail={`${doneCount}/${selectedTasks.length}${status === 'paused' ? ' · 已暂停' : ''}`}
      percent={progress} status={status === 'paused' ? 'normal' : taskRunning ? 'active' : failedTaskCount > 0 ? 'exception' : 'normal'}
      showInterruptedProgress={expansion} />}
    {!expansion && <p>{review ? '当前显示新解析，应用前原稿保持不变。' : requiredHint}</p>}
  </section>;

  if (getStoredUiAppearance() === 'modern') {
    return <div className={`modern-bid-analysis${expansion ? ' has-header-progress' : ''}`}>
      <section className="modern-bid-analysis-start">
        <div className="modern-bid-analysis-heading"><div><h2>{pageTitle}</h2><p>{expansion ? '解析技术要求，为原方案章节扩写提供依据。' : review ? '正在核对新结果，原目录和正文已保留。' : '选择解析范围，关键项成功后即可进入目录生成。'}</p></div>{expansion && analysisProgress}{controls || <button type="button" className="modern-bid-analysis-run modern-inline-operation is-accent" onClick={() => startAnalysis()} disabled={taskRunning || !hasTenderFile}>{taskRunning ? '解析中…' : status === 'stopped' && !allSelectedTasksSucceeded ? '解析未完成项' : failedTaskCount > 0 ? `重试未完成项（${selectedTasks.length - successTaskCount}）` : allSelectedTasksSucceeded ? '重新解析全部' : '开始解析'}</button>}</div>
        {!expansion && <div className="modern-bid-analysis-modes" role="radiogroup" aria-label="解析模式">{visibleModes.map((option) => <label key={option.id} className={mode === option.id ? 'is-active' : ''}><input type="radio" name="modern-bid-analysis-mode" value={option.id} checked={mode === option.id} disabled={taskRunning || !!review} onChange={() => { onModeChange(option.id); syncProgressForMode(option.id); setSelectedTaskId(getBidAnalysisTasks(option.id, generationScope)[0]?.id || 'projectOverview'); }} /><strong>{option.title}</strong><em>{option.badge}</em><small>{option.desc}</small></label>)}</div>}
        {!hasTenderFile && <p className="modern-bid-analysis-notice">请先在“上传招标文件”阶段导入文件。</p>}
      </section>
      <div className="modern-bid-analysis-controls">
        {!expansion && analysisProgress}
        <nav className="modern-bid-analysis-tasks" aria-label="解析任务列表">{taskGroups.map((group) => { const groupTasks = selectedTasks.filter((item) => group.ids.includes(item.id)); return groupTasks.length ? <div key={group.title}><h3>{group.title}</h3>{groupTasks.map((item) => { const status = tasks[item.id]?.status || 'idle'; return <button key={item.id} type="button" className={`${visibleSelectedTaskId === item.id ? 'is-active ' : ''}is-${status}`} aria-current={visibleSelectedTaskId === item.id ? 'true' : undefined} title={item.description} onClick={() => setSelectedTaskId(item.id)} disabled={running}><span><strong>{item.label}</strong><small>{tasks[item.id]?.content ? `${tasks[item.id]?.content.length} 字` : item.description}</small></span><em>{statusLabel[status]}</em></button>; })}</div> : null; })}</nav>
      </div>
      <article className="modern-bid-analysis-result"><header><div><span>解析结果</span><h2>{activeTask?.label || '解析结果'}</h2><p>{activeTask?.description || '选择任务查看解析结果。'}</p></div><div><span className={`modern-bid-analysis-status is-${activeTaskStatus}`}>{statusLabel[activeTaskStatus]}</span>{!review && activeTaskStatus === 'error' && <button type="button" onClick={retryActiveTask} disabled={taskRunning || !hasTenderFile}>重新解析此项</button>}<button type="button" onClick={copyActiveResult} disabled={!activeTaskContent}>复制结果</button></div></header><div className="modern-bid-analysis-result-body" key={visibleSelectedTaskId}>{!review && activeTaskStatus === 'error' && <p className="modern-bid-analysis-error" role="alert">{activeTaskState?.error || '此项解析失败，可点击“重新解析此项”重试。'}{activeTaskContent ? ' 以下保留上次结果供核对。' : ''}</p>}{activeTaskStatus === 'running' ? <ActivityWaiting title={`正在解析${activeTask?.label || '招标文件'}`} description="模型正在提取并整理内容，完成后将在这里显示结果。" /> : activeTaskContent ? activeTask?.output === 'json' ? <JsonResultTable content={activeTaskContent} /> : <div className="markdown-viewer bid-analysis-output"><MarkdownPreview>{activeTaskContent}</MarkdownPreview></div> : <div className="modern-bid-analysis-empty"><strong>{activeTaskStatus === 'error' ? '此项尚未解析成功' : '等待解析结果'}</strong><p>{activeTaskStatus === 'error' ? '点击右上方“重新解析此项”重试。' : '开始解析后，选择左侧任务查看输出。'}</p></div>}</div></article>
    </div>;
  }

  return (
    <div className="plan-step-body bid-analysis-page">
      <section className="bid-analysis-command-bar">
        <div>
          {!expansion && <span className="section-kicker">STEP 03</span>}
          <strong>{pageTitle}</strong>
          <p>{expansion ? '解析技术要求，下一步导入原方案并提取目录。' : '并发解析招标文件，关键项成功后进入目录生成。'}</p>
        </div>
        {!expansion && <div className="bid-analysis-mode-switch" role="radiogroup" aria-label="解析模式">
          {visibleModes.map((option) => (
            <button
              type="button"
              className={`bid-analysis-mode-pill${mode === option.id ? ' is-active' : ''}`}
              key={option.id}
              onClick={() => {
                onModeChange(option.id);
                syncProgressForMode(option.id);
                setSelectedTaskId(getBidAnalysisTasks(option.id, generationScope)[0]?.id || 'projectOverview');
              }}
              disabled={taskRunning || !!review}
            >
              <span>{option.title}</span>
              <small>{option.badge}</small>
            </button>
          ))}
        </div>}
        {controls || <button type="button" className="primary-action" onClick={() => startAnalysis()} disabled={taskRunning || !hasTenderFile}>
          {taskRunning ? '解析中…' : status === 'stopped' && !allSelectedTasksSucceeded ? '解析未完成项' : failedTaskCount > 0 ? `重试失败项(${failedTaskCount})` : progress > 0 ? '重新解析' : '开始解析'}
        </button>}
      </section>

      <section className="bid-analysis-workspace">
        <aside className="bid-analysis-task-pane" aria-label="解析任务列表">
          <div className="analysis-result-head bid-analysis-task-head">
            <strong>核心信息</strong>
            <span>{doneCount}/{selectedTasks.length} 项</span>
          </div>
          <div className={`content-outline-stats bid-analysis-progress-summary${progressCollapsed ? ' is-collapsed' : ''}`}>
            <button type="button" onClick={() => setProgressCollapsed((prev) => !prev)} aria-expanded={!progressCollapsed}>
              <span>解析进度</span>
              <strong>{doneCount}/{selectedTasks.length}</strong>
              <em>{progressCollapsed ? '展开' : '折叠'}</em>
            </button>
            {!progressCollapsed && (
              <div className="content-outline-stats-body">
                <div className="content-generation-progress-track" aria-label={`解析进度 ${progress}%`}>
                  <span style={{ width: `${progress}%` }} />
                </div>
                <p>{review ? '当前显示新解析，应用前原稿保持不变。' : requiredHint}</p>
              </div>
            )}
          </div>
          <div className="bid-analysis-task-list">
            {taskGroups.map((group) => {
              const groupTasks = selectedTasks.filter((task) => group.ids.includes(task.id));
              if (!groupTasks.length) {
                return null;
              }

              return (
                <div className="bid-analysis-task-group" key={group.title}>
                  <span>{group.title}</span>
                  {groupTasks.map((task) => {
                    const status = tasks[task.id]?.status || 'idle';
                    const content = tasks[task.id]?.content || '';

                    return (
                      <button
                        type="button"
                        className={`bid-analysis-task-item is-${status}${visibleSelectedTaskId === task.id ? ' is-active' : ''}`}
                        key={task.id}
                        onClick={() => setSelectedTaskId(task.id)}
                        disabled={running}
                      >
                        <strong>{task.label}</strong>
                        <small>{content ? `${content.length} 字` : task.description}</small>
                        <em>{statusLabel[status]}</em>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </aside>

        <article className="bid-analysis-reader">
          <div className="bid-analysis-reader-head">
            <div>
              <span className="section-kicker">{review ? '新解析 · 待应用，原稿已保留' : '解析结果'}</span>
              <strong>{activeTask?.label || '解析结果'}</strong>
              <p>{activeTask?.description || '选择左侧任务查看解析结果。'}</p>
            </div>
            <div className="bid-analysis-reader-actions">
              <span className={`bid-analysis-status is-${activeTaskStatus}`}>{statusLabel[activeTaskStatus]}</span>
              {!review && activeTaskStatus === 'error' && (
                <button type="button" className="secondary-action" onClick={retryActiveTask} disabled={taskRunning || !hasTenderFile}>重新解析此项</button>
              )}
              <button type="button" className="secondary-action" onClick={copyActiveResult} disabled={!activeTaskContent}>复制</button>
            </div>
          </div>

          {activeTaskContent ? (
            activeTask?.output === 'json' ? (
              <JsonResultTable content={activeTaskContent} />
            ) : (
              <div className="markdown-viewer bid-analysis-output">
                <MarkdownPreview>
                  {activeTaskContent}
                </MarkdownPreview>
              </div>
            )
          ) : (
            <div className="markdown-empty-state bid-analysis-empty">
              <strong>{activeTaskStatus === 'error' ? activeTaskState?.error || '解析失败' : '等待解析结果'}</strong>
              <p>{activeTaskStatus === 'idle' ? '点击开始解析后，左侧任务会并发运行；选择任一任务查看实时输出。' : '正在等待模型返回内容。'}</p>
            </div>
          )}
        </article>
      </section>
    </div>
  );
}

export default BidAnalysisPage;
