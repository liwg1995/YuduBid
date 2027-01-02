import { CodeIcon, Cross2Icon, ReaderIcon, TrashIcon } from '@radix-ui/react-icons';
import { useRef, useState, type ReactNode } from 'react';
import type { FactoryChatProject, FactoryProjectContext } from '../../shared/types/factoryConversations';
import type { FactoryProjectSummary } from '../../shared/types/factoryProjects';
import AppDialog from '../../shared/ui/AppDialog';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import ProjectCreateDialog, { ProjectCreateMore } from '../../shared/ui/ProjectCreateDialog';
import { useToast } from '../../shared/ui/ToastProvider';
import { toChineseErrorMessage } from '../../shared/utils/userFacingError';
import FactoryConversationReferences from './FactoryConversationReferences';
import './factoryChatProjectDialog.css';

const empty: FactoryProjectContext = { name: '', goal: '', stack: '', conventions: '', references: [] };
const formId = 'factory-chat-project-form';
const placeholder = '例如，客服工单系统';

interface Props {
  project?: FactoryChatProject;
  hasHomeDraft: boolean;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
  onCreate: (context: FactoryProjectContext, sourceId: string | null, enter: boolean) => Promise<void>;
  onSaved: () => Promise<void>;
}

function ProjectResource({ icon, title, description, path, children }: {
  icon: ReactNode;
  title: string;
  description: string;
  path?: string;
  children: ReactNode;
}) {
  return <div className="factory-project-resource">
    <span className="factory-project-resource-icon" aria-hidden="true">{icon}</span>
    <div>
      <strong>{title}</strong>
      <small>{description}</small>
    </div>
    <div className="factory-project-resource-actions">{children}</div>
    {path && <small className="factory-project-path">{path}</small>}
  </div>;
}

