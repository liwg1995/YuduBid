import type { FactoryTask } from '../../shared/types/factory';

export default function FactoryDeliveryChecklist({ task }: { task: FactoryTask }) {
  const word = task.exports.some((item) => !item.kind && item.outputId === task.current.draft);
  const execution = task.execution?.ready ? task.execution : undefined;
  const recorded = execution ? execution.cases.length - execution.counts['not-run'] : 0;
  const reports = task.reports.filter((item) => item.draftId === task.current.draft);
  const rows = [
    { label: task.acceptedRequirements ? '需求规格已确认' : '验收成稿', done: true, detail: task.acceptedRequirements ? '可导出正式需求规格说明书，或通过上方入口引用本轮验收版本新建设计任务。' : '本轮成稿已确认，正文和评审意见保留在「产物与复核」。' },
    { label: '导出 Word', done: word, detail: word ? '已记录本轮成稿的 Word 导出，可在运行记录中核对。' : '点击页面上方「导出 Word」，选择文件保存位置。' },
    ...(task.traceAvailable ? [
      { label: '需求追踪', done: task.trace?.status === 'completed', detail: task.trace?.status === 'completed' ? `已整理 ${task.trace.table.caseCount} 条用例，未覆盖需求 ${task.trace.table.uncoveredCount} 项，请检查下方追踪表。` : '在下方生成追踪表，核对需求、设计与测试用例的覆盖关系。' },
      { label: '执行结果', done: Boolean(execution?.cases.length && recorded === execution.cases.length), detail: execution ? `已记录 ${recorded} / ${execution.cases.length} 条用例；失败 ${execution.counts.failed} 条，阻塞 ${execution.counts.blocked} 条。结果记录完整不代表测试全部通过。` : '追踪表生成后，在下方逐条记录实际结果与证据。' },
      { label: '测试报告', done: reports.length > 0, detail: reports.length ? `本轮正文已有 ${reports.length} 份报告快照。执行结果修改后，需重新创建快照以反映最新记录。` : '整理执行结果后，在下方创建报告快照；报告会如实保留未执行、失败和阻塞项。' },
      { label: '交付包', done: reports.some((item) => item.bundleExports?.length), detail: reports.some((item) => item.bundleExports?.length) ? '已记录交付包导出，可在下方报告中核对对应快照。' : '在报告中导出交付 ZIP，包含报告、追踪及证据文件；可在交付档案中校验。' },
    ] : []),
  ];
  return <section className="factory-panel factory-delivery-checklist" aria-label="交付准备清单">
    <div><h3>交付准备清单</h3><p className="factory-field-hint">按本轮验收正文检查；导出和报告记录以实际保存成功为准。</p></div>
    <ol>{rows.map((row) => <li key={row.label} data-done={row.done || undefined}><div><strong>{row.label}</strong><span>{row.done ? '已完成' : '待处理'}</span></div><p>{row.detail}</p></li>)}</ol>
  </section>;
}
