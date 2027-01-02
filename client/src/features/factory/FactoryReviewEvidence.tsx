import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import type { FactoryProjectGit, FactoryWorkbench } from '../../shared/types/factoryProjects';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import FactoryApplicationPreview from './FactoryApplicationPreview';
import { scriptEvidence } from './factoryWorkbenchState';

import FactoryAcceptancePanel from './FactoryAcceptancePanel';
import type { FactoryCriterion } from '../../shared/types/factoryRequirements';

const tabs = { cases:'验收清单', documents: '阶段文档', preview: '应用预览', changes: '代码改动', checks: '检查结果', history: '复核与返工' };
type EvidenceTab = keyof typeof tabs;
const documentNames: Record<string,string> = {
  'test-cases.md': '测试用例', 'unit-test-plan.md': '单元测试计划', 'unit-test-description.md': '单元测试说明',
  'mr-body.md': '代码交付说明',
};
const gateHints: Record<string,string> = {
  requirements_check: '目标、范围和验收条件是否符合预期？',
  design_check: '方案能否满足需求，异常情况是否有处理办法？',
  development_check: '用例是否覆盖正常、边界和异常情况？通过后会先生成开发计划。',
};
type EvidenceResource = 'workbench' | 'changes';
const changeLabels = { added: '新增', modified: '修改', deleted: '删除' };
interface EvidenceRead<T> { revision: string; data?: T; error?: string }

function CheckList({ checks }: { checks: { render: () => ReactNode }[] }) {
  const page = useCollectionPage(checks, { label: '复核检查', pageSize: 10, compact: true });
  return <>
    {page.items.map(item => item.render())}
    {page.pagination}
  </>;
}

