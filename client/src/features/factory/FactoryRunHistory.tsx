import { useMemo, useRef, useState } from 'react';
import { ChevronRightIcon } from '@radix-ui/react-icons';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import AppDialog from '../../shared/ui/AppDialog';
import { factoryOperations } from './factoryOperations';
import { labels, Status, time } from './FactoryRequirementList';
import FactoryRequirementRunDetails from './FactoryRequirementRunDetails';
import { FactorySkillSummary } from './FactorySkillEvidence';
import './factoryRunHistory.css';

interface Props {
  task: FactoryRequirement;
  nodeId?: string;
  onChild: (id: string) => void;
}

export default function FactoryRunHistory({ task, nodeId, onChild }: Props) {
  const [stage, setStage] = useState('');
  const [status, setStatus] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const history = useMemo(() => {
    const runs = new Map(task.workspace?.runs.map(run => [run.id, run]));
    const children = new Map(task.children?.map(child => [child.id, child]));
    const nodes = new Map(task.nodes.map(node => [node.id, node.name]));
    const stages = new Set<string>();
    const rows = [];
    for (let i = task.attempts.length - 1; i >= 0; i--) {
      const attempt = task.attempts[i];
      if (nodeId && attempt.nodeId !== nodeId) continue;
      const run = runs.get(attempt.runId);
      const child = attempt.childRequirementId ? children.get(attempt.childRequirementId) : undefined;
      const state = attempt.childRequirementId ? child?.status || 'interrupted'
        : run?.status === 'waiting' ? 'needs-input' : run?.status || 'unknown';
      stages.add(attempt.nodeId);
      rows.push({ attempt, run, child, state, name: nodes.get(attempt.nodeId) || '历史阶段' });
    }
    return { rows, stages };
  }, [task.attempts, task.workspace?.runs, task.children, task.nodes, nodeId]);
  const selected = history.rows.find(item => item.attempt.runId === selectedId);
  const scoped = stage ? history.rows.filter(item => item.attempt.nodeId === stage) : history.rows;
  const states = new Set(scoped.map(item => item.state));
  const filtered = status ? scoped.filter(item => item.state === status) : scoped;
  const { items, pagination } = useCollectionPage(filtered, {
    pageSize: 8, label: '执行记录', compact: true, resetKey: JSON.stringify([task.id, nodeId, stage, status]),
  });

  if (!history.rows.length) return <p className="factory-field-hint">流程尚未启动，暂无执行记录。</p>;
  return <div className="factory-req-runs">
    <div className="factory-run-tools">
      {!nodeId && history.stages.size > 1 && <select aria-label="筛选执行阶段" value={stage}
        onChange={event => { setStage(event.target.value); setStatus(''); }}>
        <option value="">全部阶段</option>
        {task.nodes.filter(node => history.stages.has(node.id)).map(node =>
          <option key={node.id} value={node.id}>{node.name}</option>)}
      </select>}
      <select aria-label="筛选执行状态" value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">全部状态</option>
        {Array.from(states).map(state => <option key={state} value={state}>{labels[state] || state}</option>)}
        {status && !states.has(status) && <option value={status}>{labels[status] || status}</option>}
      </select>
      <span>最新在前</span>
      {pagination}
    </div>
    {!items.length && <p className="factory-field-hint">没有符合筛选条件的记录。<button onClick={() => { setStage(''); setStatus(''); }}>清除筛选</button></p>}
    {items.map(({ attempt, run, child, name, state }) => {
      // 快照的 eventCount 包括开始、结束和说明，不能用作操作数。
      const count = run?.events?.length && !run.eventsTruncated ? factoryOperations(run, task.workspace?.runs || []).items.length : 0;
      return <button key={attempt.runId} className="factory-run-row" type="button"
        aria-haspopup={attempt.childRequirementId ? undefined : 'dialog'} data-kind={run?.kind}
        onClick={event => {
          if (attempt.childRequirementId) return onChild(attempt.childRequirementId);
          trigger.current = event.currentTarget;
          setSelectedId(attempt.runId);
        }}>
        <span className="factory-run-info">
          <strong>{nodeId ? '第 ' + attempt.round + ' 轮' : name}</strong>
          <small>{time(attempt.at)}{child?.stage && ' · ' + child.stage}</small>
          {run?.kind === 'script' ? <small>本机脚本</small> : <FactorySkillSummary trace={run}/>}
        </span>
        <Status value={state}/>
        <span className="factory-run-open">
          {attempt.childRequirementId ? '查看子流程' : count ? count + ' 项操作' : '查看记录'}
          <ChevronRightIcon aria-hidden="true" />
        </span>
      </button>;
    })}
    {selected && <AppDialog open onOpenChange={open => { if (!open) setSelectedId(undefined); }}
      onCloseAutoFocus={event => {
        if (!trigger.current?.isConnected) return;
        event.preventDefault();
        trigger.current.focus({ preventScroll: true });
      }}
      title={<>操作记录 · {selected.name} <Status value={selected.state}/></>}
      description={[task.title, '第 ' + selected.attempt.round + ' 轮', time(selected.attempt.at),
        selected.attempt.projectId && '隔离并行分支 ' + selected.attempt.projectId.slice(0, 8)].filter(Boolean).join(' · ')}
      cardClassName="factory-page factory-req-dialog factory-operation-dialog">
      <FactoryRequirementRunDetails key={selected.attempt.runId} task={task} attempt={selected.attempt} run={selected.run}/>
    </AppDialog>}
  </div>;
}
