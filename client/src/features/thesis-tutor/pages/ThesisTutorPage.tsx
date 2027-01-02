import { useState } from 'react';
import {
  ArchiveIcon, ClockIcon, DotsHorizontalIcon, DownloadIcon, FileTextIcon, InfoCircledIcon,
  LockClosedIcon, ReaderIcon, TrashIcon, UploadIcon, CheckCircledIcon, Cross2Icon,
} from '@radix-ui/react-icons';
import type { SectionId } from '../../../shared/types/navigation';
import { thesisGroupFor, thesisSection } from '../../../shared/thesisNavigation';
import { useAppDialog } from '../../../shared/ui';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useToast } from '../../../shared/ui/ToastProvider';
import { getPaper, useThesisTutorLifecycle } from '../hooks/useThesisTutorLifecycle';
import { useThesisTutorOperations } from '../hooks/useThesisTutorOperations';
import { buildDataPreflight, buildDraftingPreflight, panelCopy } from '../model/thesisTutorPageModel';
import { ActionMenu, type Tool, type ToolProps } from '../components/ThesisTutorParts';
import { Generating, ThesisTutorWorkspace, type View } from '../components/ThesisTutorWorkspace';
import { EvidenceChecks, Preflight, ThesisHelp } from '../components/ThesisTutorChecks';
import { ThesisTutorProfilePanel } from '../components/ThesisTutorProfilePanel';
import { ThesisTutorLibrary } from '../components/ThesisTutorLibrary';
import { ThesisTutorHistory } from '../components/ThesisTutorHistory';
import { ChartTemplates, ThesisTutorMaterials } from '../components/ThesisTutorMaterials';
import { ThesisTutorAssistant } from '../components/ThesisTutorAssistant';
import type { ThesisTutorPanel, ThesisTutorState } from '../types';
import '../thesisTutor.css';

export type ThesisTutorInitialPanel = ThesisTutorPanel;
interface PageProps {
  activePanel: ThesisTutorPanel;
  onNavigate: (section: SectionId) => void;
}

export default function ThesisTutorPage(props: PageProps) {
  const lifecycle = useThesisTutorLifecycle();
  if (lifecycle.loadError) return <WorkspaceLoadError message={lifecycle.loadError} onRetry={lifecycle.retryLoad} />;
  if (!lifecycle.state) return <WorkspaceLoading title="正在读取论文" />;
  return <ThesisDesk {...props} {...lifecycle} state={lifecycle.state} />;
}

