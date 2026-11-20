import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { FactoryDesignSource, FactoryHistoryEntry, FactoryStatus, FactoryTask, FactoryTaskSummary, FactoryTemplate } from '../../shared/types/factory';
import type { FactorySectionId, SectionId } from '../../shared/types/navigation';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryGuide, { factoryGuides } from './FactoryGuide';
import FactoryAttemptsPanel from './FactoryAttemptsPanel';
import FactoryBundleVerifierPanel from './FactoryBundleVerifierPanel';
import { FactoryConditionHistory } from './FactoryConditionDetails';
import FactoryExecutionPanel from './FactoryExecutionPanel';
import FactoryFlowPreview from './FactoryFlowPreview';
import FactoryReportPanel from './FactoryReportPanel';
import FactoryTemplatePanel, { useTemplateVersions } from './FactoryTemplatePanel';
import { factoryReviewVersions } from './factoryVersionReviews';
import FactoryVersionCompare from './FactoryVersionCompare';
import FactoryTaskList from './FactoryTaskList';
import FactoryDeliveryChecklist from './FactoryDeliveryChecklist';
import FactoryTaskGuidance, { type FactoryDetailView } from './FactoryTaskGuidance';
import FactoryTaskPreparation from './FactoryTaskPreparation';
import { loadFactoryModelConfig, factoryModelIssues, factoryTaskExamples } from './factoryPreparationChecks';
import FactoryMaterialsPanel from './FactoryMaterialsPanel';
import FactoryTaskBrief from './FactoryTaskBrief';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useFactoryReviewDraft } from './useFactoryReviewDraft';
import FactoryTracePanel from './FactoryTracePanel';
import { parallelGroupEnd } from './factoryParallelStages';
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
  'factory-tasks': '任务工作台',
  'factory-templates': '流程模板',
  'factory-review': '待我确认',
  'factory-archive': '交付档案',
};

function api() {
  if (!window.yibiao?.factory) throw new Error('软件工程需要在桌面客户端中运行。');
  return window.yibiao.factory;
}
const loadTemplateVersions = async (id: string) => api().listTemplateVersions(id);
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const errorMessage = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);

