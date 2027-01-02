import { useEffect, useRef, useState } from 'react';
import type { AgentRunResult } from '../../../shared/types/ipc';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import { useAppDialog } from '../../../shared/ui';
import { useToast } from '../../../shared/ui/ToastProvider';
import { getPaper } from '../hooks/useThesisTutorLifecycle';
import { panelCopy, panelOrder } from '../model/thesisTutorPanelConfig';
import type { ThesisTutorPanel } from '../types';
import type { ToolProps } from './ThesisTutorParts';

type Status = 'idle' | 'running' | 'paused' | 'blocked' | 'completed';
const workspace = { workflowKind: 'thesis-tutor' as const, projectId: 'workspace' };
const labels: Record<string, string> = {
  'load-workspace': '打开论文工作区', 'wait-active-task': '等待当前任务完成', 'complete-profile': '完善论文档案',
  'review-and-export': '复核并导出',
  ...Object.fromEntries(panelOrder.map(id => [`generate-${id}`, `生成${panelCopy[id].label}工作稿`])),
};

export function ThesisTutorAssistant({ state, panel, go, open, busy, run, modelMissing, generate, modal }: ToolProps & {
  modelMissing: boolean; generate: (target?: ThesisTutorPanel) => Promise<boolean>; modal: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  const [plan, setPlan] = useState<AgentRunResult>();
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const running = useRef(false);
  const retryTaskId = useRef<string | undefined>(undefined);
  const [cycle, advance] = useState(0);
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const action = plan?.shadowEvaluation?.agentAction;
  useEffect(() => {
    let alive = true;
    const agent = window.yibiao?.agent;
    if (!agent) return;
    agent.getStatus().then(async result => {
      if (!alive || !result.enabled) return;
      setEnabled(true);
      const task = await agent.getContinuousRun(workspace);
      if (alive && task) { setStatus(task.status); setMessage(task.message); }
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  useEffect(() => { setPlan(undefined); }, [state.updated_at]);

  function track(next: Exclude<Status, 'idle'>, text: string) {
    setStatus(next);
    setMessage(text);
    window.yibiao?.agent.saveContinuousRun({ ...workspace, status: next, message: text }).catch(() => {
      showToast('连续执行状态未能保存', 'error');
    });
  }
  const { profile } = state;
  const valid = profile.discipline.trim() && (profile.direction.trim() || profile.title.trim());
  async function start() {
    if (!valid) {
      showToast('请填写专业，并补充研究方向或论文题目', 'info');
      return open({ kind: 'profile' });
    }
    if (modelMissing) return void showToast('请先在设置中配置文本模型', 'info');
    if (!state.sourceText.trim() && !getPaper(state, panel).input.trim()) return void showToast('请填写本次要求或导入参考材料', 'info');
    if (!await confirm({ title: '确认论文连续执行',
      description: '将依次生成未完成的阶段，可能产生多次模型费用。请自行核验文献、引用和数据，并手动导出。',
      confirmLabel: '开始连续执行' })) return;
    // 失败后只能由用户确认重试，重进工作区不能自动越过上次错误。
    retryTaskId.current = state.task?.status === 'error' ? state.task.id : undefined;
    setPlan(undefined);
    track('running', '正在检查阶段进度…');
  }
  async function execute() {
    if (action === 'complete-profile') return open({ kind: 'profile' });
    if (action === 'review-and-export') return go('format');
    const stage = panelOrder.find(id => action === `generate-${id}`);
    if (!stage) return void showToast('请等待当前任务完成后重新规划', 'info');
    if (!await confirm({ title: '确认执行 Agent 建议', description: `即将生成“${panelCopy[stage].label}”工作稿，可能产生模型费用。`,
      confirmLabel: '确认执行' })) return;
    go(stage);
    await generate(stage);
    setPlan(undefined);
  }
  useEffect(() => {
    if (status !== 'running' || busy || running.current || modal) return;
    if (!valid || modelMissing || (state.task?.status === 'error' && state.task.id !== retryTaskId.current)) {
      track('blocked', '请检查上次任务、论文档案与模型设置，再继续执行。');
      return;
    }
    const stage = panelOrder.find(id => !getPaper(state, id).draft.trim());
    if (!stage) {
      track('completed', '阶段工作稿已完成。请核对文献和数据，再导出。');
      go('format');
      return;
    }
    if (panel !== stage) return go(stage);
    running.current = true;
    setMessage(`正在生成${panelCopy[panel].label}工作稿…`);
    void generate().then(ok => {
      if (!ok) track('blocked', '本次任务未完成，连续执行已停止。');
    }).finally(() => {
      running.current = false;
      advance(count => count + 1);
    });
  }, [busy, cycle, panel, state, status, modal, valid, modelMissing]);

  if (!enabled) return null;
  return <AgentFloatingPanel label="论文导师 Agent" className="tt-agent">
    <strong>{action ? labels[action] : '论文导师 Agent'}</strong>
    <p>{plan?.recommendation || message || '按现有档案与材料安排下一步。'}</p>
    <div className="tt-row tt-wrap">
      {status === 'running' ? <button type="button" className="secondary-action"
        onClick={() => track('paused', '已暂停，当前任务完成后将停止。')}>暂停连续执行</button> :
        <>
          <button type="button" disabled={busy} className="secondary-action" onClick={() => void run('规划下一步', async () => {
            setPlan(await window.yibiao!.agent.runShadow({ goal: '检查当前论文工作区并推荐一个安全的下一步', context: { workflowKind: 'thesis-tutor' } }));
          })}>规划下一步</button>
          {action && <button type="button" className="primary-action" disabled={busy} onClick={() => void execute()}>执行建议</button>}
          <button type="button" className="secondary-action" disabled={busy} onClick={() => void start()}>
            {status === 'paused' || status === 'blocked' ? '继续执行' : '连续执行'}</button>
        </>}
    </div>
  </AgentFloatingPanel>;
}
