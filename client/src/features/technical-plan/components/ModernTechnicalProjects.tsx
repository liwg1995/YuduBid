import ProjectList from '../../../shared/ui/ProjectList';
import { ProjectNameEditor } from '../../../shared/ui/ProjectListItem';
import { technicalProjectKey } from '../../../shared/types/contracts/technicalPlan';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import type { TechnicalPlanProject } from '../types';

interface Props {
  workflowTitle: string;
  projects: TechnicalPlanProject[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  busy: boolean;
  onCreate: () => void;
  editingProjectId: string;
  editingProjectName: string;
  onEditingProjectNameChange: (value: string) => void;
  onStartRename: (project: TechnicalPlanProject) => void;
  onCancelRename: () => void;
  onRename: (project: TechnicalPlanProject) => void;
  onSnapshots: (project: TechnicalPlanProject) => void;
  onDelete: (project: TechnicalPlanProject) => void;
  onEnter: (project: TechnicalPlanProject) => void;
}

export default function ModernTechnicalProjects(props: Props) {
  const { workflowTitle, projects, loading, error, onRetry, busy, onCreate, editingProjectId, editingProjectName,
    onEditingProjectNameChange, onStartRename, onCancelRename, onRename, onDelete, onEnter, onSnapshots } = props;

  if (error) return <WorkspaceLoadError title="项目读取失败" message={error} onRetry={onRetry} />;
  return <div className="modern-project-workspace modern-technical-projects">
    <ProjectList moduleId="bid" title={workflowTitle} bodyClass="modern-technical-list"
      description={workflowTitle === '方案扩写' ? '导入 Word 原稿，按章节扩写并保留原有版式。' : '从招标文件提取要求，编排目录并生成技术方案。'}
      placeholder="搜索名称、历史项目或创建时间" stageLabel="项目类型" showCreated busy={busy} locked={!!editingProjectId}
      loading={loading} onCreate={onCreate} entries={projects.map(project => ({
        id: technicalProjectKey(project), name: project.name, createdAt: project.created_at, updatedAt: project.updated_at,
        active: project.isActive, keywords: [project.id, project.id === 'default' ? '旧数据' : '',
          new Date(project.created_at).toLocaleString('zh-CN', { hour12: false })],
        stage: project.id === 'default' ? '历史项目' : '独立项目', tone: project.id === 'default' ? 'neutral' : 'accent',
        open: () => onEnter(project),
        editor: editingProjectId === technicalProjectKey(project) && <ProjectNameEditor value={editingProjectName}
          onChange={onEditingProjectNameChange} saving={busy} onSave={() => onRename(project)} onCancel={onCancelRename} />,
        actions: [
          { key: 'snapshots', label: '项目快照', onClick: () => onSnapshots(project) },
          { key: 'rename', label: '重命名', onClick: () => onStartRename(project) },
          { key: 'delete', label: '删除项目', danger: true, onClick: () => onDelete(project) },
        ],
      }))} />
  </div>;
}
