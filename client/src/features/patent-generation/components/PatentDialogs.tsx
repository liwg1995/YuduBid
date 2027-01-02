import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import { useMemo, useState } from 'react';
import { DownloadIcon, ArrowLeftIcon } from '@radix-ui/react-icons';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import { formatProjectListTime } from '../../../shared/ui/ProjectList';
import { applicationLabels, patentApi, scanCounts } from '../model/patentWorkflow';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';
import { usePatentDraft } from '../hooks/usePatentDraft';
import { CaseForm, FactsForm } from './PatentForms';
import { PatentPreview } from './PatentDocument';

function Versions({ workspace: w }: WorkspaceProps) {
  const { state, draft, word } = w;
  const [selectedId, setSelectedId] = useState('');
  const versions = state.disclosureDrafts;
  const history = useCollectionPage(versions, { label: '交底书版本记录' });
  const item = versions.find(file => file.id === selectedId);
  const { file, error, retry } = usePatentDraft(w, item);
  const canActivate = item && item.id !== draft?.id && (!item.pointId || item.pointId === state.selectedPatentPointId);
  const summaries = useMemo(() => new Map(state.revisionLogs.flatMap(log =>
    (log.artifact_paths || []).map(path => [path, log] as const))), [state.revisionLogs]);
  const versionLabel = (index: number) => `第 ${versions.length - index} 版`;
  async function useVersion() {
    if (await w.run('activate', () => patentApi().activateDisclosureDraft(selectedId), '已切换当前版本')) {
      w.open();
      w.navigate('patent-disclosure');
    }
  }
  return <AppDialog open cardClassName={`pt-dialog pt-versions${item ? ' pt-version-preview' : ''}`}
    onOpenChange={() => w.open()} title={item ? versionLabel(versions.indexOf(item)) + ' · ' + item.title : '交底书版本记录'}
    preventClose={word.exportingWord || w.pending === 'activate'}
    description={item ? (item.pointId && item.pointId !== state.selectedPatentPointId ? '此版本属于其他专利点，仅供查阅和导出。' : formatProjectListTime(item.updated_at))
      : '重新生成和修订都会保留上一版。切换版本不会删除其他稿件。'}
    actions={item && <>
      <button className="pt-btn pt-push" onClick={() => setSelectedId('')} disabled={w.busy}><ArrowLeftIcon />返回列表</button>
      <button className="secondary-action" disabled={!file || w.busy} onClick={() => file && void word.handleExportDisclosureWord(file)}>
        <DownloadIcon />{word.exportingWord ? `正在导出 ${word.exportProgress.progress}%` : '导出 Word'}
      </button>
      {canActivate && <button className="primary-action" disabled={!file || w.busy || w.editing} onClick={() => void useVersion()}>设为当前版本</button>}
    </>}>
    {item ? <>
      <div className="pt-scroll">
        {error ? <div role="alert" className="pt-error">{error}<button className="pt-link" onClick={retry}>重试</button></div>
          : file ? <PatentPreview content={file.content} /> : <WorkspaceLoading title="正在读取版本" />}
      </div>
      {w.error && <div role="alert" className="pt-error">{w.error}</div>}
      {word.exportProgress.message && <small role="status">{word.exportProgress.message}
        {word.exportFilePath && <button className="pt-link" onClick={() => void word.handleOpenExportLocation()}>打开文件位置</button>}</small>}
    </> : <><div className="pt-scroll pt-versions-list" key={history.page}>
      {history.items.map((meta, index) => {
        const log = summaries.get(meta.file_path);
        const name = state.miningResult.find(point => point.id === meta.pointId)?.title || meta.title;
        return <button key={meta.id} onClick={() => { word.dismissExport(); setSelectedId(meta.id); }}>
          <div className="pt-row pt-wrap">
            <strong className="yb-figure">{versionLabel(history.offset + index)}</strong>
            {meta.id === draft?.id && <b className="yb-indicator" data-tone="success">当前版本</b>}
            {meta.manuallyEdited && <span className="yb-indicator">已编辑</span>}
            <span>{log ? (log.kind === 'merge' ? '补充材料' : '纠正错误') : '生成稿'}</span>
            <small className="pt-right">{formatProjectListTime(meta.updated_at)}</small>
          </div>
          <span>{name}</span>
          {log && <small>{log.summary}</small>}
        </button>;
      })}
    </div>
    {history.pagination}</>}
  </AppDialog>;
}

