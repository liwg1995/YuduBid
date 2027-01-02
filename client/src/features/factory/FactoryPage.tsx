import { ArrowLeftIcon, ReloadIcon } from '@radix-ui/react-icons';
import useFactoryDocumentRun from './useFactoryDocumentRun';
import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';
import { useEffect, useRef, useState } from 'react';
import type { FactoryDesignSource, FactoryHistoryEntry, FactoryStatus, FactoryTask, FactoryTaskDraft, FactoryTemplate } from '../../shared/types/factory';
import type { FactorySectionId, SectionId } from '../../shared/types/navigation';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryDocumentQualityPanel from './FactoryDocumentQualityPanel';
import FactoryGuide from './FactoryGuide';
import FactoryAttemptsPanel from './FactoryAttemptsPanel';
import FactoryBundleVerifierPanel from './FactoryBundleVerifierPanel';
import { FactoryConditionHistory } from './FactoryConditionDetails';
import FactoryExecutionPanel from './FactoryExecutionPanel';
import FactoryFlowPreview from './FactoryFlowPreview';
import FactoryReportPanel from './FactoryReportPanel';
import FactoryTemplatePanel from './FactoryTemplatePanel';
import { factoryReviewVersions } from './factoryVersionReviews';
import FactoryVersionCompare from './FactoryVersionCompare';
import FactoryTaskList from './FactoryTaskList';
import FactoryDeliveryChecklist from './FactoryDeliveryChecklist';
import FactoryTaskGuidance, { type FactoryDetailView } from './FactoryTaskGuidance';
import FactoryTaskPreparation from './FactoryTaskPreparation';
import { loadFactoryModelConfig, factoryModelIssues } from './factoryPreparationChecks';
import FactoryMaterialsPanel from './FactoryMaterialsPanel';
import FactoryTaskBrief from './FactoryTaskBrief';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useFactoryReviewDraft } from './useFactoryReviewDraft';
import FactoryTracePanel from './FactoryTracePanel';
import { parallelGroupEnd } from './factoryParallelStages';
import FactoryCreateTask from './FactoryCreateTask';
import './factory.css';

const labels: Record<FactoryStatus, string> = {
  ready: '待运行',
  running: '运行中',
  pausing: '正在暂停',
  paused: '已暂停',
  waiting: '待确认',
  failed: '运行中断',
  completed: '已验收',
};

const headings: Record<FactorySectionId, string> = {
  'factory-tasks': '历史文档任务',
  'factory-templates': '文档模板',
  'factory-review': '文档复核',
  'factory-archive': '文档归档',
};

function api() {
  if (!window.yibiao?.factory) throw new Error('软件工厂需要在桌面客户端中运行。');
  return window.yibiao.factory;
}
const loadTemplateVersions = async (id: string) => api().listTemplateVersions(id);
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const errorMessage = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);


