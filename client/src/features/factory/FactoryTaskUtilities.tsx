import { useState } from 'react';
import { ChevronRightIcon, DesktopIcon, ExclamationTriangleIcon, InfoCircledIcon } from '@radix-ui/react-icons';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import AppDialog from '../../shared/ui/AppDialog';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import FactoryDevelopmentPreview from './FactoryDevelopmentPreview';
import FactoryFlowProgress from './FactoryFlowProgress';
import { time } from './FactoryRequirementList';
import { factoryDisplayName } from './factoryDisplayName';
import { factoryExecutionFailureSummary } from './factoryWorkflowStatus';

interface Props {
  task: FactoryRequirement;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
  embedded: boolean;
  onSource: () => Promise<void>;
}

function TaskPreviews({task, busy, act}: Pick<Props, 'task'|'busy'|'act'>) {
  const { confirm } = useAppDialog();
  const page = useCollectionPage(task.previews || [], { label: '应用预览', pageSize: 5, compact: true });
  const api = window.yibiao!.factory;
  return <>
    <section className="factory-sub-sop-runs" aria-label="应用预览">
      {page.items.map(preview => {
        if (preview.kind === 'development') return <FactoryDevelopmentPreview key={preview.id} task={task} preview={preview} busy={busy} act={act}/>;
        const input = { id: task.id, previewId: preview.id };
        const unavailable = preview.status === 'deleted' ? '已删除' : preview.status === 'expired' ? '已过期' : '';
        const size = preview.bytes >= 1048576 ? (preview.bytes / 1048576).toFixed(1) + ' MB' :
          preview.bytes >= 1024 ? Math.ceil(preview.bytes / 1024) + ' KB' : preview.bytes + ' 字节';
        return <div key={preview.id}>
          <span>
            <strong>{task.nodes.find(node => node.id === preview.nodeId)?.name || '应用'} · 静态快照{unavailable && ' · ' + unavailable}</strong>
            <small>{time(preview.createdAt)} · {preview.entry} · {size}{preview.spaFallback && ' · SPA 入口回退'}</small>
          </span>
          <div className="factory-actions">
            <button disabled={busy || !!unavailable} onClick={() => void act(() => api.requirementPreviewOpen(input))}>打开应用预览</button>
            <button disabled={busy || !!unavailable} onClick={() => void act(async () => {
              if (await confirm({title:'删除预览快照？', description:'关闭当前预览链接并删除构建快照。源码和阶段文档会保留。', confirmLabel:'删除快照', danger:true})) {
                await api.requirementPreviewRemove(input);
              }
            })}>删除快照</button>
          </div>
        </div>;
      })}
    </section>
    {page.pagination}
  </>;
}

export default function FactoryTaskUtilities({task, busy, act, embedded, onSource}: Props) {
  const [dialog, setDialog] = useState<'info'|'preview'|'error'>();
  const count = task.previews?.length || 0;
  if (embedded && !count && !task.error) return null;
  const source = task.originConversation;
  return <div className="factory-task-utilities">
    {task.error ? <button className="factory-task-error" onClick={() => setDialog('error')} aria-haspopup="dialog">
      <ExclamationTriangleIcon /><span>{factoryExecutionFailureSummary(task.error)}</span>查看详情<ChevronRightIcon />
    </button> : !embedded && <FactoryFlowProgress task={task} />}
    {!embedded && <button className="factory-task-info-trigger" onClick={() => setDialog('info')} aria-haspopup="dialog"><InfoCircledIcon />任务信息</button>}
    {count > 0 && <button className="factory-task-preview-trigger" onClick={() => setDialog('preview')} aria-haspopup="dialog">
      <DesktopIcon />应用预览 <b>{count}</b>
    </button>}
    <AppDialog open={!!dialog} onOpenChange={() => setDialog(undefined)} cardClassName="factory-page factory-req-dialog factory-task-popup"
      title={dialog === 'preview' ? '应用预览' : dialog === 'error' ? '执行详情' : '任务信息'}
      description={dialog === 'preview' ? '静态快照保留 30 天，开发服务每次最长运行 30 分钟。' : task.title}>
      <div className="factory-task-popup-body">
        {dialog === 'preview' ? <TaskPreviews task={task} busy={busy} act={act}/> : dialog === 'error' ? <>
          <strong>{task.nodes[task.cursor]?.name || '流程任务'}</strong>
          <p>{task.error || '当前已无错误。'}</p>
          <small>已有文件已保留，可查看执行记录定位原因。</small>
        </> : <>
          <dl>
            <dt>流程模板</dt><dd>{factoryDisplayName(task.workflow.name)}</dd>
            <dt>代码来源</dt><dd>{task.parentRequirementId ? '共享父流程源码' : task.sourceMode === 'new' ? '从零创建' : '已有源码副本'}</dd>
            <dt>运行环境</dt><dd>{task.runtime === 'docker' ? 'Docker 容器' : '本机执行'}</dd>
            {source && <><dt>来源对话</dt><dd>{source.title}{source.deleted && '（已删除，保留创建时的摘录）'}</dd></>}
          </dl>
          {source && !source.deleted && <button onClick={() => void onSource()}>返回来源对话</button>}
        </>}
      </div>
    </AppDialog>
  </div>;
}
