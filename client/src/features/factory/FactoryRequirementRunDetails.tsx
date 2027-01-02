import { useEffect, useState } from 'react';
import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import type { FactoryCommandRun } from '../../shared/types/factoryProjects';
import FactoryExecutionActivity from './FactoryExecutionActivity';

export default function FactoryRequirementRunDetails({ task, attempt, run }: {
  task: FactoryRequirement;
  attempt: FactoryRequirement['attempts'][number];
  run?: FactoryCommandRun;
}) {
  const [detail, setDetail] = useState<Awaited<ReturnType<NonNullable<typeof window.yibiao>['factory']['requirementRunDetails']>>>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const needsDetails = Boolean(task.progressSnapshot && run && !['running', 'stopping'].includes(run.status));
  useEffect(() => {
    if (!needsDetails) return;
    setError('');
    setDetail(undefined);
    let disposed = false;
    void window.yibiao!.factory.requirementRunDetails({ id: task.id, runId: attempt.runId }).then(value => {
      if (!disposed) setDetail(value);
    }).catch(error => {
      if (!disposed) setError(String(error));
    });
    return () => { disposed = true; };
  }, [needsDetails, task.id, attempt.runId, reload]);
  if (needsDetails && !detail) return <p className="factory-field-hint" role="status">{error ? <>{error} <button onClick={() => setReload(value => value + 1)}>重新读取</button></> : '正在读取本次完整记录…'}</p>;
  const current = needsDetails ? detail?.run : run;
  if (!current) return <p className="factory-field-hint">本次执行记录不可用。</p>;
  if (current.kind === 'coding') {
    return <FactoryExecutionActivity inDialog run={current} projectId={attempt.projectId || task.workspace?.id}
      runs={needsDetails ? detail?.related : task.workspace?.runs}>
      {current.codingModel?.modelName && <p className="factory-field-hint">本轮模型 · {current.codingModel.modelName}</p>}
      {current.boundSkills?.length === 0 && !current.injectedSkills?.length &&
        !current.loadedSkills?.length && !current.skillUsage?.length && <p className="factory-field-hint">本轮未绑定技能。</p>}
      <ScriptEvidence run={current}/>
    </FactoryExecutionActivity>;
  }
  return <div className="factory-operation-scroll">
    {current.kind === 'script' && <p className="factory-field-hint">本机脚本 · {current.command} · 退出码 {current.exitCode ?? '未返回'}{current.timedOut ? ' · 已超时' : ''}</p>}
    {current.kind === 'script' && current.error && <p role="status" className="factory-field-hint">{current.error}</p>}
    <pre className="factory-project-log">{current.output || current.error || (current.status === 'running' ? '等待输出…' : '无输出')}</pre>
    <ScriptEvidence run={current}/>
  </div>;
}

function ScriptEvidence({ run }: { run: FactoryCommandRun }) {
  return run.scriptEvidence?.map((item, index) => <p className="factory-field-hint" key={index}>实际验证：Docker · npm run {item.script} · 退出码 {item.exitCode ?? '未取得'} · {item.status === 'passed' ? '成功' : '失败'}</p>);
}
