import { useEffect, useMemo, useState } from 'react';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import type { FactoryProjectGit, FactoryWorkbench } from '../../shared/types/factoryProjects';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import FactoryApplicationPreview from './FactoryApplicationPreview';
import { scriptEvidence } from './factoryWorkbenchState';

const tabs = { documents: '阶段文档', preview: '应用预览', changes: '代码改动', checks: '检查结果', history: '复核与返工' };
type EvidenceTab = keyof typeof tabs;
type EvidenceResource = 'workbench' | 'changes';
const changeLabels = { added: '新增', modified: '修改', deleted: '删除' };
interface EvidenceRead<T> { revision: string; data?: T; error?: string }

function downloadDocument(path: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = path.split('/').at(-1)!;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function FactoryReviewEvidence({ task, onWorkspace, batchId }: { task: FactoryRequirement; onWorkspace?: () => void; batchId?: string }) {
  const [tab, setTab] = useState<EvidenceTab>('documents');
  const [workbench, setWorkbench] = useState<EvidenceRead<FactoryWorkbench>>();
  const [changes, setChanges] = useState<EvidenceRead<FactoryProjectGit>>();

  const projectId = task.workspace?.id;
  const batch = batchId ? task.developmentPlan?.batches.find(item => item.id === batchId) : undefined;
  const batchRunId = batch?.runId;
  const batchAttempts = batch ? task.attempts.filter(item => item.batchId === batch.id) : [];
  const baselineRunId = batchAttempts[0]?.runId;
  const batchRunIds = new Set(batchAttempts.map(item => item.runId));
  if (batchRunId) batchRunIds.add(batchRunId);
  const batchRun = task.workspace?.runs.find(run => run.id === batchRunId);
  const revision = [task.id, projectId, task.status, task.reviewId, task.artifacts.at(-1)?.id, task.attempts.length,
    task.workspace?.runs.at(-1)?.finishedAt, batchRunId, batchRun?.versionAfter].join(':');
  const resource: EvidenceResource | undefined = tab === 'changes' ? 'changes' : tab === 'preview' || tab === 'checks' ? 'workbench' : undefined;
  const state = workbench?.revision === revision ? workbench.data : undefined;
  const git = changes?.revision === revision ? changes.data : undefined;
  const loadedRevision = resource === 'changes' ? changes?.revision : workbench?.revision;
  const readError = loadedRevision === revision ? (resource === 'changes' ? changes?.error : workbench?.error) : undefined;

  useEffect(() => {
    if (!projectId || !resource || loadedRevision === revision || (resource === 'changes' && batchId && !batchRunId)) return;
    let disposed = false;
    const api = window.yibiao!.factory;
    const started = performance.now();
    function readFailed(error: unknown) {
      if (disposed) return;
      console.warn('[factory-review-evidence-read]', { resource, durationMs: Math.round(performance.now() - started), status: 'failed' });
      const result = { revision, error: String(error) };
      if (resource === 'changes') setChanges(result);
      else setWorkbench(result);
    }
    if (resource === 'changes') {
      void api.projectGit({ id: projectId, baselineRunId, runId: batchRunId }).then(data => {
        if (!disposed) setChanges({ revision, data });
      }).catch(readFailed);
    } else {
      void api.projectWorkbench({ id: projectId, scope: 'review' }).then(data => {
        if (disposed) return;
        setWorkbench({ revision, data });
      }).catch(readFailed);
    }
    return () => { disposed = true; };
  }, [projectId, resource, revision, loadedRevision, baselineRunId, batchId, batchRunId]);

  const documents = useMemo(() => [...new Map(task.artifacts.map(item => [item.path, item])).values()].reverse(), [task.artifacts]);
  const invalid = useMemo(() => new Set(task.invalidatedArtifactIds), [task.invalidatedArtifactIds]);
  const previous = task.reviews?.slice().reverse().find(item => item.decision === 'return');
  const previousDocs = useMemo(() => {
    if (!previous) return new Map<string, FactoryRequirement['artifacts'][number]>();
    const ids = new Set(previous.artifactIds);
    return new Map(task.artifacts.filter(item => ids.has(item.id)).map(item => [item.path, item]));
  }, [previous, task.artifacts]);
  const current = task.nodes[task.cursor];
  const attempts = tab === 'checks' ? new Set(task.attempts.map(item => item.runId)) : undefined;
  const runs = attempts ? (state?.project.runs || task.workspace?.runs || []).filter(item =>
    item.kind !== 'coding' && !item.script.startsWith('开发预览') &&
    (attempts.has(item.id) || item.parentRunId && attempts.has(item.parentRunId))
  ).slice(-20).reverse() : [];
  const containerChecks = attempts ? (task.workspace?.runs || []).filter(item => attempts.has(item.id)).flatMap(run =>
    (run.scriptEvidence || []).map((item, index) => ({ ...item, runId: run.id, id: run.id + ':' + index }))
  ) : [];

  const recordedWrites = tab === 'changes' && batchId ? [...new Set((task.workspace?.runs || [])
    .filter(run => batchRunIds.has(run.id))
    .flatMap(run => run.writtenFiles || []))] : [];
  const batchDiff = git?.turn;
  const checks = [
    ...runs.map(run => ({
      current: batchRunIds.has(run.id) || Boolean(run.parentRunId && batchRunIds.has(run.parentRunId)),
      details: <DeferredDetails key={run.id} summary={run.script + ' · ' + scriptEvidence(run, state?.sourceHash)}>
        <p>{run.command} · 退出码 {run.exitCode ?? '暂无'} · {new Date(run.startedAt).toLocaleString('zh-CN')}</p>
        <pre>{state ? run.output || run.error || '暂无输出' : '正在读取完整输出…'}</pre>
      </DeferredDetails>,
    })),
    ...containerChecks.map(item => ({
      current: batchRunIds.has(item.runId),
      details: <DeferredDetails key={item.id} summary={'容器 · npm run ' + item.script + ' · ' + (item.status === 'passed' ? '执行通过 · 当前源码未核对' : '执行失败')}>
        <p>退出码 {item.exitCode ?? '暂无'} · {new Date(item.at).toLocaleString('zh-CN')}</p>
        <pre>{item.output || '未保留输出'}</pre>
      </DeferredDetails>,
    })),
  ];
  const currentChecks = batch ? checks.filter(item => item.current) : checks;
  const earlierChecks = batch ? checks.filter(item => !item.current) : [];

  const route = task.developmentPlan?.modules.find(module => batch?.moduleIds.includes(module.id) && module.previewRoute)?.previewRoute;
  return <section className="factory-review-evidence" aria-label="本次复核依据">
    <header>
      <h3>{task.status === 'completed' ? '交付成果' : '本次成果与验收'}</h3>
      <p>{current ? '当前阶段：' + current.name : '流程已结束'} · 已保存 {documents.filter(item => !invalid.has(item.id)).length} 份当前产物{previous ? ' · 有返工记录' : ''}</p>
    </header>
    {previous && <div className="factory-rework-summary">
      <strong>上次退回：{task.nodes.find(item => item.id === previous.nodeId)?.name}</strong>
      <p>{previous.note}</p>
      <small>从{task.nodes.find(item => item.id === previous.targetNodeId)?.name || '指定阶段'}重新执行 · {new Date(previous.at).toLocaleString('zh-CN')}</small>
      <ul>{documents.map(item => {
        const before = previousDocs.get(item.path);
        const changed = before && before.hash !== item.hash;
        const label = invalid.has(item.id) ? '等待重新生成' : !before ? '新增产物' : changed ? '内容已更新' : '内容未变化';
        return <li key={item.id}><span>{item.path}</span><strong>{label}</strong>{changed && <DeferredDetails className="factory-rework-compare" summary="对照上次与本次内容">
          <h4>上次复核时</h4><div className="factory-review-document"><MarkdownRenderer allowRawHtml={false}>{before.content}</MarkdownRenderer></div>
          <h4>本次提交</h4><div className="factory-review-document"><MarkdownRenderer allowRawHtml={false}>{item.content}</MarkdownRenderer></div>
        </DeferredDetails>}</li>;
      })}</ul>
      <small>文件变化依据已保存内容比较；是否解决问题仍需核对成果。</small>
    </div>}
    <nav className="factory-evidence-tabs" aria-label="验收依据">
      {(Object.keys(tabs) as EvidenceTab[]).map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
        {tabs[key]}{key === 'history' && Boolean(task.reviews?.length) ? ' ' + task.reviews!.length : ''}
      </button>)}
    </nav>
    {resource && readError && <div role="alert" className="factory-error">
      <p>{readError}</p><button type="button" onClick={() => resource === 'changes' ? setChanges(undefined) : setWorkbench(undefined)}>重新读取</button>
    </div>}
    {tab === 'documents' && <div className="factory-evidence-list">
      {documents.map(item => <DeferredDetails key={item.id} summary={item.path + ' · ' + (invalid.has(item.id) ? '上轮产物，待重新生成' : new Date(item.at).toLocaleString('zh-CN'))}>
        <button type="button" onClick={() => downloadDocument(item.path, item.content)}>下载此文档</button>
        <div className="factory-review-document"><MarkdownRenderer allowRawHtml={false}>{item.content}</MarkdownRenderer></div>
      </DeferredDetails>)}
      {!documents.length && <p>当前没有阶段产物，请先检查运行记录。</p>}
    </div>}
    {tab === 'preview' && (!projectId ? <p>启动流程准备工作区后可预览。</p> : !state ? !readError && <p role="status">正在读取可预览入口…</p> :
      <FactoryApplicationPreview key={revision} projectId={projectId} route={route}
        entries={state.previewEntries} sourceHash={state.sourceHash} applicationAddress={state.applicationPreviewAddress} locked={task.status === 'running'} />)}
    {tab === 'changes' && (batchId ? <div className="factory-batch-changes">
      <h3>本批代码改动</h3>
      {batchDiff?.available ? <>
        {batchDiff.files.length ? <ul>{batchDiff.files.map(file => <li key={file.path}><code>{file.path}</code><small>{changeLabels[file.kind]}</small></li>)}</ul> :
          <p>本批执行前后的版本没有文件差异。</p>}
        {batchDiff.diff && <DeferredDetails summary="查看本批文本差异"><pre>{batchDiff.diff}</pre></DeferredDetails>}
        {batchDiff.diffError ? <p>{batchDiff.diffError}</p> : batchDiff.truncated && <p>文件列表仅展示前 200 项。</p>}
      </> : projectId && batchRunId && !git && !readError ? <p role="status">正在读取本批版本差异…</p> : <>
        <p>本批缺少可对照的执行版本。{recordedWrites.length > 0 && '下方是执行记录里的写入文件。'}</p>
        {recordedWrites.length ? <ul aria-label="本批记录到的写入文件">
          {recordedWrites.map(file => <li key={file}><code>{file}</code><small>已写入</small></li>)}
        </ul> : <p>本批没有可展示的文件写入记录。</p>}
      </>}
    </div> : !projectId ? <p>尚未准备源码工作区。</p> : <>
      {!git ? !readError && <p role="status">正在读取版本差异…</p> : git.available ? <>
        <h3>当前未提交改动</h3>
        {git.status ? <pre>{git.status}</pre> : <p className="factory-evidence-empty">工作区已保存，没有未提交改动。</p>}
        {git.diff || git.staged ? <DeferredDetails summary="查看文本差异"><pre>{git.diff || git.staged}</pre></DeferredDetails> : <p className="factory-evidence-empty">当前没有可对照的文本差异。</p>}
        {git.lastVersionDiff && <DeferredDetails summary="最近一次自动版本差异"><pre>{git.lastVersionDiff}</pre></DeferredDetails>}
      </> : <p>{git.reason || '当前没有可展示的 Git 差异。'}</p>}
      {onWorkspace && <button type="button" onClick={onWorkspace}>查看源码与改动</button>}
    </>)}
    {tab === 'checks' && <div className="factory-evidence-list">
      {batch ? <h3>本批检查</h3> : <p>展示流程实际调用的脚本记录，以及它们与当前源码的核对结果。</p>}
      {projectId && !state && !readError && <p role="status">正在核对当前源码…</p>}
      {currentChecks.map(item => item.details)}
      {!currentChecks.length && (!projectId || state) && <p>{batch ? '本批暂无已记录的项目脚本检查。' : '此阶段尚无项目脚本记录。'}</p>}
      {earlierChecks.length > 0 && <DeferredDetails summary={'历史检查 · ' + earlierChecks.length + ' 条'}>
        {earlierChecks.map(item => item.details)}
      </DeferredDetails>}
      {state?.evidenceError && <p>源码核对未完成：{state.evidenceError}</p>}
    </div>}
    {tab === 'history' && <div className="factory-evidence-list">
      {[...(task.reviews || [])].reverse().map(item => <DeferredDetails key={item.id} initiallyOpen={item.decision === 'return'} summary={(task.nodes.find(node => node.id === item.nodeId)?.name || '阶段复核') + ' · ' + (item.decision === 'return' ? '退回修改' : '复核通过') + ' · ' + new Date(item.at).toLocaleString('zh-CN')}>
        <p className="factory-prewrap">{item.note || '未填写补充意见'}</p>
        {item.targetNodeId && <p>退回至：{task.nodes.find(node => node.id === item.targetNodeId)?.name}</p>}
        <small>复核时保留 {item.artifactIds.length} 份产物记录</small>
      </DeferredDetails>)}
      {!task.reviews?.length && <p>暂无可追溯的复核记录。历史任务未记录的意见不会补造。</p>}
    </div>}
  </section>;
}
