import { useEffect, useRef, useState } from 'react';
import { useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import type { AgentContinuousRun, AgentRunResult } from '../../../shared/types/ipc';
import { modules } from '../model/projectManagementPageModel';
import type { ProjectManagementState, ProjectModuleId } from '../types';

const labels: Record<string, string> = {
  'select-project': '选择项目', 'wait-active-task': '等待当前任务', 'complete-profile': '完善项目档案', 'review-and-export': '复核并导出',
  ...Object.fromEntries(modules.flatMap(m => [[`complete-${m.id}-input`, `补充${m.label}材料`], [`generate-${m.id}`, `生成${m.label}成果`]])),
};

type Run = Pick<AgentContinuousRun, 'status' | 'message'>;
const runLabels = {
  running: { text: '执行中', tone: 'accent' }, paused: { text: '已暂停', tone: 'warning' },
  blocked: { text: '待处理', tone: 'warning' }, completed: { text: '已完成', tone: 'success' },
};
interface Props {
  state: ProjectManagementState;
  busy: boolean;
  flush: () => Promise<boolean>;
  generate: (id: ProjectModuleId) => Promise<boolean>;
  onSelect: (id: ProjectModuleId, view?: 'input') => void;
  onOpenProfile: () => void;
  onBack: () => void;
}

export default function ProjectAssistant({ state, busy, flush, generate, onSelect, onOpenProfile, onBack }: Props) {
  const { projectId, profile } = state;
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [enabled, setEnabled] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [plan, setPlan] = useState<AgentRunResult>();
  const [run, setRun] = useState<Run>();
  const [cycle, setCycle] = useState(0);
  const executing = useRef(false);
  const mounted = useRef(false);
  const running = run?.status === 'running';
  const action = plan?.shadowEvaluation?.agentAction || '';

  useEffect(() => {
    let active = true;
    mounted.current = true;
    const api = window.yibiao?.agent;
    api?.getStatus().then(async status => {
      if (!active || !status.enabled) return;
      const previous = await api.getContinuousRun({ workflowKind: 'project-management', projectId });
      if (!active) return;
      if (previous) setRun(previous);
      setEnabled(true);
    }).catch(() => { if (active) setEnabled(false); });
    return () => { active = false; mounted.current = false; };
  }, [projectId]);

  useEffect(() => { setPlan(undefined); }, [state.updated_at]);

  useEffect(() => {
    if (!enabled || !run) return;
    window.yibiao?.agent.saveContinuousRun({
      workflowKind: 'project-management', projectId, status: run.status, message: run.message,
    }).catch(() => { if (mounted.current) showToast('连续执行状态未保存', 'error'); });
  }, [enabled, projectId, run, showToast]);

  useEffect(() => {
    if (!enabled || !running || busy || executing.current) return;
    const next = modules.find(m => !state[`${m.id}Result`].trim());
    if (!next) {
      setRun({ status: 'completed', message: '各阶段均有成果，请复核后再导出。' });
      showToast('连续执行完成，请复核成果', 'success');
      return;
    }
    if (!Object.values(state[`${next.id}Input`]).some(value => value.trim())) {
      onSelect(next.id, 'input');
      setRun({ status: 'blocked', message: `请先补充“${next.label}”的材料。` });
      return;
    }
    executing.current = true;
    onSelect(next.id);
    setRun({ status: 'running', message: `正在生成“${next.label}”` });
    void generate(next.id).then(success => {
      if (!mounted.current) return;
      executing.current = false;
      if (!success) setRun(current => current?.status === 'running'
        ? { status: 'blocked', message: `“${next.label}”未生成，已停止连续执行。` } : current);
      setCycle(value => value + 1);
    });
  }, [busy, cycle, enabled, generate, onSelect, running, showToast, state]);

  if (!enabled) return null;

  async function planNext() {
    setPlanning(true);
    setPlan(undefined);
    try {
      if (!await flush() || !mounted.current) return;
      const result = await window.yibiao?.agent.runShadow({
        goal: '检查当前项目协作状态并推荐一个安全的下一步', context: { workflowKind: 'project-management', projectId },
      });
      if (mounted.current && result) setPlan(result);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '规划失败，请重试', 'error');
    } finally {
      if (mounted.current) setPlanning(false);
    }
  }

  async function execute() {
    if (action === 'select-project') return onBack();
    if (action === 'complete-profile') return onOpenProfile();
    if (action === 'wait-active-task') return showToast('请等当前任务完成', 'info');
    if (action === 'review-and-export') return showToast('请复核各阶段成果，再从右上角导出', 'info');
    const stage = modules.find(m => action === `generate-${m.id}` || action === `complete-${m.id}-input`);
    if (!stage) return;
    if (action.startsWith('complete-')) return onSelect(stage.id, 'input');
    if (!await confirm({ title: '确认执行 Agent 建议', description: `将调用文本模型${labels[action]}，可能产生费用。`, confirmLabel: '确认生成' })) return;
    if (!mounted.current) return;
    onSelect(stage.id);
    setPlan(undefined);
    await generate(stage.id);
  }

  async function start() {
    if (!profile.projectName.trim() || (!profile.clientName.trim() && !profile.keyConstraints.trim())) {
      showToast('请先填写项目名称，以及客户名称或关键约束', 'info');
      return onOpenProfile();
    }
    if (!await confirm({
      title: '开始连续执行？', description: '依次生成有材料且没有成果的阶段，可能产生多次模型费用。缺少材料或生成失败时会暂停。导出仍需你确认。',
      confirmLabel: '开始执行',
    })) return;
    if (!await flush() || !mounted.current) return;
    setPlan(undefined);
    setRun({ status: 'running', message: '正在检查各阶段的材料和成果…' });
  }

  return <AgentFloatingPanel label="项目协作 Agent" className="pm-agent">
    <strong>{labels[action] || '项目协作 Agent'}</strong>
    <p>
      {plan?.recommendation ? <span className="yb-indicator" data-tone="accent">建议</span>
        : run && <span className="yb-indicator" data-tone={runLabels[run.status].tone}>{runLabels[run.status].text}</span>}
      {plan?.recommendation || run?.message || '查看下一步建议，或按阶段连续生成成果。'}
    </p>
    <div className="pm-actions">
      {running ? <button type="button" className="secondary-action"
        onClick={() => setRun({ status: 'paused', message: '已暂停，当前任务完成后不再启动下一阶段。' })}>暂停连续执行</button>
        : <>
          <button type="button" className="secondary-action" disabled={busy || planning} onClick={planNext}>
            {planning ? '规划中…' : '规划下一步'}
          </button>
          {labels[action] && <button type="button" className="primary-action" disabled={busy} onClick={execute}>按建议操作</button>}
          <button type="button" className="secondary-action" disabled={busy || planning} onClick={start}>
            {run?.status === 'paused' || run?.status === 'blocked' ? '继续执行' : '连续执行'}
          </button>
        </>}
    </div>
  </AgentFloatingPanel>;
}