function CreateTask({ templates, source, initialTemplate, onCreate }: {
  templates: FactoryTemplate[];
  source: FactoryDesignSource | null;
  initialTemplate?: FactoryTemplate;
  onCreate: (id: string) => void;
}) {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [title, setTitle] = useState(source ? source.title.slice(0, 93) + ' · 测试方案' : '');
  const [brief, setBrief] = useState(source ? '基于已验收设计说明编制测试方案与用例，覆盖关键流程、边界和异常场景。' : '');
  const [templateId, setTemplateId] = useState(initialTemplate?.id || '');
  const [templateVersion, setTemplateVersion] = useState<number | null>(initialTemplate?.version || null);
  const availableTemplates = source ? templates.filter((template) => (template.originId || template.id) === 'test-design') : templates;
  const selectedTemplate = availableTemplates.find((template) => template.id === templateId) || availableTemplates[0];
  const versions = useTemplateVersions(selectedTemplate?.id === initialTemplate?.id ? initialTemplate : selectedTemplate, loadTemplateVersions);
  const version = versions.find((item) => item.version === templateVersion) || versions[0];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!title.trim() || !brief.trim()) { setCreateError('请填写任务名称和交付要求，不能只填写空格。'); return; }
    setSubmitting(true);
    setCreateError('');
    try {
      onCreate(await api().create({
        title: String(data.get('title')),
        brief: String(data.get('brief')),
        templateId: String(data.get('template')),
        templateVersion: Number(data.get('template-version')),
        ...(source && { source: { taskId: source.taskId, outputId: source.outputId } }),
      }));
    } catch (error) {
      setCreateError(errorMessage(error));
      showToast(errorMessage(error), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  const origin = selectedTemplate?.originId || selectedTemplate?.id || '';
  const guide = factoryGuides[origin];
  const example = factoryTaskExamples[origin];
  return (
    <div className="factory-create-layout">
    <form className="factory-panel factory-form" onSubmit={submit}>
      <h2>{source ? '新建测试任务' : '新建交付任务'}</h2>
      {source && <p>引用已验收的「{source.title}」作为参考资料。</p>}
      <label>任务名称<input name="title" required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} disabled={submitting} placeholder="例如 库存管理系统设计说明" /></label>
      <fieldset className="factory-template-choices" disabled={submitting}>
        <legend>这次要交付什么</legend>
        {availableTemplates.map((template) => (
          <label key={template.id}>
            <input type="radio" name="template" value={template.id} checked={selectedTemplate?.id === template.id}
              onChange={() => { setTemplateId(template.id); setTemplateVersion(null); }} />
            <span><strong>{template.name}</strong><small>{factoryGuides[template.originId || template.id]?.description || template.description}</small></span>
          </label>
        ))}
      </fieldset>
      <details className="factory-template-version-settings">
        <summary>模板版本 · v{version?.version || '—'}</summary>
        <label>选择版本
          <select name="template-version" value={version?.version || ''} onChange={(event) => setTemplateVersion(Number(event.target.value))}>
            {versions.map((item) => <option key={item.version} value={item.version}>v{item.version}{item.version === versions[0].version ? ' · 最新' : ''}</option>)}
          </select>
        </label>
      </details>
      <label>交付要求<textarea name="brief" rows={5} required maxLength={12000}
        value={brief} onChange={(event) => setBrief(event.target.value)} disabled={submitting}
        placeholder="填写系统范围、需覆盖的功能和验收条件。创建后可导入需求文档或现有设计资料。" /></label>
      {example && <div className="factory-example"><div className="factory-preview-header"><strong>不知道怎么填写？</strong><button type="button" disabled={submitting || Boolean(title.trim() && brief.trim())} onClick={() => { if (!title.trim()) setTitle(example.title); if (!brief.trim()) setBrief(example.brief); }}>用示例填入空白项</button></div><p className="factory-field-hint">示例用于参考，请按实际项目修改范围、验收条件和待确认项。已填写内容会保留。</p><details><summary>查看交付要求示例</summary><p className="factory-prewrap">{example.brief}</p></details></div>}
      <p className="factory-field-hint">创建后先准备资料，由你点击「开始流程」后调用已配置的文本模型。</p>
      {createError && <p role="alert" className="factory-error">{createError}</p>}
      <button className="factory-primary" disabled={submitting || !version}>{submitting ? '正在创建…' : '创建任务'}</button>
    </form>
    <aside className="factory-create-guide">
      <h3>开始前准备好这些</h3>
      <dl><dt>参考资料</dt><dd>{guide?.materials || '与交付目标相关的需求及参考文档'}</dd>
        <dt>交付要求</dt><dd>说明系统范围、重点章节和验收条件。尚未确定的内容可以注明待确认。</dd>
        <dt>本次产物</dt><dd>{guide?.result || '按所选流程生成的交付文档及评审意见'}</dd></dl>
      <div className="factory-create-next"><h3>创建后的下一步</h3><p>导入资料 → 启动生成 → 确认提纲 → 验收成稿</p></div>
    </aside>
    </div>
  );
}

function ReviewForm({ task, refresh, reviewingCurrent, onCurrent, leaveRef }: { task: FactoryTask; refresh: () => Promise<void>; reviewingCurrent: boolean; onCurrent: () => void; leaveRef: { current: (() => Promise<boolean>) | null } }) {
  const { showToast } = useToast();
  const gate = task.template.stages[task.cursor];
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
      catch { return confirm({ title: '审核意见未保存', description: '离开将丢失本窗口尚未保存的修改。', confirmLabel: '仍然离开' }); }
    };
    leaveRef.current = leave;
    const unregister = registerNavigationBlocker(leave);
    return () => { if (leaveRef.current === leave) leaveRef.current = null; unregister(); };
  }, [draft.flush, busy, confirm, leaveRef]);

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
      {!reviewingCurrent && <div className="factory-review-version-notice" role="status"><p>当前正在查看历史产物。请先返回本轮产物，再提交审核结论。</p><button type="button" onClick={onCurrent}>返回本轮待审产物</button></div>}
      <p className="factory-field-hint">{gate.id === 'outline-review' ? '确认通过后，流程会继续编写正文。' : '确认通过后，成稿进入交付档案，可导出 Word。'}退回时，所选步骤及后续步骤将重新执行。</p>
      {gate.criteria && <p className="factory-prewrap">审核要求 · {gate.criteria}</p>}
      <label>审核意见<textarea value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} maxLength={4000} rows={3} placeholder="退回时请填写需要修改的内容" /></label>
      <div className="factory-review-draft-status"><p role="status" className="factory-field-hint">{draft.status}</p>{draft.error && <p role="alert" className="factory-error">{draft.error}</p>}<button type="button" disabled={busy} onClick={() => void draft.flush().catch(() => undefined)}>保存审核意见</button></div>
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

