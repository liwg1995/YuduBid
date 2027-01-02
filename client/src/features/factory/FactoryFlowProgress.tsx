import { useEffect, useState } from 'react';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import { factoryDevelopmentActionLabels } from './factoryWorkflowStatus';
import { deliveryNeedsAction } from './factoryTaskState';

function nextStep(task: FactoryRequirement) {
  if (task.budgetPause) return '调整预算后继续';
  if (task.status==='completed'&&deliveryNeedsAction(task.repository)) return '流程已完成，请核对源码交付状态';
  if (task.status === 'completed') return task.parentRequirementId ? '返回父流程查看后续进度' : '查看阶段产物与验收记录';
  if (task.pendingDecision) return '补充信息后继续当前步骤';
  if (task.status === 'waiting') return '核对产物，再选择通过或退回';
  if (task.developmentAction) return factoryDevelopmentActionLabels[task.developmentAction];
  if (task.parentRequirementId && task.status !== 'running') return '由父流程控制执行';
  if (task.status === 'ready') return '确认需求后启动流程';
  if (task.status === 'paused') return '从检查点继续，或从对话接管';
  if (task.status === 'pausing') return '正在保存工作区，请稍候';
  if (task.status === 'stopping') return '正在结束执行，请稍候';
  if (['failed', 'interrupted', 'stopped'].includes(task.status)) return '检查记录，选择重试起点';
  const group = task.nodes[task.cursor]?.parallelGroup;
  const next = task.nodes.find((node, index) => index > task.cursor && (!group || node.parallelGroup !== group));
  return next ? '下一步 · ' + next.name + (next.type === 'approval' ? '（需复核）' : '') : '等待当前步骤结束';
}

function ModelWait({ since, retryAfter }: { since: number; retryAfter?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  if (retryAfter) return <>模型暂时限流，{seconds < retryAfter
    ? <>{retryAfter - seconds} 秒后自动重试</> : '正在重试'}</>;
  return <>等待模型响应{seconds >= 3 && <span> · {seconds} 秒</span>}{seconds >= 45 && '，可切换页面稍后查看'}</>;
}

function CurrentAction({ task }: { task: FactoryRequirement }) {
  if (task.status === 'running') {
    const attempt = task.attempts?.at(-1);
    const run = task.workspace?.runs.find(item => item.id === attempt?.runId);
    if (run?.status === 'running') {
      const event = run.events?.at(-1);
      const since = run.modelPendingSince || (event?.phase === 'started' && event.action === 'model' && event.at);
      if (since && Number.isFinite(Date.parse(since))) return <ModelWait key={since} since={Date.parse(since)} />;
      if (event?.action === 'rate-limit-wait') return event.waitSeconds && Number.isFinite(Date.parse(event.at))
        ? <ModelWait key={event.at} since={Date.parse(event.at)} retryAfter={event.waitSeconds} />
        : <>模型暂时限流，稍后自动重试</>;
      if (event?.phase === 'started') {
        if (event.action === 'write') return <>正在保存 {event.path}</>;
        if (event.action === 'run') return <>正在执行项目脚本 {event.script}</>;
        if (event.action === 'command') return <>正在运行本地命令</>;
        if (event.action === 'read' || event.action === 'read_many') return <>正在读取项目文件</>;
      }
    }
  }
  return <>{nextStep(task)}</>;
}

export default function FactoryFlowProgress({ task }: { task: FactoryRequirement }) {
  return <div className="factory-flow-progress" role="status"><CurrentAction task={task} /></div>;
}
