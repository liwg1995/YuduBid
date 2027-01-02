import EmptyState from '../../../shared/ui/EmptyState';
import { useEffect, useState } from 'react';
import { ArrowRightIcon, FileTextIcon, Pencil1Icon } from '@radix-ui/react-icons';
import type { SectionId } from '../../../shared/types/navigation';
import { AppDialog } from '../../../shared/ui';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { ProjectDirectory } from '../components/ProjectManagementShell';
import ProjectDocument from '../components/ProjectDocument';
import { useProjectDirectory } from '../hooks/useProjectManagementLifecycle';
import { moduleDocumentTitles, projectManagementOpenWorkbenchKey } from '../model/projectManagementPageModel';
import type { ProjectManagementProjectRecord as Project, ProjectModuleId } from '../types';
import '../projectManagement.css';

interface Selection {
  project: Project;
  stage: ProjectModuleId;
}

function HistoryPreview({ project, stage, onClose, onEdit, disabled }: Selection & {
  onClose: () => void; onEdit: () => void; disabled: boolean;
}) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const title = moduleDocumentTitles[stage];
  useEffect(() => {
    let alive = true;
    // 只读预览，不改动当前工作项目。
    window.yibiao!.projectManagement.readStageResult({ projectId: project.id, moduleId: stage }).then(result => {
      if (alive) setText(result);
    }).catch(reason => {
      if (alive) setError(reason instanceof Error ? reason.message : '无法读取这份成果');
    });
    return () => { alive = false; };
  }, [project.id, stage, retry]);

  return <AppDialog open title={title} description={project.name} cardClassName="pm-dialog pm-preview-dialog"
    onOpenChange={open => { if (!open) onClose(); }} actions={<>
      <button className="secondary-action" type="button" onClick={onClose}>关闭</button>
      <button className="primary-action" type="button" disabled={disabled || Boolean(error)} onClick={onEdit}>
        <Pencil1Icon />编辑此阶段
      </button>
    </>}>
    {error ? <WorkspaceLoadError title="成果读取失败" message={error} onRetry={() => { setError(''); setRetry(n => n + 1); }} />
      : text === undefined ? <WorkspaceLoading title="正在读取成果" />
      : text.trim() ? <ProjectDocument text={text} title={title} /> : <EmptyState title="这份成果已清空" />}
  </AppDialog>;
}

export default function ProjectHistoryPage({ onNavigate }: { onNavigate: (section: SectionId) => void }) {
  const { data, error, refresh } = useProjectDirectory();
  const [expanded, setExpanded] = useState('');
  const [preview, setPreview] = useState<Selection>();
  if (error) return <WorkspaceLoadError message={error} onRetry={refresh} />;
  if (!data) return <WorkspaceLoading title="正在读取项目历史" />;

  function resume(project: Project, stage?: ProjectModuleId) {
    window.sessionStorage.setItem(projectManagementOpenWorkbenchKey, `${project.id}:${stage || ''}`);
    onNavigate('project-management');
  }

  const go = <button type="button" className="secondary-action" onClick={() => onNavigate('project-management')}>进入项目管理<ArrowRightIcon /></button>;
  return <div className="pm-index pm-history">
    <ProjectDirectory title="项目历史" projects={data.projects} running={data.running}
      description="展开项目查看阶段成果，选择文档预览或继续编辑。" actions={go}
      expandedId={expanded} onOpen={project => setExpanded(id => id === project.id ? '' : project.id)}
      renderDetails={project => <div className="pm-history-files">
        {project.completedModules.length ? <div className="pm-history-documents">
          {project.completedModules.map(stage => <button type="button" key={stage}
            onClick={() => setPreview({ project, stage })}><FileTextIcon />{moduleDocumentTitles[stage]}</button>)}
        </div> : <span className="pm-muted">还没有保存的阶段成果</span>}
        <button type="button" className="pm-tool pm-link" disabled={data.running && !project.isActive}
          onClick={() => resume(project)}>继续此项目<ArrowRightIcon /></button>
      </div>} />
    {preview && <HistoryPreview {...preview} onClose={() => setPreview(undefined)}
      disabled={data.running && preview.project.id !== data.activeProjectId}
      onEdit={() => resume(preview.project, preview.stage)} />}
  </div>;
}
