import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftIcon, ChevronDownIcon, Cross2Icon, DownloadIcon, FileTextIcon, InfoCircledIcon, ResetIcon, TrashIcon,
} from '@radix-ui/react-icons';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';
import { ProjectDirectory, ProjectMenu } from '../components/ProjectManagementShell';
import ProjectProfileDialog from '../components/ProjectManagementProfileFields';
import { ProjectStage, StageGuide, StageNavigation, type StageView } from '../components/ProjectManagementPageParts';
import ProjectAssistant from '../components/ProjectAssistant';
import { useProjectManagementLifecycle, useProjectDirectory } from '../hooks/useProjectManagementLifecycle';
import { useProjectManagementWorkspaceState } from '../hooks/useProjectManagementWorkspaceState';
import { useProjectManagementModuleOperations } from '../hooks/useProjectManagementModuleOperations';
import { useProjectManagementExport } from '../hooks/useProjectManagementExport';
import { isModuleId, modules, projectManagementOpenWorkbenchKey } from '../model/projectManagementPageModel';
import type { ProjectManagementState, ProjectModuleId } from '../types';
import '../projectManagement.css';

interface Selection {
  id: ProjectModuleId;
  view?: StageView;
}

interface WorkbenchProps {
  initial: ProjectManagementState;
  selection?: Selection;
  onBack: (stage?: ProjectModuleId) => void;
  onRemove: (name: string) => Promise<boolean>;
}

function ProjectWorkbench({ initial, selection, onBack, onRemove }: WorkbenchProps) {
  const { showToast } = useToast();
  const workspace = useProjectManagementWorkspaceState(initial);
  const { state, change, saveProfile, flush, leave, status } = workspace;
  const { profile, task } = state;
  const [current, setCurrent] = useState<Selection>(selection || { id: isModuleId(task?.type) && task?.status === 'running' ? task.type : 'planning' });
  const [dialog, setDialog] = useState<'profile' | 'guide'>();
  const [dismissed, setDismissed] = useState('');
  const taskError = task?.status === 'error' && task.type === current.id && task.id !== dismissed
    ? toChineseErrorMessage(task.message, '上次生成未完成，请检查材料后重试。') : '';
  const active = modules.find(m => m.id === current.id)!;
  const name = profile.projectName || '未命名项目';
  const { generate, starting, busy, clear } = useProjectManagementModuleOperations(workspace);
  const completed = new Set<ProjectModuleId>();
  const moduleResults: Record<string, string> = {};
  for (const { id } of modules) {
    const value = state[`${id}Result`];
    moduleResults[id] = value;
    if (value.trim()) completed.add(id);
  }
  const { exportProgress, exporting, exportModuleWord, exportAllProjectManagementWord } =
    useProjectManagementExport({ profile, moduleResults, showToast });

  const select = useCallback((id: ProjectModuleId, view?: StageView) => {
    setCurrent(previous => previous.id === id && !view ? previous : { id, view });
  }, []);

  const generateAndPreview = useCallback(async (id: ProjectModuleId) => {
    const success = await generate(id);
    if (success) setCurrent(previous => previous.id === id ? { id, view: 'preview' } : previous);
    return success;
  }, [generate]);

  async function back() {
    if (await leave()) onBack(active.id);
  }

  async function exportWord(all: boolean) {
    if (!await flush()) return;
    if (all) await exportAllProjectManagementWord();
    else await exportModuleWord(active.id);
  }

  return <div className="pm-workbench">
    <header className="pm-toolbar">
      <button type="button" className="pm-tool pm-back" disabled={exporting} onClick={back}><ArrowLeftIcon />项目列表</button>
      <h1 title={name}>{name}</h1>
      <div className="pm-actions">
        <button className="pm-tool" type="button" aria-haspopup="dialog" disabled={busy} onClick={() => setDialog('profile')}>
          <FileTextIcon />项目档案
        </button>
        <ProjectMenu label="导出" disabled={busy || exporting || !completed.size} trigger={<><DownloadIcon />导出<ChevronDownIcon /></>}
          actions={[
            { label: '导出当前成果为 Word', disabled: !completed.has(active.id), run: () => void exportWord(false) },
            { label: '导出全部成果为 Word', run: () => void exportWord(true) },
          ]} />
        <ProjectMenu label="更多项目操作" actions={[
          { label: '阶段说明', icon: <InfoCircledIcon />, run: () => setDialog('guide') },
          { label: '清空项目内容', icon: <ResetIcon />, disabled: busy || exporting, run: async () => {
            if (await clear()) setCurrent({ id: 'planning' });
          } },
          { label: '删除项目', icon: <TrashIcon />, disabled: busy || exporting, danger: true, run: async () => {
            if (await flush() && await onRemove(name)) onBack();
          } },
        ]} />
      </div>
    </header>
    <div className="pm-sheet pm-stage">
      <StageNavigation active={active} completed={completed} onSelect={select} />
      <section className="pm-content" aria-label={active.label}>
        {task?.status === 'running' && <BusinessTaskProgress label={task.message} percent={task.progress} status="active" />}
        {taskError && !busy && <div className="pm-task-error" role="status">
          <span title={taskError}>{taskError}</span>
          <button type="button" className="pm-tool" aria-label="关闭生成提示" onClick={() => setDismissed(task!.id)}><Cross2Icon /></button>
        </div>}
        {exporting && <BusinessTaskProgress label="正在导出 Word" percent={exportProgress?.progress} status="active" />}
        <ProjectStage key={active.id} stage={active} state={state} view={current.view} status={status} disabled={busy}
          generating={starting === active.id || (task?.status === 'running' && task.type === active.id)} onChange={change}
          onSelect={select} onGenerate={() => void generateAndPreview(active.id)} onRetry={flush} onView={view => select(active.id, view)} />
      </section>
    </div>
    {dialog === 'profile' && <ProjectProfileDialog profile={profile} onClose={() => setDialog(undefined)} onSubmit={saveProfile} />}
    {dialog === 'guide' && <StageGuide stage={active} onClose={() => setDialog(undefined)} />}
    <ProjectAssistant state={state} busy={busy || exporting || Boolean(dialog)} flush={flush} generate={generateAndPreview}
      onSelect={select} onOpenProfile={() => setDialog('profile')} onBack={back} />
  </div>;
}

