import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import { factoryDisplayName } from './factoryDisplayName';
import { factoryWorkflowStatus } from './factoryWorkflowStatus';

const status: Record<string, string> = { ...factoryWorkflowStatus, waiting: '待我复核', completed: '已完成' };

export default function FactorySubSopRuns({ task, onOpen }: { task: FactoryRequirement; onOpen: (id: string) => void }) {
  if (!task.children?.length) return null;
  const waiting = task.status === 'running' && task.children.some(child => child.status === 'paused' || child.status === 'waiting');
  return <section className="factory-sub-sop-runs" aria-label="子流程进度">
    <header>
      <strong>子流程</strong>
      <small>{waiting ? '请先处理子流程中的待办，完成后父流程会自动继续。' : '完成子流程后，父流程自动继续'}</small>
    </header>
    {task.children.map(child => {
      const action = child.status === 'waiting' ? '进入子流程复核' : child.status === 'paused' ? '继续处理' : undefined;
      return <div key={child.id}>
        <span>
          <strong>{child.title}</strong>
          <small>{factoryDisplayName(child.workflowName)} · v{child.version} · {status[child.status] || '状态待确认'}{child.stage && ' · ' + child.stage}</small>
          {child.error && <small>{child.error}</small>}
        </span>
        <button className={action ? 'factory-primary' : undefined} onClick={() => onOpen(child.id)}>{action || '查看子流程'}</button>
      </div>;
    })}
  </section>;
}
