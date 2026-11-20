import { ArrowRightIcon, CheckCircledIcon } from '@radix-ui/react-icons';
import type { FactoryTask } from '../../shared/types/factory';

export type FactoryDetailView = 'overview' | 'artifacts' | 'delivery' | 'history';

export default function FactoryTaskGuidance({ task, onView }: {
  task: FactoryTask;
  onView: (view: FactoryDetailView) => void;
}) {
  const stage = task.template.stages[task.cursor];
  const runningAttempts = (task.attempts || []).filter((attempt) => attempt.status === 'running');
  const started = runningAttempts.map((attempt) => Date.parse(attempt.startedAt)).filter(Number.isFinite);
  const elapsed = started.length ? Math.max(0, Math.floor((Date.now() - Math.min(...started)) / 1000)) : 0;
  const isRequirements = (task.template.originId || task.template.id) === 'requirements-spec';
  const waitingForOutline = stage?.id === 'outline-review';
  const guidance = {
    ready: { title: '准备好资料后，开始流程', description: '可先导入需求与参考文档。点击「开始流程」后生成产物，遇到人工确认步骤会自动等待。', view: 'overview', action: '查看交付要求与资料' },
    running: { title: stage ? '正在处理 · ' + stage.label : '正在处理任务', description: '任务会继续在后台运行。需要你确认时会停下；可在运行记录中查看已完成步骤。', view: 'history', action: '查看运行记录' },
    pausing: { title: '正在等待当前处理结束', description: '当前步骤或并行组完成后暂停，产物会保留。请等待状态变为「已暂停」。', view: 'history', action: '查看运行记录' },
    paused: { title: '已暂停，可以继续未完成的步骤', description: '点击「继续流程」接着处理，已完成的步骤无需重新生成。', view: 'overview', action: '查看流程进度' },
    waiting: { title: stage ? '轮到你' + stage.label : '轮到你审核当前产物', description: waitingForOutline ? '核对本轮提纲的范围、章节与遗漏项。通过后继续编写正文；需要调整时填写意见并退回。' : '阅读本轮成稿与评审意见。通过后进入交付档案；需要修改时选择退回步骤并写明要求。', view: 'artifacts', action: '前往产物与审核' },
    failed: { title: '流程中断，先检查失败原因', description: '查看上方错误和运行记录，检查模型配置或网络后重试。已完成的产物和并行分支会保留。', view: 'history', action: '查看失败记录' },
    completed: { title: '已验收，准备导出交付', description: isRequirements ? '需求规格已确认，可导出 Word；也可以通过上方入口引用本轮验收版本新建设计任务。' : task.traceAvailable ? '可直接导出 Word；测试追踪、执行结果和报告在「测试与交付」中整理。' : '点击「导出 Word」保存验收成稿；可在产物页回看正文，在运行记录中查看审核和导出记录。', view: 'delivery', action: '查看交付清单' },
  }[task.status];
  const active = task.status === 'completed' ? 3 : task.status === 'waiting' ? 2 : task.status === 'ready' ? 0 : 1;
  return (
    <section className="factory-task-guidance factory-task-next" aria-label="当前进度与下一步">
      <ol className="factory-task-milestones" aria-label="任务使用流程">
        {['准备资料', '生成产物', '人工确认', '验收交付'].map((label, index) => <li key={label} aria-current={index === active ? 'step' : undefined}>
          <span aria-hidden="true">{task.status === 'completed' && index < 3 ? <CheckCircledIcon /> : index + 1}</span>{label}
        </li>)}
      </ol>
      <div className="factory-task-next-content"><div><h3>{guidance.title}</h3><p>{guidance.description}</p></div>
        <button type="button" onClick={() => onView(guidance.view as FactoryDetailView)}>{guidance.action}<ArrowRightIcon aria-hidden="true" /></button>
      </div>
      {['running', 'pausing'].includes(task.status) && runningAttempts.length > 0 && <p className="factory-field-hint">正在处理 {runningAttempts.length} 个步骤 · 本轮已等待 {elapsed >= 60 ? Math.floor(elapsed / 60) + ' 分 ' : ''}{elapsed % 60} 秒。耗时取决于模型和资料量，完成后会自动更新。</p>}
      {task.status === 'completed' && <p className="factory-field-hint">{task.exports.some((item) => !item.kind && item.outputId === task.current.draft) ? '已记录 Word 导出，可在运行记录中查看对应版本。' : '尚无 Word 导出记录。导出完成后可在运行记录中核对。'}</p>}
    </section>
  );
}
