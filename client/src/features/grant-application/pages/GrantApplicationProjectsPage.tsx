import { useEffect, useState } from 'react';
import ProjectList from '../../../shared/ui/ProjectList';
import { ProjectNameEditor } from '../../../shared/ui/ProjectListItem';
import type { SectionId } from '../../../shared/types/navigation';
import ProjectDeleteDialog from '../../../shared/ui/ProjectDeleteDialog';
import { useToast } from '../../../shared/ui/ToastProvider';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import GrantProfileForm from '../components/GrantProfileForm';
import { grantError, panelCopy } from '../grantPanels';
import type { GrantApplicationProject, GrantApplicationProjectList } from '../types';
import '../grantApplication.css';

type Project = GrantApplicationProject;

export default function GrantApplicationProjectsPage({ onNavigate }: { onNavigate?: (section: SectionId) => void }) {
  const { showToast } = useToast();
  const [list, setList] = useState<GrantApplicationProjectList>();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Project>();
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState<Project>();
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoadError('');
    const api = window.yibiao?.grantApplication;
    if (!api) setLoadError('请在客户端打开课题项目。');
    api?.listProjects().then(data => { if (active) setList(data); })
      .catch(reason => { if (active) setLoadError(grantError(reason)); });
    return () => { active = false; };
  }, [revision]);

  async function operate(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (reason) {
      setError(grantError(reason));
      showToast(grantError(reason), 'error');
    } finally { setBusy(false); }
  }

  function enter(project: Project) {
    void operate(async () => {
      const state = await window.yibiao!.grantApplication.switchProject(project.id);
      onNavigate?.(panelCopy[state.activePanel].section);
    });
  }

  function create() {
    setError('');
    setEditing(undefined);
    setCreating(true);
  }

  function rename(project: Project) {
    if (!name.trim()) return;
    if (name.trim() === project.name) { setEditing(undefined); return; }
    void operate(async () => {
      const result = await window.yibiao!.grantApplication.renameProject({ projectId: project.id, name: name.trim() });
      setList(result.projects);
      setEditing(undefined);
      showToast('项目已重命名', 'success');
    });
  }

  if (loadError) return <WorkspaceLoadError message={loadError} onRetry={() => setRevision(value => value + 1)} />;
  return <div className="ga-projects modern-grant-projects">
    <ProjectList moduleId="grant-application" title="课题项目" description="从选题到答辩，进入课题继续上次的申报工作。"
      placeholder="搜索项目名称或日期" bodyClass="modern-grant-list" stageLabel="项目类型" showCreated
      busy={busy} locked={!!editing} loading={!list} onCreate={create} entries={(list?.projects || []).map(project => ({
        id: project.id, name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
        active: project.isActive || list?.activeProjectId === project.id,
        keywords: [project.id, project.isLegacy ? '旧数据' : ''],
        stage: project.isLegacy ? '历史项目' : '独立项目', tone: project.isLegacy ? 'neutral' : 'accent',
        open: () => enter(project),
        editor: editing?.id === project.id && <ProjectNameEditor value={name} onChange={setName} maxLength={100}
          saving={busy} onSave={() => rename(project)} onCancel={() => setEditing(undefined)} />,
        actions: [
          { key: 'rename', label: '重命名', onClick: () => { setName(project.name); setEditing(project); } },
          ...(list && list.projects.length > 1 ? [{ key: 'delete' as const, label: '删除项目', danger: true,
            onClick: () => { setError(''); setDeleting(project); } }] : []),
        ],
      }))} />
    <ProjectDeleteDialog name={deleting?.name} description="档案、材料和工作稿将一并删除，无法撤销。"
      busy={busy} error={error} onCancel={() => setDeleting(undefined)} onConfirm={() => void operate(async () => {
        if (!deleting) return;
        const result = await window.yibiao!.grantApplication.deleteProject(deleting.id);
        setList(result.projects);
        setDeleting(undefined);
        showToast('项目已删除', 'success');
      })} />
    {creating && <GrantProfileForm busy={busy} error={error} onCancel={() => setCreating(false)}
      onSave={(profile, projectName, enter) => operate(async () => {
        const result = await window.yibiao!.grantApplication.createProject({ projectName, profile });
        setList(result.projects);
        setCreating(false);
        showToast('课题项目已创建', 'success');
        if (enter) onNavigate?.('grant-diagnosis');
      })} />}
  </div>;
}
