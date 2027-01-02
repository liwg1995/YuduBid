import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, Cross2Icon, FileTextIcon, OpenInNewWindowIcon } from '@radix-ui/react-icons';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import type { AgentContinuousRunInput, AgentRunResult } from '../../../shared/types/ipc';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import AppDialog from '../../../shared/ui/AppDialog';
import { useAppDialog } from '../../../shared/ui/AppDialogProvider';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import type { SoftwareCopyrightDraftFile, SoftwareCopyrightFields, SoftwareCopyrightState as State } from '../types';
import { errorMessage, useSoftwareTask } from '../hooks/useSoftwareTask';
import { fieldGroup, pendingFields, softwareApi, stages, workflow, type FieldGroup, type Stage, type Tool } from '../model/workflow';
import { CodeMaterialReview } from '../components/CodeMaterialReview';
import DraftChecks from '../components/DraftChecks';
import DraftStage, { type DraftHandle, type DraftTarget } from '../components/DraftStage';
import { ExportBatchHistory } from '../components/ExportBatchHistory';
import ManualAssetsDialog from '../components/ManualAssetsDialog';
import SoftwareMenu from '../components/SoftwareMenu';
import SoftwareRegistrationFields, { type FieldTarget } from '../components/SoftwareRegistrationFields';
import SourceSelectionDialog from '../components/SourceSelectionDialog';
import SourceStage from '../components/SourceStage';
import { SubmissionAssistant } from '../components/SubmissionAssistant';
import SoftwareCopyrightProjectsPage from './SoftwareCopyrightProjectsPage';
import '../softwareCopyright.css';

interface Project { name: string; id: string; state?: State }

export default function SoftwareCopyrightPage() {
  const [project, setProject] = useState<Project | null>(() =>
    window.localStorage.getItem('software-copyright-open-workbench') === 'true' ? { name: '', id: '' } : null);
  useEffect(() => { window.localStorage.removeItem('software-copyright-open-workbench'); }, []);
  return project ? <LoadProject project={project} onBack={() => setProject(null)} /> :
    <SoftwareCopyrightProjectsPage onEnterProject={(name, id, state) => setProject({ name, id, state })} />;
}

function LoadProject({ project, onBack }: { project: Project; onBack: () => void }) {
  const [state, setState] = useState(project.state);
  const [identity, setIdentity] = useState(project);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let received = false;
    setFailure('');
    const api = window.yibiao?.softwareCopyright;
    if (!api) { setFailure('软著服务尚未就绪，请重新打开客户端'); return; }
    const off = api.onEvent(next => { received = true; setState(next); });
    if (!project.state) {
      api.loadState().then(next => {
        if (active && !received) setState(next);
      }).catch(error => { if (active && !received) setFailure(errorMessage(error)); });
    }
    if (!project.id) {
      api.listCases().then(list => {
        const current = list.cases.find(item => item.id === list.activeCaseId);
        if (active && current) setIdentity({ id: current.id, name: current.name });
      }).catch(() => undefined);
    }
    return () => { active = false; off(); };
  }, [attempt, project]);

  if (failure) return <WorkspaceLoadError message={failure} onRetry={() => setAttempt(value => value + 1)} />;
  if (!state) return <WorkspaceLoading title="正在打开软著项目" />;
  return <Workbench project={identity} state={state} setState={setState} onBack={onBack} />;
}

