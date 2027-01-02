import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, CheckIcon, FileTextIcon, MagnifyingGlassIcon, Pencil2Icon } from '@radix-ui/react-icons';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import { useToast } from '../../../shared/ui/ToastProvider';
import { errorMessage, patentApi, resumeSection, type Navigate, type PatentSection, type WorkSection } from '../model/patentWorkflow';
import { usePatentWorkspace } from '../hooks/usePatentWorkspace';
import type { PatentGenerationState } from '../types';
import { PatentMenu, PatentNotice, PatentProgress } from '../components/PatentElements';
import PatentMining from '../components/PatentMining';
import PatentDisclosure from '../components/PatentDocument';
import { PatentRevision, PatentPriorArt } from '../components/PatentTools';
import PatentDialogs from '../components/PatentDialogs';
import PatentAgent from '../components/PatentAgent';
import PatentProjectsPage from './PatentProjectsPage';
import '../patentGeneration.css';

interface Props { section: PatentSection; onNavigate: Navigate }
interface SessionProps extends Props { section: WorkSection; initial?: PatentGenerationState }

function Workbench({ section, onNavigate, state, update }: SessionProps & {
  state: PatentGenerationState; update: (state: PatentGenerationState) => void;
}) {
  const w = usePatentWorkspace(state, section, update, onNavigate);
  const name = state.caseInfo.caseName || state.project?.name || '未命名案件';
  const [dismissed, setDismissed] = useState('');
  const failed = state.task?.status === 'error' && state.task.type === section && state.task.task_id !== dismissed;
  return <main className="pt-workspace" data-section={section}>
    <header className="pt-head">
      <button type="button" className="pt-btn pt-back" onClick={() => onNavigate('patent-projects')}><ArrowLeftIcon />专利项目</button>
      <h1 className="pt-ellipsis pt-push" title={name}>{name}</h1>
      <button className="pt-btn pt-case-trigger" disabled={w.busy || w.editing} onClick={() => w.open('case')}><FileTextIcon />案件信息</button>
      <PatentMenu label="项目更多操作" items={[
        { label: '使用说明', onSelect: () => w.open('help') },
        { label: '项目资料', onSelect: () => w.open('files'), disabled: !state.project },
        { label: '版本记录', onSelect: () => w.open('versions'), disabled: !state.disclosureDrafts.length },
        { label: '任务记录', onSelect: () => w.open('records'), disabled: !state.task },
        { label: '重置案件', onSelect: w.reset, disabled: w.busy || w.editing || w.paused, danger: true },
      ]} />
    </header>
    <div className="pt-paper pt-body">
      <nav className="pt-steps" aria-label="专利工作流程">
        <button aria-label="专利挖掘" aria-current={section === 'patent-mining' ? 'step' : undefined} onClick={() => onNavigate('patent-mining')}>
          <span className="yb-step-number" aria-hidden data-state={section === 'patent-mining' ? 'current' : w.point ? 'done' : undefined}>
            {w.point && section !== 'patent-mining' ? <CheckIcon /> : 1}
          </span>专利挖掘
        </button>
        <button aria-label="技术交底书" aria-current={section === 'patent-disclosure' ? 'step' : undefined} onClick={() => onNavigate('patent-disclosure')}>
          <span className="yb-step-number" aria-hidden data-state={section === 'patent-disclosure' ? 'current' : w.draft ? 'done' : undefined}>
            {w.draft && section !== 'patent-disclosure' ? <CheckIcon /> : 2}
          </span>技术交底书
        </button>
        <small className="pt-right">选做</small>
        <button aria-label="查新分析" aria-current={section === 'patent-prior-art' ? 'page' : undefined} onClick={() => onNavigate('patent-prior-art')}>
          <MagnifyingGlassIcon />查新分析
        </button>
        <button aria-label="修订版本" aria-current={section === 'patent-iteration' ? 'page' : undefined} onClick={() => onNavigate('patent-iteration')}>
          <Pencil2Icon />修订版本
        </button>
      </nav>
      <PatentProgress workspace={w} />
      {!w.panel && (w.error || failed) && <PatentNotice danger dismiss={() => {
        if (failed && state.task) setDismissed(state.task.task_id);
        w.setError('');
      }}>
        {w.error || state.task?.error || state.task?.message}
        {failed && <button className="pt-link" onClick={() => w.open('records')}>任务记录</button>}
      </PatentNotice>}
      {section === 'patent-mining' && <PatentMining workspace={w} />}
      {section === 'patent-disclosure' && <PatentDisclosure workspace={w} />}
      {section === 'patent-prior-art' && <PatentPriorArt workspace={w} />}
      {section === 'patent-iteration' && <PatentRevision workspace={w} />}
    </div>
    <PatentAgent workspace={w} />
    <PatentDialogs workspace={w} />
  </main>;
}

function PatentSession({ section, onNavigate, initial }: SessionProps) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const navigate = useRef(onNavigate);
  const previousCase = useRef(initial?.caseId);
  const { showToast } = useToast();
  navigate.current = onNavigate;

  // 重置会先推送新案件，旧工作区随后卸载。由保留的会话负责返回第一步。
  useEffect(() => {
    if (!state) return;
    if (previousCase.current && previousCase.current !== state.caseId && state.stage === 'setup') {
      navigate.current('patent-mining');
      showToast('案件已重置', 'success');
    }
    previousCase.current = state.caseId;
  }, [state, showToast]);

  const update = useCallback((value: PatentGenerationState) => {
    setState(current => current?.caseId === value.caseId && current.updated_at > value.updated_at ? current : value);
  }, []);

  useEffect(() => {
    let active = true;
    let received = false;
    let unsubscribe: (() => void) | undefined;
    async function load() {
      const api = patentApi();
      unsubscribe = api.onEvent(value => {
        if (!active) return;
        received = true;
        update(value);
      });
      // 新建、进入项目时 IPC 已返回完整案件。只有外部直达或刷新窗口才需要重新读取。
      if (initial && !reload) return;
      const value = await api.loadState();
      if (active && !received) update(value);
    }
    setError('');
    void load().catch(reason => {
      if (!active || received) return;
      const message = errorMessage(reason);
      if (message.includes('请先创建或进入一个专利项目')) navigate.current('patent-projects');
      else setError(message);
    });
    return () => { active = false; unsubscribe?.(); };
  }, [initial, reload, update]);

  if (error) return <WorkspaceLoadError message={error} onRetry={() => setReload(count => count + 1)} />;
  if (!state) return <WorkspaceLoading title="正在读取专利案件" />;
  return <Workbench key={state.caseId} section={section} onNavigate={onNavigate} state={state} update={update} />;
}

export default function PatentGenerationPage({ section, onNavigate }: Props) {
  const pending = useRef<PatentGenerationState | undefined>(undefined);
  useEffect(() => { if (section === 'patent-projects') pending.current = undefined; }, [section]);
  if (section === 'patent-projects') return <PatentProjectsPage onEnter={value => {
    pending.current = value;
    onNavigate(resumeSection(value));
  }} />;
  return <PatentSession section={section} onNavigate={onNavigate} initial={pending.current} />;
}
