import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import { useEffect, useRef, useState } from 'react';
import ProjectList from '../../../shared/ui/ProjectList';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { PatentApplicationType, PatentGenerationState, PatentWorkspaceProject, PatentWorkspaceProjectList } from '../types';
import { applicationLabels, errorMessage, patentApi } from '../model/patentWorkflow';

type Project = PatentWorkspaceProject;
type Dialog = { mode: 'create' } | { mode: 'rename' | 'delete'; project: Project };
interface Props { onEnter: (state: PatentGenerationState) => void }

const stageLabel = {
  setup: '待选资料', mining: '专利挖掘', disclosure: '交底书', 'prior-art': '查新分析', iteration: '修订版本',
};

export default function PatentProjectsPage({ onEnter }: Props) {
  const { showToast } = useToast();
  const [data, setData] = useState<PatentWorkspaceProjectList>();
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [applicationType, setApplicationType] = useState<PatentApplicationType>('invention');

  useEffect(() => {
    let active = true;
    setLoadError('');
    Promise.resolve().then(() => patentApi().listProjects())
      .then(list => { if (active) setData(list); })
      .catch(reason => { if (active) setLoadError(errorMessage(reason)); });
    return () => { active = false; };
  }, [reload]);

  async function perform(id: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(id);
    setError('');
    try {
      await action();
      setDialog(undefined);
    } catch (reason) {
      const message = errorMessage(reason);
      setError(message);
      showToast(message, 'error');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  function openDialog(next: Dialog) {
    setError('');
    setName(next.mode === 'rename' ? next.project.name : '');
    setTopic('');
    setApplicationType('invention');
    setDialog(next);
  }

  function enter(project: Project) {
    void perform(project.id, async () => onEnter(await patentApi().switchProject(project.id)));
  }

  function toggleArchive(project: Project) {
    void perform(project.id, async () => {
      setData(await patentApi().archiveProject({ id: project.id, archived: !project.archived }));
      showToast(project.archived ? '已恢复项目' : '已归档，可在「显示已归档」中恢复', 'success');
    });
  }

  function createProject(projectName: string, enterNow: boolean) {
    return perform('new', async () => {
      const result = await patentApi().createProject({ name: projectName, topic: topic.trim(), applicationType });
      setData(current => ({ activeProjectId: result.project.id, projects: [result.project, ...(current?.projects ?? [])] }));
      if (enterNow) onEnter(result.state);
      showToast('专利项目已创建', 'success');
    });
  }

  function submit() {
    if (dialog?.mode === 'delete') {
      void perform(dialog.project.id, async () => {
        setData(await patentApi().deleteProject(dialog.project.id));
        setName('');
        setTopic('');
        setApplicationType('invention');
        showToast('已删除项目', 'success');
      });
    } else if (name.trim() && dialog?.mode === 'rename') {
      void perform(dialog.project.id, async () => {
        setData(await patentApi().renameProject({ id: dialog.project.id, name: name.trim() }));
        showToast('已更新项目名称', 'success');
      });
    }
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => setReload(value => value + 1)} />;
  if (!data) return <WorkspaceLoading title="正在读取专利项目" />;
  const deleting = dialog?.mode === 'delete';
  const submitButton = <button type="submit" form="pt-project-edit" disabled={!!busy || !name.trim()} className="primary-action">
    {busy ? '正在保存…' : '保存名称'}
  </button>;
  const fields = <form id="pt-project-edit" className="pt-form" onSubmit={event => { event.preventDefault(); submit(); }}>
    <label className="pt-field">项目名称
      <input value={name} placeholder="例如，文档风险核验系统" autoComplete="off" maxLength={120} required
        disabled={!!busy} onChange={event => setName(event.target.value)} />
    </label>
    {error && <div className="pt-error" role="alert">{error}</div>}
  </form>;

  const create = () => openDialog({ mode: 'create' });
  const close = () => { if (!busy) { setDialog(undefined); setError(''); } };
  return <main className="pt-projects modern-patent-projects">
    <ProjectList moduleId="patent" title="专利项目" description="核对技术主题，跟进专利挖掘、查新和交底书修订。"
      placeholder="搜索项目、技术主题或专利点" bodyClass="modern-patent-table" archive busy={!!busy} onCreate={create}
      notice={error && !dialog && <div className="pt-error" role="alert">{error}</div>}
      filters={{
        type: { label: '筛选专利类型', options: Object.values(applicationLabels) },
        stage: { label: '筛选专利阶段', options: Object.values(stageLabel) },
      }}
      entries={data.projects.map(project => ({
        id: project.id, name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
        active: project.id === data.activeProjectId, archived: project.archived,
        meta: project.selectedPatentTitle || project.topic || (project.caseName !== project.name ? project.caseName : ''),
        keywords: [project.caseName, project.topic, project.archived ? '已归档' : ''],
        type: applicationLabels[project.applicationType], stage: stageLabel[project.stage],
        tone: project.stage === 'setup' ? 'warning' : 'accent', versions: project.draftCount,
        open: () => void enter(project),
        actions: [
          { key: 'rename', label: '重命名', onClick: () => openDialog({ mode: 'rename', project }) },
          { key: project.archived ? 'restore' : 'archive', label: project.archived ? '恢复项目' : '归档项目', onClick: () => void toggleArchive(project) },
          { key: 'delete', label: '删除项目', danger: true, onClick: () => openDialog({ mode: 'delete', project }) },
        ],
      }))} />
    {dialog?.mode === 'create' && <ProjectCreateDialog title="新建专利项目" formId="pt-project-edit"
      description="创建后可选择源码和技术文档，挖掘专利点。" placeholder="例如，文档风险核验系统"
      name={name} onNameChange={setName} maxLength={120} busy={!!busy} error={error}
      detailsChanged={!!topic.trim() || applicationType !== 'invention'} moreHint="技术主题和申请类型"
      more={<>
        <label>技术主题<input placeholder="也可在挖掘后自动提炼" value={topic} onChange={event => setTopic(event.target.value)} /></label>
        <label>申请类型<select value={applicationType} onChange={event => setApplicationType(event.target.value as PatentApplicationType)}>
          {Object.entries(applicationLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </>} onCancel={close} onCreate={createProject} />}
    <AppDialog open={!!dialog && dialog.mode !== 'create'} preventClose={!!busy} cardClassName="pt-dialog patent-project-dialog" onOpenChange={close}
      title={deleting ? '删除专利项目？' : '重命名项目'}
      description={deleting ? '将删除项目中的案件资料、交底书和修订记录。原始项目目录和已导出的文件不受影响。' : '仅修改列表中的名称，保留原有案件信息。'}
      actions={<><button className="secondary-action" disabled={!!busy} onClick={close}>取消</button>
        {deleting ? <button className="pt-danger-action" disabled={!!busy} onClick={submit}>{busy ? '删除中…' : '确认删除'}</button> : submitButton}</>}>
      {dialog?.mode === 'delete' ? <div className="pt-stack"><strong>{dialog.project.name}</strong>{error && <div className="pt-error" role="alert">{error}</div>}</div> : fields}
    </AppDialog>
  </main>;
}