const firstDraft: DraftTarget = { key: 'application', view: 'preview' };
function Workbench({ project, state, setState, onBack }: {
  project: Project; state: State; setState: (state: State) => void; onBack: () => void;
}) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const operation = useSoftwareTask();
  const { hasSource, hasDrafts, codeReviewed, assetsReady, confirmed, running, resume } = workflow(state);
  const [stage, setStage] = useState<Stage>(resume);
  const [tool, setTool] = useState<Tool | null>(null);
  const [group, setGroup] = useState<FieldGroup>('basic');
  const [focus, setFocus] = useState<FieldTarget>();
  const [patch, setPatch] = useState<Partial<SoftwareCopyrightFields>>({});
  const fields = useMemo(() => ({ ...state.fields, ...patch }), [state.fields, patch]);
  const modified = (Object.keys(patch) as Array<keyof SoftwareCopyrightFields>).some(key => fields[key] !== state.fields[key]);
  const missing = pendingFields(fields);
  const [target, setTarget] = useState<DraftTarget>(firstDraft);
  const [dismissedTask, setDismissedTask] = useState('');
  const draft = useRef<DraftHandle>(null);
  const cache = useMemo(() => new Map<string, SoftwareCopyrightDraftFile>(), [state.draftDir]);
  const disabled = running || operation.busy;
  const task = state.task;
  const [draftRevision, setDraftRevision] = useState(0);
  const previousTask = useRef(task);
  useEffect(() => {
    const previous = previousTask.current;
    previousTask.current = task;
    if (!task || task.status === 'running' || previous?.status !== 'running') return;
    if (task.status === 'error') {
      showToast(task.error || '软著任务未完成', 'error');
      return;
    }
    if (task.type === 'software-copyright-draft-generation') {
      setTarget(firstDraft);
      setStage('drafts');
      showToast(task.notice || '草稿已生成，请核对申请表、手册和代码', task.notice ? 'info' : 'success');
    } else {
      setStage('result');
      showToast('正式资料已导出', 'success');
    }
  }, [task, showToast]);

  async function persist() {
    if (!modified) return state;
    const next = await softwareApi().saveFields(fields);
    cache.delete(state.drafts.application);
    setPatch({});
    setState(next);
    return next;
  }
  const beforeLeave = async () => {
    if (operation.busy) return false;
    if (draft.current && !await draft.current.beforeLeave()) return false;
    return modified ? operation.run('正在保存登记信息', persist) : true;
  };
  useEffect(() => registerNavigationBlocker(beforeLeave));

  function closeTool() {
    operation.clearError();
    setTool(null);
  }
  async function go(next: Stage, key?: string) {
    if (!await beforeLeave()) return;
    closeTool();
    if (next === 'fields' && key) {
      setGroup(fieldGroup(key));
      setFocus({ key });
    }
    setStage(next);
  }
  async function open(next: Tool | null) {
    if (!next) { closeTool(); return; }
    if (!await beforeLeave()) return;
    operation.clearError();
    if (['mapping', 'manualReview', 'precheck', 'guide', 'export'].includes(next)) setStage('result');
    setTool(next);
  }
  function fix(destination: string, key?: string) {
    if (destination === 'code' || destination === 'assets') { void open(destination); return; }
    if (destination === 'source' || destination === 'fields' || destination === 'drafts') {
      void go(destination, key);
      return;
    }
    closeTool();
    setTarget({ key: destination, view: destination === 'manual' ? 'structure' : 'edit', focusTitle: Date.now() });
    setStage('drafts');
  }
  function openFolder() {
    void operation.run('正在打开目录', () => softwareApi().openOutputDir());
  }

  async function chooseSource() {
    if (hasDrafts && !await confirm({
      title: '更换源码目录？', description: '重新选择目录会重置当前草稿和确认状态。需要同时保留两套材料，可先在项目列表复制项目。',
      confirmLabel: '继续选择', danger: true,
    })) return;
    await operation.run('正在扫描源码', async () => {
      const result = await softwareApi().selectProject();
      if (!result.success) return;
      setState(result.state);
      setTarget(firstDraft);
      setGroup('basic');
      setFocus(undefined);
      setPatch({});
    });
  }
  function useScope(custom: boolean) {
    void operation.run('正在切换源码范围', async () => {
      setState(await softwareApi().saveOptions({ sourceMode: custom ? 'code-generation' : 'project' }));
    }, '源码范围已更新');
  }

  async function suggestFeatures() {
    if (fields.technicalFeatures.trim() && !await confirm({
      title: '重新生成技术特点？', description: '生成成功后会替换当前技术特点。', confirmLabel: '重新生成',
    })) return;
    await operation.run('正在生成技术特点', async () => {
      const saved = await persist();
      const result = await softwareApi().generateTechnicalFeatures({ fields: saved.fields });
      cache.delete(state.drafts.application);
      setState(result.state);
    }, '技术特点已生成，请核实');
  }

  const handleGenerateDraft = () => generateDraft(false);
  async function generateDraft(useLocalTemplate: boolean) {
    if (!hasSource) { await go('source'); return false; }
    if (!fields.softwareName.trim() || !fields.version.trim()) {
      await go('fields', fields.softwareName.trim() ? 'version' : 'softwareName');
      showToast('请填写软件全称和版本号', 'info');
      return false;
    }
    if (!await beforeLeave()) return false;
    if (hasDrafts && !await confirm({
      title: useLocalTemplate ? '使用本地模板重新生成？' : '重新生成整套草稿？',
      description: useLocalTemplate ? '将根据源码和登记信息生成通用草稿。成功后会切换到新草稿，需要重新核对全部内容。'
        : '成功后将切换到新草稿，并重置核对状态。只想更新代码时，可在“核对代码”中重新抽取。',
      confirmLabel: useLocalTemplate ? '用模板生成' : '重新生成',
    })) return false;
    return operation.run('正在启动生成', async () => {
      await softwareApi().startGeneration({ useLocalTemplate });
      closeTool();
      setTarget(firstDraft);
      setStage('drafts');
    });
  }
  async function handleConfirmDraft() {
    if (!codeReviewed) { await open('code'); return; }
    if (!assetsReady) { await open('assets'); return; }
    if (draft.current && !await draft.current.beforeLeave()) return;
    await operation.run('正在确认草稿', async () => {
      const next = await softwareApi().confirmDraft();
      setState(next);
      closeTool();
      setStage('result');
    }, '草稿已确认，请完成人工复核');
  }
  async function clear() {
    if (!await beforeLeave()) return;
    if (!await confirm({
      title: '清空当前项目？', description: '将重置本项目的登记信息、源码选择、草稿与交付记录，无法撤销。源文件和其他项目不受影响。',
      danger: true, confirmLabel: '清空项目',
    })) return;
    await operation.run('正在清空项目', async () => {
      const result = await softwareApi().clear();
      setState(result.state);
      setPatch({});
      setGroup('basic');
      setFocus(undefined);
      setTarget(firstDraft);
      setStage('source');
      cache.clear();
    }, '项目已清空');
  }

  const complete: Record<Stage, boolean> = {
    source: hasSource, fields: !missing.length, drafts: confirmed && !modified, result: Boolean(state.outputDir && confirmed && !modified),
  };
  const goBack = async () => { if (await beforeLeave()) onBack(); };
  const name = project.name && project.name !== '未命名软著项目' ? project.name : state.fields.softwareName || state.project?.name || '未命名软著项目';
  return <div className="sc-page">
    <header className="sc-row sc-head">
      <button className="sc-btn" onClick={() => void goBack()} disabled={operation.busy}><ArrowLeftIcon />软著项目</button>
      <h1 className="sc-ellipsis sc-push" title={name}>{name}</h1>
      {state.draftDir && <button className="sc-btn sc-directory" disabled={disabled} onClick={openFolder}
        aria-label={state.outputDir ? '打开导出目录' : '打开草稿目录'} title={state.outputDir ? '打开导出目录' : '打开草稿目录'}>
        <OpenInNewWindowIcon /><span>{state.outputDir ? '导出目录' : '草稿目录'}</span>
      </button>}
      <SoftwareMenu label="项目操作" items={[
        { label: '使用与申报提示', onSelect: () => void open('help') },
        { label: '手册配图', onSelect: () => void open('assets'), disabled },
        { label: state.draftDir ? '核对代码' : '代码抽取设置', onSelect: () => void open('code'), disabled },
        { label: '任务记录', onSelect: () => void open('logs'), disabled: !task },
        { label: '历史交付批次', onSelect: () => void open('batches') },
        { label: '清空当前项目', onSelect: () => void clear(), danger: true, disabled },
      ]} />
    </header>
    <section className="sc-panel">
      <nav className="sc-steps" aria-label="软著材料准备">
        {stages.map(({ id, title }, index) => <button key={id} type="button" aria-current={id === stage ? 'step' : undefined}
          aria-label={title} disabled={disabled} onClick={() => id !== stage && void go(id)}>
          <span className="yb-step-number" aria-hidden="true" data-state={id === stage ? 'current' : complete[id] ? 'done' : undefined}>
            {complete[id] && id !== stage ? <CheckIcon /> : index + 1}
          </span><strong>{title}</strong>
        </button>)}
      </nav>
      {task?.status === 'error' && task.task_id !== dismissedTask && <div className="sc-row sc-error sc-task-error" role="alert">
        <span className="sc-ellipsis sc-push" title={task.error}>{task.error || task.recovery?.message || '上次任务未完成'}</span>
        {task.canUseTemplate && <button className="sc-link" disabled={disabled} onClick={() => void generateDraft(true)}>使用本地模板</button>}
        <button className="sc-link" onClick={() => void open('logs')}>查看原因</button>
        <button className="sc-btn" aria-label="收起错误" onClick={() => setDismissedTask(task.task_id)}><Cross2Icon /></button>
      </div>}
      {task?.notice && stage === 'drafts' && !confirmed && task.task_id !== dismissedTask && <div className="sc-row sc-task-error" role="status">
        <small className="sc-push sc-warn">{task.notice}</small>
        <button className="sc-btn" aria-label="收起模板提示" onClick={() => setDismissedTask(task.task_id)}><Cross2Icon /></button>
      </div>}
      {operation.failure && !tool && <div className="sc-row sc-error sc-task-error" role="alert">
        <span className="sc-push">{operation.failure}</span><button className="sc-btn" aria-label="关闭提示" onClick={operation.clearError}><Cross2Icon /></button>
      </div>}
      <div className="sc-stage" data-workflow-section={stage}>
        {running && task ? <div className="sc-scroll sc-center">
          <div className="sc-task">
            <h2>{state.step === 'exporting' ? '正在导出正式资料' : '正在准备草稿'}</h2>
            <BusinessTaskProgress status="active" label={task.logs.at(-1) || '正在启动任务'} percent={task.progress} />
            <div className="sc-row"><small className="sc-push">可返回项目列表，任务会继续运行。</small>
              <button className="sc-link" onClick={() => void open('logs')}>查看记录</button></div>
          </div>
        </div> : stage === 'source' ? <SourceStage state={state} disabled={disabled} scanning={operation.pending === '正在扫描源码'}
          onChoose={chooseSource} onFiles={() => void open('sourceFiles')} onUseScope={useScope} onContinue={() => void go('fields')} />
        : stage === 'fields' ? <SoftwareRegistrationFields fields={fields} group={group} focus={focus} hasSource={hasSource}
            hasDrafts={hasDrafts} disabled={disabled} pending={operation.pending} missing={missing} modified={modified}
            onGroup={next => { setFocus(undefined); setGroup(next); }} onChange={next => setPatch(current => ({ ...current, ...next }))}
            onSuggest={suggestFeatures} onSave={() => void operation.run('正在保存登记信息', persist, '登记信息已保存')}
            onSelectSource={() => void go('source')} onGenerate={handleGenerateDraft} onDrafts={() => void go('drafts')} />
        : stage === 'drafts' ? hasDrafts ? <DraftStage key={state.draftDir + ':' + draftRevision} ref={draft}
            state={state} cache={cache} disabled={disabled} target={target} onTarget={setTarget} onSaved={setState}
            onTool={open} onGenerate={handleGenerateDraft} onResult={() => void go('result')} />
          : <div className="sc-scroll sc-center">
            <div className="sc-empty">
              <FileTextIcon />
              <h2>{hasSource ? '准备生成第一份草稿' : '先选择项目源码'}</h2>
              <p>{hasSource ? '核实登记信息后，就可以一起生成申请表、操作手册和代码材料。' : '选择源码目录，填写软件全称和版本号后即可生成草稿。'}</p>
              <div className="sc-row">
                {hasSource && !missing.length && <button className="secondary-action" onClick={() => void go('fields')}>查看登记信息</button>}
                <button className="primary-action" disabled={disabled}
                  onClick={() => !hasSource ? void go('source') : missing.length ? void go('fields', missing[0]) : void handleGenerateDraft()}>
                  {!hasSource ? '选择源码目录' : missing.length ? '填写登记信息' : '生成草稿'}<ArrowRightIcon />
                </button>
              </div>
            </div>
          </div> : <SubmissionAssistant state={state} tool={tool} onTool={open} onFix={fix} onGenerate={handleGenerateDraft} onOpenFolder={openFolder} />}
      </div>
    </section>
    {tool === 'sourceFiles' && state.analysis && <SourceSelectionDialog state={state} analysis={state.analysis} onClose={closeTool} onSaved={setState} />}
    {tool === 'code' && <CodeMaterialReview state={state} onClose={closeTool} onUpdate={(next, extracted) => {
      if (extracted) {
        cache.clear();
        setDraftRevision(value => value + 1);
        if (target.key.startsWith('code')) setTarget({ key: 'code1', view: 'preview' });
      }
      setState(next);
    }} />}
    {tool === 'assets' && <ManualAssetsDialog state={state} onClose={closeTool} onUpdate={setState} />}
    {tool === 'check' && <DraftChecks state={state} busy={operation.busy} error={operation.failure}
      onClose={closeTool} onConfirm={handleConfirmDraft} onFix={fix} />}
    {tool === 'batches' && <AppDialog open title="历史交付批次" cardClassName="sc-dialog sc-review-dialog" onOpenChange={closeTool}
      description="按导出时间查看文件和完整性校验结果。">
      <div className="sc-dialog-body"><ExportBatchHistory revision={state.exportBatches?.[0]?.id} /></div>
    </AppDialog>}
    {tool === 'logs' && task && <AppDialog open title="任务记录" cardClassName="sc-dialog" onOpenChange={closeTool}
      description={new Date(task.started_at).toLocaleString()} actions={<button className="primary-action" onClick={closeTool}>返回项目</button>}>
      <div className="sc-dialog-body">
        {task.recovery && <><strong>{task.recovery.title}</strong><p>{task.recovery.message}</p><ul>{task.recovery.actions.map(item => <li key={item}>{item}</li>)}</ul></>}
        <ol>{task.logs.map((entry, index) => <li key={index}>{entry}</li>)}</ol>
      </div>
    </AppDialog>}
    {tool === 'help' && <AppDialog open title="使用与申报提示" cardClassName="sc-dialog" onOpenChange={closeTool}
      actions={<button className="primary-action" onClick={closeTool}>知道了</button>}>
      <div className="sc-dialog-body sc-stack">
        <section><h3>1　选择项目源码</h3><p>选择软件根目录，核实识别出的语言和代码量。只想提交部分文件时，使用“筛选与排序”。</p></section>
        <section><h3>2　填写登记信息</h3><p>确认软件全称和版本号即可先生成草稿。生成会使用配置的模型，请先核对项目资料和权限。</p></section>
        <section><h3>3　核对草稿</h3><p>检查申请表、操作手册和代码。可以编辑正文、恢复版本，或为手册添加配图。确认后会保存快照。</p></section>
        <section><h3>4　复核后导出</h3><p>核实权属、主体、日期和代码来源，按实际受理要求检查格式、签章及材料组成。请勿直接提交未经核实的生成内容。</p></section>
        <section><h3>保留创作记录</h3><p>保存需求、设计文档、代码提交、调试和修改记录。使用 AI 辅助时，保留提示词、输出与人工改写对比，核实实际创作贡献。</p></section>
      </div>
    </AppDialog>}
    {project.id && <SoftwareAgent projectId={project.id} state={state} missing={missing.length} disabled={disabled}
      beforeLeave={beforeLeave} onGo={go} onTool={open} handleGenerateDraft={handleGenerateDraft} handleConfirmDraft={handleConfirmDraft} />}
  </div>;
}

