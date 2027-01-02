import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, DotsHorizontalIcon, DownloadIcon, FileTextIcon, ReaderIcon, RowsIcon } from '@radix-ui/react-icons';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentRunResult } from '../../../shared/types/ipc';
import type { SectionId } from '../../../shared/types/navigation';
import { useAppDialog } from '../../../shared/ui';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { GrantFillDialog, GrantGuide, GrantReport, GrantVisualDialog, type FillAction } from '../components/GrantDialogs';
import GrantMenu, { type MenuAction } from '../components/GrantMenu';
import GrantProfileForm from '../components/GrantProfileForm';
import { ChapterList, GrantBrief, GrantEditor } from '../components/GrantWriting';
import { exportGrantWord, getPanelExportOutput, qualityReport, type GrantWordKind, type Progress } from '../grantExports';
import { grantError, panelCopy, panelOrder, proposalModuleDefinitions as chapters } from '../grantPanels';
import type { GrantApplicationPanel, GrantApplicationState, GrantFormFieldMapping, GrantProposalModuleKey } from '../types';
import { useGrantWorkspace } from '../useGrantWorkspace';
import '../grantApplication.css';

export type GrantApplicationInitialPanel = GrantApplicationPanel;
type Panel = GrantApplicationPanel;
type State = GrantApplicationState;
type Key = GrantProposalModuleKey;
type View = 'brief' | 'draft' | 'chapters';
type ChapterAction = 'generate' | 'check' | 'polish';
type Dialog = 'profile' | 'guide' | 'visuals' | 'final' | 'chapter' | 'quality' | 'fill';
type Navigate = (section: SectionId) => void;

const verbs = { generate: '生成', check: '检查', polish: '润色' };
const batchLabels = { generate: '补齐空白章节', check: '检查已写章节', polish: '润色已写章节' };

function hasOutput(state: State, panel: Panel) {
  return Boolean(getPanelExportOutput(panel, state.outputs[panel]));
}

export default function GrantApplicationPage({ initialPanel = 'diagnosis', onNavigate }: {
  initialPanel?: Panel; onNavigate?: Navigate;
}) {
  const workspace = useGrantWorkspace();
  if (workspace.loadError) return <WorkspaceLoadError message={workspace.loadError} onRetry={workspace.reload} />;
  if (!workspace.state) return <WorkspaceLoading title="正在打开课题" />;
  return <GrantDesk key={workspace.state.projectId} panel={initialPanel} onNavigate={onNavigate} workspace={workspace} />;
}