function ReviewForm({ task, refresh, reviewingCurrent, onCurrent, leaveRef, suggestion }: { task: FactoryTask; refresh: () => Promise<void>; reviewingCurrent: boolean; onCurrent: () => void; leaveRef: { current: (() => Promise<boolean>) | null }; suggestion?: { sequence: number; reviewId: string; text: string } }) {
  const { showToast } = useToast();
  const gate = task.template.stages[task.cursor];
  const isRequirements = (task.template.originId || task.template.id) === 'requirements-spec';
  const targets = (gate.returnTargets || []).flatMap((id) => task.template.stages.filter((stage) => stage.id === id));
  const initialDraft = task.reviewDraft?.reviewId === task.reviewId ? task.reviewDraft : undefined;
  const [note, setNote] = useState(initialDraft?.note || '');
  const [target, setTarget] = useState(initialDraft?.target || targets.at(-1)?.id || '');
  const [busy, setBusy] = useState(false);

  const { confirm } = useAppDialog();
  const draft = useFactoryReviewDraft(task, note, target);
  useEffect(() => {
    const leave = async () => {
      if (busy) return false;
      try { await draft.flush(); return true; }
      catch { return confirm({ title: '复核意见未保存', description: '离开将丢失本窗口尚未保存的修改。', confirmLabel: '仍然离开' }); }
    };
    leaveRef.current = leave;
    const unregister = registerNavigationBlocker(leave);
    return () => { if (leaveRef.current === leave) leaveRef.current = null; unregister(); };
  }, [draft.flush, busy, confirm, leaveRef]);

  const appliedSuggestion = useRef(0);
  const reviewTextarea = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!suggestion || suggestion.reviewId !== task.reviewId || suggestion.sequence === appliedSuggestion.current) return;
    appliedSuggestion.current = suggestion.sequence;
    if (note.includes(suggestion.text)) { reviewTextarea.current?.focus(); return; }
    const combined = note.trim() ? note + '\n\n' + suggestion.text : suggestion.text;
    if (combined.length > 4000) { showToast('原复核意见与规范缺项合计超过4000字，请先精简意见后再填入。', 'info'); return; }
    setNote(combined);
    reviewTextarea.current?.focus();
  }, [suggestion, task.reviewId, note, showToast]);

  async function decide(decision: 'approve' | 'return') {
    if (!task.reviewId || !reviewingCurrent) return;
    setBusy(true);
    try {
      const draftRevision = await draft.flush();
      await api().review({ draftRevision, id: task.id, reviewId: task.reviewId, decision, target, note });
      await refresh();
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="factory-panel factory-form">
      <h3>{gate.label}</h3>
      {!reviewingCurrent && <div className="factory-review-version-notice" role="status"><p>当前正在查看历史产物。请先返回本轮产物，再提交复核结论。</p><button type="button" onClick={onCurrent}>返回本轮待审产物</button></div>}
      <p className="factory-field-hint">{gate.id === 'outline-review' ? (isRequirements ? '确认范围和提纲后，将编制正式需求规格说明。' : '确认通过后，流程会继续编写正文。') : (isRequirements ? '验收后可导出需求规格说明书，并引用确定版本新建设计任务。' : '确认通过后，成稿进入交付档案，可导出 Word。')}退回时，所选步骤及后续步骤将重新执行。</p>
      <p className="factory-field-hint">模型评审意见需要对照原文核实。对不成立的建议，可在复核意见中注明不采纳的依据；验收结论由你决定。</p>
      {gate.criteria && <p className="factory-prewrap">复核要求 · {gate.criteria}</p>}
      <label>复核意见<textarea ref={reviewTextarea} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} maxLength={4000} rows={3} placeholder="退回时请填写需要修改的内容" /></label>
      <div className="factory-review-draft-status"><p role="status" className="factory-field-hint">{draft.status}</p>{draft.error && <p role="alert" className="factory-error">{draft.error}</p>}<button type="button" disabled={busy} onClick={() => void draft.flush().catch(() => undefined)}>保存复核意见</button></div>
      <div className="factory-actions">
        <button type="button" className="factory-primary" disabled={busy || !reviewingCurrent} onClick={() => void decide('approve')}>确认通过</button>
        {targets.length > 0 && (
          <>
            <label htmlFor="factory-return-target">退回到</label>
            <select id="factory-return-target" value={target} disabled={busy || !reviewingCurrent} onChange={(event) => setTarget(event.target.value)}>
              {targets.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
            </select>
            <button type="button" disabled={busy || !reviewingCurrent || !note.trim()} onClick={() => void decide('return')}>退回修改</button>
          </>
        )}
      </div>
    </div>
  );
}