interface AgentProps {
  projectId: string;
  state: State;
  missing: number;
  disabled: boolean;
  beforeLeave: () => Promise<boolean>;
  onGo: (stage: Stage) => void;
  onTool: (tool: Tool) => void;
  handleGenerateDraft: () => Promise<boolean>;
  handleConfirmDraft: () => Promise<void>;
}

function SoftwareAgent({ projectId, state, missing, disabled, beforeLeave, onGo, onTool, handleGenerateDraft, handleConfirmDraft }: AgentProps) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [enabled, setEnabled] = useState(false);
  const [plan, setPlan] = useState<AgentRunResult>();
  const [planning, setPlanning] = useState(false);
  const [continuous, setContinuous] = useState<AgentContinuousRunInput>();
  const { running, hasSource, hasDrafts, codeReviewed, assetsReady, confirmed, reviewed } = workflow(state);
  const context = useMemo(() => ({ workflowKind: 'software-copyright' as const, projectId }), [projectId]);
  const launching = useRef(false);
  const action = plan?.shadowEvaluation?.agentAction || '';

  const softwareCopyrightAgentLabels: Record<string, string> = {
    'load-workspace': '打开软件著作工作区', 'wait-active-task': '等待当前任务完成', 'select-source': '选择项目源码', 'complete-fields': '补齐登记字段', 'generate-drafts': '生成软著草稿', 'review-code-material': '核对代码鉴别材料', 'confirm-draft': '完整检查并确认草稿', 'review-manual-assets': '核对操作手册图片', 'complete-submission-review': '完成申报人工复核', 'review-and-export': '提交前总检并导出', 'inspect-delivery': '核验交付批次',
  };
  useEffect(() => {
    let active = true;
    const agent = window.yibiao?.agent;
    if (!agent) return;
    agent.getStatus().then(async status => {
      if (!active || !status.enabled) return;
      setEnabled(true);
      const saved = await agent.getContinuousRun(context);
      if (active && saved) setContinuous(saved);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [context]);
  useEffect(() => { setPlan(undefined); }, [state.updated_at]);
  const track = useCallback((status: AgentContinuousRunInput['status'], message: string) => {
    const next = { ...context, status, message };
    setContinuous(next);
    void window.yibiao?.agent.saveContinuousRun(next).catch(() => undefined);
  }, [context]);

  useEffect(() => {
    if (continuous?.status !== 'running' || disabled || launching.current) return;
    if (state.task?.status === 'error' && !hasDrafts) {
      track('blocked', '上一次生成未完成，请查看任务记录后手动重试。');
      return;
    }
    if (!hasSource || missing) {
      track('blocked', hasSource ? '请补齐登记信息后继续。' : '请先选择项目源码。');
      onGo(hasSource ? 'fields' : 'source');
    } else if (!hasDrafts) {
      launching.current = true;
      void handleGenerateDraft().then(started => {
        if (!started) track('blocked', '未能启动草稿生成，请核对填写内容后重试。');
      }).finally(() => { launching.current = false; });
    } else if (!codeReviewed || !assetsReady) {
      track('blocked', codeReviewed ? '请人工核对手册图片。' : '请人工核对代码范围、分页和可读性。');
      onTool(codeReviewed ? 'assets' : 'code');
    } else if (!confirmed) {
      track('blocked', '请检查草稿并确认快照。');
      onTool('check');
    } else if (!reviewed) {
      track('blocked', '请核对权属、主体、日期和受理要求。');
      onTool('manualReview');
    } else {
      track('completed', '准备工作结束，请检查提交条件并选择导出范围。');
      onGo('result');
    }
  }, [continuous, disabled, hasSource, missing, hasDrafts, codeReviewed, confirmed, reviewed, assetsReady, state.task?.status, track]);

  async function prepare() {
    if (!await beforeLeave()) return;
    if (!hasSource || missing) {
      onGo(hasSource ? 'fields' : 'source');
      showToast(hasSource ? `请先补齐 ${missing} 项登记信息` : '请先选择项目源码', 'info');
      return;
    }
    if (await confirm({
      title: '确认自动准备软著材料', description: '没有草稿时会调用模型生成材料，可能产生费用。代码、配图、草稿和权属仍由你核对，导出前会再次确认。', confirmLabel: '开始准备',
    })) track('running', '正在检查材料和核对进度…');
  }

  async function suggest() {
    if (!await beforeLeave()) return;
    setPlanning(true);
    try {
      const result = await window.yibiao?.agent.runShadow({ goal: '检查当前软件著作工作区并推荐一个安全的下一步', context });
      if (result) setPlan(result);
    } catch (error) { showToast(errorMessage(error), 'error'); }
    finally { setPlanning(false); }
  }
  async function execute() {
    if (action === 'select-source') onGo('source');
    else if (action === 'complete-fields') onGo('fields');
    else if (action === 'review-code-material') onTool('code');
    else if (action === 'review-manual-assets') onTool('assets');
    else if (action === 'complete-submission-review') onTool('manualReview');
    else if (action === 'review-and-export' || action === 'inspect-delivery') onGo('result');
    else if (action === 'generate-drafts' || action === 'confirm-draft') {
      if (!await confirm({ title: '确认执行 Agent 建议',
        description: action === 'generate-drafts' ? '将使用当前模型生成软著草稿，可能产生费用。' : '将检查草稿并创建与当前材料绑定的确认快照。',
        confirmLabel: '确认执行' })) return;
      if (action === 'generate-drafts') await handleGenerateDraft();
      else await handleConfirmDraft();
      setPlan(undefined);
    } else showToast(running ? '当前已有任务在运行' : '请重新规划下一步', 'info');
  }
  if (!enabled) return null;
  return <AgentFloatingPanel label="软件著作 Agent" className="sc-agent">
    <div>
      <strong>{action ? softwareCopyrightAgentLabels[action] || '下一步建议' : '准备软著材料'}</strong>
      <p>{plan?.recommendation || continuous?.message || '可自动准备草稿，在需要人工核对时停下。'}</p>
    </div>
    <div className="sc-row sc-wrap">
      {continuous?.status === 'running' ? <button className="secondary-action" onClick={() => track('paused', '自动准备已暂停。已启动的生成任务会继续执行。')}>暂停自动准备</button>
        : <button className="primary-action" disabled={disabled || planning} onClick={prepare}>{continuous ? '继续准备' : '自动准备材料'}</button>}
      <button className="secondary-action" disabled={disabled || planning} onClick={suggest}>{planning ? '规划中…' : '规划下一步'}</button>
      {action && <button className="secondary-action" disabled={disabled || planning} onClick={execute}>执行建议</button>}
    </div>
  </AgentFloatingPanel>;
}