function TestCounts({ output }: { output?: string }) {
  if (!output) return null;
  const counts = new Map<string, number>();
  for (const match of output.matchAll(/^(?:#|ℹ) (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$/gm)) {
    if (counts.has(match[1])) return null;
    counts.set(match[1], Number(match[2]));
  }
  const total = counts.get('tests');
  const passed = counts.get('pass');
  const accounted = ['pass', 'fail', 'skipped', 'cancelled', 'todo']
    .reduce((sum, key) => sum + (counts.get(key) ?? 0), 0);
  if (!total || passed === undefined || !counts.has('fail') || accounted !== total) return null;
  return <span className="factory-test-counts">
    <strong>通过 {passed}/{total}</strong>
    <span>失败 {counts.get('fail')}</span>
    {counts.has('skipped') && <span>跳过 {counts.get('skipped')}</span>}
    {!!counts.get('cancelled') && <span>取消 {counts.get('cancelled')}</span>}
    {!!counts.get('todo') && <span>待实现 {counts.get('todo')}</span>}
  </span>;
}

function downloadDocument(path: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = path.split('/').at(-1)!;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function FactoryReviewEvidence({ task, onWorkspace, batchId, onCases }: { task: FactoryRequirement; onCases?:(items:FactoryCriterion[],hash?:string)=>void; onWorkspace?: () => void; batchId?: string }) {
  const current = task.nodes[task.cursor];
  const hint = !batchId && task.status === 'waiting' && current && gateHints[current.id];
  const [selection, setSelection] = useState<{ tab: EvidenceTab; reviewId?: string }>();
  const supported = !batchId && !task.parentRequirementId && task.nodes.some(node=>node.id==='implement') && task.nodes.some(node=>node.id==='accept'&&node.type==='approval');
  const initial = supported && task.criteria?.length && (current?.id==='accept' || task.status==='ready' || task.status==='completed') ? 'cases' : 'documents';
  const tab = selection?.reviewId === task.reviewId ? selection?.tab ?? initial : initial;
  const availableTabs = (Object.keys(tabs) as EvidenceTab[]).filter(key =>
    key==='cases' ? supported : !hint || key === 'documents' || (key === 'history' && task.reviews?.length));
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
  const lastReview = !batch && task.status === 'waiting'
    ? task.reviews?.slice().reverse().find(item => item.nodeId === current?.id) : undefined;
  const previous = lastReview?.decision === 'return' ? lastReview : undefined;
  const previousDocs = useMemo(() => {
    if (!previous) return new Map<string, FactoryRequirement['artifacts'][number]>();
    const ids = new Set(previous.artifactIds);
    return new Map(task.artifacts.filter(item => ids.has(item.id)).map(item => [item.path, item]));
  }, [previous, task.artifacts]);
  const test = documents.find(item => item.nodeId === 'test' && !invalid.has(item.id));
  const review = documents.find(item => item.nodeId === 'review' && !invalid.has(item.id));
  const verifiedIds = new Set(test?.checkRunIds);
  const attempts = tab === 'checks' ? new Set(task.attempts.map(item => item.runId)) : undefined;
  const runs = attempts ? (state?.project.runs || task.workspace?.runs || []).filter(item =>
    item.kind !== 'coding' && !item.script.startsWith('开发预览') &&
    (attempts.has(item.id) || item.parentRunId && attempts.has(item.parentRunId))
  ).reverse() : [];
  const containerChecks = attempts ? (task.workspace?.runs || []).filter(item => attempts.has(item.id)).flatMap(run =>
    (run.scriptEvidence || []).map((item, index) => ({ ...item, runId: run.id, id: run.id + ':' + index }))
  ) : [];

  const recordedWrites = tab === 'changes' && batchId ? [...new Set((task.workspace?.runs || [])
    .filter(run => batchRunIds.has(run.id))
    .flatMap(run => run.writtenFiles || []))] : [];
  const batchDiff = git?.turn;
  const checks = [
    ...runs.map(run => ({
      current: batch ? batchRunIds.has(run.id) || Boolean(run.parentRunId && batchRunIds.has(run.parentRunId)) : verifiedIds.has(run.id),
      render: () => <DeferredDetails key={run.id} summary={<>
        {run.script} · {scriptEvidence(run, state?.sourceHash)}
        {state && <TestCounts output={run.output} />}
      </>}>
        <p>{run.command} · 退出码 {run.exitCode ?? '暂无'} · {new Date(run.startedAt).toLocaleString('zh-CN')}</p>
        <pre>{state ? run.output || run.error || '暂无输出' : readError ? '未能读取完整输出，请重新读取。' : '正在读取完整输出…'}</pre>
      </DeferredDetails>,
    })),
    ...containerChecks.map(item => ({
      current: batch ? batchRunIds.has(item.runId) : verifiedIds.has(item.runId),
      render: () => <DeferredDetails key={item.id} summary={'容器 · npm run ' + item.script + ' · ' + (item.status === 'passed' ? '执行通过 · 当前源码未核对' : '执行失败')}>
        <p>退出码 {item.exitCode ?? '暂无'} · {new Date(item.at).toLocaleString('zh-CN')}</p>
        <pre>{item.output || '未保留输出'}</pre>
      </DeferredDetails>,
    })),
  ];
  const grouped = batch || verifiedIds.size > 0;
  const currentChecks = grouped ? checks.filter(item => item.current) : checks;
  const earlierChecks = grouped ? checks.filter(item => !item.current) : [];
  const priorityDoc = hint ? documents.find(item => item.nodeId === current.rejectTo && !invalid.has(item.id)
    && (current.id !== 'development_check' || item.path === 'test-cases.md')) : undefined;
  const ordered = useMemo(() => priorityDoc
    ? [priorityDoc, ...documents.filter(item => item.id !== priorityDoc.id)] : documents, [documents, priorityDoc]);
  const history = useMemo(() => [...(task.reviews || [])].reverse(), [task.reviews]);
  const docsPage = useCollectionPage(ordered, { label: '阶段文档', pageSize: 8, compact: true, resetKey: revision });
  const historyPage = useCollectionPage(history, { label: '复核与返工', pageSize: 8, compact: true, resetKey: revision });
  const comparisonPage = useCollectionPage(ordered, { label: '退回对照', pageSize: 6, compact: true, resetKey: revision });

  const route = task.developmentPlan?.modules.find(module => batch?.moduleIds.includes(module.id) && module.previewRoute)?.previewRoute;
  return <section className="factory-review-evidence" aria-label="本次复核依据">
    <header>
      {hint ? <strong>{hint}</strong> : <>
        <h3>{task.status === 'completed' ? '交付成果' : '本次成果与验收'}</h3>
        <p>{current ? '当前阶段：' + current.name : '流程已结束'} · 当前有效文档 {documents.filter(item => !invalid.has(item.id)).length} 份{previous ? ' · 有返工记录' : ''}</p>
      </>}
    </header>
    {previous && <div className="factory-rework-summary">
      <strong>上次退回：{task.nodes.find(item => item.id === previous.nodeId)?.name}</strong>
      <p>{previous.note}</p>
      <small>从{task.nodes.find(item => item.id === previous.targetNodeId)?.name || '指定阶段'}重新执行 · {new Date(previous.at).toLocaleString('zh-CN')}</small>
      <ul>{comparisonPage.items.map(item => {
        const before = previousDocs.get(item.path);
        const changed = before && before.hash !== item.hash;
        const label = invalid.has(item.id) ? '等待重新生成' : !before ? '新增产物' : changed ? '内容已更新' : '内容未变化';
        return <li key={item.id}><span>{item.path}</span><strong>{label}</strong>{changed && <DeferredDetails className="factory-rework-compare" summary="对照上次与本次内容">
          <h4>上次复核时</h4><div className="factory-review-document"><MarkdownPreview>{before.content}</MarkdownPreview></div>
          <h4>本次提交</h4><div className="factory-review-document"><MarkdownPreview>{item.content}</MarkdownPreview></div>
        </DeferredDetails>}</li>;
      })}</ul>
      {comparisonPage.pagination}
      <small>文件变化依据已保存内容比较；是否解决问题仍需核对成果。</small>
    </div>}
    {availableTabs.length > 1 && <nav className="factory-evidence-tabs" aria-label="验收依据">
      {availableTabs.map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => setSelection({tab:key,reviewId:task.reviewId})}>
        {tabs[key]}{key === 'history' && Boolean(task.reviews?.length) ? ' ' + task.reviews!.length : ''}
      </button>)}
    </nav>}
    {tab==='cases' && <FactoryAcceptancePanel key={task.id+':'+task.reviewId} task={task} onCases={onCases}/>}
    {resource && readError && <div role="alert" className="factory-error">
      <p>{readError}</p><button type="button" onClick={() => resource === 'changes' ? setChanges(undefined) : setWorkbench(undefined)}>重新读取</button>
    </div>}
    {tab === 'documents' && <div className="factory-evidence-list">
      {docsPage.items.map(item => <DeferredDetails key={item.id} initiallyOpen={item === priorityDoc} summary={<span className="factory-flow-evidence-document">
        <strong>{documentNames[item.path] || task.nodes.find(node => node.id === item.nodeId)?.name || '阶段文档'}</strong>
        <span>{item.path}</span>
        <small>{invalid.has(item.id) ? '上轮产物，待重新生成' : new Date(item.at).toLocaleString('zh-CN')}</small>
      </span>}>
        <button type="button" onClick={() => downloadDocument(item.path, item.content)}>下载此文档</button>
        <div className="factory-review-document"><MarkdownPreview>{item.content}</MarkdownPreview></div>
      </DeferredDetails>)}
      {docsPage.pagination}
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
        {git.diff && <DeferredDetails summary="查看文本差异 · 未暂存"><pre>{git.diff}</pre></DeferredDetails>}
        {git.staged && <DeferredDetails summary="查看文本差异 · 已暂存"><pre>{git.staged}</pre></DeferredDetails>}
        {!git.diff && !git.staged && <p className="factory-evidence-empty">当前没有可对照的文本差异。</p>}
        {git.lastVersionDiff && <DeferredDetails summary="最近一次自动版本差异"><pre>{git.lastVersionDiff}</pre></DeferredDetails>}
      </> : <p>{git.reason || '当前没有可展示的 Git 差异。'}</p>}
      {onWorkspace && <button type="button" onClick={onWorkspace}>查看源码与改动</button>}
    </>)}
    {tab === 'checks' && <div className="factory-evidence-list">
      {batch && <h3>本批检查</h3>}
      {projectId && !state && !readError && <p role="status">正在核对当前源码…</p>}
      {!batch && verifiedIds.size > 0 && state?.sourceHash && (
        state.sourceHash === test?.sourceHash && state.sourceHash === review?.sourceHash
          ? <strong className="factory-check-matched">当前源码与独立评审、测试记录的版本一致</strong>
          : <p role="alert" className="factory-error">当前源码与评审或测试版本不一致，请重新评审并测试。</p>
      )}
      <CheckList key={revision} checks={currentChecks} />
      {!currentChecks.length && (!projectId || state) && <p>{batch ? '本批暂无已记录的项目脚本检查。' : '此阶段尚无项目脚本记录。'}</p>}
      {earlierChecks.length > 0 && <DeferredDetails summary={'历史检查 · ' + earlierChecks.length + ' 条'}>
        <CheckList key={revision} checks={earlierChecks} />
      </DeferredDetails>}
      {state?.evidenceError && <p>源码核对未完成：{state.evidenceError}</p>}
    </div>}
    {tab === 'history' && <div className="factory-evidence-list">
      {historyPage.items.map(item => <DeferredDetails key={item.id} initiallyOpen={item.decision === 'return'} summary={(task.nodes.find(node => node.id === item.nodeId)?.name || '阶段复核') + ' · ' + (item.decision === 'return' ? '退回修改' : '复核通过') + ' · ' + new Date(item.at).toLocaleString('zh-CN')}>
        <p className="factory-prewrap">{item.note || '未填写补充意见'}</p>
        {item.targetNodeId && <p>退回至：{task.nodes.find(node => node.id === item.targetNodeId)?.name}</p>}
        <small>复核时保留 {item.artifactIds.length} 份产物记录</small>
      </DeferredDetails>)}
      {historyPage.pagination}
      {!history.length && <p>暂无复核记录。</p>}
    </div>}
  </section>;
}