function TaskDetail({ task, refresh, onCreateFollowup, onBack, onCopy }: {
  task: FactoryTask;
  refresh: () => Promise<void>;
  onCreateFollowup?: (source: FactoryDesignSource) => void;
  onBack: () => void;
  onCopy: (id: string) => void;
}) {
  const reviewLeave = useRef<(() => Promise<boolean>) | null>(null);
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [editingBrief, setEditingBrief] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detailView, setDetailView] = useState<FactoryDetailView>(task.status === 'waiting' ? 'artifacts' : 'overview');
  const [reviewSuggestion, setReviewSuggestion] = useState<{ sequence: number; reviewId: string; text: string }>();
  const [comparing, setComparing] = useState(false);
  const [comparisonRequest, setComparisonRequest] = useState<{ beforeId: string; sequence: number }>();
  const [preview, setPreview] = useState<string | null>(null);
  const previewPanel = useRef<HTMLElement>(null);
  const stageName = (id: string) => task.template.stages.find((stage) => stage.id === id)?.label || id;
  const versions = task.history.filter((entry) => task.outputs[entry.id]);
  const activeStage = task.template.stages[task.cursor];
  const gate = activeStage?.id;
  const groupEnd = parallelGroupEnd(task.template.stages, task.cursor);
  const group = task.template.stages.slice(task.cursor, groupEnd);
  const parallel = group.length > 1;
  const settledInGroup = parallel ? group.filter((stage) => task.current[stage.id] || task.skipped?.[stage.id] !== undefined).length : 0;
  const lastOutputStage = task.template.stages.findLast((stage) => task.current[stage.id]);
  const defaultPreview = gate === 'outline-review' ? task.current.outline
    : task.current.draft || (lastOutputStage && task.current[lastOutputStage.id]);
  const visibleVersion = preview || defaultPreview;
  const visibleEntry = versions.find((entry) => entry.id === visibleVersion);
  const qualityOutput = visibleEntry?.stage === 'draft' ? visibleVersion : task.current.draft;
  const quality = qualityOutput ? task.documentQualities?.[qualityOutput] : undefined;
  const comparisonVersions = versions.filter((entry) => entry.stage === visibleEntry?.stage);
  const acceptedDesign = task.acceptedDesign;
  const acceptedRequirements = task.acceptedRequirements;
  const skippedCount = Object.keys(task.skipped || {}).length;
  useEffect(() => {
    setPreview(null);
    setReviewSuggestion(undefined);
    if (task.status === 'waiting') setDetailView('artifacts');
    setComparing(false);
    setComparisonRequest(undefined);
  }, [task.reviewId]);
  const describe = (entry: FactoryHistoryEntry) => {
    if (entry.conditionCheck?.passed === false) return '已跳过';
    if (entry.decision === 'return') return '退回至' + stageName(entry.target || '');
    if (entry.decision === 'approve') return '确认通过';
    return '生成产物';
  };

  function showOutput(id: string) {
    if (!task.outputs[id]) return;
    setDetailView('artifacts');
    setPreview(id);
    setComparing(false);
    setComparisonRequest(undefined);

  }

  function showReviewComparison(beforeId: string, afterId: string) {
    setDetailView('artifacts');
    setComparisonRequest((current) => ({ beforeId, sequence: (current?.sequence || 0) + 1 }));
    setPreview(afterId);
    setComparing(true);

  }

  async function act(action: () => Promise<boolean | void>, success?: string) {
    setBusy(true);
    try {
      const result = await action();
      await refresh();
      if (result && success) showToast(success, 'success');
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (detailView === 'artifacts' && preview) previewPanel.current?.scrollIntoView({ block: 'start' });
  }, [detailView, preview, comparisonRequest]);


  return (
    <section className="factory-detail">
      <div className="factory-run-back"><button type="button" onClick={() => { void (async () => { if (reviewLeave.current && !await reviewLeave.current()) return; if (!editingBrief || await confirm({ title: '交付要求正在编辑', description: '返回列表会丢弃尚未保存的编辑。', confirmLabel: '放弃编辑并返回' })) onBack(); })(); }}>返回任务列表</button></div>
      <header className="factory-task-heading">
        <div><h2>{task.title}</h2><p>{task.template.name} · v{task.template.version}</p></div>
        <span className="factory-status" data-status={task.status}>{labels[task.status]}</span>
      </header>
        <div className="factory-actions">
          {['ready', 'failed'].includes(task.status) && task.history.length === 0 &&
            <button disabled={busy || task.importing || editingBrief} onClick={() => void act(() => api().importMaterial(task.id), '资料已导入')}>{task.importing ? '正在导入' : '导入资料'}</button>}
          {(['ready', 'failed', 'paused'].includes(task.status)) &&
            <button className="factory-primary" disabled={busy || task.importing || editingBrief} onClick={() => void act(async () => { const issues = factoryModelIssues(await loadFactoryModelConfig()); if (issues.length) throw new Error(issues.join('；') + '。请在设置中完善文本模型配置后重试。'); await api().start(task.id); })}>{task.status === 'failed' ? (parallel ? '重试未完成分支' : '重试当前步骤') : task.status === 'paused' ? '继续流程' : '开始流程'}</button>}
          {task.status === 'running' && <button disabled={busy} onClick={() => void act(() => api().pause(task.id))}>暂停流程</button>}
          {task.status === 'pausing' && <p role="status" className="factory-field-hint">等待当前步骤或并行组处理完后暂停。</p>}
          {task.status === 'paused' && <p className="factory-field-hint">已保存完成结果，可继续未完成步骤。</p>}
          {task.status === 'completed' && <button className="factory-primary" disabled={busy} onClick={() => void act(() => api().exportWord(task.id), 'Word 已导出')}>{busy ? '正在导出…' : '导出 Word'}</button>}
          <button type="button" disabled={busy || task.importing || editingBrief} onClick={() => void act(async () => {
            if (!await confirm({ title: '复制为新任务？', description: '复制交付要求、模板版本及参考资料；运行产物、复核和导出记录不会带入新任务。', confirmLabel: '创建任务副本' })) return;
            onCopy(await api().copyTask(task.id));
          })}>复制为新任务</button>
          {acceptedRequirements && onCreateFollowup && <button type="button" disabled={busy} onClick={() => onCreateFollowup(acceptedRequirements)}>基于需求规格新建设计任务</button>}
          {acceptedDesign && onCreateFollowup && (
            <button type="button" disabled={busy} onClick={() => onCreateFollowup(acceptedDesign)}>基于成稿新建测试任务</button>
          )}
        </div>
      {editingBrief && <p role="status" className="factory-field-hint">正在编辑交付要求，请先保存或放弃编辑再启动。<button type="button" onClick={() => setDetailView('overview')}>返回编辑区</button></p>}
      {task.error && <section className="factory-panel factory-recovery" aria-label="失败恢复"><h3>本次运行未完成</h3><p role="alert" className="factory-error">{task.error}</p>{task.error.includes('Token 上限被截断') && <p className="factory-truncation-help">当前不完整响应没有保存为产物。请在文本模型设置中提高输出上限，再重试当前步骤；此前完成的产物会保留。</p>}<ol><li>在「运行记录」中查看失败步骤与已完成分支。</li><li>若提示密钥、模型或额度问题，先核对文本模型配置；若为网络错误，确认服务可访问。</li><li>使用上方重试按钮继续当前步骤，已完成的并行分支会保留。</li></ol><div className="factory-actions"><button type="button" onClick={() => setDetailView('history')}>定位失败记录</button><button type="button" onClick={() => setDetailView('overview')}>检查资料与配置</button></div></section>}
      <FactoryTaskGuidance task={task} onView={(view) => {
        setDetailView(view);
        if (view === 'artifacts') { setPreview(null); setComparing(false); setComparisonRequest(undefined); }
      }} />
      <nav className="factory-run-detail-nav" aria-label="执行详情视图">
        {[['overview', '执行概览'], ['artifacts', '产物与复核'], ['delivery', '测试与交付'], ['history', '运行记录']].map(([value, label]) => (
          <button type="button" key={value} aria-pressed={detailView === value} onClick={() => setDetailView(value as FactoryDetailView)}>{label}</button>
        ))}
      </nav>
      <div hidden={detailView !== 'overview'} className="factory-detail-pane">
      <div className="factory-preparation-layout">
        <div className="factory-preparation-inputs"><FactoryTaskBrief task={task} refresh={refresh} onEditing={setEditingBrief} /><FactoryMaterialsPanel task={task} refresh={refresh} /></div>
        {['ready', 'failed', 'paused'].includes(task.status) && <FactoryTaskPreparation task={task} />}
      </div>
      <details open className="factory-panel factory-task-flow">
        <summary>
          <strong>流程步骤</strong>
          {activeStage && <span>当前 · {parallel ? group.length + ' 个并行步骤' : activeStage.label}</span>}
          <small>已处理 {task.cursor + settledInGroup} / {task.template.stages.length}{skippedCount > 0 && ' · 跳过 ' + skippedCount}</small>
        </summary>
        <FactoryFlowPreview stages={task.template.stages} run={task} onOpenOutput={showOutput} />
      </details>
      </div>
      <div hidden={detailView !== 'delivery'} className="factory-detail-pane">
      {task.status === 'completed' && <FactoryDeliveryChecklist task={task} />}
      {task.status !== 'completed' && !task.execution && !task.traceAvailable && <div className="factory-panel"><h3>测试与交付</h3><p>成稿验收后可在上方导出 Word。测试方案生成正文并进入验收后，可在此生成追踪表、记录执行结果和整理交付包。</p></div>}
      {task.execution && (
        <FactoryExecutionPanel key={task.execution.draftId} execution={task.execution} taskId={task.id} actions={{
          saveResult: (input) => api().saveCaseResult(input),
          attachEvidence: (input) => api().attachCaseEvidence(input),
          revealEvidence: (input) => api().revealCaseEvidence(input),
          refresh,
        }} />
      )}
      {task.execution && (
        <FactoryReportPanel reports={task.reports} canCreate={task.execution.ready && task.execution.cases.length > 0} actions={{
          create: () => api().createExecutionReport(task.id),
          get: (reportId) => api().getExecutionReport({ taskId: task.id, reportId }),
          exportWord: (reportId) => api().exportExecutionReport({ taskId: task.id, reportId }),
          exportBundle: (reportId) => api().exportBundle({ taskId: task.id, reportId }),
          refresh,
        }} />
      )}
      {task.traceAvailable && (
        <FactoryTracePanel key={task.current.draft} trace={task.trace} draftId={task.current.draft} onGenerate={async () => {
          await api().startTrace(task.id);
          await refresh();
        }} onExport={async () => {
          const exported = await api().exportTrace({ taskId: task.id, draftId: task.current.draft });
          if (exported) await refresh();
          return exported;
        }} />
      )}
      </div>
      <div hidden={detailView !== 'artifacts'} className="factory-detail-pane">
      <FactoryDocumentQualityPanel pinned={task.documentProfilePinned} profile={task.documentProfile} quality={quality} canSuggest={Boolean(task.status === 'waiting' && gate === 'final-review' && quality?.outputId === task.current.draft && (!preview || preview === task.current.draft || preview === task.current.check))} onSuggest={(text) => {
        if (!task.reviewId) return;
        setPreview(null); setComparing(false); setComparisonRequest(undefined);
        setReviewSuggestion((current) => ({ sequence: (current?.sequence || 0) + 1, reviewId: task.reviewId!, text }));
      }} />
      {!versions.length && <div className="factory-panel"><h3>暂无产物</h3><p>启动任务并完成模型处理步骤后，产物和历史版本会显示在这里。</p></div>}
      {versions.length > 0 && (
        <section className="factory-panel" ref={previewPanel}>
          <div className="factory-preview-header">
            <h3>{visibleEntry ? stageName(visibleEntry.stage) : '产物预览'}</h3>
            {gate === 'final-review' && task.current.check &&
              <button type="button" onClick={() => showOutput(task.current.check)}>查看本轮评审报告</button>}
            {comparisonVersions.length > 1 && <button type="button" aria-pressed={comparing} onClick={() => { setComparing(!comparing); setComparisonRequest(undefined); }}>{comparing ? '返回预览' : '对比版本'}</button>}
            <label className="sr-only" htmlFor="factory-version">产物版本</label>
            <select id="factory-version" value={preview || ''} onChange={(event) => { setPreview(event.target.value || null); setComparisonRequest(undefined); }}>
              <option value="">当前产物</option>
              {[...versions].reverse().map((entry) => <option key={entry.id} value={entry.id}>{stageName(entry.stage)} · {date(entry.at)}</option>)}
            </select>
          </div>
          {comparing && comparisonVersions.length > 1 && visibleVersion
            ? <FactoryVersionCompare key={visibleVersion + ':' + (comparisonRequest?.sequence || 0)} initialBeforeId={comparisonRequest?.beforeId} versions={comparisonVersions} outputId={visibleVersion} outputs={task.outputs} history={task.history} stages={task.template.stages} />
            : <MarkdownRenderer allowRawHtml={false} enableMermaid={false} components={{ img: ({ alt }) => <span>{alt}</span> }}>
              {visibleVersion ? task.outputs[visibleVersion] || '' : ''}
            </MarkdownRenderer>}
        </section>
      )}
      {task.status === 'waiting' && task.reviewId && <ReviewForm key={task.reviewId} suggestion={reviewSuggestion} leaveRef={reviewLeave} task={task} refresh={refresh}
        reviewingCurrent={!preview || [defaultPreview, ...(gate === 'final-review' ? [task.current.check] : [])].includes(preview)}
        onCurrent={() => { setPreview(null); setComparing(false); setComparisonRequest(undefined); }} />}
      </div>
      <div hidden={detailView !== 'history'} className="factory-detail-pane">
      {!task.history.length && !task.attempts?.length && <p className="factory-field-hint">任务启动后会记录步骤执行情况。</p>}
      {(task.attempts?.length ?? 0) > 0 && <FactoryAttemptsPanel attempts={task.attempts || []} stages={task.template.stages} onOpenOutput={showOutput} />}
      {task.history.length > 0 && (
        <section className="factory-panel">
          <h3>运行记录</h3>
          <ol className="factory-history">
            {[...task.history].reverse().map((entry) => {
              const pair = entry.decision === 'return' && entry.target
                ? factoryReviewVersions(task.history, entry.id, entry.target) : undefined;
              const canCompare = pair && task.outputs[pair.beforeId] && task.outputs[pair.afterId];
              return (
              <li key={entry.id}>
                <div><strong>{stageName(entry.stage)}</strong> · {describe(entry)} <time dateTime={entry.at}>{date(entry.at)}</time></div>
                {entry.note && <p className="factory-prewrap">{entry.note}</p>}
                {entry.conditionCheck && (
                  <FactoryConditionHistory check={entry.conditionCheck} onOpenOutput={showOutput} />
                )}
                <div className="factory-history-actions">
                  {canCompare && <button type="button" onClick={() => showReviewComparison(pair.beforeId, pair.afterId)}>对比此次返工</button>}
                  {(task.outputs[entry.id] || entry.outputId) && <button type="button" onClick={() => showOutput(entry.outputId || entry.id)}>查看对应版本</button>}
                  {entry.reportId && <button type="button" onClick={() => showOutput(entry.reportId || '')}>查看对应评审报告</button>}
                </div>
                {entry.decision === 'return' && !canCompare && <p className="factory-field-hint">此次返工的前后产物尚未齐备。</p>}
              </li>
              );
            })}
          </ol>
          {task.exports.length > 0 && <><h3>导出记录</h3><ul className="factory-history">{task.exports.map((item, index) => (
            <li key={index}>{item.fileName} <time dateTime={item.at}>{date(item.at)}</time> <button onClick={() => showOutput(item.outputId)}>{item.kind === 'trace-csv' ? '查看追踪所用正文' : '查看导出版本'}</button></li>
          ))}</ul></>}
        </section>
      )}
      </div>
    </section>
  );
}