function GrantDesk({ panel, onNavigate, workspace }: {
  panel: Panel; onNavigate?: Navigate; workspace: ReturnType<typeof useGrantWorkspace>;
}) {
  const { confirm } = useAppDialog();
  const { showToast, dismissToast } = useToast();
  const notice = useRef<number | undefined>(undefined);
  function success(message: string) {
    if (!alive.current) return;
    if (notice.current) dismissToast(notice.current);
    notice.current = showToast(message, 'success', { duration: 2100 });
  }
  const { current, edit, editChapter, flush, saveStatus } = workspace;
  const state = workspace.state!;
  const copy = panelCopy[panel];
  const hasDraft = hasOutput(state, panel);
  const api = window.yibiao!.grantApplication;
  const [view, setView] = useState<View>(hasDraft ? 'draft' : 'brief');
  const [selected, setSelected] = useState<Key>('project_name');
  const [editorRevision, setEditorRevision] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const [fields, setFields] = useState<GrantFormFieldMapping>();
  const [progress, setProgress] = useState<Progress>();
  const [batch, setBatch] = useState<'running' | 'stopping'>();
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [plan, setPlan] = useState<AgentRunResult>();
  const [agentMessage, setAgentMessage] = useState('');
  const running = useRef(false);
  const stop = useRef(false);
  const alive = useRef(true);
  const activeStage = useRef(panel);
  const stillHere = () => alive.current && activeStage.current === panel;
  function apply(nextState: State) {
    if (alive.current && nextState.projectId === current.current?.projectId) workspace.apply(nextState);
  }
  const chapter = chapters.find(item => item.key === selected)!;
  const isProposal = panel === 'proposal';
  const isReview = panel === 'review-defense';
  const chapterView = isProposal && view === 'chapters';
  const next = panelOrder[panelOrder.indexOf(panel) + 1];
  const currentChapter = state.proposalModules[selected];
  const chapterReport = state.proposalModuleQualityChecks[selected];
  const finalReport = state.proposalFinalReview.report;
  const quality = qualityReport(state);
  const separate = state.proposalIndependent;
  const chapterCount = chapters.filter(item => state.proposalModules[item.key].trim()).length;
  const task = state.task?.status === 'running' ? state.task : undefined;
  const observedTask = useRef(task);
  const busy = !!(progress || task);
  const dirty = saveStatus !== 'saved';
  const hasContent = hasDraft || !!state.inputs[panel].taskText || !!state.inputs[panel].materialText || (chapterView && !!currentChapter);
  const close = () => setDialog(undefined);
  const latest = () => current.current!;
  const navigate = (to: Panel) => onNavigate?.(panelCopy[to].section);

  useLayoutEffect(() => {
    activeStage.current = panel;
    setView(hasOutput(current.current!, panel) ? 'draft' : 'brief');
    setDialog(undefined);
  }, [panel, current]);

  useEffect(() => {
    // The user may reopen this project while a generation started on an earlier visit is running.
    const previous = observedTask.current;
    observedTask.current = task;
    if (!previous || running.current || previous.id !== state.task?.id || previous.type !== panel) return;
    if (state.task.status === 'success' && previous.id.startsWith('grant-application-draft-')) setView('draft');
  }, [panel, state.task, task]);

  useEffect(() => {
    alive.current = true;
    window.yibiao?.agent.getStatus().then(result => {
      if (alive.current) setAgentEnabled(result.enabled && result.agents.some(agent => agent.id === 'grant-application-agent'));
    }).catch(() => {});
    return () => { alive.current = false; stop.current = true; };
  }, []);

  useEffect(() => {
    function saveShortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's' || event.isComposing || event.altKey) return;
      event.preventDefault();
      if (!busy && !dialog) void flush();
    }
    window.addEventListener('keydown', saveShortcut);
    return () => window.removeEventListener('keydown', saveShortcut);
  }, [busy, dialog, flush]);

  async function run(label: string, action: () => Promise<void>, multiple = false) {
    if (running.current || task) return false;
    if (notice.current) dismissToast(notice.current);
    running.current = true;
    stop.current = false;
    setProgress({ label });
    if (multiple) setBatch('running');
    try {
      if (!await flush() || !alive.current) return false;
      await action();
      return true;
    } catch (reason) {
      const message = grantError(reason);
      if (multiple) setAgentMessage(message);
      showToast(message, 'error');
      return false;
    } finally {
      running.current = false;
      setBatch(undefined);
      setProgress(undefined);
    }
  }

  function payload(stage: Panel) {
    const data = latest();
    return { projectId: data.projectId, profile: data.profile, input: data.inputs[stage] };
  }

  async function changeView(target: View) {
    if (!await flush() || !stillHere()) return;
    setView(target);
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      success('已复制');
    } catch {
      showToast('复制失败，请选中文字后复制。', 'error');
    }
  }

  async function generate() {
    if (hasDraft && !await confirm({
      title: `重新生成${copy.result}？`, description: '生成成功后将替换当前正文。请先复制或导出需要保留的修改。',
      confirmLabel: '重新生成', cancelLabel: '保留原稿',
    })) return;
    if (!state.inputs[panel].taskText.trim() && !state.inputs[panel].materialText.trim()
      && !state.profile.direction && !state.profile.sourceNotes && !panelOrder.slice(0, panelOrder.indexOf(panel)).some(stage => hasOutput(state, stage))) {
      showToast('请简要写下研究方向，或导入一份材料。', 'info');
      document.querySelector<HTMLTextAreaElement>('.ga-task')?.focus();
      return;
    }
    void run(`正在生成${copy.result}`, async () => {
      apply(await window.yibiao!.grantApplication.generate({ panel, ...payload(panel) }));
      if (stillHere()) setView('draft');
      else if (alive.current) success(`${copy.result}已保存`);
    });
  }

  async function importMaterial() {
    let imported = false;
    await run('正在导入材料', async () => {
      const result = await api.importMaterial({ panel, projectId: latest().projectId });
      if (result.success) {
        apply(result.state);
        imported = true;
        // 导入后直接打开材料预览。叠加提示会抢先处理弹窗的 Escape。
        if (notice.current) dismissToast(notice.current);
      } else if (result.message !== '已取消选择') throw new Error(result.message || '导入失败');
    });
    return imported;
  }

  async function chapterAction(action: ChapterAction, key: Key) {
    const params = { moduleKey: key, ...payload('proposal') };
    const request = {
      generate: api.generateProposalModule,
      check: api.generateProposalModuleQualityCheck,
      polish: api.polishProposalModule,
    }[action];
    apply(await request(params));
    if (action !== 'check') setEditorRevision(value => value + 1);
  }

  async function runChapter(action: ChapterAction) {
    if (action !== 'check' && currentChapter.trim() && !await confirm({
      title: `${verbs[action]}“${chapter.label}”？`, description: '新的内容会替换本章原文，其他章节保持不变。',
      confirmLabel: `确认${verbs[action]}`, cancelLabel: '保留原文',
    })) return;
    void run(`正在${verbs[action]}${chapter.label}`, async () => {
      await chapterAction(action, selected);
      if (action === 'check' && stillHere()) setDialog('chapter');
    });
  }

  function batchChapters(action: ChapterAction) {
    return chapters.filter(item => Boolean(latest().proposalModules[item.key].trim()) === (action !== 'generate'));
  }

  async function processChapters(action: ChapterAction) {
    const items = batchChapters(action);
    let done = 0;
    for (const item of items) {
      if (stop.current) break;
      setSelected(item.key);
      setProgress({ label: `正在${verbs[action]}${item.label}（${done + 1}/${items.length}）`, percent: Math.floor(done / items.length * 100) });
      await chapterAction(action, item.key);
      done += 1;
    }
    return done;
  }

  async function runBatch(action: ChapterAction) {
    const count = batchChapters(action).length;
    const impact = action === 'polish' ? '新内容会逐章替换原文。' : action === 'generate' ? '已写章节会保留。' : '空白章节会跳过。';
    if (!count || !await confirm({
      title: batchLabels[action] + '？',
      description: `${impact}将调用模型 ${count} 次，可能产生费用。每章完成后立即保存。`,
      confirmLabel: `开始${verbs[action]} ${count} 章`, cancelLabel: '取消',
    })) return;
    void run(batchLabels[action], async () => {
      const done = await processChapters(action);
      success(`${stop.current ? '已停止，' : ''}已${verbs[action]} ${done} 章`);
    }, true);
  }

  function extract() {
    void run('正在提取章节', async () => {
      const previous = latest().proposalModules;
      const result = await api.saveWorkspace({ ...payload('proposal'), panel: 'proposal', extractMissingChapters: true });
      apply(result);
      const added = chapters.filter(({ key }) => !previous[key].trim() && result.proposalModules[key].trim());
      if (added.length) {
        setSelected(added[0].key);
        setEditorRevision(value => value + 1);
        success(`已从整稿提取 ${added.length} 章`);
      }
    });
  }

  async function merge() {
    if (!await flush()) return;
    const draft = latest().outputs.proposal;
    const count = batchChapters('check').length;
    if (!count) return;
    if (draft.trim() && !await confirm({
      title: '用已写章节替换整稿？',
      description: `将用 ${count} 个章节替换现有 ${draft.length} 字的整稿。未写的章节会跳过，整稿中单独修改的内容将丢失。`,
      confirmLabel: '替换整稿', cancelLabel: '保留整稿', danger: true,
    })) return;
    void run('正在合并章节', async () => {
      apply(await api.combineProposalModules());
      if (stillHere()) setView('draft');
      success('已合并到整稿');
    });
  }

  async function checkProposalFinalReview() {
    apply(await api.generateProposalFinalReview(payload('proposal')));
  }

  function review(kind: 'quality' | 'final', retry = false) {
    void run(kind === 'quality' ? '正在进行八维检测' : '正在检查整稿', async () => {
      if (kind === 'final') {
        if (retry || !latest().proposalFinalReview.report) await checkProposalFinalReview();
      } else if (retry || !qualityReport(latest())) {
        if (!latest().outputs.proposal.trim() && !latest().inputs['review-defense'].materialText.trim()
          && !latest().inputs['review-defense'].taskText.trim()) throw new Error('请先撰写申报书或补充待评审材料。');
        apply(await api.generateQualityReview(payload('review-defense')));
      }
      if (stillHere()) setDialog(kind);
    });
  }

  async function word(kind: GrantWordKind) {
    const message = await exportGrantWord(kind, panel, latest(), setProgress, chapterView ? selected : undefined);
    if (message) success(message);
  }

  function exportWord(kind: GrantWordKind) {
    void run('正在导出 Word', () => word(kind));
  }

  function openFields() {
    void run('正在提取申报字段', async () => {
      setFields((await api.getFormFields()).mapping);
      if (stillHere()) setDialog('fill');
    });
  }

  function fill(action: FillAction) {
    void run(action === 'import' ? '正在读取模板' : '正在导出', async () => {
      if (action === 'template' || action === 'fields') return word(action);
      if (action === 'import') {
        const result = await api.importProposalTemplate();
        if (!result.success && result.message === '已取消选择') return;
        if (!result.success) throw new Error(result.message || '模板导入失败');
        apply(result.state);
        success(result.message || '模板已导入');
        return;
      }
      const result = action === 'filled' ? await api.exportFilledProposalTemplate() : await api.exportFormFields();
      if (result.canceled) return;
      if (!result.success) throw new Error(result.message || '导出失败');
      apply(result.state);
      success(result.message || '已导出');
    });
  }

  async function clearProject() {
    if (!await confirm({
      title: '清空当前课题？', description: `“${state.projectName}”的档案、材料和全部文稿将被清空，无法撤销。其他课题不受影响。`,
      danger: true, confirmLabel: '确认清空', cancelLabel: '取消',
    })) return;
    void run('正在清空当前课题', async () => {
      apply((await api.clear()).state);
      setSelected('project_name');
      setView('brief');
      setPlan(undefined);
      setAgentMessage('');
      navigate('diagnosis');
      success('已清空当前课题');
    });
  }

  function planNext() {
    void run('正在检查课题进度', async () => {
      setAgentMessage('');
      setPlan(await window.yibiao!.agent.runShadow({
        goal: '检查课题进度，建议下一步操作',
        context: { workflowKind: 'grant-application', projectId: latest().projectId },
      }));
    });
  }

  async function generateMissingProposalModules() {
    await processChapters('generate');
  }

  async function executePlan() {
    const action = plan?.shadowEvaluation?.agentAction || '';
    const destinations: Record<string, Panel> = {
      'complete-diagnosis-input': 'diagnosis', 'complete-topic-input': 'topic-policy',
      'complete-proposal-input': 'proposal', 'complete-review-input': 'review-defense', 'review-and-export': 'review-defense',
    };
    if (destinations[action]) {
      navigate(destinations[action]);
      setPlan(undefined);
      return;
    }
    const stages: Record<string, Panel> = { 'generate-diagnosis': 'diagnosis', 'generate-topic': 'topic-policy', 'generate-review-defense': 'review-defense' };
    const multiple = action === 'generate-proposal-modules';
    const stage = stages[action] || 'proposal';
    if (!multiple && !stages[action] && action !== 'check-final-proposal') return;
    if (!await confirm({
      title: '确认执行 Agent 建议', description: `${plan?.recommendation || ''}预计调用模型 ${multiple ? batchChapters('generate').length : 1} 次，可能产生费用。`,
      confirmLabel: '确认执行', cancelLabel: '取消',
    })) return;
    void run('正在执行建议', async () => {
      setPlan(undefined);
      if (multiple) await generateMissingProposalModules();
      else if (action === 'check-final-proposal') await checkProposalFinalReview();
      else {
        if (hasOutput(latest(), stage)) throw new Error('该阶段已有正文，请重新规划。');
        apply(await api.generate({ ...payload(stage), panel: stage }));
      }
      if (stillHere()) {
        navigate(stage);
        setView(multiple ? 'chapters' : 'draft');
      }
      success(stop.current ? '已暂停' : '课题进度已更新');
    }, multiple);
  }

  async function continuous() {
    if (!state.profile.direction && !state.profile.sourceNotes) {
      setDialog('profile');
      showToast('请先补充研究方向或研究基础。', 'info');
      return;
    }
    if (!await confirm({
      title: '连续完成课题申报？',
      description: '按顺序补齐诊断、选题、申报书章节、整稿检查和答辩稿。可能多次调用模型并产生费用，缺少阶段要求时会暂停。导出由你决定。',
      confirmLabel: '开始连续执行', cancelLabel: '取消',
    })) return;
    void run('正在核对申报进度', async () => {
      setPlan(undefined);
      setAgentMessage('');
      for (const stage of panelOrder) {
        if (stop.current) break;
        if (stage !== 'proposal' && hasOutput(latest(), stage)) continue;
        const input = latest().inputs[stage];
        const standalone = stage === 'proposal' && latest().proposalIndependent;
        if (!input.taskText.trim() && !input.materialText.trim() && !standalone && !hasOutput(latest(), stage)) {
          const message = `请补充“${panelCopy[stage].label}”的要求或材料，再继续执行。`;
          setAgentMessage(message);
          showToast(message, 'info');
          if (stillHere()) navigate(stage);
          return;
        }
        if (stage === 'proposal') {
          if (!standalone) await generateMissingProposalModules();
          if (stop.current) break;
          if (!latest().proposalFinalReview.report) {
            setProgress({ label: '正在检查整稿' });
            await checkProposalFinalReview();
          }
        } else {
          setProgress({ label: `正在生成${panelCopy[stage].result}` });
          apply(await api.generate({ panel: stage, ...payload(stage) }));
        }
      }
      if (!alive.current) return;
      const message = stop.current ? '已暂停，完成的内容已保存。' : '各阶段已完成，请核对成果后导出。';
      setAgentMessage(message);
      success(message);
      if (!stop.current && stillHere()) { navigate('review-defense'); setView('draft'); }
    }, true);
  }

  const exportActions: MenuAction[] = [
    { label: chapterView ? '当前章节 Word' : '当前正文 Word', disabled: chapterView ? !currentChapter.trim() : !hasDraft, run: () => exportWord('current') },
    { label: '全部阶段 Word', disabled: !panelOrder.some(key => hasOutput(state, key)), run: () => exportWord('all') },
    { label: '申报书定稿包 Word', disabled: !state.outputs.proposal.trim(), run: () => exportWord('final') },
    { label: '项目备份 JSON', run: () => void run('正在备份课题', async () => {
      const result = await api.exportWorkspaceJson();
      if (result.canceled) return;
      if (!result.success) throw new Error(result.message);
      success('课题项目已备份');
    }) },
  ];
  const menuActions: MenuAction[] = [
    ...(isProposal ? [{ label: '分章插图设置', run: () => setDialog('visuals') }] : []),
    ...(chapterView ? [{ label: '模板填报', run: openFields }] : []),
    { label: '申报流程与预检', run: () => setDialog('guide') },
    { label: '清空当前课题', run: clearProject, danger: true },
  ];
  const status = <div className="ga-line ga-state" data-status={saveStatus} role="status">
    {saveStatus === 'saved' && <><CheckIcon aria-hidden />{hasContent ? '已保存' : '自动保存'}</>}
    {saveStatus === 'saving' && '保存中…'}
    {(saveStatus === 'pending' || saveStatus === 'failed') &&
      <button type="button" className="ga-tool ga-save" onClick={() => void flush()} disabled={busy} aria-keyshortcuts="Control+S Meta+S">
        {saveStatus === 'failed' ? '保存失败，重试' : '保存'}
      </button>}
  </div>;
  const stageTools = <>
    {isProposal && <>
      <button type="button" className="ga-tool ga-chapter-entry" disabled={busy} onClick={() => void changeView('chapters')}>
        <RowsIcon aria-hidden />分章撰写
      </button>
      <button type="button" className="ga-tool" disabled={busy} onClick={openFields}><FileTextIcon aria-hidden />模板填报</button>
    </>}
    {isReview && <button type="button" className="ga-tool" disabled={busy} onClick={() => review('quality')}>
      <ReaderIcon aria-hidden />{quality ? '八维检测报告' : '八维检测'}
    </button>}
  </>;
  const adjust = <button type="button" className="ga-tool ga-accent" disabled={busy} onClick={() => void changeView('brief')}>
    调整要求
  </button>;
  const report = dialog === 'final' ? { title: '整稿检查报告', text: finalReport }
    : dialog === 'quality' ? { title: '八维检测报告', text: quality }
    : dialog === 'chapter' ? { title: chapter.label + '检查报告', text: chapterReport.report } : undefined;
  const progressLine = progress || (task && { label: task.message, percent: undefined });

  return <div className="ga-desk">
    <header className="ga-project">
      <button type="button" className="ga-tool ga-back" aria-label="返回课题项目" title="返回课题项目" onClick={() => onNavigate?.('grant-projects')}>
        <ArrowLeftIcon aria-hidden /><span>课题项目</span>
      </button>
      <h1 title={state.projectName}>{state.projectName}</h1>
      <div className="ga-line ga-auto">
        <button type="button" className="ga-tool" onClick={() => setDialog('profile')} disabled={busy}><ReaderIcon aria-hidden />课题档案</button>
        <GrantMenu label="导出" actions={exportActions} disabled={busy}><DownloadIcon aria-hidden />导出<ChevronDownIcon aria-hidden /></GrantMenu>
        <GrantMenu label="更多操作" actions={menuActions} disabled={busy}><DotsHorizontalIcon aria-hidden /></GrantMenu>
      </div>
    </header>

    <main className="ga-sheet">
      <nav className="ga-steps modern-grant-journey" aria-label="申报阶段">
        {panelOrder.map((key, index) => {
          const step = key === panel ? 'current' : hasOutput(state, key) ? 'done' : undefined;
          return <button key={key} type="button" className={panel === key ? 'is-active' : ''}
            aria-current={panel === key ? 'step' : undefined} onClick={() => navigate(key)}>
            <span className="yb-step-number" data-state={step}>
              {step === 'done' ? <CheckIcon aria-label="已有成果" /> : index + 1}
            </span>
            {panelCopy[key].label}
          </button>;
        })}
      </nav>
      {progressLine && !dialog && <div className="ga-progress">
        <BusinessTaskProgress label={progressLine.label} percent={progressLine.percent} status="active" />
        {batch && <button type="button" className="secondary-action" disabled={batch === 'stopping'} onClick={() => {
          stop.current = true;
          setBatch('stopping');
        }}>{batch === 'running' ? '完成当前项后停止' : '正在停止…'}</button>}
      </div>}

      {view === 'brief' && <GrantBrief key={panel} state={state} panel={panel} disabled={busy} hasDraft={hasDraft}
        onChange={patch => edit(panel, patch)} onImport={importMaterial} status={status} tools={stageTools}
        onGenerate={generate} onDraft={() => void changeView('draft')} />}

      {view === 'draft' && <>
        <GrantEditor key={panel} title={copy.result} disabled={busy} value={state.outputs[panel]} onChange={output => edit(panel, { output })}
          modules={isProposal ? state.proposalModules : undefined} onCopy={() => void copyText(state.outputs[panel])} tools={adjust} />
        <footer className="ga-footer">
          {status}
          <span className="ga-muted ga-count"><span className="yb-figure">{state.outputs[panel].trim().length.toLocaleString('zh-CN')}</span> 字</span>
          <div className="ga-line ga-auto">
            {stageTools}
            {isProposal && <button type="button" className="secondary-action" disabled={busy || !hasDraft} onClick={() => review('final')}>
              {finalReport && !dirty ? '整稿检查报告' : '检查整稿'}
            </button>}
            {next ? <button className="primary-action ga-next" type="button" disabled={busy || !hasDraft} onClick={() => navigate(next)}>
              {panelCopy[next].label}<ArrowRightIcon aria-hidden />
            </button> : <button className="primary-action" type="button" disabled={busy || !hasDraft} onClick={() => exportWord('current')}>
              导出答辩稿
            </button>}
          </div>
        </footer>
      </>}

      {chapterView && <section className="ga-chapter-work">
        <ChapterList state={state} selected={selected} disabled={busy} onSelect={async key => { if (await flush()) setSelected(key); }} />
        <div className="ga-chapter-content">
          <GrantEditor key={selected + editorRevision} title={chapter.label} value={currentChapter} disabled={busy}
            placeholder={`写下${chapter.hint}，也可以点击“生成本章”。`} onChange={content => editChapter(selected, content)}
            onCopy={() => void copyText(currentChapter)} tools={<>
              <button type="button" className="ga-tool ga-accent" disabled={busy} onClick={async () => {
                if (await flush() && stillHere()) setView(hasOutput(latest(), 'proposal') ? 'draft' : 'brief');
              }}><ArrowLeftIcon aria-hidden />返回整稿</button>
              <GrantMenu label="批量处理" disabled={busy} actions={[
                ...(separate && chapterCount && chapterCount < chapters.length ? [{ label: '从整稿补齐空白章节', run: extract }] : []),
                ...(['generate', 'check', 'polish'] as const).map(action => {
                  const count = action === 'generate' ? chapters.length - chapterCount : chapterCount;
                  return { label: batchLabels[action], count, run: () => void runBatch(action), disabled: !count };
                }),
              ]}>批量处理<ChevronDownIcon aria-hidden /></GrantMenu>
            </>}>
            {separate && <div className="ga-separate">
              {chapterCount ? <>
                <span>分章修改单独保存，合并后才会更新整稿。</span>
                <button type="button" className="ga-tool ga-accent" disabled={busy} onClick={merge}>合并到整稿</button>
              </> : <>
                <span>已有整稿，可以按标题提取章节。</span>
                <button type="button" className="ga-tool ga-accent" disabled={busy} onClick={extract}>从整稿提取</button>
              </>}
            </div>}
          </GrantEditor>
          <footer className="ga-footer">
            {status}
            <span className="ga-muted ga-count"><span className="yb-figure">{currentChapter.trim().length.toLocaleString('zh-CN')}</span> 字</span>
            <div className="ga-line ga-auto">
              <button type="button" className="ga-tool" disabled={busy || !currentChapter.trim()} onClick={() => {
                if (chapterReport.report && !dirty) setDialog('chapter');
                else void runChapter('check');
              }}>{chapterReport.report && !dirty ? '检查报告' : '检查本章'}</button>
              <button type="button" className="secondary-action" disabled={busy || !currentChapter.trim()} onClick={() => void runChapter('polish')}>润色本章</button>
              <button type="button" className="primary-action" disabled={busy} onClick={() => void runChapter('generate')}>
                {currentChapter.trim() ? '重新生成' : '生成本章'}
              </button>
            </div>
          </footer>
        </div>
      </section>}
    </main>

    {agentEnabled && <AgentFloatingPanel label="课题申报 Agent" className="ga-agent">
      <strong>课题申报助手</strong>
      <p>{!agentMessage && plan?.recommendation && <span className="yb-indicator" data-tone="accent">建议</span>}
        {agentMessage || plan?.recommendation || '可以先查看建议，也可以连续补齐未完成的阶段。'}</p>
      <div className="ga-line">
        <button type="button" className="secondary-action" disabled={busy} onClick={planNext}>{plan ? '重新规划' : '规划下一步'}</button>
        {plan?.shadowEvaluation?.agentAction && plan.shadowEvaluation.agentAction !== 'wait-active-task' &&
          <button type="button" className="primary-action" disabled={busy} onClick={executePlan}>执行建议</button>}
        {!batch && <button type="button" className="secondary-action" disabled={busy} onClick={continuous}>连续执行</button>}
      </div>
    </AgentFloatingPanel>}

    {dialog === 'profile' && <GrantProfileForm profile={state.profile} busy={busy} onCancel={close} onSave={profile => {
      void run('正在保存档案', async () => {
        apply(await api.saveWorkspace({ ...payload(panel), panel, profile }));
        close();
        success('课题档案已保存');
      });
    }} />}
    {dialog === 'guide' && <GrantGuide panel={panel} close={close} />}
    {dialog === 'visuals' && <GrantVisualDialog close={close} progress={progress} settings={state.proposalVisualSettings}
      onSave={settings => void run('正在保存插图设置', async () => {
        apply(await api.saveProposalVisualSettings({ projectId: state.projectId, settings }));
        close();
        success('插图设置已保存');
      })} />}
    {dialog === 'fill' && fields && <GrantFillDialog fields={fields} state={state} progress={progress} close={close} onAction={fill} onCopy={copyText} />}
    {report && <GrantReport {...report} progress={progress} close={close} onCopy={() => void copyText(report.text)}>
      {dialog === 'quality' && <button type="button" className="secondary-action" disabled={busy} onClick={() => exportWord('quality')}>导出报告</button>}
      <button type="button" className="secondary-action" disabled={busy} onClick={() => {
        if (dialog === 'chapter') void runChapter('check');
        else if (dialog === 'final' || dialog === 'quality') review(dialog, true);
      }}>重新检查</button>
    </GrantReport>}
  </div>;
}
