import type { FactoryConditionCheck, FactoryStage, FactoryStepCondition } from '../../shared/types/factory';
import { conditionDescription, conditionGroup } from './factoryStageConditions';

export function FactoryConditionSummary({ condition, stages }: {
  condition: FactoryStepCondition;
  stages: FactoryStage[];
}) {
  const { match, rules } = conditionGroup(condition);
  if (rules.length === 1) return <p className="factory-step-condition">执行条件 · {conditionDescription(rules[0], stages)}</p>;
  return (
    <div className="factory-step-condition">
      <p>{match === 'all' ? '以下条件全部满足才执行' : '以下任一条件满足即执行'}</p>
      <ol className="factory-condition-summary-list">
        {rules.map((rule, index) => <li key={index}>{conditionDescription(rule, stages)}</li>)}
      </ol>
    </div>
  );
}

export function FactoryConditionHistory({ check, onOpenOutput }: {
  check: FactoryConditionCheck;
  onOpenOutput: (id: string) => void;
}) {
  function sourceButton(id?: string) {
    return id && <button type="button" onClick={() => onOpenOutput(id)}>查看判定所用产物</button>;
  }

  return (
    <div className="factory-step-condition">
      <p>{check.passed ? '条件满足 · ' : '跳过原因 · '}{check.reason}</p>
      {'rules' in check ? (
        <details className="factory-condition-history">
          <summary>查看逐条判定</summary>
          <ol className="factory-condition-summary-list">
            {check.rules.map((rule, index) => (
              <li key={index}>
                <p>{rule.passed ? '满足 · ' : '不满足 · '}{rule.reason}</p>
                {sourceButton(rule.sourceOutputId)}
              </li>
            ))}
          </ol>
        </details>
      ) : sourceButton(check.sourceOutputId)}
    </div>
  );
}