export default function ProjectManagementPage() {
  const { showToast } = useToast();
  const [project, setProject] = useState<ProjectManagementState>();
  const { data, setData, refresh, error } = useProjectDirectory(!project);
  const [create, setCreate] = useState(false);
  const [selected, setSelected] = useState<Set<string>>();
  const selection = useRef<Selection | undefined>(undefined);
  const lastViewed = useRef(new Map<string, ProjectModuleId>());
  const { enterProject, createProject, removeProjects, busy } = useProjectManagementLifecycle(setProject, setData, () => {
    setSelected(undefined);
    refresh();
  });

  useEffect(() => {
    if (!data || project || busy) return;
    const request = window.sessionStorage.getItem(projectManagementOpenWorkbenchKey);
    if (!request) return;
    window.sessionStorage.removeItem(projectManagementOpenWorkbenchKey);
    const [id, stage] = request === '1' ? [data.activeProjectId] : request.split(':');
    const record = data.projects.find(item => item.id === id);
    if (!record) { showToast('项目已不存在，请重新选择', 'info'); return; }
    selection.current = isModuleId(stage) ? { id: stage, view: 'edit' } : undefined;
    void enterProject(id, record.isActive).then(ok => { if (!ok) selection.current = undefined; });
  }, [data, project, busy, enterProject, showToast]);

  if (project) return <ProjectWorkbench key={project.projectId} initial={project} selection={selection.current}
    onRemove={name => removeProjects([project.projectId], name)}
    onBack={stage => {
      if (stage) lastViewed.current.set(project.projectId, stage);
      else lastViewed.current.delete(project.projectId);
      setProject(undefined);
      selection.current = undefined;
    }} />;
  if (error) return <WorkspaceLoadError message={error} onRetry={refresh} />;
  if (!data) return <WorkspaceLoading title="正在读取项目" />;

  const empty = !data.projects.some(item => item.hasContent);
  const disabled = busy || data.running;
  return <div className="pm-index pm-projects modern-pm-list">
    <ProjectDirectory title="项目管理" description="跟踪项目进度，管理从启动到验收的阶段成果。"
      projects={data.projects} onCreate={() => setCreate(true)}
      running={data.running} disabled={busy}
      onOpen={item => {
        const id = lastViewed.current.get(item.id);
        selection.current = id && !data.running ? { id } : undefined;
        void enterProject(item.id, item.isActive).then(ok => { if (!ok) selection.current = undefined; });
      }}
      actions={empty ? null : selected ? <>
        <button type="button" className="pm-tool" disabled={busy} onClick={() => setSelected(undefined)}>取消</button>
        <button type="button" className="danger-action" disabled={!selected.size || disabled}
          onClick={async () => { if (await removeProjects([...selected])) setSelected(undefined); }}>
          删除所选{selected.size ? `（${selected.size}）` : ''}
        </button>
      </> : <>
        <button type="button" className="pm-tool" disabled={disabled} onClick={() => setSelected(new Set())}>批量选择</button>
      </>}
      bulk={selected ? { selected, onChange: setSelected } : undefined}
      onDelete={item => void removeProjects([item.id], item.name)} />
    {create && <ProjectProfileDialog onSubmit={createProject} onClose={() => setCreate(false)} />}
  </div>;
}