function FileList({ workspace: w }: WorkspaceProps) {
  const { project, materials, scanSummary } = w.state;
  const { total, included } = scanCounts(w.state);
  const [query, setQuery] = useState('');
  const filtered = materials.filter(item => (item.file_path || item.name).toLowerCase().includes(query.trim().toLowerCase()));
  const files = useCollectionPage(filtered, { label: '项目资料', resetKey: query });
  return <AppDialog open title="项目资料" description={project?.path} cardClassName="pt-dialog pt-files" onOpenChange={() => w.open()}
    actions={<><button className="secondary-action pt-push" disabled={w.busy || w.paused || w.editing} onClick={() => { w.open(); void w.selectSource(); }}>更换文件夹</button>
      <button className="primary-action" onClick={() => w.open()}>完成</button></>}>
    {materials.length > 0 ? <>
      <div className="pt-field">
        <label htmlFor="pt-file-search">扫描到 <b className="yb-figure">{total.toLocaleString()}</b> 个文件，纳入分析 <b className="yb-figure" data-tone="accent">{included}</b> 个</label>
        <input id="pt-file-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="筛选文件名或相对路径" />
      </div>
      <div className="pt-scroll pt-files-list" key={files.page}>
        {files.items.map(item => <div key={item.id}><span>{item.file_path || item.name}</span><small>{item.summary}</small></div>)}
        {!filtered.length && <p>没有匹配的文件。</p>}
      </div>
      {files.pagination}
      <small>优先选取技术文档和业务服务。每个文件最多取前 3,800 个字符，总共最多选取 44 个文件。</small>
    </> : <small>此项目未保留文件清单，重新挖掘时会更新。</small>}
    {scanSummary && <details className="pt-extra"><summary>扫描与挖掘摘要</summary><p>{scanSummary}</p></details>}
  </AppDialog>;
}

export default function PatentDialogs({ workspace: w }: WorkspaceProps) {
  const { panel, state } = w;
  const close = () => w.open();
  if (panel === 'case') return <CaseForm workspace={w} />;
  if (panel === 'versions') return <Versions workspace={w} />;
  if (panel === 'files') return <FileList workspace={w} />;
  if (panel && typeof panel === 'object') {
    const point = state.miningResult.find(item => item.id === panel.facts);
    return point ? <FactsForm workspace={w} point={point} key={point.id} /> : null;
  }
  if (panel === 'quality') {
    const warnings = w.draft?.qualityWarnings || [];
    return <AppDialog open title="结构检查" onOpenChange={close} cardClassName="pt-dialog"
      description={`按${applicationLabels[w.draft?.applicationType || state.caseInfo.applicationType]}类型检查章节和图示。导出前请核实技术事实与资料来源。`}
      actions={<><button className="secondary-action" onClick={close}>返回正文</button>
        {!!warnings.length && w.point && <button className="primary-action" disabled={w.busy || w.paused} onClick={() => { close(); void w.generateDraft(); }}>重新生成</button>}</>}>
      {warnings.length ? <ul className="pt-list">{warnings.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p>未发现结构问题。</p>}
    </AppDialog>;
  }
  if (panel === 'records') return <AppDialog open title="最近一次任务" cardClassName="pt-dialog" onOpenChange={close}
    description={state.task?.message || '还没有运行过任务。'}>
    {state.task?.error && <div className="pt-error">{state.task.error}</div>}
    <ol className="pt-list">{state.task?.logs.map((line, i) => <li key={i}>{line}</li>)}</ol>
  </AppDialog>;
  if (panel === 'help') return <AppDialog open title="如何生成交底书" cardClassName="pt-dialog" onOpenChange={close}
    description="从项目资料开始，确认主专利点后即可生成和导出。">
    <dl className="pt-definition">
      <div><dt>1　选择资料</dt><dd>选择放有源码或技术文档的目录，核对文件清单后点击「开始挖掘」。</dd></div>
      <div><dt>2　确认专利点</dt><dd>比较创新、区别和来源，选定要写的方案。查证后再填写待补事实。</dd></div>
      <div><dt>3　生成与导出</dt><dd>在「案件信息」核对专利名称和类型。生成交底书，检查正文和图示，再导出 Word。</dd></div>
      <div><dt>按需查新和修订</dt><dd>查新分析用于下一次生成。已有交底书可在「修订版本」补充或纠错，并保留原稿。</dd></div>
    </dl>
  </AppDialog>;
  return null;
}
