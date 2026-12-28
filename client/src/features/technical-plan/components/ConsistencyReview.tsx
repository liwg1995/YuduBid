import { useEffect, useRef, useState } from 'react';
import { useAppDialog, useToast } from '../../../shared/ui';
import type { BackgroundTaskState } from '../types';
import { ContentToolAction } from './ContentTools';

export default function ConsistencyReview({ projectId, task, disabled }: {
  projectId: string; task?: BackgroundTaskState; disabled: boolean;
}) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const active = task?.status === 'running' || task?.status === 'stopping';
  const previous = useRef(task?.status);
  useEffect(() => {
    if (previous.current === 'running' || previous.current === 'stopping') {
      if (task?.status === 'success') showToast('复核结束，结果已更新到综合质量报告。', 'info');
      if (task?.status === 'error') showToast(task.error || '复核中断，请重试。', 'error');
      if (task?.status === 'stopped') showToast('已停止复核，已完成的结果已保留。', 'info');
    }
    previous.current = task?.status;
  }, [task, showToast]);

  async function run() {
    const api = window.yibiao!.tasks.reviewChangedContent;
    const scope = { workflowKind:'technical-plan' as const, projectId };
    setBusy(true);
    try {
      if (active && task) {
        await api({ ...scope, action:'stop', taskId:task.task_id });
        return;
      }
      const preview = await api({ ...scope, action:'preview' });
      const omitted = preview.oversized
        ? `${preview.oversized} 节连同公共依据超过模型上下文上限，本次跳过。可缩短输入或选择支持更长上下文的模型。` : '';
      if (omitted && !preview.count) {
        showToast(omitted + '本次未请求模型。', 'info');
        return;
      }
      if (!preview.count) {
        showToast(preview.eligible ? '可审计的正文均已通过，未请求模型。可在综合质量报告查看跨章差异。' : '尚无可复核的已完成正文。', 'info');
        return;
      }
      const ready = await confirm({
        title: 'AI 复核变更章节',
        description: `共 ${preview.eligible} 节可核对，沿用 ${preview.reused} 节已通过的记录。将 ${preview.count} 节正文和全局事实、关键招标解析结果分 ${preview.groups} 组发送至当前文本模型。${omitted}仅更新综合质量报告，不改写正文或配图。`,
        confirmLabel: '开始复核',
      });
      if (ready) await api({ ...scope, action:'start', stamp:preview.stamp });
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法复核变更章节', 'error');
    } finally { setBusy(false); }
  }
  return <ContentToolAction tool="consistency" disabled={busy || task?.status === 'stopping' || (!active && disabled)}
    onClick={() => void run()}>{active ? '停止一致性复核' : 'AI 复核变更章节'}</ContentToolAction>;
}
