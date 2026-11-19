import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { FactoryDesignSource, FactoryHistoryEntry, FactoryStatus, FactoryTask, FactoryTaskSummary, FactoryTemplate } from '../../shared/types/factory';
import type { FactorySectionId } from '../../shared/types/navigation';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryAttemptsPanel from './FactoryAttemptsPanel';
import FactoryBundleVerifierPanel from './FactoryBundleVerifierPanel';
import { FactoryConditionHistory } from './FactoryConditionDetails';
import FactoryExecutionPanel from './FactoryExecutionPanel';
import FactoryFlowPreview from './FactoryFlowPreview';
import FactoryReportPanel from './FactoryReportPanel';
import FactoryTemplatePanel, { useTemplateVersions } from './FactoryTemplatePanel';
import { factoryReviewVersions } from './factoryVersionReviews';
import FactoryVersionCompare from './FactoryVersionCompare';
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

function CreateTask({ templates, source, onCreate }: {
  templates: FactoryTemplate[];
  source: FactoryDesignSource | null;
  onCreate: (id: string) => void;
}) {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const [templateVersion, setTemplateVersion] = useState<number | null>(null);
  const availableTemplates = source ? templates.filter((template) => (template.originId || template.id) === 'test-design') : templates;
  const selectedTemplate = availableTemplates.find((template) => template.id === templateId) || availableTemplates[0];
  const versions = useTemplateVersions(selectedTemplate, loadTemplateVersions);
  const version = versions.find((item) => item.version === templateVersion) || versions[0];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    try {
      onCreate(await api().create({
        title: String(data.get('title')),
        brief: String(data.get('brief')),
        templateId: String(data.get('template')),
        templateVersion: Number(data.get('template-version')),
        ...(source && { source: { taskId: source.taskId, outputId: source.outputId } }),
      }));
    } catch (error) {
      showToast(errorMessage(error), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="factory-panel factory-form" onSubmit={submit}>
      <h2>{source ? '新建测试任务' : '新建交付任务'}</h2>
      {source && <p>引用已验收的「{source.title}」作为参考资料。</p>}
      <label>任务名称<input name="title" required maxLength={100} defaultValue={source ? source.title.slice(0, 93) + ' · 测试方案' : ''} placeholder="例如 库存管理系统设计说明" /></label>
      <label>流程模板
        <select name="template" required value={selectedTemplate?.id || ''} onChange={(event) => {
          setTemplateId(event.target.value);
          setTemplateVersion(null);
        }}>
          {availableTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select>
      </label>
      <label>模板版本
        <select name="template-version" required value={version?.version || ''} onChange={(event) => setTemplateVersion(Number(event.target.value))}>
          {versions.map((item) => <option key={item.version} value={item.version}>v{item.version}{item.version === versions[0].version ? ' · 最新' : ''}{item.name !== selectedTemplate?.name ? ' · ' + item.name : ''}</option>)}
        </select>
      </label>
      <label>交付要求<textarea name="brief" rows={5} required maxLength={12000}
        defaultValue={source ? '基于已验收设计说明编制测试方案与用例，覆盖关键流程、边界和异常场景。' : ''}
        placeholder="填写系统范围、需覆盖的功能和验收条件。创建后可导入需求文档或现有设计资料。" /></label>
      <button className="factory-primary" disabled={submitting || !version}>创建任务</button>
    </form>
  );
}

function ReviewForm({ task, refresh }: { task: FactoryTask; refresh: () => Promise<void> }) {
  const { showToast } = useToast();
  const gate = task.template.stages[task.cursor];
  const targets = (gate.returnTargets || []).flatMap((id) => task.template.stages.filter((stage) => stage.id === id));
  const [note, setNote] = useState('');
  const [target, setTarget] = useState(targets.at(-1)?.id || '');
  const [busy, setBusy] = useState(false);

  async function decide(decision: 'approve' | 'return') {
    if (!task.reviewId) return;
    setBusy(true);
    try {
      await api().review({ id: task.id, reviewId: task.reviewId, decision, target, note });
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
      {gate.criteria && <p className="factory-prewrap">审核要求 · {gate.criteria}</p>}
      <label>审核意见<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={4000} rows={3} placeholder="退回时请填写需要修改的内容" /></label>
      <div className="factory-actions">
        <button type="button" className="factory-primary" disabled={busy} onClick={() => void decide('approve')}>确认通过</button>
        {targets.length > 0 && (
          <>
            <label className="sr-only" htmlFor="factory-return-target">退回步骤</label>
            <select id="factory-return-target" value={target} disabled={busy} onChange={(event) => setTarget(event.target.value)}>
              {targets.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
            </select>
            <button type="button" disabled={busy || !note.trim()} onClick={() => void decide('return')}>退回修改</button>
          </>
        )}
      </div>
    </div>
  );
}

function TaskDetail({ task, refresh, onCreateTest }: {
  task: FactoryTask;
  refresh: () => Promise<void>;
  onCreateTest?: (source: FactoryDesignSource) => void;
}) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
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
    setPreview(id);
    setComparing(false);
    setComparisonRequest(undefined);
    previewPanel.current?.scrollIntoView({ block: 'start' });
  }

  function showReviewComparison(beforeId: string, afterId: string) {
    setComparisonRequest((current) => ({ beforeId, sequence: (current?.sequence || 0) + 1 }));
    setPreview(afterId);
    setComparing(true);
    previewPanel.current?.scrollIntoView({ block: 'start' });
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

  return (
    <section className="factory-detail">
      <header className="factory-task-heading">
        <div><h2>{task.title}</h2><p>{task.template.name} · v{task.template.version}</p></div>
        <span className="factory-status" data-status={task.status}>{labels[task.status]}</span>
      </header>
      <details className="factory-panel factory-task-flow">
        <summary>
          <strong>流程步骤</strong>
          {activeStage && <span>当前 · {parallel ? group.length + ' 个并行步骤' : activeStage.label}</span>}
          <small>已处理 {task.cursor + settledInGroup} / {task.template.stages.length}{skippedCount > 0 && ' · 跳过 ' + skippedCount}</small>
        </summary>
        <FactoryFlowPreview stages={task.template.stages} run={task} onOpenOutput={showOutput} />
      </details>
      <div className="factory-panel">
        <h3>交付要求与资料</h3>
        <p className="factory-prewrap">{task.brief}</p>
        {task.materials.length > 0 && (
          <ul className="factory-materials">
            {task.materials.map((item) => (
              <li key={item.ref}>
                {item.name}
                {item.source && <small title={item.source.outputId}> · 验收版本 {item.source.outputId.slice(0, 8)}</small>}
              </li>
            ))}
          </ul>
        )}
        <div className="factory-actions">
          {['ready', 'failed'].includes(task.status) && task.history.length === 0 &&
            <button disabled={busy || task.importing} onClick={() => void act(() => api().importMaterial(task.id), '资料已导入')}>{task.importing ? '正在导入' : '导入资料'}</button>}
          {(['ready', 'failed', 'paused'].includes(task.status)) &&
            <button className="factory-primary" disabled={busy || task.importing} onClick={() => void act(() => api().start(task.id))}>{task.status === 'failed' ? (parallel ? '重试未完成分支' : '重试当前步骤') : task.status === 'paused' ? '继续流程' : '开始流程'}</button>}
          {task.status === 'running' && <button disabled={busy} onClick={() => void act(() => api().pause(task.id))}>暂停流程</button>}
          {task.status === 'pausing' && <p role="status" className="factory-field-hint">等待当前步骤或并行组处理完后暂停。</p>}
          {task.status === 'paused' && <p className="factory-field-hint">已保存完成结果，可继续未完成步骤。</p>}
          {task.status === 'completed' && <button className="factory-primary" disabled={busy} onClick={() => void act(() => api().exportWord(task.id), 'Word 已导出')}>{busy ? '正在导出…' : '导出 Word'}</button>}
          {acceptedDesign && onCreateTest && (
            <button type="button" disabled={busy} onClick={() => onCreateTest(acceptedDesign)}>基于成稿新建测试任务</button>
          )}
        </div>
        {task.error && <p role="alert" className="factory-error">{task.error}</p>}
      </div>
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
      {task.status === 'waiting' && task.reviewId && <ReviewForm key={task.reviewId} task={task} refresh={refresh} />}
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
    </section>
  );
}

export default function FactoryPage({ section }: { section: FactorySectionId }) {
  const { showToast } = useToast();
  const [summaries, setSummaries] = useState<FactoryTaskSummary[]>([]);
  const [templates, setTemplates] = useState<FactoryTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [task, setTask] = useState<FactoryTask | null>(null);
  const [creating, setCreating] = useState(false);
  const [designSource, setDesignSource] = useState<FactoryDesignSource | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [archiveQuery, setArchiveQuery] = useState('');
  const [bundledOnly, setBundledOnly] = useState(false);
  const [verifyView, setVerifyView] = useState(false);

  const refreshTemplates = useCallback(async () => setTemplates(await api().listTemplates()), []);
  useEffect(() => {
    if (section === 'factory-templates' || section === 'factory-tasks') {
      void refreshTemplates().catch((error) => showToast(errorMessage(error), 'error'));
    }
  }, [section, refreshTemplates, showToast]);

  const refresh = useCallback(async () => {
    setSummaries(await api().list());
    if (selected) {
      const next = await api().get(selected);
      setTask(next);
    }
  }, [selected]);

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

  const archiveNeedle = archiveQuery.trim().toLocaleLowerCase();
  const visible = summaries.filter((item) => {
    if (section === 'factory-review') return item.status === 'waiting';
    if (section !== 'factory-archive') return true;
    return item.status === 'completed' && item.title.toLocaleLowerCase().includes(archiveNeedle)
      && (!bundledOnly || Boolean(item.bundleExportCount));
  });
  const empty = section === 'factory-review' ? '当前没有待确认的步骤。' : section === 'factory-archive'
    ? (archiveNeedle || bundledOnly ? '没有符合条件的交付任务。' : '验收完成的交付任务将出现在这里。')
    : '还没有任务。新建任务后即可开始准备资料。';

  return (
    <div className="factory-page">
      <header className="factory-header">
        <h1>{headings[section]}</h1>
        {section === 'factory-archive' && (
          <button type="button" className="factory-primary" onClick={() => setVerifyView(!verifyView)}>
            {verifyView ? '返回交付档案' : '校验交付包'}
          </button>
        )}
        {section === 'factory-tasks' && <button className="factory-primary" onClick={() => { setCreating(!creating); setDesignSource(null); setSelected(null); }}>{creating ? '取消新建' : '新建任务'}</button>}
      </header>
      {section === 'factory-templates' ? <FactoryTemplatePanel templates={templates} actions={{
        loadVersions: loadTemplateVersions,
        copy: (input) => api().copyTemplate(input),
        publish: (input) => api().publishTemplate(input),
        refresh: refreshTemplates,
      }} /> : section === 'factory-archive' && verifyView ? (
        <FactoryBundleVerifierPanel verify={(expected) => api().verifyBundle(expected)} />
      ) : (
        <div className="factory-workspace">
          <nav className="factory-task-list factory-panel" aria-label={headings[section]}>
            {section === 'factory-archive' && (
              <div className="factory-archive-filter">
                <label>查找交付任务
                  <input value={archiveQuery} onChange={(event) => setArchiveQuery(event.target.value)} placeholder="任务名称" />
                </label>
                <label className="factory-trace-filter">
                  <input type="checkbox" checked={bundledOnly} onChange={(event) => setBundledOnly(event.target.checked)} />
                  仅已导出交付包
                </label>
              </div>
            )}
            {loadError && <p role="alert" className="factory-error">{loadError}</p>}
            {!loadError && !loaded && <p role="status">正在加载任务…</p>}
            {loaded && !loadError && visible.length === 0 && <p>{empty}</p>}
            {visible.map((item) => (
              <button key={item.id} className="factory-task-link" aria-current={item.id === selected ? 'true' : undefined}
                onClick={() => { setSelected(item.id); setCreating(false); }}>
                <strong>{item.title}</strong>
                <small>{labels[item.status]}{item.stage && ' · ' + item.stage}
                  {section === 'factory-archive' && Boolean(item.bundleExportCount) && ' · ZIP ' + item.bundleExportCount}
                </small>
              </button>
            ))}
          </nav>
          <div className="factory-main">
            {creating && (
              <CreateTask templates={templates} source={designSource} onCreate={(id) => { setSelected(id); setCreating(false); }} />
            )}
            {selected && task?.id === selected && (
              <TaskDetail key={selected} task={task} refresh={refresh}
                onCreateTest={section === 'factory-tasks' ? createTestFromDesign : undefined} />
            )}
            {selected && task?.id !== selected && !loadError && <p role="status">正在加载任务详情…</p>}
          </div>
        </div>
      )}
    </div>
  );
}