export default function FactoryPage({ section, onNavigate, onBackToFlow }: { section: FactorySectionId; onBackToFlow?: () => void; onNavigate?: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const [templates, setTemplates] = useState<FactoryTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [initialTemplate, setInitialTemplate] = useState<FactoryTemplate>();
  const createLeave = useRef<(() => Promise<boolean>) | null>(null);
  const [openingDraft, setOpeningDraft] = useState('');
  const opening = useRef(0);
  const [restoredDraft, setRestoredDraft] = useState<FactoryTaskDraft>();
  const [taskDrafts, setTaskDrafts] = useState<FactoryTaskDraft[]>([]);
  const { confirm } = useAppDialog();
  const [designSource, setDesignSource] = useState<FactoryDesignSource | null>(null);
  const [verifyView, setVerifyView] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (section !== 'factory-tasks') setCreating(false);
    setSelected(null);
    setVerifyView(false);
    setOpeningDraft('');
    return () => { opening.current++; };
  }, [section]);

  useEffect(() => {
    if (section !== 'factory-tasks' || creating) return;
    let disposed = false;
    void api().listTaskDrafts().then((items) => { if (!disposed) setTaskDrafts(items); }).catch((error) => showToast(errorMessage(error), 'error'));
    return () => { disposed = true; };
  }, [section, creating, showToast]);
  async function restoreTaskDraft(id: string) {
    const version = ++opening.current;
    setOpeningDraft(id);
    try {
      const record = await api().loadTaskDraft(id);
      if (opening.current !== version) return;
      if (!record.data) { setTaskDrafts(await api().listTaskDrafts()); throw new Error('这份草稿已创建任务或已放弃，请刷新查看。'); }
      setRestoredDraft(record); setDesignSource(record.data.source || null); setInitialTemplate(undefined); setCreating(true); setSelected(null);
    } catch (error) {
      if (opening.current === version) showToast(errorMessage(error), 'error');
    } finally {
      if (opening.current === version) setOpeningDraft('');
    }
  }
  async function discardTaskDraft(record: FactoryTaskDraft) {
    if (!await confirm({ title: '放弃任务草稿？', description: '尚未创建任务的填写内容将被清除，已创建的任务不受影响。', confirmLabel: '放弃草稿', danger: true })) return;
    try { await api().discardTaskDraft({ id: record.id, expectedRevision: record.revision }); setTaskDrafts(await api().listTaskDrafts()); }
    catch (error) { showToast(errorMessage(error), 'error'); }
  }
  const needTemplates = section === 'factory-tasks' || section === 'factory-templates';
  const templateLoad = useFactoryResourceLoad(api().listTemplates, setTemplates, needTemplates);
  const { summaries, task, loaded, loadError, refresh } = useFactoryDocumentRun(section, selected, creating || verifyView || section === 'factory-templates');

  function createFromAcceptedDoc(source: FactoryDesignSource) {
    setInitialTemplate(undefined);
    onNavigate?.('factory-tasks');
    setRestoredDraft(undefined);
    setDesignSource(source);
    setCreating(true);
    setSelected(null);
  }

  function startTask(template?: FactoryTemplate) {
    opening.current++;
    setOpeningDraft('');
    setRestoredDraft(undefined);
    setInitialTemplate(template);
    setDesignSource(null);
    setSelected(null);
    setCreating(true);
    onNavigate?.('factory-tasks');
  }

  function goToTasks() {
    setCreating(false);
    setSelected(null);
    onNavigate?.('factory-tasks');
  }

  const visible = summaries.filter((item) => {
    if (section === 'factory-review') return item.status === 'waiting';
    if (section === 'factory-archive') return item.status === 'completed';
    return true;
  });

  return (
    <div className="factory-page factory-document-page">
      <nav className="factory-document-nav" aria-label="历史文档任务视图">
        {onBackToFlow && <button className="factory-flow-back" onClick={onBackToFlow}><ArrowLeftIcon/>返回流程任务</button>}
        {(['factory-tasks', 'factory-templates', 'factory-review', 'factory-archive'] as const).map((key, index) =>
          <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => { if (section !== key) onNavigate?.(key); }}>
            {['文档任务','文档模板','文档复核','文档归档'][index]}
          </button>)}
      </nav>
      {(!selected || creating) && <header className="factory-header">
        <div><h1>{headings[section]}</h1><p className="factory-page-description">{{
          'factory-tasks': '单独编制需求、设计与测试文档，查看已有文档任务和归档结果。',
          'factory-templates': '选择适合交付目标的流程，也可以复制并调整个人的编制要求。',
          'factory-review': '集中复核任务中的提纲与成稿，通过或退回修改后继续流程。',
          'factory-archive': '查阅已验收文档，导出成稿、测试报告与证据交付包。',
        }[section]}</p></div>
        {section !== 'factory-templates' && <div className="factory-actions">
          {!creating && !verifyView && <button type="button" aria-label="刷新文档任务" title="刷新文档任务"
            disabled={refreshing || !loaded} onClick={() => {
              setRefreshing(true);
              void refresh().finally(() => setRefreshing(false));
            }}><ReloadIcon className={refreshing ? 'factory-loading-spin' : undefined} />刷新</button>}
          {section === 'factory-archive' && (
            <button type="button" onClick={() => setVerifyView(!verifyView)}>
              {verifyView ? '返回交付档案' : '校验交付包'}
            </button>
          )}
          {section === 'factory-tasks' && <button className="factory-primary" disabled={!creating && (templateLoad.loading || Boolean(templateLoad.error))} onClick={() => { if (creating) void (async () => { if (!createLeave.current || await createLeave.current()) setCreating(false); })(); else startTask(); }}>{creating ? '保存并返回' : '新建任务'}</button>}
        </div>}
      </header>}
      {section === 'factory-tasks' && !creating && !selected && taskDrafts.length > 0 && <section className="factory-panel factory-task-drafts" aria-label="未完成任务草稿"><h2>继续填写任务</h2>{taskDrafts.map((record) => <div key={record.id} className="factory-draft-resume"><div className="factory-draft-summary"><strong>{record.data?.title || '未命名任务'}</strong><small>{templates.find((item) => item.id === record.data?.templateId)?.name || '流程模板'} · v{record.data?.templateVersion} · {record.updatedAt && date(record.updatedAt)}</small></div><div className="factory-actions"><button type="button" disabled={Boolean(openingDraft) || templateLoad.loading || Boolean(templateLoad.error)} onClick={() => void restoreTaskDraft(record.id)}>{openingDraft === record.id ? '正在打开…' : '继续填写'}</button><button type="button" disabled={Boolean(openingDraft)} onClick={() => void discardTaskDraft(record)}>放弃草稿</button></div></div>)}</section>}
      {needTemplates && templateLoad.error && <FactoryReadState label="文档模板" {...templateLoad}/>}
      {section === 'factory-templates' ? !templates.length && templateLoad.loading ? <p role="status">正在加载文档模板…</p> : !templates.length && templateLoad.error ? null : <FactoryTemplatePanel templates={templates} onUse={startTask} actions={{
        loadVersions: loadTemplateVersions,
        copy: (input) => api().copyTemplate(input),
        publish: (input) => api().publishTemplate(input),
        refresh: templateLoad.refresh,
        drafts: { discard: (input) => api().discardTemplateDraft(input), load: (target) => api().loadTemplateDraft(target), save: (input) => api().saveTemplateDraft(input), list: () => api().listTemplateDrafts() },
      }} /> : section === 'factory-archive' && verifyView ? (
        <FactoryBundleVerifierPanel verify={(expected) => api().verifyBundle(expected)} />
      ) : loaded && !loadError && !creating && !selected && visible.length === 0 ? (
        <FactoryGuide section={section} templates={templates} onStart={startTask} onTasks={goToTasks} onVerify={() => setVerifyView(true)} />
      ) : (
        <div className="factory-run-workspace">
          {loadError && <div role="alert" className="factory-error">{loadError}
            <button type="button" onClick={() => void refresh()}>重新加载</button>
            {selected && !task && <button type="button" onClick={() => setSelected(null)}>返回列表</button>}
          </div>}
          {!loaded && !creating && !selected && <p role="status">正在加载任务…</p>}
          {creating ? (
            <FactoryCreateTask key={restoredDraft?.id || initialTemplate?.id || 'new'} restored={restoredDraft} leaveRef={createLeave} onRequirements={() => startTask(templates.find((item) => item.id === 'requirements-spec'))} templates={templates} initialTemplate={initialTemplate} source={designSource} onCreate={(id) => { setSelected(id); setCreating(false); }} />
          ) : selected ? (
            task?.id === selected ? <TaskDetail key={selected} task={task} refresh={refresh} onBack={() => setSelected(null)}
              onCopy={setSelected} onCreateFollowup={createFromAcceptedDoc} />
              : !loadError && <p role="status">正在加载任务详情…</p>
          ) : loaded && (!loadError || visible.length > 0) && (
            <FactoryTaskList key={section} tasks={visible} section={section} onOpen={(id) => { opening.current++; setOpeningDraft(''); setSelected(id); }} />
          )}
        </div>
      )}
    </div>
  );
}