function TaskDetail({ task, refresh, onCreateTest, onBack, onCopy }: {
  task: FactoryTask;
  refresh: () => Promise<void>;
  onCreateTest?: (source: FactoryDesignSource) => void;
  onBack: () => void;
  onCopy: (id: string) => void;
}) {
  const reviewLeave = useRef<(() => Promise<boolean>) | null>(null);
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [editingBrief, setEditingBrief] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detailView, setDetailView] = useState<FactoryDetailView>(task.status === 'waiting' ? 'artifacts' : 'overview');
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
  const comparisonVersions = versions.filter((entry) => entry.stage === visibleEntry?.stage);
  const acceptedDesign = task.acceptedDesign;
  const skippedCount = Object.keys(task.skipped || {}).length;
  useEffect(() => {
    setPreview(null);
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
            if (!await confirm({ title: '复制为新任务？', description: '复制交付要求、模板版本及参考资料；运行产物、审核和导出记录不会带入新任务。', confirmLabel: '创建任务副本' })) return;
            onCopy(await api().copyTask(task.id));
          })}>复制为新任务</button>
          {acceptedDesign && onCreateTest && (
            <button type="button" disabled={busy} onClick={() => onCreateTest(acceptedDesign)}>基于成稿新建测试任务</button>
          )}
        </div>
      {editingBrief && <p role="status" className="factory-field-hint">正在编辑交付要求，请先保存或放弃编辑再启动。<button type="button" onClick={() => setDetailView('overview')}>返回编辑区</button></p>}
      {task.error && <section className="factory-panel factory-recovery" aria-label="失败恢复"><h3>本次运行未完成</h3><p role="alert" className="factory-error">{task.error}</p><ol><li>在「运行记录」中查看失败步骤与已完成分支。</li><li>若提示密钥、模型或额度问题，先核对文本模型配置；若为网络错误，确认服务可访问。</li><li>使用上方重试按钮继续当前步骤，已完成的并行分支会保留。</li></ol><div className="factory-actions"><button type="button" onClick={() => setDetailView('history')}>定位失败记录</button><button type="button" onClick={() => setDetailView('overview')}>检查资料与配置</button></div></section>}
      <FactoryTaskGuidance task={task} onView={(view) => {
        setDetailView(view);
        if (view === 'artifacts') { setPreview(null); setComparing(false); setComparisonRequest(undefined); }
      }} />
      <nav className="factory-run-detail-nav" aria-label="执行详情视图">
        {[['overview', '执行概览'], ['artifacts', '产物与审核'], ['delivery', '测试与交付'], ['history', '运行记录']].map(([value, label]) => (
          <button type="button" key={value} aria-pressed={detailView === value} onClick={() => setDetailView(value as FactoryDetailView)}>{label}</button>
        ))}
      </nav>
      <div hidden={detailView !== 'overview'} className="factory-detail-pane">
      {['ready', 'failed', 'paused'].includes(task.status) && <FactoryTaskPreparation task={task} />}
      <details open className="factory-panel factory-task-flow">
        <summary>
          <strong>流程步骤</strong>
          {activeStage && <span>当前 · {parallel ? group.length + ' 个并行步骤' : activeStage.label}</span>}
          <small>已处理 {task.cursor + settledInGroup} / {task.template.stages.length}{skippedCount > 0 && ' · 跳过 ' + skippedCount}</small>
        </summary>
        <FactoryFlowPreview stages={task.template.stages} run={task} onOpenOutput={showOutput} />
      </details>
      <FactoryTaskBrief task={task} refresh={refresh} onEditing={setEditingBrief} />
      <FactoryMaterialsPanel task={task} refresh={refresh} />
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
      {task.status === 'waiting' && task.reviewId && <ReviewForm key={task.reviewId} leaveRef={reviewLeave} task={task} refresh={refresh}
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

export default function FactoryPage({ section, onNavigate }: { section: FactorySectionId; onNavigate?: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const [summaries, setSummaries] = useState<FactoryTaskSummary[]>([]);
  const [templates, setTemplates] = useState<FactoryTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [task, setTask] = useState<FactoryTask | null>(null);
  const [creating, setCreating] = useState(false);
  const [initialTemplate, setInitialTemplate] = useState<FactoryTemplate>();
  const [designSource, setDesignSource] = useState<FactoryDesignSource | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [verifyView, setVerifyView] = useState(false);

  useEffect(() => {
    if (section !== 'factory-tasks') setCreating(false);
    setSelected(null);
    setVerifyView(false);
  }, [section]);

  const refreshTemplates = useCallback(async () => setTemplates(await api().listTemplates()), []);
  useEffect(() => {
    if (section === 'factory-templates' || section === 'factory-tasks') {
      void refreshTemplates().catch((error) => showToast(errorMessage(error), 'error'));
    }
  }, [section, refreshTemplates, showToast]);

  const currentPage = useRef({ selected, section });
  currentPage.current = { selected, section };
  const refreshSequence = useRef(0);
  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    const [items, next] = await Promise.all([api().list(), selected ? api().get(selected) : Promise.resolve(null)]);
    if (sequence !== refreshSequence.current || currentPage.current.selected !== selected || currentPage.current.section !== section) return;
    setSummaries(items);
    setTask(next);
  }, [selected, section]);

  useEffect(() => {
    if (section === 'factory-templates') return;
    let disposed = false;
    let timer: number;
    async function check() {
      try {
        await refresh();
        if (!disposed) setLoadError('');
      } catch (error) {
        if (!disposed) setLoadError(errorMessage(error));
      } finally {
        if (!disposed) {
          setLoaded(true);
          timer = window.setTimeout(check, 1250);
        }
      }
    }
    void check();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [section, refresh]);

  function createTestFromDesign(source: FactoryDesignSource) {
    setDesignSource(source);
    setCreating(true);
    setSelected(null);
  }

  function startTask(template?: FactoryTemplate) {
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
    <div className="factory-page">
      {(!selected || creating) && <header className="factory-header">
        <div><h1>{headings[section]}</h1><p className="factory-page-description">{{
          'factory-tasks': '从需求资料到文档交付，逐步生成、审核与保留版本。',
          'factory-templates': '选择适合交付目标的流程，也可以复制并调整团队的编制要求。',
          'factory-review': '集中审核任务中的提纲与成稿，通过或退回修改后继续流程。',
          'factory-archive': '查阅已验收文档，导出成稿、测试报告与证据交付包。',
        }[section]}</p></div>
        {section === 'factory-archive' && (
          <button type="button" onClick={() => setVerifyView(!verifyView)}>
            {verifyView ? '返回交付档案' : '校验交付包'}
          </button>
        )}
        {section === 'factory-tasks' && <button className="factory-primary" onClick={() => { if (creating) setCreating(false); else startTask(); }}>{creating ? '取消新建' : '新建任务'}</button>}
      </header>}
      {section === 'factory-templates' ? <FactoryTemplatePanel templates={templates} onUse={startTask} actions={{
        loadVersions: loadTemplateVersions,
        copy: (input) => api().copyTemplate(input),
        publish: (input) => api().publishTemplate(input),
        refresh: refreshTemplates,
        drafts: { discard: (input) => api().discardTemplateDraft(input), load: (target) => api().loadTemplateDraft(target), save: (input) => api().saveTemplateDraft(input), list: () => api().listTemplateDrafts() },
      }} /> : section === 'factory-archive' && verifyView ? (
        <FactoryBundleVerifierPanel verify={(expected) => api().verifyBundle(expected)} />
      ) : loaded && !loadError && !creating && !selected && visible.length === 0 ? (
        <FactoryGuide section={section} templates={templates} onStart={startTask} onTasks={goToTasks} onVerify={() => setVerifyView(true)} />
      ) : (
        <div className="factory-run-workspace">
          {loadError && <div role="alert" className="factory-error">{loadError}<button type="button" onClick={() => void refresh().then(() => setLoadError('')).catch((error) => setLoadError(errorMessage(error)))}>重新加载</button></div>}
          {!loaded && <p role="status">正在加载任务…</p>}
          {creating ? (
            <CreateTask templates={templates} initialTemplate={initialTemplate} source={designSource} onCreate={(id) => { setSelected(id); setCreating(false); }} />
          ) : selected ? (
            task?.id === selected ? <TaskDetail key={selected} task={task} refresh={refresh} onBack={() => setSelected(null)}
              onCopy={(id) => { setSelected(id); setTask(null); }} onCreateTest={section === 'factory-tasks' ? createTestFromDesign : undefined} />
              : <p role="status">正在加载任务详情…</p>
          ) : loaded && (
            <FactoryTaskList key={section} tasks={visible} section={section} onOpen={setSelected} />
          )}
        </div>
      )}
    </div>
  );
}
