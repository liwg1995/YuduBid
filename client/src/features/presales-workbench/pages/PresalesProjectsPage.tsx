import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import { useCallback, useEffect, useState } from 'react';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import type { SectionId } from '../../../shared/types/navigation';
import { AppDialog, useAppDialog } from '../../../shared/ui';
import ProjectDeleteDialog from '../../../shared/ui/ProjectDeleteDialog';
import ProjectList from '../../../shared/ui/ProjectList';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { toChineseErrorMessage } from '../../../shared/utils/userFacingError';
import { emptyProfile, ProjectProfileForm } from '../components/PresalesStageForms';
import type { PresalesProjectList, PresalesProjectListItem as Project, PresalesProjectProfile } from '../types';
import './presalesDesk.css';
import './modernPresalesProjects.css';

interface PresalesProjectsPageProps {
  onNavigate: (section: SectionId) => void;
}

interface Editor {
  projectId?: string;
  original: PresalesProjectProfile;
  draft: PresalesProjectProfile;
}

function getPresalesBridge() {
  const bridge = window.yibiao?.presalesWorkbench;
  if (!bridge) throw new Error('售前项目本地服务未就绪，请重启客户端后重试。');
  return bridge;
}

export default function PresalesProjectsPage({ onNavigate }: PresalesProjectsPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [list, setList] = useState<PresalesProjectList>();
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [deleting, setDeleting] = useState<Project>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'enter' | 'load' | 'create' | 'save' | 'delete'>();
  const [entering, setEntering] = useState(false);
  const busy = !!pending || entering;
  const creating = !editor?.projectId;
  const dirty = !!editor && Object.keys(editor.original).some(field => {
    const key = field as keyof PresalesProjectProfile;
    return editor.draft[key] !== editor.original[key];
  });
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await getPresalesBridge().listProjects();
        if (active) setList(result);
      } catch (reason) {
        if (active) setLoadError(toChineseErrorMessage(reason, '售前项目加载失败，请重试。'));
      }
    }
    void load();
    return () => { active = false; };
  }, [revision]);

  const confirmDiscard = useCallback(() => confirm({
    title: creating ? '放弃新建售前项目？' : '放弃未保存的项目资料？',
    description: creating ? '已填写的内容将丢失，项目不会创建。' : '放弃后，项目将保留上次保存的资料。',
    cancelLabel: '继续编辑', confirmLabel: creating ? '放弃新建' : '放弃修改', danger: true,
  }), [creating, confirm]);

  useEffect(() => {
    if (!dirty && !pending) return;
    return registerNavigationBlocker(async destination => {
      if (destination === 'presales-projects') return true;
      if (pending) {
        showToast('请等待项目操作完成', 'info');
        return false;
      }
      return confirmDiscard();
    });
  }, [dirty, pending, confirmDiscard, showToast]);

  // 提交成功并关掉表单后再跳转，避免把已经保存的资料当作未保存草稿。
  useEffect(() => {
    if (entering && !pending) onNavigate('presales-workbench');
  }, [entering, pending, onNavigate]);

  async function operate(operation: NonNullable<typeof pending>, action: () => Promise<void>) {
    if (busy) return;
    setPending(operation);
    setError('');
    try {
      await action();
    } catch (reason) {
      const message = toChineseErrorMessage(reason, '项目操作失败，请重试。');
      setError(message);
      showToast(message, 'error');
    } finally {
      setPending(undefined);
    }
  }

  function create() {
    setError('');
    setEditor({ original: emptyProfile, draft: emptyProfile });
  }

  function edit(project: Project) {
    void operate('load', async () => {
      const state = await getPresalesBridge().loadState(project.id);
      if (state.projectId !== project.id) throw new Error('项目已不存在，请重新打开售前项目列表。');
      setEditor({ projectId: project.id, original: state.profile, draft: state.profile });
    });
  }

  async function closeEditor() {
    if (!busy && (!dirty || await confirmDiscard())) setEditor(undefined);
  }

  async function submit(enter: boolean) {
    if (!editor || !editor.draft.projectName.trim()) return;
    const profile = { ...editor.draft, projectName: editor.draft.projectName.trim() };
    await operate(enter ? 'create' : 'save', async () => {
      const api = getPresalesBridge();
      if (editor.projectId) {
        await api.switchProject(editor.projectId);
        await api.saveProfile(profile);
        setList(await api.listProjects());
        showToast('项目资料已保存', 'success');
      } else {
        const created = await api.createProject({ profile });
        setList(created.projects);
        showToast('售前项目已创建', 'success');
      }
      setEditor(undefined);
      if (enter) setEntering(true);
    });
  }

  function enterProject(id: string) {
    void operate('enter', async () => {
      await getPresalesBridge().switchProject(id);
      setEntering(true);
    });
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => { setLoadError(''); setRevision(v => v + 1); }} />;

  const canSubmit = !busy && !!editor?.draft.projectName.trim();
  return <div className="ps-projects modern-presales-projects">
    <ProjectList moduleId="presales" title="售前项目" description="跟进客户需求，准备方案和汇报材料。"
      placeholder="搜索项目、客户、行业或负责人" stageLabel="跟进阶段" progressLabel="成果进度"
      busy={busy} loading={!list} onCreate={create} entries={(list?.projects || []).map(project => ({
        id: project.id, name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
        active: list?.activeProjectId === project.id,
        meta: [project.customerName || '客户待填写', project.industry, project.owner].filter(Boolean).join(' · '),
        keywords: [project.expectedValue, project.decisionDate],
        stage: project.currentStage || '线索识别', detail: `${project.materialCount} 份材料`,
        progress: { value: project.generatedCount, total: 5, title: '客户分析、调研准备、方案架构、图表草稿、汇报材料' },
        open: () => enterProject(project.id),
        actions: [
          { key: 'edit', label: '编辑资料', onClick: () => edit(project) },
          { key: 'delete', label: '删除项目', danger: true, onClick: () => { setError(''); setDeleting(project); } },
        ],
      }))} />
    {editor && creating && <ProjectCreateDialog title="新建售前项目" formId="ps-project-form"
      description="只需填写项目名称，其他资料可以稍后在工作台补充。" placeholder="例如，滨江科创园智慧能源管理平台"
      name={editor.draft.projectName} maxLength={160} busy={busy} error={error} detailsChanged={dirty}
      onNameChange={projectName => { setEditor({ ...editor, draft: { ...editor.draft, projectName } }); setError(''); }}
      onCancel={() => setEditor(undefined)} onCreate={(_, enter) => submit(enter)}>
      <ProjectProfileForm mode="create" value={editor.draft} disabled={busy}
        onChange={draft => { setEditor({ ...editor, draft }); setError(''); }} />
    </ProjectCreateDialog>}
    {editor && !creating && <AppDialog open cardClassName="ps-dialog ps-profile-dialog" preventClose={busy}
      title="编辑项目资料" description="保存后，售前工作台会使用更新后的项目资料。"
      onOpenChange={open => { if (!open) void closeEditor(); }}
      actions={<>
        <button type="button" className="secondary-action" disabled={busy} onClick={() => void closeEditor()}>取消</button>
        <button type="submit" form="ps-project-form" className="primary-action" disabled={!canSubmit}>
          {pending === 'save' ? '保存中…' : '保存修改'}
        </button>
      </>}>
      <form id="ps-project-form" className="ps-dialog-scroll" onSubmit={event => { event.preventDefault(); void submit(false); }}>
        <ProjectProfileForm mode="edit" value={editor.draft} disabled={busy}
          onChange={draft => { setEditor({ ...editor, draft }); setError(''); }} />
        {error && <div className="yb-operation-error" role="alert">{error}</div>}
      </form>
    </AppDialog>}
    <ProjectDeleteDialog name={deleting?.name} busy={busy} error={error} onCancel={() => setDeleting(undefined)}
      description="项目资料、材料与已生成的售前成果将被删除，此操作无法撤销。"
      onConfirm={() => void operate('delete', async () => {
        if (!deleting) return;
        const result = await getPresalesBridge().deleteProject(deleting.id);
        setList(result.projects);
        setDeleting(undefined);
        showToast('售前项目已删除', 'success');
      })} />
  </div>;
}
