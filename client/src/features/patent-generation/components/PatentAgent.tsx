import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import AppDialog from '../../../shared/ui/AppDialog';
import AgentFloatingPanel from '../../../shared/ui/AgentFloatingPanel';
import type { AgentHostStatus, AgentRunResult } from '../../../shared/types/ipc';
import { getUnresolvedMissingFacts } from '../factSupplements';
import { hasUnrelatedAnalysis } from '../model/patentWorkflow';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';

export default function PatentAgent({ workspace: w }: WorkspaceProps) {
  const { showToast } = useToast();
  const { state, point: selectedPatentPoint, navigate: onNavigate, startMining: handleStartMining,
    generateDraft: handleGenerateDisclosureDraft, suggestFacts: handleGenerateFactSupplements } = w;
  const { caseInfo } = state;
  const isRunning = w.busy || w.editing || w.paused || !!w.panel;
  const [agentStatus, setAgentStatus] = useState<AgentHostStatus | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRunResult | null>(null);
  const [agentPlanning, setAgentPlanning] = useState(false);
  const [agentConfirmOpen, setAgentConfirmOpen] = useState(false);
  const [agentContinuousConfirmOpen, setAgentContinuousConfirmOpen] = useState(false);
  const [agentContinuousStatus, setAgentContinuousStatus] = useState<'idle' | 'running' | 'paused' | 'blocked' | 'completed'>('idle');
  const [agentContinuousMessage, setAgentContinuousMessage] = useState('自动推进专利材料，并在主专利点和事实确认关口停下。');
  const [agentContinuousCycle, setAgentContinuousCycle] = useState(0);
  const agentContinuousLaunchingRef = useRef(false);
  const agentContinuousPersistenceReadyRef = useRef(false);


  useEffect(() => {
    let mounted = true;
    window.yibiao?.agent?.getStatus().then((status) => mounted && setAgentStatus(status)).catch(() => mounted && setAgentStatus(null));
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    setAgentRun(null);
    setAgentConfirmOpen(false);
  }, [state?.updated_at, state?.caseId]);

  useEffect(() => {
    agentContinuousPersistenceReadyRef.current = false;
    agentContinuousLaunchingRef.current = false;
    setAgentContinuousStatus('idle');
    setAgentContinuousMessage('一次确认后，连续推进专利挖掘、事实补强与交底书准备。');
    const agentBridge = window.yibiao?.agent;
    if (!agentBridge || !agentStatus?.enabled || !state?.caseId) return;
    let mounted = true;
    agentBridge.getContinuousRun({ workflowKind: 'patent-generation', projectId: state.caseId }).then((run) => {
      if (!mounted) return;
      if (run) {
        setAgentContinuousStatus(run.status);
        setAgentContinuousMessage(run.status === 'running' ? '正在恢复上次专利 Agent 执行状态…' : run.message);
      }
      agentContinuousPersistenceReadyRef.current = true;
    }).catch(() => { if (mounted) agentContinuousPersistenceReadyRef.current = true; });
    return () => { mounted = false; };
  }, [agentStatus?.enabled, state?.caseId]);

  useEffect(() => {
    const agentBridge = window.yibiao?.agent;
    if (!agentBridge || !state?.caseId || agentContinuousStatus === 'idle' || !agentContinuousPersistenceReadyRef.current) return;
    agentBridge.saveContinuousRun({ workflowKind: 'patent-generation', projectId: state.caseId, status: agentContinuousStatus, message: agentContinuousMessage }).catch(() => undefined);
  }, [agentContinuousMessage, agentContinuousStatus, state?.caseId]);

  const patentAgentLabels: Record<string, string> = {
    'select-case': '创建或进入专利项目', 'wait-active-task': '等待当前任务完成', 'complete-case-info': '完善案件信息', 'select-project': '导入项目目录', 'start-mining': '开始专利点挖掘', 'select-patent-point': '人工选择主专利点', 'generate-fact-supplements': '生成待补事实建议', 'confirm-fact-supplements': '人工确认事实补充', 'generate-disclosure': '生成技术交底书', 'complete-prior-art': '补充查新资料', 'consider-revision': '复核并考虑修订', 'review-and-export': '人工复核并导出',
  };

  async function planPatentNextStep() {
    if (!state?.caseId) return;
    setAgentPlanning(true); setAgentRun(null);
    try {
      const nextRun = await window.yibiao?.agent.runShadow({ goal: '检查当前专利案件并推荐一个安全的下一步', context: { workflowKind: 'patent-generation', projectId: state.caseId } });
      if (nextRun) setAgentRun(nextRun);
      showToast('专利生成 Agent 已完成下一步规划', 'success');
    } catch (error) { showToast(error instanceof Error ? error.message : '专利生成 Agent 规划失败', 'error'); }
    finally { setAgentPlanning(false); }
  }

  function requestPatentAgentExecution() {
    const action = agentRun?.shadowEvaluation?.agentAction || '';
    if (action === 'wait-active-task') { showToast('当前已有专利任务运行', 'info'); return; }
    if (action === 'complete-case-info') { w.open('case'); showToast('请完善并保存案件信息', 'info'); return; }
    if (action === 'select-project') { onNavigate?.('patent-mining'); showToast('请选择项目文件夹', 'info'); return; }
    if (action === 'select-patent-point') { onNavigate?.('patent-mining'); showToast('请人工比较候选点并选择主专利点', 'info'); return; }
    if (action === 'confirm-fact-supplements' && selectedPatentPoint) { w.open({ facts: selectedPatentPoint.id }); showToast('请修改并保存事实补充，不能直接确认 AI 建议', 'info'); return; }
    if (action === 'complete-prior-art') { onNavigate?.('patent-prior-art'); showToast('请补充公开资料后生成查新分析', 'info'); return; }
    if (action === 'consider-revision') { onNavigate?.('patent-iteration'); showToast('请复核交底书，需要时填写修订要求', 'info'); return; }
    if (action === 'review-and-export') { onNavigate?.('patent-disclosure'); showToast('请人工复核交底书后导出 Word', 'info'); return; }
    if (['start-mining', 'generate-fact-supplements', 'generate-disclosure'].includes(action)) setAgentConfirmOpen(true);
  }

  async function executePatentAgentRecommendation() {
    const action = agentRun?.shadowEvaluation?.agentAction || '';
    setAgentConfirmOpen(false);
    if (action === 'start-mining') await handleStartMining();
    else if (action === 'generate-fact-supplements' && selectedPatentPoint?.id) await handleGenerateFactSupplements(selectedPatentPoint.id);
    else if (action === 'generate-disclosure') await handleGenerateDisclosureDraft();
    setAgentRun(null);
  }

  function requestPatentContinuousRun() {
    if (!caseInfo.caseName.trim() && !caseInfo.topic.trim()) {
      w.open('case');
      showToast('请先完善案件名称或技术主题', 'info');
      return;
    }
    if (!state?.project) {
      onNavigate?.('patent-mining');
      showToast('请先选择项目文件夹', 'info');
      return;
    }
    setAgentContinuousConfirmOpen(true);
  }

  function confirmPatentContinuousRun() {
    setAgentContinuousConfirmOpen(false);
    setAgentRun(null);
    setAgentContinuousStatus('running');
    setAgentContinuousMessage('正在检查专利候选点、事实和交底书状态…');
    setAgentContinuousCycle((cycle) => cycle + 1);
  }

  function pausePatentContinuousRun() {
    setAgentContinuousStatus('paused');
    setAgentContinuousMessage('已暂停自动推进，当前任务仍会继续。');
  }

  useEffect(() => {
    if (agentContinuousStatus !== 'running' || agentContinuousLaunchingRef.current) return;
    if (w.paused) {
      pausePatentContinuousRun();
      return;
    }
    if (isRunning) {
      setAgentContinuousMessage('正在等待当前专利任务完成…');
      return;
    }
    if (!state.project) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('请先选择项目文件夹，建立技术证据来源。');
      onNavigate?.('patent-mining');
      return;
    }
    if (!state.miningResult?.length) {
      agentContinuousLaunchingRef.current = true;
      setAgentContinuousMessage('正在执行：专利点挖掘');
      void handleStartMining().then((success) => {
        if (!success) {
          setAgentContinuousStatus('blocked');
          setAgentContinuousMessage('专利点挖掘失败，已停止自动推进。');
        }
      }).finally(() => {
        agentContinuousLaunchingRef.current = false;
        setAgentContinuousCycle((cycle) => cycle + 1);
      });
      return;
    }
    if (!selectedPatentPoint) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('候选专利点已生成。请人工比较创新性、证据和保护价值，并选择主专利点。');
      onNavigate?.('patent-mining');
      return;
    }
    const unresolvedFacts = getUnresolvedMissingFacts(selectedPatentPoint);
    const hasSuggestions = selectedPatentPoint.factSupplements?.some((item) => item.source === 'ai' && item.content.trim());
    if (unresolvedFacts.length && !hasSuggestions) {
      agentContinuousLaunchingRef.current = true;
      setAgentContinuousMessage('正在执行：生成待补事实建议');
      void handleGenerateFactSupplements(selectedPatentPoint.id).then((success) => {
        if (!success) {
          setAgentContinuousStatus('blocked');
          setAgentContinuousMessage('生成事实补充建议失败，已停止自动推进。');
        }
      }).finally(() => {
        agentContinuousLaunchingRef.current = false;
        setAgentContinuousCycle((cycle) => cycle + 1);
      });
      return;
    }
    if (unresolvedFacts.length) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('AI 已给出待补事实建议。请逐项核验、修改并保存为人工事实后继续。');
      w.open({ facts: selectedPatentPoint.id });
      return;
    }
    if (!state.activeDraftId) {
      agentContinuousLaunchingRef.current = true;
      setAgentContinuousMessage('正在执行：生成技术交底书草稿');
      void handleGenerateDisclosureDraft().then((success) => {
        if (!success) {
          setAgentContinuousStatus('blocked');
          setAgentContinuousMessage('技术交底书生成失败，已停止自动推进。');
        }
      }).finally(() => {
        agentContinuousLaunchingRef.current = false;
        setAgentContinuousCycle((cycle) => cycle + 1);
      });
      return;
    }
    if (!state.priorArtMarkdown?.trim() || hasUnrelatedAnalysis(state)) {
      setAgentContinuousStatus('blocked');
      setAgentContinuousMessage('交底书草稿已生成。可以直接复核导出，也可以补充公开资料做查新分析。');
      onNavigate('patent-disclosure');
      return;
    }
    setAgentContinuousStatus('completed');
    setAgentContinuousMessage('专利点、事实补充、交底书和查新分析已齐备。请人工审查权利要求范围，按需修订后导出。');
    onNavigate?.('patent-disclosure');
    showToast('专利生成 Agent 自动推进已完成，请进行专业复核', 'success');
  }, [agentContinuousCycle, agentContinuousStatus, isRunning, selectedPatentPoint, state]);
  if (!agentStatus?.enabled) return null;
  const action = agentRun?.shadowEvaluation?.agentAction;
  const statusLabel = { idle: '', running: '正在推进', paused: '已暂停', blocked: '等待确认', completed: '已完成' }[agentContinuousStatus];
  return <>
    <AgentFloatingPanel label="专利生成 Agent" className="patent-agent-panel">
      <div>
        {statusLabel
          ? <strong className="yb-indicator" data-tone={agentContinuousStatus === 'completed' ? 'success' : agentContinuousStatus === 'running' ? 'accent' : 'warning'}>{statusLabel}</strong>
          : <strong className="yb-figure" data-tone="accent">{(action && patentAgentLabels[action]) || '下一步建议'}</strong>}
        <p>{statusLabel ? agentContinuousMessage : agentRun?.recommendation || '按需协助挖掘和撰写，在选择专利点与核对事实时停下。'}</p>
      </div>
      <div className="patent-agent-actions">
        {agentContinuousStatus === 'running'
          ? <button className="secondary-action" onClick={pausePatentContinuousRun}>暂停自动推进</button>
          : <button className="primary-action" onClick={requestPatentContinuousRun} disabled={isRunning || agentPlanning}>
            {agentContinuousStatus === 'blocked' || agentContinuousStatus === 'paused' ? '确认后继续' : '自动推进材料'}
          </button>}
        <button className="secondary-action" onClick={() => void planPatentNextStep()} disabled={agentPlanning || isRunning}>
          {agentPlanning ? '规划中…' : agentRun ? '重新规划' : '规划下一步'}
        </button>
        {action && <button className="secondary-action" disabled={isRunning} onClick={requestPatentAgentExecution}>执行建议</button>}
      </div>
    </AgentFloatingPanel>
    <AppDialog open={agentConfirmOpen} onOpenChange={setAgentConfirmOpen} title="确认执行 Agent 建议"
      description={`将执行“${action && patentAgentLabels[action] || '下一步'}”，可能产生模型费用。请核实生成的内容。`}
      actions={<><button className="secondary-action" onClick={() => setAgentConfirmOpen(false)}>取消</button>
        <button className="primary-action" onClick={() => void executePatentAgentRecommendation()}>确认执行</button></>} />
    <AppDialog open={agentContinuousConfirmOpen} onOpenChange={setAgentContinuousConfirmOpen} title="确认自动推进专利材料"
      description="自动挖掘、补充建议和撰写可能产生多次模型费用。选择主专利点、核实事实、查新、修订和导出由你确认。"
      actions={<><button className="secondary-action" onClick={() => setAgentContinuousConfirmOpen(false)}>取消</button>
        <button className="primary-action" onClick={confirmPatentContinuousRun}>开始自动推进</button></>} />
  </>;
}
