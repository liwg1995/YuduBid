import ProjectCreateDialog from '../../../shared/ui/ProjectCreateDialog';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import ProjectList from '../../../shared/ui/ProjectList';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useEffect, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { SoftwareCopyrightCase, SoftwareCopyrightCaseList, SoftwareCopyrightState } from '../types';

interface SoftwareCopyrightProjectsPageProps {
  onEnterProject: (name: string, id: string, state?: SoftwareCopyrightState) => void;
}

type ProjectEditor =
  | { mode: 'create'; project?: undefined }
  | { mode: 'rename' | 'duplicate'; project: SoftwareCopyrightCase };

const stepLabels: Record<SoftwareCopyrightCase['step'], string> = {
  setup: '选择源码',
  generating: '正在生成',
  draft: '核对草稿',
  exporting: '正在导出',
  result: '已导出',
};

function stageName(project: SoftwareCopyrightCase) {
  if (project.archived) return '已归档';
  if (project.step === 'setup' && project.projectPath) return '填写登记信息';
  if (project.step === 'draft' && project.draftConfirmed) return '复核导出';
  return stepLabels[project.step];
}

function SoftwareCopyrightProjectsPage({ onEnterProject }: SoftwareCopyrightProjectsPageProps) {
  const { showToast } = useToast();
  const [projectList, setProjectList] = useState<SoftwareCopyrightCaseList>({ activeCaseId: '', cases: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [busyId, setBusyId] = useState('');
  const [operationError, setOperationError] = useState('');
  const [editor, setEditor] = useState<ProjectEditor | null>(null);
  useEffect(() => {
    if (busyId) return registerNavigationBlocker(async () => false);
  }, [busyId]);
  const [projectName, setProjectName] = useState('');
  const [softwareName, setSoftwareName] = useState('');
  const [version, setVersion] = useState('V1.0');
  const [archiveTarget, setArchiveTarget] = useState<SoftwareCopyrightCase | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SoftwareCopyrightCase | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');

  useEffect(() => {
    setLoadError(''); setLoading(true);
    let mounted = true;
    const api = window.yibiao?.softwareCopyright;
    if (!api) { setLoadError('软著服务尚未就绪，请重新打开客户端'); setLoading(false); return; }
    api.listCases(true)
      .then((result) => {
        if (mounted && result) setProjectList(result);
      })
      .catch(error => {
        if (!mounted) return;
        const message = error instanceof Error ? error.message : '读取软著项目失败';
        setLoadError(message);
        showToast(message, 'error');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [showToast, loadRevision]);

  function openEditor(mode: ProjectEditor['mode'], project?: SoftwareCopyrightCase) {
    if (busyId) return;
    setOperationError('');
    if (mode === 'create') {
      setEditor({ mode });
      setProjectName('');
      setSoftwareName('');
      setVersion('V1.0');
      return;
    }
    if (!project) return;
    setEditor({ mode, project });
    setProjectName(mode === 'duplicate' ? `${project.name} 副本` : project.name);
  }

  async function submitEditor(enter = false) {
    const name = (projectName.trim() || (editor?.mode === 'create' ? softwareName.trim() : '')).slice(0, 80);
    if (!name || !editor || busyId) return;
    setOperationError(''); setBusyId(editor.project?.id || 'new');
    try {
      if (editor.mode === 'create') {
        const result = await window.yibiao?.softwareCopyright.createCase({
          name, softwareName: softwareName.trim(), version: version.trim() || 'V1.0',
        });
        if (!result) throw new Error('软著项目服务尚未就绪');
        setEditor(null);
        setProjectList(result.cases);
        if (enter) onEnterProject(name, result.cases.activeCaseId, result.state);
        showToast('软著项目已创建', 'success');
        return;
      }
      if (editor.mode === 'rename') {
        const result = await window.yibiao?.softwareCopyright.renameCase({ id: editor.project.id, name });
        if (result) setProjectList(result.cases);
        setEditor(null);
        showToast('项目名称已更新', 'success');
        return;
      }
      const result = await window.yibiao?.softwareCopyright.duplicateCase({ id: editor.project.id, name });
      if (result) setProjectList(result.cases);
      setEditor(null);
      showToast('项目副本已创建', 'success');
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
      showToast(error instanceof Error ? error.message : '项目操作失败', 'error');
    } finally {
      setBusyId('');
    }
  }

  async function enterProject(project: SoftwareCopyrightCase) {
    if (busyId) return;
    setOperationError(''); setBusyId(project.id);
    try {
      // 当前项目无需重复切换；运行中的后台任务也应能重新进入查看。
      if (project.id === projectList.activeCaseId) {
        onEnterProject(project.name, project.id);
        return;
      }
      const result = await window.yibiao?.softwareCopyright.switchCase(project.id);
      if (!result) throw new Error('项目切换未返回结果，请重试');
      onEnterProject(project.name, project.id, result.state);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
      console.error('[soft-project-enter] failed', error);
      showToast(error instanceof Error ? error.message : '进入软著项目失败', 'error');
    } finally {
      setBusyId('');
    }
  }

  async function changeArchive(project: SoftwareCopyrightCase, archived: boolean) {
    if (busyId) return;
    setOperationError(''); setBusyId(project.id);
    try {
      const result = await window.yibiao?.softwareCopyright.setCaseArchived({ id: project.id, archived });
      if (result) setProjectList(result.cases);
      setArchiveTarget(null);
      showToast(archived ? '项目已归档，可随时恢复' : '项目已恢复', 'success');
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
      showToast(error instanceof Error ? error.message : '更新项目状态失败', 'error');
    } finally {
      setBusyId('');
    }
  }

  async function deleteProject() {
    if (!deleteTarget || busyId || deleteConfirmName.trim() !== deleteTarget.name) return;
    setOperationError(''); setBusyId(deleteTarget.id);
    try {
      const result = await window.yibiao?.softwareCopyright.deleteCase(deleteTarget.id);
      if (result) setProjectList(result.cases);
      setDeleteTarget(null);
      setDeleteConfirmName('');
      showToast('软著项目已永久删除', 'success');
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
      showToast(error instanceof Error ? error.message : '删除软著项目失败', 'error');
    } finally {
      setBusyId('');
    }
  }

  function openDeleteDialog(project: SoftwareCopyrightCase) {
    setOperationError('');
    setDeleteTarget(project);
    setDeleteConfirmName('');
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => setLoadRevision(value => value + 1)} />;
  if (loading) return <WorkspaceLoading title="正在读取软著项目" />;
  const busy = Boolean(busyId);
  const creating = editor?.mode === 'create';
  const close = () => {
    if (busy) return;
    setOperationError('');
    setEditor(null);
    setArchiveTarget(null);
    setDeleteTarget(null);
  };
  const cancel = <button className="secondary-action" disabled={busy} onClick={close}>取消</button>;
  const failure = operationError && <div className="sc-error" role="alert">{operationError}</div>;

  return (
    <div className="sc-projects" aria-busy={busy}>
      <ProjectList moduleId="copyright" title="软著项目" description="管理软件版本，准备申请表、操作手册和代码材料。"
        placeholder="搜索项目、软件名称、版本或源码路径" bodyClass="sc-table-wrap" archive busy={busy}
        onCreate={() => openEditor('create')} notice={!editor && !archiveTarget && !deleteTarget && failure}
        entries={(projectList.firstUse ? [] : projectList.cases).map(project => ({
          id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt,
          active: project.id === projectList.activeCaseId, archived: project.archived,
          meta: [project.softwareName !== project.name && project.softwareName, project.version || 'V1.0', project.projectPath].filter(Boolean).join(' · '),
          stage: stageName(project), tone: project.step === 'result' ? 'success' : 'accent',
          open: () => void enterProject(project),
          actions: [
            { key: 'rename', label: '重命名', onClick: () => openEditor('rename', project) },
            ...(!project.archived ? [{ key: 'duplicate' as const, label: '复制项目', onClick: () => openEditor('duplicate', project) }] : []),
            { key: project.archived ? 'restore' : 'archive', label: project.archived ? '恢复项目' : '归档项目',
              disabled: !project.archived && project.id === projectList.activeCaseId,
              onClick: () => project.archived ? void changeArchive(project, false) : (setOperationError(''), setArchiveTarget(project)) },
            { key: 'delete', label: '删除项目', danger: true, onClick: () => openDeleteDialog(project) },
          ],
        }))} />
      {creating && <ProjectCreateDialog title="新建软著项目" formId="sc-project"
        description="项目名称默认使用软件全称，创建后可选择源码目录。" placeholder="例如，文档管理系统"
        nameLabel="软件全称" name={softwareName} onNameChange={setSoftwareName} maxLength={50}
        busy={busy} error={operationError} moreHint="版本号和项目名称" detailsChanged={!!projectName.trim() || version !== 'V1.0'}
        more={<>
          <label>版本号<input value={version} onChange={event => setVersion(event.target.value)} placeholder="V1.0" /></label>
          <label>项目名称<input value={projectName} onChange={event => setProjectName(event.target.value)} maxLength={80} placeholder={softwareName || '默认使用软件全称'} /></label>
        </>} onCancel={close} onCreate={(_, enter) => submitEditor(enter)} />}
      <AppDialog open={!!editor && !creating} cardClassName="sc-dialog" preventClose={busy} onOpenChange={close}
        title={editor?.mode === 'duplicate' ? '复制项目' : '重命名项目'}
        description={editor?.mode === 'duplicate' ? '完整复制项目资料，适合准备下一个版本。' : '仅修改本地项目名称，申请材料中的软件全称保持不变。'}
        actions={<>{cancel}<button type="submit" form="sc-project" className="primary-action" disabled={busy || !projectName.trim()}>{busy ? '正在保存…' : '确定'}</button></>}>
        <form className="sc-stack" id="sc-project" onSubmit={event => { event.preventDefault(); void submitEditor(); }}>
          <label className="sc-field">项目名称<input disabled={busy} value={projectName} autoFocus onChange={event => setProjectName(event.target.value)} maxLength={80} /></label>
          {failure}
        </form>
      </AppDialog>
      <AppDialog open={Boolean(archiveTarget)} cardClassName="sc-dialog" preventClose={busy} onOpenChange={close} title="归档项目"
        description={`归档「${archiveTarget?.name}」后，可勾选“显示已归档”找到并恢复项目。`}
        actions={<>{cancel}<button className="primary-action" disabled={busy} onClick={() => archiveTarget && void changeArchive(archiveTarget, true)}>确认归档</button></>}>
        {failure}
      </AppDialog>
      <AppDialog open={Boolean(deleteTarget)} cardClassName="sc-dialog" preventClose={busy} onOpenChange={close} title="永久删除项目"
        description={`项目「${deleteTarget?.name}」的本地资料和历史记录将一并删除，无法撤销。源码目录不会被删除。`}
        actions={<>{cancel}<button className="sc-danger-button" disabled={busy || deleteConfirmName.trim() !== deleteTarget?.name} onClick={() => void deleteProject()}>永久删除</button></>}>
        <label className="sc-field">输入项目名称以确认<input autoFocus disabled={busy} value={deleteConfirmName} onChange={event => setDeleteConfirmName(event.target.value)} /></label>
        {failure}
      </AppDialog>
    </div>
  );
}

export default SoftwareCopyrightProjectsPage;