function ThesisDesk({ activePanel: panel, onNavigate, state, run, status, operation, edit, flush, modelMissing }:
  PageProps & ReturnType<typeof useThesisTutorLifecycle> & { state: ThesisTutorState }) {
  const [tool, setTool] = useState<Tool>();
  const [views, setViews] = useState<Record<string, View>>({});
  const [dismissed, dismiss] = useState('');
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const { key, draft } = getPaper(state, panel);
  const view = views[key] || (draft.trim() ? 'preview' : 'request');
  const changeView = (next: View, id = key) => setViews(old => ({ ...old, [id]: next }));
  const { profile, task } = state;
  const busy = Boolean(operation) || task?.status === 'running';
  const close = () => setTool(undefined);
  const go = (next: ThesisTutorPanel) => {
    close();
    if (next !== panel) onNavigate(thesisSection(next));
  };
  const { word, backup, progress, replace } = useThesisTutorOperations(run, panel, next => {
    setViews({});
    go(next);
  });

  async function generate(target = panel) {
    if (busy) return false;
    const paper = getPaper(state, target);
    if (modelMissing) {
      if (await confirm({ title: '需要配置文本模型', description: '在设置中填写模型地址、密钥和名称后即可生成。也可以先手动撰写。',
        confirmLabel: '前往设置', cancelLabel: '留在本页' })) onNavigate('settings');
      return false;
    }
    if (paper.draft.trim() && !await confirm({ title: '重新生成工作稿？', description: '生成成功后会替换当前工作稿，原稿将保留在历史版本中。',
      confirmLabel: '重新生成' })) return false;
    if (target === 'data' && buildDataPreflight(state).tone !== 'ready') {
      showToast('数据尚不完整，将优先检查可用性和分析方法', 'info');
    }
    if (target === 'drafting' && buildDraftingPreflight({ ...state, activeChapter: getPaper(state, 'writing').chapter || null }).tone !== 'ready') {
      showToast('材料尚不完整，初稿中会标出需要补充或核验的内容', 'info');
    }
    const ok = await run(`正在生成${panelCopy[target].label}`, (api, current) => api.generate({
      panel: target, profile: current.profile, userInput: getPaper(current, target).input, sourceText: current.sourceText,
    }), `${panelCopy[target].resultTitle}已生成`);
    if (ok) changeView('preview', paper.key);
    return ok;
  }

  const props: ToolProps = { panel, state, run, busy, close, open: setTool, go };
  const collection = panel === 'writing' || panel === 'drafting' ? 'chapters' :
    panel === 'format' ? 'checkItems' : panel === 'review' ? 'feedbackItems' : 'references';
  const hasDraft = Boolean(draft.trim());
  const group = thesisGroupFor(panel);
  const archives = [
    { label: '项目包 ZIP', icon: <ArchiveIcon />, divider: true, disabled: busy, action: () => void backup(true) },
    { label: '论文备份 JSON', icon: <DownloadIcon />, disabled: busy, action: () => void backup(false) },
  ];
  const error = task?.status === 'error' && task.id !== dismissed && task.type === panel && !operation;
  return <div className="tt-page">
    <section className="tt-paper" aria-label="论文工作区">
      <header className="tt-bar tt-row">
        <h1 className="sr-only">{profile.title || '论文导师'} · {panelCopy[panel].label}</h1>
        <nav className="tt-stages tt-row" aria-label={group.label}>
          {group.panels.map(id => {
            const paper = getPaper(state, id);
            const hint = paper.draft ? '已有工作稿' : paper.input ? '已填要求' : '';
            return <button type="button" key={id} className="tt-stage" data-panel={id} onClick={() => go(id)}
              aria-current={panel === id ? 'page' : undefined} title={hint ? `${panelCopy[id].label} · ${hint}` : undefined}>
              {panelCopy[id].label}{hint && id !== panel && <i aria-label={hint} role="img">{paper.draft && <CheckCircledIcon />}</i>}
            </button>;
          })}
        </nav>
        <nav aria-label="论文工具" className="tt-tools tt-row">
          {profile.title && <small className="tt-ellipsis tt-paper-name" title={profile.title}>{profile.title}</small>}
          <button type="button" className="tt-btn tt-profile" aria-label="论文档案"
            title={profile.title ? `论文档案 · ${profile.title}` : '论文档案'} disabled={busy} onClick={() => setTool({ kind: 'profile' })}>
            {state.profileLocked ? <LockClosedIcon /> : <FileTextIcon />}<span>论文档案</span>
          </button>
          <button type="button" className="tt-btn" aria-label="资料库" title="资料库" disabled={busy} onClick={() => setTool({ kind: 'library', collection })}>
            <ReaderIcon /><span>资料库</span>
          </button>
          {hasDraft && <ActionMenu label="导出" disabled={busy} items={[
            { label: '工作稿 Word', icon: <FileTextIcon />, action: () => void word(false) },
            { label: '含资料的报告 Word', icon: <ReaderIcon />, action: () => void word(true) },
            ...archives,
          ]}><DownloadIcon /><span>导出</span></ActionMenu>}
          <ActionMenu label="更多操作" className="tt-icon" arrow={false} items={[
            { label: '历史版本', icon: <ClockIcon />, disabled: busy, action: () => setTool({ kind: 'history' }) },
            { label: '参考材料', icon: <FileTextIcon />, disabled: busy, action: () => setTool({ kind: 'materials' }) },
            { label: '写作检查', icon: <CheckCircledIcon />, disabled: busy, action: () => setTool({ kind: 'preflight' }) },
            { label: '使用说明', icon: <InfoCircledIcon />, action: () => setTool({ kind: 'help' }) },
            ...(hasDraft ? [] : archives),
            { label: '导入备份或项目包', icon: <UploadIcon />, divider: true, disabled: busy, action: () => void replace(false) },
            { label: '清空论文工作区', icon: <TrashIcon />, danger: true, disabled: busy, action: () => void replace(true) },
          ]}><DotsHorizontalIcon /></ActionMenu>
        </nav>
      </header>
      {(busy || error) && <div className="tt-activity" role={error ? 'alert' : 'status'}>
        {progress ? <BusinessTaskProgress label={progress.message} percent={progress.progress} /> :
          task?.status === 'running' ? <Generating task={task} /> : error ? <>
            <span>{task.message}</span><button type="button" className="tt-btn tt-icon" aria-label="关闭提示"
              onClick={() => dismiss(task.id)}><Cross2Icon /></button>
          </> : operation}
      </div>}
      <ThesisTutorWorkspace {...props} key={key} view={view} changeView={changeView} edit={changes => edit(panel, changes)}
        generate={() => generate()} status={status} flush={flush} exportWord={() => void word(false)} />
    </section>
    {tool?.kind === 'profile' && <ThesisTutorProfilePanel {...props} {...tool} />}
    {tool?.kind === 'library' && <ThesisTutorLibrary {...props} {...tool} />}
    {tool?.kind === 'materials' && <ThesisTutorMaterials {...props} />}
    {tool?.kind === 'templates' && <ChartTemplates {...props} showPaper={() => changeView('preview')} />}
    {tool?.kind === 'history' && <ThesisTutorHistory {...props} restoreView={(item, chapterId) => {
      changeView('preview', chapterId ? `writing:${chapterId}` : item.panel);
      go(item.panel);
    }} />}
    {tool?.kind === 'preflight' && <Preflight {...props} />}
    {tool?.kind === 'evidence' && <EvidenceChecks {...props} />}
    {tool?.kind === 'help' && <ThesisHelp {...props} />}
    <ThesisTutorAssistant {...props} modelMissing={modelMissing} generate={generate} modal={Boolean(tool)} />
  </div>;
}