export default function FactoryChatProjectDialog({ project, hasHomeDraft, onClose, onCloseAutoFocus, onCreate, onSaved }: Props) {
  const initial = project?.context ?? empty;
  const [value, setValue] = useState(initial);
  const [source, setSource] = useState<FactoryProjectSummary | null>(() => project?.sourceProjectId
    ? { id: project.sourceProjectId, name: project.sourceName || '关联源码', root: project.sourcePath || '' }
    : null);
  const [pending, setPending] = useState<'source' | 'save' | 'delete'>();
  const [failure, setFailure] = useState('');
  const submitting = useRef(false);
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const busy = !!pending;
  const detailsChanged = source?.id !== project?.sourceProjectId ||
    value.goal !== initial.goal || value.stack !== initial.stack || value.conventions !== initial.conventions ||
    value.references.length !== initial.references.length || value.references.some((ref, index) => {
      const previous = initial.references[index];
      return ref.id !== previous.id || ref.kind !== previous.kind || ref.revision !== previous.revision;
    });

  async function selectSource() {
    setPending('source');
    try {
      const next = await window.yibiao!.factory.projectOpen();
      if (next) setSource({ id: next.id, name: next.name, root: next.root });
    } catch (error) {
      showToast(toChineseErrorMessage(error, '选择源码目录失败。'), 'error');
    } finally {
      setPending(undefined);
    }
  }

  async function closeEditor() {
    if (busy) return;
    if ((detailsChanged || value.name !== initial.name) && !await confirm({
      title: '放弃项目修改？', description: '未保存的修改将丢失。',
      cancelLabel: '继续编辑', confirmLabel: '放弃修改', danger: true,
    })) return;
    onClose();
  }

  async function update(action: 'save' | 'delete') {
    if (!project || busy || submitting.current) return;
    const remove = action === 'delete';
    if (remove && !await confirm({
      title: '删除项目分组？',
      description: `“${project.name}”中的 ${project.conversationCount} 条对话会成为独立对话，并保留当前项目说明。消息、源码、工作区和交付物均保留。`,
      cancelLabel: '取消删除', confirmLabel: '删除分组', danger: true,
    })) return;
    submitting.current = true;
    setPending(action);
    setFailure('');
    const version = { id: project.id, expectedRevision: project.revision };
    try {
      if (remove) await window.yibiao!.factory.conversationProjectsRemove(version);
      else await window.yibiao!.factory.conversationProjectsSave({ ...version, context: value, sourceProjectId: source?.id ?? null });
    } catch (error) {
      const message = toChineseErrorMessage(error, remove ? '删除项目分组失败。' : '保存项目失败。');
      setFailure(message);
      showToast(message, 'error');
      submitting.current = false;
      setPending(undefined);
      return;
    }
    onClose();
    try {
      await onSaved();
      showToast(remove ? '项目分组已删除，对话已保留。' : '项目已保存。', 'success');
    } catch (error) {
      showToast('项目已更新，刷新列表失败。' + toChineseErrorMessage(error), 'error');
    }
  }

  const fields = <>
    <label>
      <span>项目目标与范围<small className="factory-project-optional">选填</small></span>
      <textarea aria-label="项目目标与范围" rows={2} maxLength={8000} value={value.goal}
        placeholder="例如，支持工单分派、按负责人筛选和跟踪处理进度。"
        onChange={event => setValue({ ...value, goal: event.target.value })} />
    </label>
    <div className="factory-project-resources">
      <ProjectResource icon={<CodeIcon />} title="源码目录" path={source?.root || source?.name}
        description="开发时使用独立副本，保留原目录。">
        <button type="button" className="secondary-action" onClick={() => void selectSource()}>
          {pending === 'source' ? '选择中…' : source ? '更换目录' : '选择目录'}
        </button>
        {source && <button type="button" className="factory-project-unlink" title="取消关联" aria-label="取消关联源码目录"
          onClick={() => setSource(null)}><Cross2Icon aria-hidden="true" /></button>}
      </ProjectResource>
      <FactoryConversationReferences materialsOnly disabled={busy} value={value.references}
        onChange={references => setValue({ ...value, references })}
        renderTrigger={open => <ProjectResource icon={<ReaderIcon />} title="公共资料"
          description={value.references.length ? `已选 ${value.references.length} 项，供项目内的对话引用。` : '可引用需求、技能、标准流程或仓库。'}>
          <button type="button" className="secondary-action" onClick={open}>
            {value.references.length ? '调整资料' : '选择资料'}
          </button>
        </ProjectResource>} />
    </div>
  </>;
  const more = <>
    <label>技术栈与目录分工
      <textarea aria-label="技术栈与目录分工" maxLength={8000} rows={3} value={value.stack}
        placeholder="例如，前端用 React，后端服务放在 server/。"
        onChange={event => setValue({ ...value, stack: event.target.value })} />
    </label>
    <label>开发与验收约定
      <textarea aria-label="开发与验收约定" maxLength={8000} rows={3} value={value.conventions}
        placeholder="例如，修改接口时补充测试，提交前通过构建。"
        onChange={event => setValue({ ...value, conventions: event.target.value })} />
    </label>
  </>;
  const filled = [value.stack, value.conventions].filter(text => text.trim()).length;
  const moreHint = filled ? `技术栈与验收约定 · 已填写 ${filled}/2 项` : '技术栈、目录分工与验收约定';

  if (!project) return <ProjectCreateDialog title="新建项目" formId={formId}
    description={hasHomeDraft ? '创建并进入后，首页未发送的内容会保留在首条对话草稿中。'
      : '项目内的对话共享目标与资料。「创建并进入」会新建一条文本模型对话。'}
    name={value.name} maxLength={80} placeholder={placeholder} onNameChange={name => setValue({ ...value, name })}
    busy={busy} detailsChanged={detailsChanged} more={more} moreHint={moreHint} onCancel={onClose}
    onCloseAutoFocus={onCloseAutoFocus}
    onCreate={async (name, enter) => {
      if (submitting.current) return;
      submitting.current = true;
      try {
        await onCreate({ ...value, name }, source?.id ?? null, enter);
      } finally {
        submitting.current = false;
      }
    }}>
    {fields}
  </ProjectCreateDialog>;

  return <AppDialog open cardClassName="yb-project-create-dialog" title="项目设置"
    description="共享说明和资料用于后续消息。更换源码目录只影响新对话。"
    preventClose={busy} onOpenChange={open => { if (!open) void closeEditor(); }}
    actions={<>
      <button type="button" className="factory-project-delete" disabled={busy} onClick={() => void update('delete')}>
        <TrashIcon aria-hidden="true" />删除项目分组
      </button>
      <button type="button" className="secondary-action" disabled={busy} onClick={() => void closeEditor()}>取消</button>
      <button type="submit" form={formId} className="primary-action" disabled={busy || !value.name.trim()}>
        {pending === 'save' ? '保存中…' : '保存项目'}
      </button>
    </>}>
    <form id={formId} className="yb-project-create-form" onSubmit={event => {
      event.preventDefault();
      if (value.name.trim()) void update('save');
    }} onChange={() => setFailure('')}>
      <fieldset disabled={busy}>
        <label><span>项目名称<span className="yb-project-required" aria-hidden="true"> *</span></span>
          <input name="projectName" type="text" maxLength={80} autoComplete="off" required value={value.name}
            placeholder={placeholder} onChange={event => setValue({ ...value, name: event.target.value })} />
        </label>
        {fields}
        <ProjectCreateMore hint={moreHint}>{more}</ProjectCreateMore>
      </fieldset>
      {failure && <div role="alert" className="yb-operation-error">{failure}</div>}
    </form>
  </AppDialog>;
}
