import { returnFromFactoryWorkspace } from './factoryWorkspaceNavigation';
import FactoryCodeEditor from './FactoryCodeEditor';
import FactoryExecutionActivity from './FactoryExecutionActivity';
import { factoryDisplayName } from './factoryDisplayName';
import type { SectionId } from '../../shared/types/navigation';
import FactoryExecutionSettings from './FactoryExecutionSettings';
import { loadFactoryModelConfig, factoryModelIssues } from './factoryPreparationChecks';
import FactoryCodingDeliveryPanel from './FactoryCodingDeliveryPanel';
import FactoryProjectFilesPanel from './FactoryProjectFilesPanel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CodeIcon, PlayIcon, ReloadIcon, StopIcon } from '@radix-ui/react-icons';
import type { FactoryProject, FactoryProjectSummary, FactoryProjectFiles, FactoryProjectFile, FactoryProjectGit, FactoryCodingExecutor, FactoryCliDetection, FactoryCliExecutor } from '../../shared/types/factoryProjects';
import { useToast } from '../../shared/ui/ToastProvider';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import './factory.css';
import './factoryFlowWorkspace.css';

const api = () => { if (!window.yibiao?.factory) throw new Error('请在桌面客户端打开开发工作区。'); return window.yibiao.factory; };
const statusLabels = { running: '运行中', stopping: '正在停止', passed: '执行成功', failed: '执行失败', stopped: '已停止', interrupted: '执行中断', waiting:'待补充' };
export default function FactoryProjectPage({ onNavigate }: { onNavigate?: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [modelSettingsOpen,setModelSettingsOpen]=useState(false);
  const [projects, setProjects] = useState<FactoryProjectSummary[]>([]);
  const [project, setProject] = useState<FactoryProject>();
  const [files, setFiles] = useState<FactoryProjectFiles>();
  const [directory, setDirectory] = useState('');
  const [file, setFile] = useState<FactoryProjectFile>();
  const [text, setText] = useState('');
  const [git, setGit] = useState<FactoryProjectGit>();
  const [tab, setTab] = useState<'code' | 'diff' | 'commands' | 'agent'>('code');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [reload, setReload] = useState(0);
  const [gitLoading, setGitLoading] = useState(false);
  const acting = useRef(false);
  const selectedId = useRef<string | undefined>(undefined);
  const [runId, setRunId] = useState('');
  const [script, setScript] = useState('');
  const [request, setRequest] = useState('');
  const [model, setModel] = useState('');
  const [executionMode, setExecutionMode] = useState<FactoryCodingExecutor>('model');
  const [workflow, setWorkflow] = useState(false);
  const [modelDirty, setModelDirty] = useState(false);
  const [executor, setExecutor] = useState<FactoryCliDetection>();
  const [cliExecutors, setCliExecutors] = useState<FactoryCliExecutor[]>([]);
  const dirty = Boolean(file && file.content !== text);
  const running = project?.delivery?.status === 'running' || project?.runs.some((run) => ['running', 'stopping'].includes(run.status));
  const locked = Boolean(project?.sopOwner) || running || project?.delivery?.status === 'waiting';
  const gitReason = /not a git repository/i.test(git?.reason||'')?'此目录尚未初始化为 Git 仓库。代码编辑和测试仍可使用；如需版本差异，请在该项目目录执行 git init，或打开已有 Git 仓库。':/ENOENT|spawn git/i.test(git?.reason||'')?'当前环境未找到 Git 程序。安装后重启客户端即可；代码编辑和测试仍可使用。':git?.reason;
  const sourceName = project?.id === localStorage.getItem('factory-active-project') ? localStorage.getItem('factory-workspace-source-name') : undefined;
  const scriptSource = project?.scriptFile || (project?.scriptDirectory && project.scriptDirectory !== '.' ? project.scriptDirectory + '/' : '') + 'package.json';
  const run = project?.runs.find((item) => item.id === runId) || project?.runs.at(-1);
  const leave = useRef<() => Promise<boolean>>(async () => true);
  leave.current = async () => (!dirty && !request.trim() && !modelDirty) || await confirm({ title: '仍有未保存内容', description: '离开会丢弃当前代码编辑、编程模型配置或尚未提交的开发任务。可以取消并先保存或提交。', confirmLabel: '放弃编辑' });
  useEffect(() => { setScript(current => project?.scripts.some(item => item.name === current) ? current : project?.scripts.length === 1 ? project.scripts[0].name : ''); }, [project?.id, project?.packageHash]);
  useEffect(() => registerNavigationBlocker(() => leave.current()), []);
  const act = useCallback(async (action: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try { await action(); }
    catch (error) { showToast(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); acting.current = false; }
  }, [showToast]);

  const select = useCallback(async (value: FactoryProjectSummary, discardChecked = false) => {
    if (!discardChecked && !await leave.current()) return;
    const [next, nextFiles] = await Promise.all([api().projectGet(value.id), api().projectFiles({ id: value.id })]);
    selectedId.current = value.id;
    setProject(next);
    setFiles(nextFiles);
    setDirectory('');
    setFile(undefined);
    setText('');
    setGit(undefined);
    setRunId('');
    setScript('');
    setRequest('');
    setWorkflow(false);
    setTab('code');
    setLoadError('');
  }, []);

  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setLoadError('');
    void api().projectList().then(async list => {
      if (disposed) return;
      setProjects(list);
      const last = localStorage.getItem('factory-active-project');
      const match = list.find(item => item.id === last);
      if (match) await select(match, true);
      else if (last) setLoadError('上次的工作区已不可用，请重新选择本地项目。');
    }).catch(error => {
      if (!disposed) {
        console.debug('[factory-project] 读取项目失败');
        setLoadError(String(error));
      }
    }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [reload, select]);

  useEffect(() => {
    let disposed = false;
    void api().projectExecutors().then(list => { if (!disposed) setCliExecutors(list); })
      .catch(error => { if (!disposed) showToast(String(error), 'error'); });
    return () => { disposed = true; };
  }, [showToast, reload]);

  useEffect(() => {
    if (!project || !running || busy) return;
    let disposed = false;
    let warned = false;
    let timer: number;
    const id = project.id;
    async function poll() {
      try {
        const next = await api().projectGet(id);
        if (disposed || acting.current || selectedId.current !== id) return;
        setProject(next);
        warned = false;
      } catch (error) {
        if (!disposed && !warned) showToast('读取执行进度失败，将自动重试。' + String(error), 'error');
        warned = true;
      } finally {
        if (!disposed) timer = window.setTimeout(poll, warned ? 4000 : 1500);
      }
    }
    timer = window.setTimeout(poll, 1500);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [project?.id, running, busy, showToast]);

  const projectId = project?.id;
  const openFolder = useCallback((value: string) => void act(async () => {
    if (!projectId) return;
    setFiles(await api().projectFiles({ id: projectId, directory: value }));
    setDirectory(value);
  }), [projectId, act]);

  const openFile = useCallback((value: string) => void act(async () => {
    if (!projectId) return;
    if (value === file?.file) { setTab('code'); return; }
    if (dirty && !await confirm({ title: '放弃未保存的代码？', description: '打开其他文件后，将丢弃当前文件的修改。', confirmLabel: '放弃编辑' })) return;
    const next = await api().projectReadFile({ id: projectId, file: value });
    setFile(next);
    setText(next.content);
    setTab('code');
  }), [projectId, file?.file, dirty, confirm, act]);

  async function save() {
    if (!project || !file || !dirty || locked) return;
    const saved = await api().projectWriteFile({ id: project.id, file: file.file, content: text, expectedHash: file.hash });
    setFile(saved);
    setText(current => current === text ? saved.content : current);
    setGit(undefined);
    showToast('代码文件已保存', 'success');
    if (file.file === scriptSource || file.file.endsWith('package.json')) setProject(await api().projectGet(project.id));
  }

  async function readGit() {
    if (!project) return;
    setTab('diff');
    setGitLoading(true);
    setGit(undefined);
    try { setGit(await api().projectGit({ id: project.id })); }
    finally { setGitLoading(false); }
  }

  async function refreshProject() {
    if (!project) return;
    const [next, nextFiles] = await Promise.all([api().projectGet(project.id), api().projectFiles({ id: project.id, directory })]);
    setProject(next);
    setFiles(nextFiles);
    if (file && !dirty) {
      const latest = await api().projectReadFile({ id: project.id, file: file.file });
      setFile(latest);
      setText(latest.content);
    }
    if (tab === 'diff') await readGit();
  }

  async function start() {
    if (!project || locked || !script || !project.packageHash) return;
    if (dirty) { showToast('请先保存代码，再运行项目脚本。', 'info'); return; }
    const selected = project.scripts.find((item) => item.name === script);
    if (!selected) return;
    const hooks = project.scripts.filter((item) => item.name === 'pre' + script || item.name === 'post' + script);
    if (!await confirm({ title: '在本机运行项目脚本？', description: '目录：' + project.root + '\n命令：npm run ' + script + '\n脚本：' + selected.command + (hooks.length ? '\n关联脚本：' + hooks.map((item) => item.name + ': ' + item.command).join('\n') : '') + '\n脚本将使用本机环境，可能修改项目文件。', confirmLabel: '运行脚本' })) return;
    const nextRun = await api().projectStart({ id: project.id, script, packageHash: project.packageHash });
    setRunId(nextRun); setProject(await api().projectGet(project.id)); setTab('commands');
  }
  async function startCoding() {
    if (!project || locked || !request.trim()) return;
    if (dirty) { showToast('请先保存代码，再提交开发任务。', 'info'); return; }
    if (executionMode === 'model') { if (modelDirty) throw new Error('请先保存编程模型配置。'); const selected = await api().codingModelGet(); if (selected.mode === 'global') { const issues = factoryModelIssues(await loadFactoryModelConfig()); if (issues.length) throw new Error(issues.join('；') + '。请完善全局模型或在此独立配置编程模型。'); } }
    if (!await confirm({ title: workflow ? '启动开发交付流程？' : '提交开发任务？', description: '项目：' + project.root + (executionMode === 'model' ? '\n使用当前选定的编程文本模型，通过项目内文件工具读取和修改代码。' : '\n使用所选 CLI 的登录与模型配置，以工作区写入模式执行。') + (workflow ? '\n流程会独立评审、执行脚本 npm run ' + script + '，失败后自动返工，本轮最多编码两次，再等待你验收。\n脚本及生命周期钩子：' + project.scripts.filter((item) => [script, 'pre' + script, 'post' + script].includes(item.name)).map((item) => item.name + ': ' + item.command).join('\n') : '') + '完成后请查看 Git 差异和真实检查结果。', confirmLabel: workflow ? '启动流程' : '开始开发' })) return;
    if (workflow) {
      if (!script || !project.packageHash) throw new Error('请选择本轮验收使用的项目脚本。');
      await api().projectStartDelivery({ id: project.id, request, executor: executionMode, model: executionMode !== 'model' ? model.trim() || undefined : undefined, script, packageHash: project.packageHash });
      setRequest(''); setProject(await api().projectGet(project.id)); return;
    }
    const nextRun = await api().projectStartCoding({ id: project.id, request, executor: executionMode, model: executionMode !== 'model' ? model.trim() || undefined : undefined });
    setRunId(nextRun); setRequest(''); setProject(await api().projectGet(project.id)); setTab('commands');
  }
  return <section className="factory-page factory-project-page">
    <header className="factory-header">{onNavigate && <button onClick={() => returnFromFactoryWorkspace(onNavigate)}>返回工作台</button>}<div><h1>运行工作区</h1>{sourceName&&<small className="factory-workspace-source-name">{sourceName} · {localStorage.getItem('factory-workspace-origin')==='factory-chat'?'来源对话':'来源流程任务'}</small>}</div><button className="factory-primary" disabled={busy || loading} onClick={() => void act(async () => { if (!await leave.current()) return; const next = await api().projectOpen(); if (next) { setProjects(await api().projectList()); await select(next, true); } })}>打开本地项目</button></header>
    {loadError && <div className="factory-error factory-flow-load-error" role="alert">
      <span>{loadError}</span><button disabled={busy || loading} onClick={() => setReload(value => value + 1)}>重新读取</button>
    </div>}
    {loading ? <p className="factory-field-hint" role="status">正在读取运行工作区…</p> :
      !project ? <section className="factory-panel factory-project-welcome">
        <div className="factory-preview-header"><h2>{projects.length ? '最近项目' : '从本地项目开始'}</h2>
          {projects.length > 6 && <input type="search" aria-label="搜索最近项目" value={projectFilter} onChange={event => setProjectFilter(event.target.value)} placeholder="项目名称或目录" />}
        </div>
        <p>选择项目后，可以编辑代码、交给 Agent 开发，或运行构建和测试。</p>
        {projects.filter(item => (item.name + ' ' + item.root).toLowerCase().includes(projectFilter.trim().toLowerCase())).map(item =>
          <button key={item.id} disabled={busy} onClick={() => void act(() => select(item))}>
            <CodeIcon /><strong>{factoryDisplayName(item.name)}</strong><small>{item.root}</small>
          </button>)}
      </section> : <>
      <div className="factory-project-bar"><label><span>工作区</span><select aria-label="当前项目" disabled={busy} value={project.id} onChange={(event) => { const next = projects.find((item) => item.id === event.target.value); if (next) void act(() => select(next)); }}>{projects.map((item) => <option key={item.id} value={item.id}>{(/^[a-f0-9-]{36}$/i.test(item.name)?(item.id===project.id&&sourceName?sourceName:'工作区 · '+item.id.slice(0,8)):factoryDisplayName(item.name))}</option>)}</select></label><details className="factory-project-location"><summary>目录位置</summary><code>{project.root}</code></details>{project.autoVersion&&<small className="factory-version-badge" title={project.autoVersion.error}>{project.autoVersion.enabled?'自动版本已启用':'版本保存需处理'}</small>}<button disabled={busy} onClick={() => void act(refreshProject)}><ReloadIcon />刷新项目</button></div>
      {project.sopOwner && <p className="factory-field-hint">当前有后台任务使用此工作区。可查看代码与记录；运行操作请回到对应需求或对话。</p>}
      {project.delivery && <FactoryCodingDeliveryPanel key={project.delivery.id} delivery={project.delivery} runs={project.runs} busy={busy} onRun={(id) => { setRunId(id); setTab('commands'); }} onStop={() => void act(async () => { await api().projectStopDelivery({ id: project.id, deliveryId: project.delivery!.id }); setProject(await api().projectGet(project.id)); })} onReview={(decision, note) => void act(async () => { if (decision === 'approve' && !await confirm({ title: '确认验收当前源码？', description: '将重新核对源码快照，只有源码与已检查版本一致才会完成交付。', confirmLabel: '确认验收' })) return; await api().projectReviewDelivery({ id: project.id, deliveryId: project.delivery!.id, decision, note }); setProject(await api().projectGet(project.id)); })} />}
      <div className="factory-project-layout">
      <FactoryProjectFilesPanel key={project.id + ':' + directory} directory={directory} files={files} current={file?.file}
        busy={busy} onFolder={openFolder} onFile={openFile} />
      <section className="factory-panel factory-project-editor"><nav className="factory-run-detail-nav" aria-label="开发视图"><button aria-pressed={tab === 'code'} onClick={() => setTab('code')}>代码编辑</button><button disabled={busy} aria-pressed={tab === 'diff'} onClick={() => void act(readGit)}>Git 改动</button><button aria-pressed={tab === 'agent'} onClick={() => setTab('agent')}>编码 Agent</button><button aria-pressed={tab === 'commands'} onClick={() => setTab('commands')}>构建与测试{running ? ' · 运行中' : ''}</button></nav>
        {modelSettingsOpen&&<FactoryExecutionSettings onClose={()=>setModelSettingsOpen(false)} onDirty={setModelDirty}/>}
        {tab === 'code' && <>
          <div className="factory-preview-header">
            <h2 title={file?.file}>{file?.file || '选择文件开始查看'}</h2>
            {file && (locked
              ? <small className="yb-indicator" data-tone="warning">当前只读</small>
              : <button className="factory-primary" disabled={busy || !dirty} title="保存代码（Ctrl / ⌘ + S）" onClick={() => void act(save)}>保存代码{dirty ? ' *' : ''}</button>)}
          </div>
          {file ? <FactoryCodeEditor key={file.file} file={file.file} value={text} onChange={setText} readOnly={locked || busy} onSave={() => void act(save)}/>
            : <p className="factory-field-hint">从项目文件中选择一项。保存代码时会检查外部修改。</p>}
        </>}
        {tab === 'diff' && <><h2>Git 改动</h2><p className="factory-field-hint">展示磁盘中已保存的变更。未跟踪文件列在状态中，内容可从左侧打开。</p>{gitLoading ? <p role="status">正在读取 Git 改动…</p> : !git ? <button disabled={busy} onClick={() => void act(readGit)}>重新读取改动</button> : git.available ? <><pre className="factory-project-log">{git.status || '工作区没有改动'}</pre><h3>未暂存差异</h3><pre className="factory-project-log">{git.diff || '无未暂存差异'}</pre><h3>已暂存差异</h3><pre className="factory-project-log">{git.staged || '无已暂存差异'}</pre>{git.lastVersionDiff&&<details><summary>最近保存版本的改动</summary><pre className="factory-project-log">{git.lastVersionDiff}</pre></details>}{git.versions?.length?<details className="factory-version-history" open><summary>本地版本 · {git.versions.length} 条</summary><ol>{git.versions.map(version=><li key={version.commit}><strong>{version.label}</strong><small>{new Date(version.at).toLocaleString('zh-CN')} · {version.commit.slice(0,8)}</small></li>)}</ol></details>:null}</> : <div className="factory-workspace-empty"><h3>当前没有可展示的版本差异</h3><p>{gitReason}</p><p className="factory-field-hint">Git 用于跟踪文件版本，不是运行项目的前置条件。</p></div>}</>}
        {tab === 'agent' && <fieldset className="factory-agent-form" disabled={busy}><div className="factory-preview-header"><h2>开发任务</h2>{executionMode==='model'&&<button onClick={()=>setModelSettingsOpen(true)}>模型与执行器设置</button>}{executionMode !== 'model' && <button disabled={busy} onClick={() => void act(async () => setExecutor(await api().projectCodingStatus(executionMode as Exclude<FactoryCodingExecutor, 'model'>)))}>检测执行器</button>}</div><label>执行方式<select aria-label="执行方式" value={executionMode} onChange={(event) => { setExecutionMode(event.target.value as FactoryCodingExecutor); setExecutor(undefined); }}><option value="model">文本模型（全局或独立配置）</option>{cliExecutors.map((item) => <option key={item.id} value={item.id}>{factoryDisplayName(item.name)}（本机 CLI）</option>)}</select></label><p role="status">{executionMode === 'model' ? '文本模型无需安装或登录 CLI。' : executor ? executor.available ? '可用 · ' + executor.version : executor.reason : '请先检测所选本机 CLI。检测仅确认版本和非交互参数可用；登录和模型是否可用，以实际执行结果为准。'}</p>{executionMode !== 'model' && <p className="factory-field-hint">{executor?.path && <>检测路径：{executor.path} · </>}<a href={executor?.installUrl || cliExecutors.find((item) => item.id === executionMode)?.installUrl} target="_blank" rel="noreferrer">查看官方安装说明</a>。检测通过后才能使用；切换执行器后请重新检测。</p>}{executionMode !== 'model' && <><label>本次模型（可选）<input aria-label="本次模型" value={model} placeholder="留空沿用 CLI 配置" onChange={(event) => setModel(event.target.value)} /></label><p className="factory-field-hint">模型标识只用于本次执行，不更改全局配置；请使用当前账号支持的模型。</p></>}<label className="factory-agent-workflow"><input type="checkbox" checked={workflow} onChange={(event) => setWorkflow(event.target.checked)} />包含后续检查与验收：编码 → 评审 → 测试 → 个人复核</label>{workflow && <label>验收检查脚本<select aria-label="验收检查脚本" value={script} onChange={(event) => setScript(event.target.value)}><option value="">选择要运行的脚本</option>{project.scripts.map((item) => <option key={item.name} value={item.name}>{factoryDisplayName(item.name)} · {item.command}</option>)}</select></label>}<label>开发要求<textarea aria-label="开发任务" rows={7} maxLength={12000} value={request} placeholder="例如：修复登录表单的校验问题，补充边界测试并运行现有测试。" onChange={(event) => setRequest(event.target.value)} /></label><div className="factory-actions"><p className="factory-field-hint">会直接修改当前项目。请核对 Git 改动和测试结果。</p><button className="factory-primary" disabled={busy || locked || dirty || !request.trim() || (executionMode === 'model' && modelDirty) || (executionMode !== 'model' && !executor?.available) || (workflow && !script) || project.delivery?.status === 'waiting'} onClick={() => void act(startCoding)}>{workflow ? '启动开发交付流程' : '开始开发'}</button></div></fieldset>}
        {tab === 'commands' && <div className="factory-command-panel"><h2>构建与测试</h2><div className="factory-script-origin"><span>脚本来源</span><button disabled={busy} onClick={()=>openFile(scriptSource)}>{scriptSource}</button><small>在此文件的 scripts 字段定义 · 执行目录：{project.scriptDirectory||'.'}</small></div>{project.scripts.length ? <><div className="factory-actions"><label>项目脚本 <select aria-label="项目脚本" value={script} disabled={busy || running} onChange={(event) => setScript(event.target.value)}><option value="">选择要运行的脚本</option>{project.scripts.map((item) => <option key={item.name} value={item.name}>{factoryDisplayName(item.name)}</option>)}</select></label><button className="factory-primary" disabled={busy || locked || !script || dirty} onClick={() => void act(start)}><PlayIcon />运行脚本</button></div>{script && <pre className="factory-project-log">{'npm run '+script+'\n实际脚本：'+project.scripts.find((item) => item.name === script)?.command}</pre>}{running&&<p className="factory-field-hint">已有任务运行中，结束后可选择并运行脚本。</p>}</> : <p>此文件不存在或没有可用的 scripts 字段。请在上方来源文件中配置脚本后刷新项目。</p>}
          {project.runs.length > 0 && <><label>执行记录 <select aria-label="执行记录" value={run?.id || ''} onChange={(event) => setRunId(event.target.value)}>{[...project.runs].reverse().map((item) => <option key={item.id} value={item.id}>{item.script} · {statusLabels[item.status]} · {new Date(item.startedAt).toLocaleString('zh-CN')}</option>)}</select></label>{run && <><div className="factory-preview-header"><p role="status" className="yb-indicator" data-tone={run.status === 'passed' ? 'success' : ['failed','interrupted'].includes(run.status) ? 'danger' : 'accent'}>{statusLabels[run.status]}{run.exitCode !== undefined && run.exitCode !== null ? ' · 退出码 ' + run.exitCode : ''}</p>{['running', 'stopping'].includes(run.status) && <button disabled={busy || run.status === 'stopping'} onClick={() => void act(async () => { await api().projectStop({ id: project.id, runId: run.id }); setProject(await api().projectGet(project.id)); })}><StopIcon />停止命令</button>}</div><p className="factory-field-hint">{run.kind === 'coding' ? '编码任务' : 'npm run ' + run.script} · {run.command}</p>{run.request && <details><summary>本次开发要求</summary><pre className="factory-project-log">{run.request}</pre></details>}{run.result && <section className="factory-panel"><h3>Agent 完成说明</h3><pre className="factory-project-log">{run.result}</pre><p className="factory-field-hint">请查看 Git 差异并执行独立构建或测试，核实完成说明。</p></section>}{run.codingModel && <p className="factory-field-hint">模型来源：{run.codingModel.mode === 'custom' ? run.codingModel.modelName + ' · 独立配置 v' + run.codingModel.revision : '全局文本模型'}</p>}{run.model && <p className="factory-field-hint">本次模型：{run.model}</p>}{run.diagnostic && <section className="factory-panel"><h3>{run.diagnostic.message}</h3><p>{run.diagnostic.suggestion}</p></section>}{run.error && <p className="factory-error">{run.error}</p>}{run.truncated && <p>日志较长，仅保留末尾约 256 KB。</p>}{run.kind==='coding'?<FactoryExecutionActivity projectId={project.id} runs={project.runs} run={run}/>:<pre className="factory-project-log" aria-label="命令日志">{run.output || '等待命令输出…'}</pre>}</>}</>}
        </div>}
      </section></div>
    </>}
  </section>;
}
